/**
 * Sketch-and-fill (subgoal decomposition).
 *
 * The prover writes the *structure* of the proof — intermediate facts as
 * `have h : … := by sorry` holes plus the real tactics that combine them
 * (Draft-Sketch-Prove; DeepSeek-Prover-V2's decomposition). The sketch is
 * elaborated once; every hole becomes a proof state, and each hole is then
 * closed independently by the automation hammer or goal-level search.
 * Small facts are far easier to prove than the whole theorem in one go,
 * and a failed hole costs only that hole's budget.
 *
 * Closing tactic scripts are spliced back into the sketch text and the
 * result goes through the strict verifier (statement lock, axioms, no
 * sorry) like any other proof.
 *
 * 2026-10 rework (the miniF2F baselines closed 1 hole in 54 sketches): the general model first writes
 * a numbered informal proof (high effort) and the sketch follows it, one `have` per step; a hole the
 * hammer leaves open goes to the dedicated prover as a lemma of its own (its goal state turned back into
 * a statement, see goal-statement.ts) before the goal-level search.
 *
 * 2026-11: before any model is paid for, the holes the hammer leaves open go as lemmas to the provers
 * the program writes (program-holes.ts: geometry, induction, optimization, combinatorics, the tactic
 * search). They lease REPL workers of their own, so the sketch's session is closed for that pass and
 * reopened for whatever remains.
 */
import { chatProverRole, type ModelRole } from "../llm/config";
import { withFreeModelsOnly } from "../llm/free-models";
import { goalToStatement } from "../lean/goal-statement";
import { assembleLeanSource } from "../lean/assemble";
import { hammer } from "../lean/hammer";
import { ProofSession, type ProofHole } from "../lean/proof-state";
import { ReplError } from "../lean/repl";
import { verifyLeanSource, type LeanVerifyResult } from "../lean/sandbox";
import { splitHeader } from "../lean/sanitize";
import { chatText, LlmError, sampleText } from "../llm/client";
import { INFORMAL_PROOF_SYSTEM, SKETCH_SYSTEM, informalProofUserMessage, sketchUserMessage } from "../llm/prompts";
import { costCapReached, expectedLatencyMs } from "../llm/usage-tracker";
import { lt } from "../llm/output-locale";
import { goalSearch, type GoalSearchConfig } from "../search/goal-search";
import { programHoleProof } from "./program-holes";
import { extractTactics, proveWholeTheorem } from "./whole-proof";

export interface SketchConfig {
  /** Sketches sampled per round (SKETCH_SAMPLES, default 2). */
  samples: number;
  /** Repair rounds when no sketch elaborates (SKETCH_REPAIRS, default 1). */
  repairs: number;
  /** Max holes a sketch may have (SKETCH_MAX_HOLES, default 8). */
  maxHoles: number;
  /** Wall-clock budget for the whole stage (SKETCH_BUDGET_MS, default 300 s). */
  timeBudgetMs: number;
  /** Per-hole search budget (SKETCH_HOLE_BUDGET_MS, default 60 s). */
  holeBudgetMs: number;
  /**
   * Max holes the hammer leaves open before a sketch is abandoned without
   * LLM search (SKETCH_MAX_LLM_HOLES, default 4): a skeleton whose facts
   * are all hard is the wrong decomposition, and searching each of them
   * would burn the whole stage budget.
   */
  maxLlmHoles: number;
  /** Write a numbered informal proof first and sketch from it (SKETCH_INFORMAL, default true). */
  informalFirst: boolean;
  /**
   * Holes the hammer leaves open go to the whole-proof prover as lemmas before goal search
   * (SKETCH_HOLE_PROVER: "auto" = when a dedicated prover is configured (LLM_PROVER_MODEL), "on", "off").
   */
  holeProver: boolean;
  /**
   * Rounds of refinement (default 0): a skeleton Lean accepted whose steps were not all proved goes back
   * to the writer with what was proved and what was not, to be written again with every unproved step
   * cut into smaller ones. The proofs of steps already found are kept (by the step's statement).
   */
  refine: number;
  /**
   * Who writes the skeletons. Unset: the prover role when it is asked the chat way, else the general
   * model (chatProverRole). The Lean tab's program run sets "general": a skeleton is written without
   * asking, and a paid prover model is only called when the user asks for it.
   */
  skeletonRole?: ModelRole;
  /** After the prover, a goal-level search by the chat model on a hole it left open (default true). Off: the hole stays open — the Lean tab's free decomposition, where only the local prover may be called for a step. */
  holeSearch: boolean;
  /** The hole prover's calls go to free models only (lib/llm/free-models.ts): a local prover that is down does not fall back to a paid model. */
  freeHoleProver: boolean;
  /** Holes the hammer leaves open go to the program's provers first (SKETCH_PROGRAM_HOLES, default true). */
  programHoles: boolean;
  /** Per-hole budget for the program's provers (SKETCH_PROGRAM_HOLE_BUDGET_MS, default 120 s). */
  programHoleBudgetMs: number;
  useMathlib: boolean;
  goalSearch: Partial<GoalSearchConfig>;
}

export function loadSketchConfig(overrides: Partial<SketchConfig> = {}): SketchConfig {
  const num = (name: string, dflt: number) => {
    const raw = process.env[name];
    const v = Number(raw);
    return raw !== undefined && raw !== "" && Number.isFinite(v) ? v : dflt;
  };
  return {
    samples: Math.max(1, Math.floor(overrides.samples ?? num("SKETCH_SAMPLES", 2))),
    repairs: Math.max(0, Math.floor(overrides.repairs ?? num("SKETCH_REPAIRS", 1))),
    maxHoles: Math.max(1, Math.floor(overrides.maxHoles ?? num("SKETCH_MAX_HOLES", 8))),
    timeBudgetMs: overrides.timeBudgetMs ?? num("SKETCH_BUDGET_MS", 300_000),
    holeBudgetMs: overrides.holeBudgetMs ?? num("SKETCH_HOLE_BUDGET_MS", 60_000),
    maxLlmHoles: Math.max(0, Math.floor(overrides.maxLlmHoles ?? num("SKETCH_MAX_LLM_HOLES", 4))),
    informalFirst: overrides.informalFirst ?? process.env.SKETCH_INFORMAL !== "false",
    holeProver:
      overrides.holeProver ??
      (process.env.SKETCH_HOLE_PROVER === "on" ? true : process.env.SKETCH_HOLE_PROVER === "off" ? false : !!(process.env.LLM_PROVER_MODEL || process.env.LLM_PROVER_MODELS)),
    refine: overrides.refine ?? 0,
    skeletonRole: overrides.skeletonRole,
    holeSearch: overrides.holeSearch ?? true,
    freeHoleProver: overrides.freeHoleProver ?? false,
    programHoles: overrides.programHoles ?? process.env.SKETCH_PROGRAM_HOLES !== "false",
    programHoleBudgetMs: overrides.programHoleBudgetMs ?? num("SKETCH_PROGRAM_HOLE_BUDGET_MS", 120_000),
    useMathlib: overrides.useMathlib ?? true,
    goalSearch: overrides.goalSearch ?? {},
  };
}

/** Whether the sketch stage runs in the pipeline (SKETCH_ENABLED, default true). */
export function sketchEnabled(): boolean {
  return process.env.SKETCH_ENABLED !== "false";
}

export interface SketchProgress {
  stage: "sampling" | "elaborating" | "hole" | "verifying" | "ok" | "fail";
  detail: string;
}

export interface SketchResult {
  ok: boolean;
  unavailable: boolean;
  source?: string;
  tactics?: string;
  verification?: LeanVerifyResult;
  sketches: number;
  holes: number;
  holesSolved: number;
  /** Holes closed by the whole-proof prover (the rest by the hammer or goal search). */
  holesByProver: number;
  /** Holes closed by the program's provers (geometry, induction, …, the tactic search). */
  holesByProgram: number;
  llmCalls: number;
  /** The informal proof the sketches followed, when one was written. */
  informalProof?: string;
  /** The skeleton that got furthest: how many steps it had and the ones nothing proved (their goals' last lines). */
  best?: { steps: number; open: string[] };
  log: string;
  durationMs: number;
}

export interface SketchArgs {
  sessionId: string;
  theoremName: string;
  theoremType: string;
  expectedSignature?: string;
  problemText?: string;
  sketchHint?: string;
  initialGoal?: string;
  premises?: string;
  /** Namespaces opened for the declaration (benchmarks: `open Real Nat in`). */
  opens?: string[];
  config?: Partial<SketchConfig>;
  onProgress?: (p: SketchProgress) => void;
}

export async function proveBySketch(args: SketchArgs): Promise<SketchResult> {
  const cfg = loadSketchConfig(args.config);
  const started = Date.now();
  const log: string[] = [];
  const progress = (p: SketchProgress) => args.onProgress?.(p);
  const timeLeft = () => cfg.timeBudgetMs - (Date.now() - started);
  let sketches = 0;
  let holesTotal = 0;
  let holesSolved = 0;
  let llmCalls = 0;
  let holesByProver = 0;
  let holesByProgram = 0;
  let unavailable = false;
  let informalProof: string | undefined;

  const done = (partial: Partial<SketchResult>): SketchResult => ({
    ok: false,
    unavailable,
    sketches,
    holes: holesTotal,
    holesSolved,
    holesByProver,
    holesByProgram,
    llmCalls,
    ...(informalProof ? { informalProof } : {}),
    ...(best ? { best: { steps: best.steps, open: best.open } } : {}),
    log: log.join("\n"),
    durationMs: Date.now() - started,
    ...partial,
  });

  let previousErrors: string | undefined;
  const seen = new Set<string>();
  // a step the program has proved (or failed on) under one skeleton is not tried again under the next
  const programTried = new Map<string, { tactics: string; prover: string } | null>();
  let best: { tactics: string; steps: number; closed: string[]; open: string[] } | undefined;
  let refine: string | undefined;
  let repairsUsed = 0;
  let refinesUsed = 0;

  // Informal proof first (unless the caller gave one, e.g. the pipeline's natural-language solution).
  if (cfg.informalFirst && !args.sketchHint && !costCapReached()) {
    progress({ stage: "sampling", detail: lt("先写自然语言证明…", "Writing an informal proof first…") });
    try {
      informalProof = (
        await chatText({
          messages: [
            { role: "system", content: INFORMAL_PROOF_SYSTEM },
            { role: "user", content: informalProofUserMessage({ theoremType: args.theoremType, problemText: args.problemText, goalState: args.initialGoal }) },
          ],
          role: "planner",
          reasoningEffort: "high",
          temperature: 0.3,
          maxTokens: 6000,
          timeoutMs: Math.max(30_000, Math.min(timeLeft() / 2, 240_000)),
        })
      ).trim().slice(0, 4000);
      llmCalls++;
      log.push(`informal proof: ${informalProof.split("\n").filter((l) => l.trim()).length} line(s)`);
    } catch (e) {
      if (e instanceof LlmError && /LLM_API_KEY/.test(e.message)) throw e;
      log.push(`informal proof failed: ${(e instanceof Error ? e.message : String(e)).slice(0, 160)}`);
    }
  }

  for (let round = 0; round <= cfg.repairs + cfg.refine; round++) {
    if (timeLeft() < expectedLatencyMs("prover") * 0.8) {
      log.push(`round ${round}: not enough time left for another sketch round`);
      break;
    }
    if (costCapReached()) {
      log.push(`round ${round}: cost cap reached`);
      break;
    }
    progress({ stage: "sampling", detail: lt(`采样 ${cfg.samples} 个证明骨架…`, `Sampling ${cfg.samples} proof sketches…`) });
    let samples: string[];
    try {
      samples = await sampleText({
        messages: [
          { role: "system", content: SKETCH_SYSTEM },
          {
            role: "user",
            content: sketchUserMessage({
              theoremName: args.theoremName,
              theoremType: args.theoremType,
              goalState: args.initialGoal,
              problemText: args.problemText,
              sketchHint: args.sketchHint,
              informalProof,
              previousErrors,
              refine,
              premises: args.premises,
            }),
          },
        ],
        n: cfg.samples,
        role: cfg.skeletonRole ?? chatProverRole(),
        temperature: 0.7,
        maxTokens: 4096,
        timeoutMs: Math.max(30_000, Math.min(timeLeft(), 300_000)),
      });
      llmCalls += cfg.samples;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      log.push(`round ${round}: sampling failed: ${msg}`);
      if (e instanceof LlmError && /LLM_API_KEY/.test(msg)) throw e;
      break;
    }
    const blocks = [...new Set(samples.map((t) => extractTactics(t)).filter((t): t is string => !!t))].filter((t) => !seen.has(t));
    blocks.forEach((b) => seen.add(b));
    sketches += blocks.length;
    let firstError: string | undefined;

    for (const tactics of blocks) {
      if (timeLeft() <= 0) break;
      const source = assembleLeanSource({
        theoremName: args.theoremName,
        theoremType: args.theoremType,
        stepCodes: [tactics],
        useMathlib: cfg.useMathlib,
        opens: args.opens,
      });
      progress({ stage: "elaborating", detail: lt("检查骨架结构…", "Checking sketch structure…") });
      let session: ProofSession;
      try {
        session = await ProofSession.open(source);
      } catch (e) {
        if (e instanceof ReplError && e.kind === "unavailable") {
          unavailable = true;
          log.push("Lean unavailable");
          return done({});
        }
        const msg = e instanceof Error ? e.message : String(e);
        log.push(`sketch rejected: ${msg.split("\n")[0].slice(0, 160)}`);
        firstError ??= msg.slice(0, 2000);
        continue;
      }
      try {
        let holes = session.holes;
        if (holes.length > cfg.maxHoles) {
          log.push(`sketch has ${holes.length} holes (> ${cfg.maxHoles}); skipped`);
          continue;
        }
        holesTotal += holes.length;
        const scripts: (string[] | undefined)[] = holes.map(() => undefined);

        // Pass 1: the hammer on every hole (milliseconds each). This also
        // tells us whether the decomposition is any good before the LLM
        // search is paid for.
        for (let i = 0; i < holes.length; i++) {
          if (timeLeft() <= 0) break;
          progress({
            stage: "hole",
            detail: lt(
              `自动化尝试子目标 ${i + 1}/${holes.length}: ${lastLine(holes[i].goal)}`,
              `Trying automation on subgoal ${i + 1}/${holes.length}: ${lastLine(holes[i].goal)}`,
            ),
          });
          const h = await hammer(session, holes[i].state, { useMathlib: cfg.useMathlib, budgetMs: Math.min(20_000, Math.max(1_000, timeLeft())) });
          if (h.solved && h.tactic) {
            scripts[i] = [h.tactic];
            holesSolved++;
          }
        }
        let open = holes.map((_, i) => i).filter((i) => !scripts[i]);
        log.push(`sketch with ${holes.length} hole(s): hammer closed ${holes.length - open.length}`);

        // Each open hole as a lemma of its own, checked on this session's worker (it holds one, and with
        // LEAN_REPL_WORKERS=1 another lease would wait for it forever). The printed goal does not always reparse.
        const lemmaOf = new Map<number, string | null>();
        const holeLemma = async (i: number): Promise<string | null> => {
          if (lemmaOf.has(i)) return lemmaOf.get(i)!;
          const lemma = goalToStatement(holes[i].goal);
          let statement: string | null = null;
          if (!lemma) log.push(`  hole ${i + 1}: goal state could not be stated as a lemma`);
          else {
            const check = await session.verify(
              args.sessionId,
              assembleLeanSource({ theoremName: `${args.theoremName}_hole${i + 1}`, theoremType: lemma.statement, stepCodes: ["sorry"], useMathlib: cfg.useMathlib, opens: args.opens }),
              { allowSorry: true, checkAxioms: false },
            );
            if (check.ok) statement = lemma.statement;
            else log.push(`  hole ${i + 1}: its goal does not elaborate as a lemma; goal search only`);
          }
          lemmaOf.set(i, statement);
          return statement;
        };

        // Pass 1.5: the program's provers (no model) on the open holes. They open REPL workers of their
        // own, so this session is closed first and reopened for what is left.
        let sessionClosed = false;
        let byProgram = false;
        if (cfg.programHoles && open.length && timeLeft() > 15_000) {
          const todo: [number, string][] = [];
          for (const i of open) {
            const st = await holeLemma(i);
            if (st) todo.push([i, st]);
          }
          if (todo.length) {
            session.close();
            sessionClosed = true;
            for (let k = 0; k < todo.length; k++) {
              const [i, statement] = todo[k];
              const budget = Math.min(cfg.programHoleBudgetMs, Math.floor(timeLeft() / (todo.length - k)));
              if (budget < 10_000) break;
              progress({ stage: "hole", detail: lt(`程序证明器处理子目标 ${i + 1}/${holes.length}: ${lastLine(holes[i].goal)}`, `Program provers on subgoal ${i + 1}/${holes.length}: ${lastLine(holes[i].goal)}`) });
              const known = programTried.get(statement);
              const r = known !== undefined ? known : await programHoleProof({ sessionId: args.sessionId, theoremName: `${args.theoremName}_hole${i + 1}`, statement, useMathlib: cfg.useMathlib, budgetMs: budget, opens: args.opens });
              programTried.set(statement, r ? { tactics: r.tactics, prover: r.prover } : null);
              if (r) {
                scripts[i] = r.tactics.split("\n");
                holesSolved++;
                holesByProgram++;
                byProgram = true;
                log.push(`  hole ${i + 1} closed by the ${r.prover} prover (no model)`);
              } else log.push(`  hole ${i + 1}: the program's provers did not close it`);
            }
            open = open.filter((i) => !scripts[i]);
            if (open.length && (cfg.holeProver || cfg.holeSearch)) {
              // the model's turn on what is left: the same sketch, the same holes in the same order
              try {
                session = await ProofSession.open(source);
              } catch (e) {
                log.push(`  could not reopen the sketch: ${(e instanceof Error ? e.message : String(e)).split("\n")[0].slice(0, 120)}`);
                continue;
              }
              sessionClosed = false;
              if (session.holes.length !== holes.length) {
                log.push("  the reopened sketch has other holes; skipped");
                continue;
              }
              holes = session.holes;
            }
          }
        }
        // The skeleton that got furthest is what a refinement round starts from.
        if (open.length && (!best || open.length / holes.length < best.open.length / best.steps)) {
          const line = (i: number) => lastLine(holes[i].goal);
          best = { tactics, steps: holes.length, closed: holes.map((_, i) => i).filter((i) => scripts[i]).map(line), open: open.map(line) };
        }
        if (open.length && !cfg.holeProver && !cfg.holeSearch) {
          // nothing else may be asked for a step: this skeleton is as far as the program gets
          log.push(`  ${open.length} of ${holes.length} step(s) left unproved`);
          continue;
        }
        if (open.length > cfg.maxLlmHoles) {
          log.push(`  skipped: ${open.length} holes need search (limit ${cfg.maxLlmHoles})`);
          continue;
        }

        // Pass 2: goal-level search on what is left, sharing the remaining time.
        let failed = false;
        for (let k = 0; k < open.length; k++) {
          const i = open[k];
          const hole = holes[i];
          const budget = Math.min(cfg.holeBudgetMs, Math.floor(timeLeft() / (open.length - k)));
          if (budget < expectedLatencyMs("prover") * 0.8) {
            failed = true;
            log.push(`  hole ${i + 1}: ${Math.round(Math.max(0, budget) / 1000)}s left is not enough for a search`);
            break;
          }
          // The dedicated prover on the hole as a lemma of its own (its tactics see the same names).
          if (cfg.holeProver) {
            // checked before paying for samples (once per hole: pass 1.5 may have done it)
            const statement = await holeLemma(i);
            if (statement) {
              progress({ stage: "hole", detail: lt(`证明模型处理子目标 ${i + 1}/${holes.length}: ${lastLine(hole.goal)}`, `Prover on subgoal ${i + 1}/${holes.length}: ${lastLine(hole.goal)}`) });
              const scoped = cfg.freeHoleProver ? withFreeModelsOnly : <T,>(f: () => Promise<T>) => f();
              const pr = await scoped(() => proveWholeTheorem({
                sessionId: args.sessionId,
                theoremName: `${args.theoremName}_hole${i + 1}`,
                theoremType: statement,
                problemText: args.problemText,
                opens: args.opens,
                config: { samples: cfg.samples, rounds: 1, timeBudgetMs: budget, useMathlib: cfg.useMathlib, suggest: false, strictBudget: true },
                verify: (sid, src, o) => session.verify(sid, src, o),
              }));
              llmCalls += pr.samples;
              if (pr.ok && pr.tactics) {
                scripts[i] = pr.tactics.split("\n");
                holesSolved++;
                holesByProver++;
                log.push(`  hole ${i + 1} closed by the prover`);
                continue;
              }
              log.push(`  hole ${i + 1}: prover did not close it${pr.candidates.length ? ` (${pr.candidates[0].summary.slice(0, 80)})` : ""}`);
            }
          }
          if (!cfg.holeSearch) {
            failed = true;
            log.push(`  hole ${i + 1} unsolved: ${lastLine(hole.goal)}`);
            break;
          }
          const rest = Math.min(cfg.holeBudgetMs, Math.floor(timeLeft() / (open.length - k)));
          if (rest < expectedLatencyMs("prover") * 0.8) {
            failed = true;
            log.push(`  hole ${i + 1}: ${Math.round(Math.max(0, rest) / 1000)}s left is not enough for a search`);
            break;
          }
          progress({
            stage: "hole",
            detail: lt(
              `搜索子目标 ${i + 1}/${holes.length}: ${lastLine(hole.goal)}`,
              `Searching subgoal ${i + 1}/${holes.length}: ${lastLine(hole.goal)}`,
            ),
          });
          const r = await goalSearch({
            session,
            rootState: hole.state,
            theoremName: args.theoremName,
            theoremType: args.theoremType,
            problemText: args.problemText,
            premises: args.premises,
            config: { ...cfg.goalSearch, useMathlib: cfg.useMathlib, timeBudgetMs: rest },
          });
          llmCalls += r.llmCalls;
          if (!r.ok || !r.tactics) {
            failed = true;
            log.push(`  hole ${i + 1} unsolved: ${lastLine(hole.goal)}`);
            break;
          }
          scripts[i] = r.tactics;
          holesSolved++;
          log.push(`  hole ${i + 1} closed: ${r.tactics.join(" ; ")}`);
        }
        if (failed) continue;

        // Splice the closing scripts back into the sketch and verify strictly.
        const { header } = splitHeader(source);
        const body = spliceHoles(session.body, holes, scripts as string[][]);
        if (!body) {
          log.push("  could not splice scripts into the sketch");
          continue;
        }
        // the program's scripts (geometry above all) need the declaration-level heartbeat budget they were verified with
        const withBudget = byProgram ? `set_option maxHeartbeats ${PROGRAM_HEARTBEATS} in\n${body}` : body;
        const finalSource = header ? `${header}\n${withBudget}` : withBudget;
        progress({ stage: "verifying", detail: lt("拼接后严格验证…", "Assembling and verifying strictly…") });
        const verifyOpts = { theoremName: args.theoremName, expectedSignature: args.expectedSignature };
        // every hole closed while the session was closed: the ordinary verifier (no worker is held)
        const verification = sessionClosed ? await verifyLeanSource(args.sessionId, finalSource, verifyOpts) : await session.verify(args.sessionId, finalSource, verifyOpts);
        if (verification.ok) {
          progress({ stage: "ok", detail: lt(`✅ 骨架 + ${holes.length} 个子目标全部通过`, `✅ Sketch + all ${holes.length} subgoal(s) verified`) });
          const bodyLines = body.split("\n");
          const declIdx = Math.max(0, bodyLines.findIndex((l) => /^\s*(?:theorem|lemma|example)\b/.test(l)));
          const tacticBody = bodyLines.slice(declIdx + 1).map((l) => l.replace(/^ {2}/, "")).join("\n").trim();
          return done({ ok: true, source: finalSource, tactics: tacticBody, verification });
        }
        log.push(`  spliced proof failed strict verification: ${verification.log.split("\n")[0].slice(0, 160)}`);
      } finally {
        session.close();
      }
    }
    if (firstError && blocks.length > 0) {
      if (repairsUsed++ >= cfg.repairs) break;
      previousErrors = firstError;
    } else if (!firstError) {
      // skeletons elaborated but their steps were not all proved: a repair of the syntax will not help —
      // a finer skeleton may (cfg.refine rounds)
      if (!best || refinesUsed++ >= cfg.refine) break;
      previousErrors = undefined;
      refine = refineMessage(best);
      log.push(`refining: ${best.open.length} of ${best.steps} step(s) to be cut smaller`);
    }
  }
  progress({ stage: "fail", detail: lt("骨架分解未能完成证明", "Sketch decomposition did not complete the proof") });
  return done({});
}

/** What the skeleton's writer is told before a refinement round. */
export function refineMessage(best: { tactics: string; closed: string[]; open: string[] }): string {
  return [
    "Lean accepted the skeleton below, and every `sorry` step was then given to automation and to provers a program runs — no model writes the proof of a step.",
    "```lean",
    best.tactics,
    "```",
    best.closed.length ? `Steps that were proved (keep them as they are):\n${best.closed.map((g) => `- ${g}`).join("\n")}` : "No step was proved.",
    `Steps that were NOT proved:\n${best.open.map((g) => `- ${g}`).join("\n")}`,
    "Write the whole skeleton again. Keep the proved steps word for word. Replace each unproved step by 2–4 smaller `have` steps that lead to it (then derive the step from them with one short tactic line, or leave that derivation as a `sorry` step too). Each new step must be one fact of a kind automation closes without an idea: a closed numeric fact (decide, norm_num), a linear fact over ℕ / ℤ (omega) or an ordered field (linarith), a polynomial identity (ring), a nonlinear inequality whose squares or products are named in its statement, one application of a named Mathlib lemma, or one case of a case split. State every intermediate fact in full, with the hypotheses it needs; never leave a step that still needs the main idea of the proof.",
  ].join("\n");
}

/** The heartbeat budget the program's provers verify their scripts with (the larger of theirs). */
const PROGRAM_HEARTBEATS = 4_000_000;

/**
 * Replace each `sorry` hole (1-based line, 0-based column within `body`)
 * with its tactic script. A hole that ends its line becomes a tactic block
 * aligned at the hole's column; a hole inside a term becomes `(by t1; t2)`.
 * Holes are processed bottom-up so positions stay valid.
 */
export function spliceHoles(body: string, holes: ProofHole[], scripts: string[][]): string | undefined {
  const lines = body.split("\n");
  const order = holes.map((h, i) => ({ h, script: scripts[i] })).sort((a, b) => b.h.line - a.h.line || b.h.column - a.h.column);
  for (const { h, script } of order) {
    if (!script || script.length === 0) return undefined;
    const idx = h.line - 1;
    const line = lines[idx];
    if (line === undefined) return undefined;
    const before = line.slice(0, h.column);
    const after = line.slice(h.endColumn);
    if (!/\bsorry\s*$/.test(line.slice(0, h.endColumn))) return undefined;
    if (after.trim() === "") {
      const indent = " ".repeat(h.column);
      lines[idx] = before + script.join("\n" + indent);
    } else {
      lines[idx] = `${before}(by ${script.join("; ")})${after}`;
    }
  }
  return lines.join("\n");
}

function lastLine(goal: string): string {
  return goal.split("\n").pop()?.slice(0, 80) ?? "";
}
