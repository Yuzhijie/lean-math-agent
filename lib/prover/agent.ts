/**
 * Agent loop for writing a Lean proof: the model works on ONE proof over many turns — it writes a
 * draft (unfinished parts as `sorry`), Lean checks it, the model reads the errors and the goals still
 * open, looks lemmas up in Mathlib, and writes the next draft. The published systems that prove
 * nearly all of PutnamBench (a general model in such a loop; with DeepSeek V4 at about $0.17 a
 * problem) work this way; sampling a few whole proofs and repairing them once or twice
 * (whole-proof.ts) does not get there.
 *
 * The protocol is plain text, so any OpenAI-compatible endpoint serves: a reply holds optional
 * `SEARCH: …` lines and one ```lean block with the tactic proof. The program answers every reply
 * with Lean's verdict on the block and the search results. Only a proof Lean accepts with the
 * statement lock, no `sorry` and standard axioms counts.
 */
import fs from "node:fs";
import path from "node:path";
import type { ChatMessage } from "../llm/client";
import { chatText, CostCapError } from "../llm/client";
import { chatProverLimits, proverModelName } from "../llm/config";
import { costCapReached } from "../llm/usage-tracker";
import { assembleLeanSource } from "../lean/assemble";
import { dropNoGoalTactics, formatVerificationFeedback, summarizeFailure } from "../lean/feedback";
import { formatPremises, localHintsForUnknownIdentifiers, retrievePremises } from "../lean/premises";
import type { LeanVerifyResult } from "../lean/sandbox";
import { verifyLeanSource } from "../lean/sandbox";
import { CancelledError, throwIfCancelled } from "../jobs";
import { extractTactics } from "./whole-proof";

export interface AgentConfig {
  /** Drafts the model may write (LEAN_AGENT_ITERATIONS, default 24). */
  iterations: number;
  /**
   * Wall-clock budget for the loop (LEAN_AGENT_BUDGET_MS, default 15 min — the owner, 2026-12-11: it was 40; in the six
   * real runs read so far, all without a proof, the furthest draft was one of the first four and the rest of the 20–40
   * minutes added nothing).
   */
  timeBudgetMs: number;
  /** Longest wait for one reply (LEAN_AGENT_CALL_MS, default 5 min, never above the prover role's own limit). */
  callMs: number;
  /** How hard the model thinks on the drafts after the first (LEAN_AGENT_EFFORT, default medium; "default" = as configured). */
  effort?: "low" | "medium" | "high";
  /** Full exchanges kept in the conversation; older ones are one line each (LEAN_AGENT_KEEP, default 3). */
  keep: number;
  /** Lemma searches answered per turn (default 3) and results per search (default 8). */
  searches: number;
  searchResults: number;
  /** The same failure this many times in a row ends the loop (default 4). */
  stall: number;
  useMathlib: boolean;
}

export function loadAgentConfig(overrides: Partial<AgentConfig> = {}): AgentConfig {
  const num = (name: string, dflt: number) => {
    const raw = process.env[name];
    const v = Number(raw);
    return raw !== undefined && raw.trim() !== "" && Number.isFinite(v) && v > 0 ? v : dflt;
  };
  return {
    iterations: Math.floor(overrides.iterations ?? num("LEAN_AGENT_ITERATIONS", 24)),
    timeBudgetMs: overrides.timeBudgetMs ?? num("LEAN_AGENT_BUDGET_MS", 900_000),
    callMs: overrides.callMs ?? num("LEAN_AGENT_CALL_MS", 300_000),
    effort: "effort" in overrides ? overrides.effort : agentEffort(),
    keep: Math.max(1, Math.floor(overrides.keep ?? num("LEAN_AGENT_KEEP", 3))),
    searches: overrides.searches ?? 3,
    searchResults: overrides.searchResults ?? 8,
    stall: overrides.stall ?? 4,
    useMathlib: overrides.useMathlib ?? true,
  };
}

function agentEffort(): AgentConfig["effort"] {
  const v = (process.env.LEAN_AGENT_EFFORT ?? "medium").trim().toLowerCase();
  return v === "low" || v === "high" ? v : v === "default" ? undefined : "medium";
}

/** Whether the model's proof step is the agent loop (LEAN_AGENT, default on; "off" = the whole-proof loop). */
export function agentEnabled(): boolean {
  return !/^(off|false|0)$/i.test(process.env.LEAN_AGENT ?? "");
}

export interface AgentStep {
  iteration: number;
  /** The draft's tactics ("" when the reply held no proof). */
  tactics: string;
  ok: boolean;
  errors: number;
  /** Goals left as `sorry`. */
  open: number;
  /** One line: the first error, or how many goals are open. */
  summary: string;
  searches: string[];
  /** Time waiting for the model and for Lean. */
  askMs?: number;
  leanMs?: number;
}

export interface AgentResult {
  ok: boolean;
  unavailable: boolean;
  source?: string;
  tactics?: string;
  verification?: LeanVerifyResult;
  steps: AgentStep[];
  /** The draft that got furthest (no errors and fewest open goals first, then fewest errors). */
  best?: AgentStep;
  /** Why the loop ended without a proof. */
  stopped?: "iterations" | "time" | "cost" | "stalled" | "no_reply" | "no_proof";
  model: string;
  durationMs: number;
  /** Where the run's record was written (every draft with Lean's answer), when it was. */
  trace?: string;
}

export interface AgentArgs {
  sessionId: string;
  theoremName: string;
  theoremType: string;
  expectedSignature?: string;
  problemText?: string;
  /** Informal proof / hints (the natural-language solution, the program's proof advice). */
  sketch?: string;
  /** Retrieved premises and recalled proofs (prompt block). */
  premises?: string;
  /** What was already tried without success, for the model to avoid. */
  tried?: string[];
  opens?: string[];
  config?: Partial<AgentConfig>;
  onProgress?: (p: { iteration: number; of: number; detail: string }) => void;
  verify?: typeof verifyLeanSource;
  /** The model call (tests). */
  ask?: (messages: ChatMessage[], timeoutMs: number, first: boolean) => Promise<string>;
  /** Lemma search (tests). */
  search?: (query: string, k: number) => Promise<string>;
}

export const AGENT_SYSTEM = `You are proving one theorem in Lean 4 with Mathlib, working with the Lean compiler over many turns. You do not have to get it right at once: every draft you send is compiled and you get Lean's errors and the goals that are still open.

How to reply — every turn:
1. (optional) Up to 3 lines \`SEARCH: <words or a lemma-name fragment>\` to look lemmas up in Mathlib. Results come with the next message. Search instead of guessing a lemma name. A reply with only SEARCH lines is fine now and then — the results come back at once and it does not use up a draft — but the search only knows Mathlib's lemma names and statements: it has no papers and no named theorems Mathlib lacks, and asking the same thing twice returns the same.
2. A short plan (a few lines): what the last feedback showed and what you change now.
3. Exactly one \`\`\`lean code block with the COMPLETE tactic proof as it stands — only the tactics that go after \`:= by\`, not the theorem statement. Never change the statement.

How to work:
- First get the structure accepted: state the main intermediate facts as \`have name : statement := by sorry\` and close the goal from them. A draft whose only problem is \`sorry\` is progress: Lean then shows every open goal exactly.
- Then replace the \`sorry\`s one or two at a time. Keep what already compiles word for word; change only what the feedback is about.
- Read the goal Lean prints, not the goal you expect. If a tactic fails, look at the hypotheses and the target in the message.
- When a step resists twice, do not repeat it with small changes: split it into smaller \`have\` steps, or take another route for that step.
- Closing tactics to try on small goals: \`norm_num\`, \`simp\`, \`omega\` (linear ℕ/ℤ), \`linarith\`, \`nlinarith [sq_nonneg (a - b), …]\`, \`positivity\`, \`ring\`, \`field_simp\`, \`decide\`, \`gcongr\`, \`exact?\` is not available.
- Lean 4 Mathlib syntax only (no Lean 3: no \`begin … end\`, no \`cases h with x hx\`; use \`obtain ⟨x, hx⟩ := h\`, \`rcases\`, \`intro\`, \`constructor\`, \`refine ⟨_, _⟩\`).
- Not allowed: \`sorry\` in the final proof, \`axiom\`, \`native_decide\`, \`#eval\`, redefining the theorem.

The proof is finished only when Lean accepts it with no \`sorry\`. You will be told when it does.`;

/** `SEARCH:` lines of a reply (outside the code block), at most `max`. */
export function searchQueries(reply: string, max = 3): string[] {
  const outside = reply.replace(/```[\s\S]*?```/g, "");
  const out: string[] = [];
  // Anywhere in a line: a model that runs its searches together writes "…inequalitySEARCH: …" on one line.
  for (const m of outside.matchAll(/SEARCH\s*[:：]\s*([^\n]*?)(?=SEARCH\s*[:：]|$)/gim)) {
    const q = m[1].trim().replace(/^`|`$/g, "").replace(/[.。]$/, "").slice(0, 120);
    if (q && !out.includes(q)) out.push(q);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * A reply as it is kept in the conversation. A model that loses the thread writes tens of thousands
 * of characters (a session: replies of 50 000 – 90 000 characters, invented "search results"
 * included), and the last few replies are sent back with every call: the plan's first lines and the
 * proof are kept, the rest is cut.
 */
export function compactReply(reply: string, max = 6000): string {
  if (reply.length <= max) return reply;
  const blocks = [...reply.matchAll(/```(?:lean4?|)\n[\s\S]*?```/g)].map((m) => m[0]);
  const proof = blocks.length ? blocks[blocks.length - 1].slice(0, 16_000) : "";
  const head = reply.replace(/```[\s\S]*?```/g, "").trim().slice(0, 800);
  return `${head}\n[… ${reply.length - head.length - proof.length} characters of this reply are not kept]\n${proof}`.trim();
}

/** The first task message. */
export function agentTask(args: Pick<AgentArgs, "theoremName" | "theoremType" | "problemText" | "sketch" | "premises" | "tried" | "opens">): string {
  const parts = [
    `Theorem to prove:\n\n\`\`\`lean\n${args.opens?.length ? `open ${args.opens.join(" ")} in\n` : ""}theorem ${args.theoremName} ${args.theoremType} := by\n  sorry\n\`\`\``,
  ];
  if (args.problemText?.trim()) parts.push(`The problem it formalizes:\n${args.problemText.trim().slice(0, 3000)}`);
  if (args.sketch?.trim()) parts.push(`An informal solution and advice (may help; the Lean proof need not follow it line by line):\n${args.sketch.trim().slice(0, 6000)}`);
  if (args.premises?.trim()) parts.push(args.premises.trim().slice(0, 5000));
  if (args.tried?.length) parts.push(`Already tried without success (do not rely on these alone): ${args.tried.join("; ").slice(0, 1500)}`);
  parts.push("Send your first draft.");
  return parts.join("\n\n");
}

/** Smaller is further along: a draft with errors is behind any draft without. */
function rank(s: AgentStep): number {
  if (!s.tactics) return Number.MAX_SAFE_INTEGER;
  return s.errors > 0 ? 1_000_000 + s.errors * 1000 + s.open : s.open;
}

/** One line of an earlier exchange, for the conversation's memory. */
function memoryLine(s: AgentStep): string {
  const what = !s.tactics ? "no proof in the reply" : s.errors ? `${s.errors} error(s): ${s.summary}` : `compiled with ${s.open} goal(s) still \`sorry\``;
  return `Draft ${s.iteration}: ${what}`;
}

/**
 * The run's record — every reply and what Lean answered — as one JSON file under AGENT_LOG_DIR
 * (default .data/agent-runs; AGENT_LOG=off writes none): a run that proved nothing left no trace to
 * learn from (a session: "10 drafts, out of time", and nothing to read). Never fails the run.
 */
function writeTrace(args: AgentArgs, result: AgentResult, exchanges: { reply: string; feedback: string }[]): string | undefined {
  if (/^(off|false|0)$/i.test(process.env.AGENT_LOG ?? "") || ((args.ask || process.env.VITEST) && !process.env.AGENT_LOG_DIR)) return undefined;
  try {
    const dir = process.env.AGENT_LOG_DIR || path.join(process.cwd(), ".data", "agent-runs");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, "-")}-${args.sessionId.replace(/[^\w-]/g, "").slice(0, 40)}.json`);
    const { verification: _v, source: _s, ...summary } = result;
    void _v;
    void _s;
    fs.writeFileSync(file, JSON.stringify({ theorem: `theorem ${args.theoremName} ${args.theoremType}`, problem: args.problemText, ...summary, exchanges }, null, 1));
    return path.relative(process.cwd(), file);
  } catch {
    return undefined;
  }
}

export async function proveByAgent(args: AgentArgs): Promise<AgentResult> {
  const cfg = loadAgentConfig(args.config);
  const verify = args.verify ?? verifyLeanSource;
  const started = Date.now();
  const left = () => cfg.timeBudgetMs - (Date.now() - started);
  const limits = chatProverLimits();
  const model = proverModelName();
  // Set once the model has spent a whole reply thinking: the turns after it are asked at low effort.
  let thoughtOnly = false;
  const ask =
    args.ask ??
    // The first draft is planned at the configured effort; the turns after it are many and short.
    ((messages: ChatMessage[], timeoutMs: number, first: boolean) =>
      chatText({
        role: "prover",
        messages,
        temperature: 0.3,
        noCache: true,
        maxTokens: limits.maxTokens,
        timeoutMs,
        timeoutIsLimit: "the agent loop's time budget",
        // an answer is what the model wrote as its answer, never its thinking
        reasoningFallback: false,
        onReasoningOnly: () => {
          thoughtOnly = true;
        },
        ...(thoughtOnly ? { reasoningEffort: "low" as const } : first || !cfg.effort ? {} : { reasoningEffort: cfg.effort }),
      }));
  const search =
    args.search ??
    (async (query: string, k: number) => {
      const found = await retrievePremises(query, { k }).catch(() => []);
      return found.length ? formatPremises(found, `Mathlib search "${query}"`) : `Mathlib search "${query}": nothing found — try other words or a shorter name fragment.`;
    });
  const assemble = (tactics: string) =>
    assembleLeanSource({ theoremName: args.theoremName, theoremType: args.theoremType, stepCodes: [tactics], useMathlib: cfg.useMathlib, opens: args.opens });

  const steps: AgentStep[] = [];
  const exchanges: { reply: string; feedback: string; draft: boolean }[] = [];
  // Replies that only look lemmas up are answered at once and are no draft — up to this many a run.
  const LOOKUPS = 8;
  let lookups = 0;
  // Replies in a row without a proof (searches past the limit, prose): this many end the run.
  const NO_PROOF = 4;
  let noProof = 0;
  const asked = new Set<string>();
  let best: AgentStep | undefined;
  let bestTactics = "";
  let same = 0;
  let lastSummary = "";
  const end = (partial: Partial<AgentResult>): AgentResult => {
    const result: AgentResult = { ok: false, unavailable: false, steps, best, model, durationMs: Date.now() - started, ...partial };
    const trace = writeTrace(args, result, exchanges);
    return trace ? { ...result, trace } : result;
  };

  const system: ChatMessage = { role: "system", content: AGENT_SYSTEM };
  const task: ChatMessage = { role: "user", content: agentTask(args) };

  for (let i = 1; i <= cfg.iterations; i++) {
    throwIfCancelled();
    if (costCapReached()) return end({ stopped: "cost" });
    if (left() < 20_000) return end({ stopped: "time" });

    // The conversation: the task, one line per older draft, the furthest draft when it is not among
    // the recent ones, and the last few exchanges in full.
    const recent = exchanges.slice(-cfg.keep);
    const older = steps.slice(0, Math.max(0, steps.length - recent.filter((e) => e.draft).length));
    const messages: ChatMessage[] = [system, task];
    if (older.length) {
      const keepBest = best && older.includes(best) && bestTactics ? `\n\nThe draft that got furthest so far (draft ${best.iteration}):\n\`\`\`lean\n${bestTactics}\n\`\`\`` : "";
      messages.push({ role: "assistant", content: "(earlier drafts, summarized)" }, { role: "user", content: `Earlier drafts:\n${older.map(memoryLine).join("\n")}${keepBest}` });
    }
    for (const e of recent) messages.push({ role: "assistant", content: compactReply(e.reply) }, { role: "user", content: e.feedback });

    args.onProgress?.({ iteration: i, of: cfg.iterations, detail: `asking ${model}` });
    const askedAt = Date.now();
    let reply: string;
    try {
      reply = await ask(messages, Math.max(20_000, Math.min(limits.timeoutMs ?? cfg.callMs, cfg.callMs, left())), i === 1);
    } catch (e) {
      if (e instanceof CancelledError) throw e;
      if (e instanceof CostCapError) return end({ stopped: "cost" });
      // One failed call is not the end of the loop; two in a row are.
      if (steps.length && steps[steps.length - 1].summary === "the model did not answer") return end({ stopped: "no_reply" });
      // A reply that was all thinking (a session: 8 drafts in 40 minutes — five-minute calls whose
      // 32 000 tokens went into reasoning, the "replies" of 100 000 characters were that reasoning,
      // read as drafts) is told so, and the model thinks less from here on.
      const thinking = /empty content[^)]*reasoning only|characters of reasoning only/.test((e as Error)?.message ?? "");
      if (thinking) thoughtOnly = true;
      const step: AgentStep = { iteration: i, tactics: "", ok: false, errors: 0, open: 0, summary: "the model did not answer", searches: [], askMs: Date.now() - askedAt };
      steps.push(step);
      exchanges.push({
        reply: "(no reply)",
        draft: true,
        feedback: thinking
          ? "Your last turn used its whole length on thinking and wrote no answer, so nothing reached Lean. Do not work the whole proof out in your head: think for a few sentences at most, then write a short plan and the ```lean block — a draft with `sorry` where you are unsure is what gets you Lean's feedback."
          : "Your last reply did not arrive. Send the complete proof draft again in one ```lean block.",
      });
      if (steps.length === 1 && cfg.iterations === 1) return end({ stopped: "no_reply" });
      continue;
    }

    const askMs = Date.now() - askedAt;
    const queries = searchQueries(reply, cfg.searches);
    const found = (await Promise.all(queries.map((q) => search(q, cfg.searchResults).catch(() => `Mathlib search "${q}": failed.`)))).join("\n\n");
    // Prose alone is not a draft: the proof comes in a code block.
    let tactics = /```/.test(reply) ? (extractTactics(reply, args.theoremName)?.trim() ?? "") : "";

    if (!tactics && queries.length && lookups < LOOKUPS) {
      // The model looked lemmas up and waits for the answer (a session: 8 of 18 "drafts" were such
      // replies, each told "there was no proof in your reply"): answered at once, and no draft.
      lookups++;
      const again = queries.every((q) => asked.has(q.toLowerCase()));
      queries.forEach((q) => asked.add(q.toLowerCase()));
      const note = again
        ? "You have searched this before and the answer is the same. What the search does not find, Mathlib does not offer under those words: prove the step from the lemmas you have, or take another route."
        : lookups >= LOOKUPS
          ? "That was the last search-only reply of this run; from now on send SEARCH lines together with a draft."
          : "";
      exchanges.push({ reply, draft: false, feedback: [found, note, "Now send the complete tactic proof as it stands in one ```lean block (unfinished parts as `sorry`)."].filter(Boolean).join("\n\n") });
      i--;
      continue;
    }
    if (!tactics) {
      const step: AgentStep = { iteration: i, tactics: "", ok: false, errors: 0, open: 0, summary: "no proof in the reply", searches: queries };
      steps.push(step);
      noProof++;
      exchanges.push({
        reply,
        draft: true,
        feedback: [
          found,
          queries.length ? "No more search-only replies in this run: every reply from now on must hold a proof draft." : "",
          "There was no ```lean block with a proof in your reply. Send the complete tactic proof as it stands in one ```lean block (unfinished parts as `sorry`).",
          noProof === NO_PROOF - 1 ? "One more reply without a proof draft ends this run." : "",
        ]
          .filter(Boolean)
          .join("\n\n"),
      });
      // A model that has stopped writing proofs is not asked on until the time is used up (a session:
      // 13 of 21 drafts were replies without one, 40 minutes).
      if (noProof >= NO_PROOF) return end({ stopped: "no_proof" });
      continue;
    }
    noProof = 0;

    args.onProgress?.({ iteration: i, of: cfg.iterations, detail: "checking with Lean" });
    const hasSorry = /\bsorry\b/.test(tactics);
    let source = assemble(tactics);
    let result = hasSorry
      ? await verify(args.sessionId, source, { allowSorry: true })
      : await verify(args.sessionId, source, { theoremName: args.theoremName, expectedSignature: args.expectedSignature });
    if (result.status === "unavailable") return end({ unavailable: true });
    // Lean ran out of time: once more (a worker that had just started was still loading Mathlib);
    // the second time it is the draft — some tactic is too expensive — and the model is told so.
    const timedOut = (r: LeanVerifyResult) => !r.ok && r.messages.some((m) => /REPL command timed out|worker .* was killed/.test(m.message));
    let tooSlow = false;
    if (timedOut(result) && left() > 60_000) {
      result = hasSorry
        ? await verify(args.sessionId, source, { allowSorry: true })
        : await verify(args.sessionId, source, { theoremName: args.theoremName, expectedSignature: args.expectedSignature });
      tooSlow = timedOut(result);
    }

    // Tactics after a block was already finished are dead weight: drop them and look again.
    if (!result.ok && !hasSorry) {
      const shorter = dropNoGoalTactics(result, source, tactics);
      if (shorter && shorter !== tactics) {
        const again = await verify(args.sessionId, assemble(shorter), { theoremName: args.theoremName, expectedSignature: args.expectedSignature });
        if (again.status !== "unavailable") {
          tactics = shorter;
          source = assemble(shorter);
          result = again;
        }
      }
    }

    const errors = result.messages.filter((m) => m.severity === "error").length + (result.rejected ? 1 : 0);
    const open = hasSorry ? Math.max(result.sorries.length, 1) : 0;
    const ok = result.ok && !hasSorry;
    const summary = ok ? "" : errors ? summarizeFailure(result) : hasSorry ? `${open} goal(s) still open` : summarizeFailure(result);
    const step: AgentStep = { iteration: i, tactics, ok, errors, open, summary, searches: queries, askMs, leanMs: Date.now() - askedAt - askMs };
    steps.push(step);
    if (!best || rank(step) < rank(best)) {
      best = step;
      bestTactics = tactics;
    }
    if (ok) return end({ ok: true, source, tactics, verification: result, best: step });

    same = summary === lastSummary ? same + 1 : 1;
    lastSummary = summary;

    const unknown = [...result.messages.map((m) => m.message).join("\n").matchAll(/[Uu]nknown (?:identifier|constant) [`']([^`']+)[`']/g)].map((m) => m[1]);
    const hints = unknown.length ? await localHintsForUnknownIdentifiers([...new Set(unknown)].slice(0, 4)).catch(() => "") : "";
    const body = tooSlow ? "" : formatVerificationFeedback(result, source, { maxChars: 7000 });
    const verdict =
      errors === 0 && hasSorry
        ? `Lean accepted the structure of draft ${i}; ${open} goal(s) are still \`sorry\`. Replace them, one or two at a time, and keep the rest word for word.`
        : errors === 0
          ? `Lean did not accept draft ${i} as a proof of the statement.`
          : tooSlow
            ? `Lean did not finish checking draft ${i} within its time limit, twice: some tactic in it is too expensive (a \`decide\`, \`simp\`, \`norm_num\` or \`nlinarith\` over something large, or a search that does not end). Find it and replace it with explicit steps.`
            : `Draft ${i} does not compile yet.`;
    const nudge =
      same >= 2
        ? `This is the same failure ${same} times in a row. Do not adjust that line again: split the step into smaller \`have\` steps (leave them as \`sorry\` first to see their goals) or take another route for it.`
        : "";
    const leftOver = `(${cfg.iterations - i} draft(s) left.)`;
    const tooLong = reply.length > 20_000 ? `Your reply was ${reply.length} characters long, most of it not the proof. Reply with a plan of a few lines and the proof, nothing else.` : "";
    exchanges.push({ reply, draft: true, feedback: [verdict, body, hints, found, nudge, tooLong, leftOver].filter(Boolean).join("\n\n") });

    if (same >= cfg.stall) return end({ stopped: "stalled" });
  }
  return end({ stopped: "iterations" });
}
