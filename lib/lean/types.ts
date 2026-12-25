/**
 * The prover's own types (lib/types.ts re-exports them for the app).
 */

/**
 * The routes the program proves by without a model, in the order of the stage table
 * (lib/lean/prover-stages.ts, which refuses to load when its ids are not this list).
 */
export const PROGRAM_STRATEGIES = ["hammer", "trivial", "order", "bounded", "geometry", "induction", "optimize", "inequality", "combinatorics", "auto"] as const;
export type ProgramStrategy = (typeof PROGRAM_STRATEGIES)[number];

// ── Error Kinds (8 categories for Lean repair loop) ───────────────────
export const ERROR_KINDS = [
  "unknown_identifier",
  "type_mismatch",
  "unsolved_goal",
  "tactic_failed",
  "missing_lemma",
  "scope_error",
  "syntax_error",
  "timeout",
] as const;

export type ErrorKind = (typeof ERROR_KINDS)[number];

// ── Build & Step Status ──────────────────────────────────────────────
export type BuildStatus = "idle" | "ok" | "fail" | "unavailable";

export type StepStatus = "pending" | "ok" | "fail" | "sorry";

// ── Classified Error (for repair loop) ────────────────────────────────
export interface ClassifiedError {
  kind: ErrorKind;
  line?: number;
  column?: number;
  message: string;
  suggestion?: string;
  raw: string;
}

// ── Proof Step ────────────────────────────────────────────────────────
export interface ProofStep {
  index: number;
  plain_goal: string;
  lean_goal: string;
  plain_explanation: string;
  lean_code: string;
  status: StepStatus;
  build_log?: string;
  sorry_label?: SorryLabel;
}

// ── Sorry Label (graceful degradation) ────────────────────────────────
export interface SorryLabel {
  step_index: number;
  reason: string;
  lean_goal: string;
  suggested_approach: string;
}
