/**
 * A local prover working in repair chains — the inference loop of OProver (arXiv 2605.17283,
 * github.com/multimodal-art-projection/OProver, components/inference): the model was trained on
 * ONE prompt per round holding the statement, a few retrieved verified proofs, its previous attempt
 * and the compiler's errors, and answers with a plan and the complete Lean code. A chain is a
 * rollout of up to `rounds` such rounds; several chains are run, each a fresh start, until one
 * proves the theorem ("Pass@k" in the paper counts chains).
 *
 * What is the paper's and what is ours:
 *   - the prompt is their `proof_rag_feedback` template, word for word (oproverPrompt), round 1
 *     with "No previous attempt" / "No error messages" as their loader writes it; one user
 *     message, no system message, no history; temperature 1, top-p 0.999 (their config);
 *   - top-k = 2 references per prompt, the same in every round of a chain, another pair per chain
 *     out of the ten most similar (their RAG_RUN_SEED behaviour);
 *   - the references come from this project's proof memory (BM25 over statements), not from the
 *     6.86M-proof OProofs index behind a Qwen3-8B embedding: their ablation gives retrieval 1.5–3.5
 *     points of Pass@32 and feedback 3–6, and the index is the heavy part;
 *   - 8 chains of up to 4 rounds inside 45 minutes, where the paper's numbers are 32 chains: a
 *     round on an M-series Mac is minutes, not seconds;
 *   - Lean is this project's (Lean 4 / Mathlib as installed), theirs was Lean 4.15.0: renamed
 *     lemmas are to be expected, and the error round is what catches them.
 *
 * Chains run one after another: a local server answers one request at a time at full speed.
 * Pure but for the model call, the verifier and the proof memory, all three injectable.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { assembleLeanSource } from "../lean/assemble";
import { formatVerificationFeedback, summarizeFailure } from "../lean/feedback";
import { verifyLeanSource, type LeanVerifyResult } from "../lean/sandbox";
import { recallScored } from "../lean/proof-memory";
import { CostCapError, sampleText } from "../llm/client";
import { proverModelName } from "../llm/config";
import { nativeProverCode } from "../llm/prompts";
import { costCapReached } from "../llm/usage-tracker";
import { CancelledError, throwIfCancelled } from "../jobs";
import { extractTactics } from "./whole-proof";

export interface RepairChainsConfig {
  /** Fresh starts. */
  chains: number;
  /** Rounds per chain (the first attempt and its repairs). */
  rounds: number;
  /** Time for everything. */
  budgetMs: number;
  /** Longest wait for one reply. */
  callMs: number;
  maxTokens: number;
  temperature: number;
  topP: number;
  /** Retrieved proofs per prompt. */
  references: number;
  useMathlib: boolean;
}

function envNumber(name: string, fallback: number, min = 0): number {
  const v = Number(process.env[name]);
  return process.env[name] && Number.isFinite(v) && v >= min ? v : fallback;
}

export function loadRepairChainsConfig(overrides: Partial<RepairChainsConfig> = {}): RepairChainsConfig {
  return {
    chains: Math.max(1, Math.floor(envNumber("LEAN_CHAINS", 8, 1))),
    rounds: Math.max(1, Math.floor(envNumber("LEAN_CHAIN_ROUNDS", 4, 1))),
    budgetMs: envNumber("LEAN_CHAINS_BUDGET_MS", 45 * 60_000, 60_000),
    callMs: envNumber("LEAN_CHAIN_CALL_MS", 12 * 60_000, 30_000),
    // A reply is a plan and one proof, and the plan comes first. Measured on the owner's Mac (M4 Max,
    // 8-bit): about 27 tokens a second. At the prover role's 16 384 tokens a call fills its whole wait;
    // at 6 000 (the first guess) 8 of 11 replies of a run were cut off inside the plan, before any
    // Lean — a round of three minutes with nothing to check. 12 000 tokens are about 7.5 minutes.
    maxTokens: envNumber("LEAN_CHAIN_MAX_TOKENS", 12_000, 256),
    temperature: envNumber("LLM_PROVER_TEMPERATURE", 1),
    topP: envNumber("LLM_PROVER_TOP_P", 0.999),
    references: Math.floor(envNumber("LEAN_CHAIN_REFERENCES", 2)),
    useMathlib: true,
    ...overrides,
  };
}

/**
 * OProver's `proof_rag_feedback` prompt (components/inference/config/prompt/proof_rag_feedback.yaml
 * and infer/data_loader.py), word for word — the trailing space after "mistakes." included.
 */
export function oproverPrompt(args: { code: string; references?: string[]; previous?: string; errors?: string }): string {
  const refs = (args.references ?? []).filter((r) => r.trim());
  const rag = refs.length ? `\n\nReference theorems and proofs:\n${refs.join("\n\n")}` : "";
  return (
    "**Current Task:**\n" +
    "Complete the following Lean 4 code:\n\n" +
    "```lean4\n" +
    `${args.code}\n` +
    "```\n\n" +
    "Before producing the Lean 4 code to formally prove the given theorem, provide a detailed proof plan outlining the main proof steps and strategies.\n" +
    "The plan should highlight key ideas, intermediate lemmas, and proof structures that will guide the construction of the final formal proof.\n" +
    "Please learn from the previous failed attempt and error messages to avoid similar mistakes. \n\n" +
    `${rag}\n\n` +
    "**Previous Failed Attempt:**\n\n" +
    "```lean4\n" +
    `${args.previous?.trim() ? args.previous : "No previous attempt"}\n` +
    "```\n\n" +
    "**Error Messages:**\n\n" +
    `${args.errors?.trim() ? args.errors : "No error messages"}\n`
  );
}

/** A remembered proof as a reference: the theorem with its proof. */
export function referenceText(e: { theorem_name: string; theorem_type: string; tactics: string }): string {
  const body = e.tactics
    .split("\n")
    .map((l) => (l.trim() ? `  ${l}` : l))
    .join("\n");
  return `theorem ${e.theorem_name} ${e.theorem_type} := by\n${body}`;
}

/** The references of chain `chain`: `k` of the candidates (most similar first), another window per chain. */
export function chainReferences(candidates: string[], chain: number, k: number): string[] {
  if (k <= 0 || candidates.length === 0) return [];
  if (candidates.length <= k) return candidates;
  return Array.from({ length: k }, (_, i) => candidates[(chain + i) % candidates.length]);
}

export interface ChainStep {
  chain: number;
  round: number;
  ms: number;
  /** A proof could be read from the reply. */
  parsed: boolean;
  ok: boolean;
  errors: number;
  summary: string;
  /** Characters of the model's reply. */
  chars?: number;
  /** Not sent to Lean: a proof it cannot accept (native_decide, sorry), or one already checked in this run. */
  refused?: boolean;
}

export type ChainsStop = "proof" | "chains" | "time" | "cost" | "no_reply" | "unavailable";

export interface RepairChainsResult {
  ok: boolean;
  unavailable: boolean;
  source?: string;
  tactics?: string;
  verification?: LeanVerifyResult;
  steps: ChainStep[];
  /** Chains started. */
  chains: number;
  stopped: ChainsStop;
  /** The attempt with the fewest errors (a parsed one first). */
  best?: { chain: number; round: number; errors: number; summary: string };
  model: string;
  references: number;
  durationMs: number;
  trace?: string;
}

export interface RepairChainsArgs {
  sessionId: string;
  theoremName: string;
  theoremType: string;
  expectedSignature?: string;
  problemText?: string;
  opens?: string[];
  /** A warning for the model, put after the problem in the file's doc comment (e.g. "the range is too large to compute over"). */
  note?: string;
  config?: Partial<RepairChainsConfig>;
  onProgress?: (p: { chain: number; round: number; status: "sampling" | "verifying" | "ok" | "fail"; detail: string }) => void;
  /** Candidate references, most similar first (default: the proof memory's ten most similar). */
  references?: string[];
  /** The model call (default: the prover role). */
  ask?: (prompt: string, opts: { timeoutMs: number; maxTokens: number; temperature: number; topP: number }) => Promise<string>;
  verify?: typeof verifyLeanSource;
}

async function memoryReferences(args: RepairChainsArgs): Promise<string[]> {
  try {
    const hits = await recallScored({ theoremType: args.theoremType, problemText: args.problemText, excludeType: args.theoremType, k: 10, touch: false });
    return hits.map((h) => referenceText(h.entry));
  } catch {
    return [];
  }
}

function writeTrace(args: RepairChainsArgs, result: RepairChainsResult, exchanges: unknown[]): string | undefined {
  if (/^(off|false|0)$/i.test(process.env.AGENT_LOG ?? "") || ((args.ask || process.env.VITEST) && !process.env.AGENT_LOG_DIR)) return undefined;
  const dir = process.env.AGENT_LOG_DIR || path.join(process.cwd(), ".data", "agent-runs");
  const file = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, "-")}-${args.sessionId.replace(/[^\w-]/g, "_")}-chains.json`);
  void fs
    .mkdir(dir, { recursive: true })
    .then(() => fs.writeFile(file, JSON.stringify({ theorem: `theorem ${args.theoremName} ${args.theoremType}`, model: result.model, stopped: result.stopped, ok: result.ok, steps: result.steps, exchanges }, null, 2)))
    .catch(() => undefined);
  return path.relative(process.cwd(), file);
}

/**
 * A proof Lean need not be asked about, with what the model is told instead. The first real run
 * (2026-12-18: the triples mod 2027 with x² + y² + z² ≡ 1 — 2027³ of them) was 28 rounds of
 * `native_decide`, each costing a Lean worker its two minutes before the same "timed out" came back.
 */
export function refusedWithoutLean(tactics: string): string | undefined {
  if (/\bnative_decide\b/.test(tactics)) {
    return "error: `native_decide` is not accepted: it trusts the compiler instead of the kernel (its axiom is not allowed here), and on a statement of this size it does not finish either. Do not use `native_decide`, and do not replace it by `decide`, `rfl`, `simp` or `norm_num` over the whole range. Prove the statement by a mathematical argument.";
  }
  if (/\b(sorry|admit)\b/.test(tactics)) return "error: the proof contains `sorry`: every step must be proved.";
  return undefined;
}

/** Lean's "timed out" says nothing a model can act on: say what it means. */
export function timeoutFeedback(feedback: string): string {
  if (!/timed out|deterministic\) timeout|maximum number of heartbeats/i.test(feedback)) return feedback;
  return `${feedback}\n\nThis means a tactic in the proof is too expensive: Lean did not finish it. A computation over the whole range of the statement (decide, rfl, simp or norm_num unfolding the set, interval_cases over a large interval) cannot finish. Sending the same proof again will time out again: use a different argument that derives the result from the structure.`;
}

export async function proveByRepairChains(args: RepairChainsArgs): Promise<RepairChainsResult> {
  const cfg = loadRepairChainsConfig(args.config);
  const verify = args.verify ?? verifyLeanSource;
  const ask =
    args.ask ??
    (async (prompt, o) =>
      (await sampleText({ messages: [{ role: "user", content: prompt }], n: 1, role: "prover", keepLanguage: true, temperature: o.temperature, topP: o.topP, maxTokens: o.maxTokens, timeoutMs: o.timeoutMs, timeoutIsLimit: "the local prover's time for this proof is used up" }))[0] ?? "");
  const started = Date.now();
  const left = () => cfg.budgetMs - (Date.now() - started);
  const steps: ChainStep[] = [];
  const exchanges: { chain: number; round: number; prompt: string; reply: string; feedback: string }[] = [];
  const candidates = args.references ?? (cfg.references > 0 ? await memoryReferences(args) : []);
  const informal = [args.problemText?.trim(), args.note?.trim()].filter(Boolean).join("\n\n") || undefined;
  const code = nativeProverCode({ theoremName: args.theoremName, theoremType: args.theoremType, problemText: informal, opens: args.opens });
  // a proof already checked in this run is not checked again (a model answering a timeout with the same proof)
  const seen = new Map<string, { errors: number; summary: string; feedback: string }>();
  const model = proverModelName();
  let stopped: ChainsStop = "chains";
  let chainsRun = 0;
  let failures = 0;

  const finish = (partial: Partial<RepairChainsResult>): RepairChainsResult => {
    // the closest attempt: one Lean judged, not one that timed out or was refused unchecked
    const judged = (x: ChainStep) => x.parsed && !x.refused && !/timed out|timeout/i.test(x.summary);
    const ranked = [...steps].filter((x) => !x.ok).sort((a, b) => Number(judged(b)) - Number(judged(a)) || Number(b.parsed) - Number(a.parsed) || a.errors - b.errors);
    const b = ranked[0];
    const result: RepairChainsResult = {
      ok: false,
      unavailable: false,
      steps,
      chains: chainsRun,
      stopped,
      ...(b ? { best: { chain: b.chain, round: b.round, errors: b.errors, summary: b.summary } } : {}),
      model,
      references: Math.min(cfg.references, candidates.length),
      durationMs: Date.now() - started,
      ...partial,
    };
    const trace = writeTrace(args, result, exchanges);
    return trace ? { ...result, trace } : result;
  };

  outer: for (let chain = 0; chain < cfg.chains; chain++) {
    const references = chainReferences(candidates, chain, cfg.references);
    let previous: string | undefined;
    let errors: string | undefined;
    chainsRun = chain + 1;
    for (let round = 0; round < cfg.rounds; round++) {
      throwIfCancelled();
      if (costCapReached()) {
        stopped = "cost";
        break outer;
      }
      // a reply that cannot finish is not started
      if (left() < 60_000) {
        stopped = "time";
        break outer;
      }
      const prompt = oproverPrompt({ code, references, previous, errors });
      args.onProgress?.({ chain, round, status: "sampling", detail: `chain ${chain + 1}/${cfg.chains}, round ${round + 1}/${cfg.rounds}` });
      const t0 = Date.now();
      let reply: string;
      try {
        reply = await ask(prompt, { timeoutMs: Math.max(30_000, Math.min(cfg.callMs, left())), maxTokens: cfg.maxTokens, temperature: cfg.temperature, topP: cfg.topP });
        failures = 0;
      } catch (e) {
        if (e instanceof CancelledError) throw e;
        if (e instanceof CostCapError) {
          stopped = "cost";
          break outer;
        }
        const why = e instanceof Error ? e.message.split("\n")[0].slice(0, 160) : String(e);
        steps.push({ chain, round, ms: Date.now() - t0, parsed: false, ok: false, errors: 0, summary: `no reply: ${why}` });
        args.onProgress?.({ chain, round, status: "fail", detail: `no reply after ${Math.round((Date.now() - t0) / 1000)} s: ${why}` });
        // the server is down or every call times out: two in a row end the run
        if (++failures >= 2) {
          stopped = "no_reply";
          break outer;
        }
        continue outer;
      }
      // the model answers with a plan and one code block; prose alone is not a proof to check
      const tactics = /```/.test(reply) ? extractTactics(reply, args.theoremName) : undefined;
      if (!tactics) {
        steps.push({ chain, round, ms: Date.now() - t0, chars: reply.length, parsed: false, ok: false, errors: 0, summary: "no Lean proof in the reply" });
        args.onProgress?.({ chain, round, status: "fail", detail: `no Lean proof in the reply (${reply.length} characters${reply.length > cfg.maxTokens * 2 ? ": cut off at the length limit" : ""})` });
        exchanges.push({ chain, round, prompt, reply, feedback: "" });
        // nothing to repair: the chain starts over
        continue outer;
      }
      const key = tactics.replace(/\s+/g, " ").trim();
      const refusal = refusedWithoutLean(tactics);
      const known = refusal ? { errors: 1, summary: refusal.replace(/^error: /, "").split(":")[0], feedback: refusal } : seen.get(key);
      if (known) {
        steps.push({ chain, round, ms: Date.now() - t0, parsed: true, ok: false, errors: known.errors, summary: known.summary, refused: true });
        exchanges.push({ chain, round, prompt, reply, feedback: known.feedback });
        args.onProgress?.({ chain, round, status: "fail", detail: refusal ? known.summary : "the same proof as before" });
        // the same proof once more: the chain has nothing new to offer
        if (!refusal) continue outer;
        previous = nativeProverCode({ theoremName: args.theoremName, theoremType: args.theoremType, problemText: informal, opens: args.opens, proof: tactics });
        errors = known.feedback;
        continue;
      }
      args.onProgress?.({ chain, round, status: "verifying", detail: `chain ${chain + 1}, round ${round + 1}` });
      const source = assembleLeanSource({ theoremName: args.theoremName, theoremType: args.theoremType, stepCodes: [tactics], useMathlib: cfg.useMathlib, opens: args.opens });
      const verification = await verify(args.sessionId, source, { theoremName: args.theoremName, expectedSignature: args.expectedSignature });
      const nErrors = verification.messages.filter((m) => m.severity === "error").length;
      const feedback = verification.ok ? "" : timeoutFeedback(formatVerificationFeedback(verification, source));
      steps.push({ chain, round, ms: Date.now() - t0, chars: reply.length, parsed: true, ok: verification.ok, errors: nErrors, summary: verification.ok ? "" : summarizeFailure(verification) });
      exchanges.push({ chain, round, prompt, reply, feedback });
      if (verification.ok) {
        stopped = "proof";
        args.onProgress?.({ chain, round, status: "ok", detail: `chain ${chain + 1}, round ${round + 1}` });
        return finish({ ok: true, source, tactics, verification });
      }
      if (verification.status === "unavailable") {
        stopped = "unavailable";
        return finish({ unavailable: true });
      }
      args.onProgress?.({ chain, round, status: "fail", detail: summarizeFailure(verification, 120) });
      seen.set(key, { errors: nErrors, summary: summarizeFailure(verification), feedback });
      previous = nativeProverCode({ theoremName: args.theoremName, theoremType: args.theoremType, problemText: informal, opens: args.opens, proof: tactics });
      errors = feedback;
    }
  }
  return finish({});
}
