import type { RunMetrics } from "./llm/usage-tracker";
// ── Proof Method Taxonomy (8 categories) ──────────────────────────────
export const TAXONOMY = [
  "rewrite",
  "calc",
  "induction",
  "cases",
  "ring_or_linarith",
  "constructive",
  "contradiction",
  "other",
] as const;

export type TaxonomyCategory = (typeof TAXONOMY)[number];

// ── Math Domains (19 domains) ─────────────────────────────────────────
export const MATH_DOMAINS = [
  "nat_arithmetic",
  "int_arithmetic",
  "rational",
  "real_analysis",
  "combinatorics",
  "number_theory",
  "set_theory",
  "algebra",
  "geometry",
  "linear_algebra",
  "topology",
  "abstract_algebra",
  "competition_elementary",
  "competition_inequality",
  "competition_number_theory",
  "competition_combinatorics",
  "competition_set_theory",
  "inequality",
  "logic",
  "computation",
  "other",
] as const;

export type MathDomain = (typeof MATH_DOMAINS)[number];

// ── Proof Techniques (17 orthogonal techniques) ──────────────────────
export const PROOF_TECHNIQUES = [
  "direct_computation",
  "induction",
  "contradiction",
  "contrapositive",
  "case_analysis",
  "extremal_principle",
  "invariant",
  "bijection",
  "generating_function",
  "algebraic_manipulation",
  "inequality_chain",
  "pigeonhole",
  "double_counting",
  "construction",
  "inclusion_exclusion",
  "subset_argument",
  "cardinality_argument",
] as const;

export type ProofTechnique = (typeof PROOF_TECHNIQUES)[number];

// ── Agent Roles (6 roles for multi-agent orchestration) ───────────────
export const AGENT_ROLES = [
  "orchestrator",
  "formalizer",
  "strategist",
  "critic",
  "prover",
  "explainer",
] as const;

export type AgentRole = (typeof AGENT_ROLES)[number];

// ── Pipeline Stages ───────────────────────────────────────────────────
export type PipelineStage =
  | "idle"
  | "classifying"
  | "extracting"        // extracting optimization structure
  | "optimizing"        // deterministic optimization search
  | "nl_solving"        // generating natural language solution
  | "autoformalizing"
  | "enumerating"
  | "evaluating"
  | "computing"
  | "solving"
  | "lean_attempting"   // attempting Lean formal proof
  | "queued"            // waiting for a free solve slot (lib/jobs.ts)
  | "cancelled"         // stopped by the user
  | "reviewing"
  | "complete"
  | "failed";

// ── Program provers ──────────────────────────────────────────────────
/**
 * The routes the program proves by without a model, in the order of the stage table
 * (lib/lean/prover-stages.ts, which refuses to load when its ids are not this list).
 */
export const PROGRAM_STRATEGIES = ["hammer", "trivial", "order", "bounded", "geometry", "induction", "optimize", "inequality", "combinatorics", "auto"] as const;
export type ProgramStrategy = (typeof PROGRAM_STRATEGIES)[number];

// ── Problem Type ─────────────────────────────────────────────────────
export type ProblemType = "computational" | "theorem" | "optimization" | "find_all_values";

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

// ── Method Option (with optional technique tags) ─────────────────────
export interface MethodOption {
  id: string;
  category: TaxonomyCategory;
  title: string;
  inspiration: string;
  pros: string;
  cons: string;
  lean_sketch: string;
  confidence: number;
  technique_tags?: ProofTechnique[];
  estimated_difficulty?: number; // 0-1
}

// ── Method Score (5-dimension evaluation) ─────────────────────────────
export interface MethodScore {
  method_id: string;
  feasibility: number;       // 0-1: likelihood of formal proof success
  elegance: number;          // 0-1: mathematical beauty
  lean_difficulty: number;   // 0-1: estimated Lean formalization difficulty (1=hardest)
  mathlib_coverage: number;  // 0-1: how well Mathlib covers needed lemmas
  pedagogical_value: number; // 0-1: teaching value
  composite: number;         // weighted aggregate
  rationale: string;
}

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

// ── Intuition Review ──────────────────────────────────────────────────
export interface IntuitionReview {
  per_step: StepInsight[];
  overall_lessons: string[];
  transferable_patterns: string[];
}

export interface StepInsight {
  step_index: number;
  motivation: string;
  trigger_observation: string;
  discovery_path: string;
  dead_ends: string[];
  transferable_lesson: string;
}

// ── Autoformalization Validation ──────────────────────────────────────
export interface ValidationResult {
  layer: number;     // 1-5
  pass: boolean;
  detail: string;
  /**
   * True when the check could not actually run (LLM error / Lean unavailable)
   * and `pass` is a default rather than a verdict. Shown to the user so a
   * "validated" statement is never mistaken for a fully checked one.
   */
  skipped?: boolean;
}

// ── Session ───────────────────────────────────────────────────────────
export interface Session {
  id: string;
  schema_version?: number;   // for future migrations (default: 1)
  /** The user it belongs to (signed-in user id, or "local" without sign-in; absent on older sessions = "local"). */
  owner?: string;
  problem_text: string;
  pipeline_stage: PipelineStage;
  math_domain?: MathDomain;
  formal_statement?: string;
  formal_validated: boolean;
  validation_results: ValidationResult[];
  methods: MethodOption[];
  method_scores?: MethodScore[];
  recommended_method_id?: string;
  selected_method_id?: string;
  theorem_name?: string;
  theorem_type?: string;
  /**
   * Pretty-printed type of the validated theorem (`#check @name`), recorded
   * when autoformalization was accepted. Final verification must reproduce
   * exactly this signature, so later stages cannot silently prove a
   * different statement ("statement lock").
   */
  formal_signature?: string;
  steps: ProofStep[];
  assembled_lean: string;
  build_status: BuildStatus;
  comparison_summary?: string;
  out_of_domain_warning?: string;
  intuition_review?: IntuitionReview;
  sorry_labels: SorryLabel[];
  computation_result?: ComputationResult;
  nl_solution?: NaturalLanguageSolution;
  /** Figure for the problem (computed coordinates + checked conditions), see lib/figure. */
  figure?: import("./figure/spec").SolvedFigure;
  lean_proof_attempt?: LeanProofAttempt;
  /** A proof problem (a claim to prove; its solve stopped after the natural-language proof): the formal proof is started by hand, and no answer goes into its formalization. */
  proof_problem?: boolean;
  /** The problem's figures as read by the vision model (appended to problem_text before solving). */
  figure_description?: string;
  /** What the last solve run consumed (LLM calls/tokens by role, Lean verifications, wall time). */
  metrics?: RunMetrics;
  created_at: number;
  updated_at: number;
}

// ── Grade Levels (4 tiers) ───────────────────────────────────────────
export const GRADE_LEVELS = [
  "elementary",   // 小学
  "middle",       // 初中
  "high",         // 高中
  "university",   // 大学
] as const;

export type GradeLevel = (typeof GRADE_LEVELS)[number];

// ── Difficulty Levels (3 tiers) ──────────────────────────────────────
export const DIFFICULTY_LEVELS = [
  "standard",     // 课内标准
  "advanced",     // 提高拓展
  "competition",  // 竞赛级别
] as const;

export type DifficultyLevel = (typeof DIFFICULTY_LEVELS)[number];

// ── Competition-Oriented Domains ─────────────────────────────────────
export const COMPETITION_DOMAINS = [
  "competition_elementary",
  "competition_inequality",
  "competition_number_theory",
  "competition_combinatorics",
  "competition_set_theory",
  "number_theory",
  "combinatorics",
  "set_theory",
  "algebra",
  "geometry",
  "inequality",
  "logic",
  "computation",
  "word_problem",
  "sequence",
] as const;

export type CompetitionDomain = (typeof COMPETITION_DOMAINS)[number];

/** Domains offered only for some grade levels (应用题 and 数列: primary and middle school). */
export const DOMAIN_GRADES: Partial<Record<CompetitionDomain, readonly GradeLevel[]>> = {
  word_problem: ["elementary", "middle"],
  sequence: ["elementary", "middle"],
};

export function domainAllowed(domain: CompetitionDomain, grade: GradeLevel): boolean {
  const grades = DOMAIN_GRADES[domain];
  return !grades || grades.includes(grade);
}

// ── Computation Result (for computational problems) ──────────────────
export interface ComputationResult {
  answer: string;
  answer_exact: string;
  answer_decimal: string;
  cross_validated: boolean;
  methods_used: string[];
  solution_steps: string[];
  /** Program checks: an answer corrected by exact computation, answers that disagreed. */
  checks?: string[];
}

// ── Natural Language Solution ──────────────────────────────────────────
export interface NaturalLanguageSolution {
  summary: string;           // one-line answer summary (Chinese)
  steps: NLStep[];           // ordered solution steps
  final_answer: string;      // final answer with LaTeX (e.g. "$\\frac{14}{5}$")
  verification: string;      // how to verify the answer (Chinese)
}

export interface NLStep {
  title: string;             // step title (e.g. "建立方程", "求解")
  content: string;           // step content with LaTeX math (Chinese)
  substeps?: string[];       // optional sub-step breakdown
  key_formula?: string;      // highlighted key equation (LaTeX)
}

// ── Lean Proof Attempt (for computational problems) ────────────────────
export interface LeanProofAttempt {
  attempted: boolean;
  success: boolean;
  formal_statement?: string;  // the Lean theorem statement
  proof_code?: string;        // the Lean proof (if successful)
  failure_reason?: string;    // why it couldn't be formalized (Chinese)
  limitations?: string[];     // specific limitations encountered
  /** Axioms the final proof depends on (from `#print axioms`). */
  axioms?: string[];
  /** True when the proved statement matched the validated formalization. */
  statement_locked?: boolean;
  /** Which backend produced the verdict. */
  verifier?: "repl" | "spawn" | "none";
  /** How the proof was found: a one-tactic probe, the whole-proof loop, or stepwise search. */
  strategy?: ProgramStrategy | "memory" | "whole_proof" | "agent" | "sketch" | "stepwise";
  /** The proof was stored in the proof memory (replayed for similar problems, exported as training data). */
  remembered?: boolean;
  /** Proof candidates generated (samples or step attempts). */
  attempts?: number;
  /** Whole-proof rounds run (sampling + repairs). */
  rounds?: number;
  /** Sketch stage: holes in the sketch and how many were closed. */
  holes?: number;
  holes_solved?: number;
  /** The statement passed every check (proving was attempted). */
  statement_accepted?: boolean;
  /** This attempt proved an earlier attempt's statement again instead of formalizing anew. */
  reused_statement?: boolean;
  /**
   * The other statements of this problem that passed the checks (earlier attempts, other sessions of the same
   * problem), newest first. None is thrown away: every attempt tries the program's provers on each of them.
   */
  earlier_statements?: string[];
  /** The statement proved is one of those — not the one this attempt formalized. */
  proved_earlier_statement?: boolean;
  /**
   * The program's own routes failed and the model has not been asked: it may be, at a cost
   * (the model that would write the proofs and its price in USD per million tokens, when known).
   */
  model_offer?: { model: string; price?: { input: number; output: number }; free?: boolean; /** The problem looks like a known deep theorem, or its statement is of a kind the program recognizes — "regions": figures compared as point sets, "count_limit": the limit of a sequence defined by counting — (lib/prover/known-theorem.ts): the model will most likely not prove it. */ hard?: { name: string; reason: string; kind?: "regions" | "count_limit" } };
}

// ── Generated Problem ────────────────────────────────────────────────
export interface GeneratedProblem {
  id: string;
  statement: string;
  /** The final answer only (a claim to prove: the key idea). */
  answer: string;
  /** The worked solution, when the writer gave one. */
  solution?: string;
  hints: string[];
  grade_level: GradeLevel;
  difficulty: DifficultyLevel;
  domain: CompetitionDomain;
  suggested_techniques: ProofTechnique[];
  source_inspiration: string;
  estimated_solve_time: string;
  diagram_svg?: string;
  /** Set when the problem was generated from the local question bank (bank questions as the template). */
  bank?: BankProblemMeta;
  /** Built-in generation: how the problem was checked (independent solve, counterexample search, Lean). */
  verification?: GeneratedVerification;
}

export interface GeneratedCheck {
  ok: boolean;
  detail: string;
  /** The check could not run (a person should look). */
  skipped?: boolean;
}

/** Checks of a built-in generated problem (lib/llm/verify-generated.ts). */
export interface GeneratedVerification {
  /** The answer agrees with an independent solve and no counterexample was found. */
  passed: boolean;
  checks: { answer: GeneratedCheck; counterexample: GeneratedCheck };
  /** How long each check took (ms; they run side by side). */
  ms?: { answer: number; counterexample: number };
  /** No Lean proof was looked for: the answer check had already failed. */
  proof_skipped?: boolean;
  /** The independent solver's answer ("true" / "false" for a claim to prove). */
  independent_answer?: string;
  /** How the answer was found: by the program (a bare computation, no model solve) or a model solve at this effort ("default" = the configured one). */
  solved_by?: "program" | "low" | "medium" | "high" | "default";
  /** A lower-effort solve disagreed and a high-effort solve checked it again (its verdict counts). */
  escalated?: boolean;
  /** The problem as a Lean statement and whether the program proved it (no model). */
  lean?: { statement: string; proved: boolean; strategy?: string };
}

/** Where a bank-templated problem came from and how its checks went (problem generator, "local bank" mode). */
export interface BankProblemMeta {
  bank_id: string;
  generation_id: string;
  candidate_id: string;
  /** All checks passed (format, independent answer, novelty vs the bank, fit to the template). */
  passed: boolean;
  checks: Record<"format" | "answer" | "novelty" | "fit", { ok: boolean; detail: string; skipped?: boolean }> & { figure?: { ok: boolean; detail: string; skipped?: boolean } };
  /** The question's figure, drawn in the template's style (lib/figure/visual.ts). */
  figure?: { svg: string; description: string; source: "program" | "model"; verified: boolean };
  /** "Year 4 · Number › Fractions · difficulty 2" */
  template_label: string;
  /** e.g. which selection criteria were relaxed to find template questions */
  note?: string;
  /** Number of bank questions in the template class. */
  matched?: number;
  question_type: string;
  options?: string[];
  grade?: string;
  difficulty?: number;
  knowledge_points: string[];
  /** Topic category, used as the default category when the problem is added to the bank. */
  topic_category_id?: string;
}
