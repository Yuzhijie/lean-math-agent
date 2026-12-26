/**
 * The prover's own entry: a Lean 4 statement in, a proof Lean has checked — or what was tried — out.
 * No model, no natural language: writing a problem as a statement is the caller's work (in this app:
 * lib/llm/autoformalize.ts). The stages are lib/lean/prover-stages.ts.
 */
import { randomUUID } from "node:crypto";
import { formalizer, type FormalizeInput, type Formalized } from "./host";
import { hugePower } from "./nat-expr";
import { runProverStages, triedTexts, type StageRun, type StagesOptions } from "./prover-stages";
import type { ProgramStrategy } from "./types";

export interface ParsedStatement {
  name: string;
  /** Everything between the name and `:=`: binders and `: goal`. */
  type: string;
}

/**
 * `theorem NAME (binders) : goal := by sorry` (also `lemma`, `example`, with `:= sorry` or with no
 * body) → its name and type; a bare type (`: goal`, `(n : ℕ) : goal` or `goal`) gets the name
 * `statement`. Line breaks become spaces (the provers read one line). Undefined for an empty text.
 */
export function parseStatement(text: string): ParsedStatement | undefined {
  const t = text
    .replace(/--[^\n]*/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\s*:=\s*(?:by\s+)?sorry$/, "")
    .trim();
  if (!t) return undefined;
  const kw = /^(theorem|lemma|example)\s+/.exec(t);
  if (!kw) return { name: "statement", type: /^[:({[⦃]/.test(t) ? t : `: ${t}` };
  const rest = t.slice(kw[0].length);
  if (kw[1] === "example") return rest ? { name: "statement", type: rest } : undefined;
  const m = /^(\S+)\s+(.+)$/.exec(rest);
  return m ? { name: m[1], type: m[2] } : undefined;
}

export interface ProveOptions {
  /** Time for all stages together (default PROVER_STAGES_BUDGET_MS). */
  budgetMs?: number;
  /** Without Mathlib (default: with). */
  mathlib?: boolean;
  onStage?: StagesOptions["onStage"];
}

export interface ProveResult {
  proved: boolean;
  name: string;
  type: string;
  /** The whole Lean file Lean accepted. */
  source?: string;
  tactics?: string;
  /** The route that proved it. */
  strategy?: ProgramStrategy;
  /** A counterexample a stage found (the statement is false as written). */
  counterexample?: string;
  /** What was tried, in words, when nothing went through. */
  tried: string[];
  stages: StageRun[];
  ms: number;
}

/** Prove one statement with the program's provers. Throws when the text is no statement. */
export async function prove(statement: string | ParsedStatement, opts: ProveOptions = {}): Promise<ProveResult> {
  const s = typeof statement === "string" ? parseStatement(statement) : statement;
  if (!s) throw new Error("not a Lean statement: expected `theorem NAME … : goal := by sorry` or a type");
  const started = Date.now();
  const stage = { sessionId: `prove-${randomUUID().slice(0, 8)}`, theoremName: s.name, theoremType: s.type, useMathlib: opts.mathlib ?? true, huge: !!hugePower(s.type) };
  const r = await runProverStages(stage, { budgetMs: opts.budgetMs, onStage: opts.onStage });
  const counterexample = r.runs.find((x) => x.counterexample)?.counterexample;
  return {
    proved: !!r.proof,
    name: s.name,
    type: s.type,
    ...(r.proof ? { source: r.proof.source, tactics: r.proof.tactics, strategy: r.proof.strategy } : {}),
    ...(counterexample && !r.proof ? { counterexample } : {}),
    tried: r.proof ? [] : triedTexts(stage, r),
    stages: r.runs,
    ms: Date.now() - started,
  };
}

export interface ProblemResult {
  /** What the formalizer returned; undefined when none is plugged in. */
  formalized?: Formalized;
  /** The statement as one line of Lean (`theorem NAME TYPE := by sorry`), when there is one. */
  statement?: string;
  /** The prover's result; absent when there is no statement, when its checks did not pass (and `force` is off) or with `statementOnly`. */
  result?: ProveResult;
}

export interface ProblemOptions extends ProveOptions {
  /** Stop at the statement. */
  statementOnly?: boolean;
  /** Prove the statement even when the formalizer's checks did not all pass (the proof is then of that statement, not of the problem). */
  force?: boolean;
  /** For tests. */
  proveWith?: typeof prove;
}

/**
 * A problem in words: the plugged-in formalizer writes the statement, the prover proves it. The
 * formalizer calls a model (it costs money); the prover does not. Without a formalizer the result
 * has neither statement nor proof.
 */
export async function proveProblem(input: FormalizeInput, opts: ProblemOptions = {}): Promise<ProblemResult> {
  const formalize = formalizer();
  if (!formalize) return {};
  const formalized = await formalize(input);
  if (!formalized.ok) return { formalized };
  const statement = `theorem ${formalized.name} ${formalized.type} := by sorry`;
  if (opts.statementOnly || (!formalized.accepted && !opts.force)) return { formalized, statement };
  const result = await (opts.proveWith ?? prove)({ name: formalized.name, type: formalized.type }, opts);
  return { formalized, statement, result };
}
