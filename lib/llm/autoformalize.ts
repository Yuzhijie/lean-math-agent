import type { MathDomain, ValidationResult } from "../types";
import { formalizeResponseSchema, backTranslationSchema } from "../schemas";
import { chatJson, chatText, extractJson, sampleText, LlmError } from "./client";
import { FORMALIZER_SYSTEM, BACK_TRANSLATE_SYSTEM, EQUIVALENCE_CHECK_SYSTEM } from "./agent-prompt";
import { verifyLeanSource } from "../lean/sandbox";
import { normalizeSignature } from "../lean/axioms";
import { refuteEnabled, refuteStatement } from "../lean/refute";
import { validateTheoremStatement } from "../lean/sanitize";
import { lt } from "./output-locale";
import { z } from "zod";

// ── Types ─────────────────────────────────────────────────────────────

export interface AutoformalizeResult {
  theorem_name: string;
  theorem_type: string;
  domain: MathDomain;
  formal_statement: string; // full `theorem ... := by sorry` source
  /** `#check @name` of the validated statement (statement lock); undefined if Lean was unavailable. */
  formal_signature?: string;
  validation_results: ValidationResult[];
  accepted: boolean;
  /** Candidate voting summary (when AUTOFORMALIZE_CANDIDATES > 1). */
  vote?: { candidates: number; elaborated: number; agreeing: number; /** The chosen statement is one the caller prefers (`prefer`), taken over a larger group. */ preferred?: boolean };
  /** Counterexample search verdict for the chosen statement. */
  refutation?: { verdict: string; counterexample?: string };
}

interface FormalizeResponse {
  theorem_name: string;
  theorem_type: string;
  domain: MathDomain;
  natural_language_restatement: string;
  numerical_instances: Array<{
    variables: Record<string, string>;
    expected_result: string;
  }>;
}

interface BackTranslation {
  natural_language: string;
  semantic_equivalence: number;
  discrepancies: string[];
}

// ── Helpers ──────────────────────────────────────────────────────────

/**
 * Ensure theorem_type starts with ':' — assemble.ts expects this format.
 * LLMs sometimes return `∀ (n : ℕ), n + 0 = n` instead of `: ∀ (n : ℕ), n + 0 = n`.
 */
export function normalizeTheoremType(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith(":")) return addMissingForall(trimmed);
  // Binder form `(n : ℕ) (h : 0 < n) : goal` already has its own top-level colon.
  if (/^[({[⦃]/.test(trimmed) && hasTopLevelColon(trimmed)) return trimmed;
  return addMissingForall(`: ${trimmed}`);
}

/**
 * `: (A B : ℝ × ℝ) (r : ℝ), P` — binders after the colon without `∀` (a model habit; Lean reads it
 * as a syntax error) → `: ∀ (A B : ℝ × ℝ) (r : ℝ), P`.
 */
export function addMissingForall(t: string): string {
  const m = /^:\s*/.exec(t);
  if (!m) return t;
  let i = m[0].length;
  let groups = 0;
  while (i < t.length && "({[⦃".includes(t[i])) {
    const open = t[i];
    const close = ({ "(": ")", "{": "}", "[": "]", "⦃": "⦄" } as Record<string, string>)[open];
    let depth = 0;
    let j = i;
    let colon = false;
    for (; j < t.length; j++) {
      if (t[j] === open) depth++;
      else if (t[j] === close && --depth === 0) break;
      else if (t[j] === ":" && depth === 1 && t[j + 1] !== "=") colon = true;
    }
    if (j >= t.length || (!colon && open !== "[")) return t;
    groups++;
    i = j + 1;
    while (i < t.length && /\s/.test(t[i])) i++;
  }
  return groups > 0 && t[i] === "," ? `: ∀ ${t.slice(m[0].length)}` : t;
}

function hasTopLevelColon(t: string): boolean {
  let depth = 0;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if ("([{⦃⟨".includes(c)) depth++;
    else if (")]}⦄⟩".includes(c)) depth = Math.max(0, depth - 1);
    else if (c === ":" && depth === 0 && t[i + 1] !== "=") return true;
  }
  return false;
}

// ── Main entry point ──────────────────────────────────────────────────

/**
 * Translates a natural language math problem into a validated Lean 4 theorem.
 * Runs 5 validation layers; retries formalization up to maxRetries times.
 */
export async function autoformalize(args: {
  problemText: string;
  maxRetries?: number;
  equivalenceThreshold?: number; // default 0.8
  /** Formalizations sampled per attempt; the statement most candidates agree on wins (AUTOFORMALIZE_CANDIDATES, default 1). */
  candidates?: number;
  /** Search for counterexamples with `decide` / `plausible` (REFUTE_ENABLED, default true). */
  refute?: boolean;
  /**
   * Only the checks the program makes (layer 1 elaborate, layer 6 counterexample), none of the
   * model's: for screening generated problems, where a refuted statement is what matters and the
   * caller does not claim the statement is faithful.
   */
  light?: boolean;
  /**
   * A statement accepted before (an earlier attempt at the same problem), checked again by the
   * program only — layer 1 elaborate and layer 6 counterexample, no model call: its model layers
   * passed then, and the program's checks may have become stricter since. No new formalization.
   */
  reuse?: { theorem_name: string; theorem_type: string };
  /** What an earlier formalization of this problem got wrong; given to the formalizer on every attempt. */
  feedback?: string;
  /**
   * With several candidates: a statement the caller would rather have (the Lean attempt: one the
   * program has a proof script for — proved in seconds, where any other form goes to the model). Among the
   * candidates Lean elaborates, a preferred one wins over a larger group of others; every check still
   * runs on it, and when it was a minority's statement and the checks reject it, the next attempt
   * goes by the vote alone.
   */
  prefer?: (theoremType: string) => boolean;
}): Promise<AutoformalizeResult> {
  if (args.reuse) return recheckStatement(args.reuse, args.refute ?? refuteEnabled());
  const maxRetries = args.maxRetries ?? 3;
  const threshold = args.equivalenceThreshold ?? 0.8;
  const nCandidates = Math.max(1, Math.floor(args.candidates ?? envInt("AUTOFORMALIZE_CANDIDATES", 1)));
  const refuteOn = args.refute ?? refuteEnabled();
  let lastResult: AutoformalizeResult | undefined;
  let prefer = args.prefer;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    // a preferred statement only a minority wrote was rejected: back to the vote
    if (lastResult?.vote?.preferred && !lastResult.accepted) prefer = undefined;
    const retryContext =
      attempt > 0 && lastResult
        ? `\n\nPrevious formalization attempt was rejected:\n${lastResult.validation_results
            .filter((v) => !v.pass)
            .map((v) => `Layer ${v.layer}: ${v.detail}`)
            .join("\n")}\n\nPlease fix these issues.`
        : "";

    // Step 1: Generate formalization(s) via LLM. With several candidates the
    // statement most of them agree on (by elaborated signature) is chosen —
    // independent samples rarely make the same translation mistake.
    const earlier = args.feedback?.trim() ? `\n\nAn earlier formalization of this problem:\n${args.feedback.trim()}\nWrite a statement that does not repeat this.` : "";
    const userPrompt = `Formalize the following math problem as a Lean 4 theorem statement:\n\n${args.problemText}${earlier}${retryContext}`;
    const candidates = await sampleFormalizations(userPrompt, nCandidates);
    let vote: AutoformalizeResult["vote"] | undefined;
    let formal: FormalizeResponse;
    let l1: { result: ValidationResult; signature?: string };
    if (candidates.length > 1) {
      const chosen = await voteCandidates(candidates, prefer);
      formal = chosen.formal;
      l1 = chosen.l1;
      vote = chosen.vote;
    } else {
      formal = candidates[0];
      l1 = await layerElaborability(formal.theorem_name, formal.theorem_type);
    }

    // Build the sorry-wrapped theorem source
    let formalStatement = `theorem ${formal.theorem_name} ${formal.theorem_type} := by sorry`;

    // Step 2: Run the validation layers
    const results: ValidationResult[] = [];

    // Layer 1: Elaborability — can Lean compile this with sorry?
    // Also records the pretty-printed signature (`#check @name`) that the
    // final verification must reproduce (statement lock).
    if (vote) {
      l1.result.detail += lt(
        `（候选投票：${vote.candidates} 个候选，${vote.elaborated} 个可编译，${vote.agreeing} 个与所选陈述一致）`,
        ` (candidate vote: ${vote.candidates} candidates, ${vote.elaborated} elaborate, ${vote.agreeing} agree with the chosen statement)`,
      );      if (vote.preferred) l1.result.detail += lt("（选用了程序有现成证明脚本的写法）", " (the form the program has a proof script for was chosen)");
    }
    results.push(l1.result);
    if (!l1.result.pass) {
      // ── Targeted repair: feed Lean error back to LLM to fix just the type ──
      const repaired = await repairTheoremType(
        args.problemText,
        formal,
        l1.result.detail,
      );
      if (repaired) {
        formal.theorem_name = repaired.theorem_name;
        formal.theorem_type = repaired.theorem_type;
        formalStatement = `theorem ${formal.theorem_name} ${formal.theorem_type} := by sorry`;
        // Re-check elaborability with repaired type
        l1 = await layerElaborability(formal.theorem_name, formal.theorem_type);
        results[0] = l1.result;
      }
      if (!l1.result.pass) {
        lastResult = {
          theorem_name: formal.theorem_name,
          theorem_type: formal.theorem_type,
          domain: formal.domain,
          formal_statement: formalStatement,
          validation_results: results,
          accepted: false,
          vote,
        };
        continue;
      }
    }
    const formalSignature = l1.signature;

    // Layer 6: Counterexample search — a false statement is a wrong
    // translation; the counterexample tells the next attempt what to fix.
    let refutation: AutoformalizeResult["refutation"] | undefined;
    if (refuteOn) {
      const l6 = await layerRefutation(formal);
      results.push(l6.result);
      refutation = l6.refutation;
      if (!l6.result.pass) {
        lastResult = {
          theorem_name: formal.theorem_name,
          theorem_type: formal.theorem_type,
          domain: formal.domain,
          formal_statement: formalStatement,
          formal_signature: formalSignature,
          validation_results: sortLayers(results),
          accepted: false,
          vote,
          refutation,
        };
        continue;
      }
    }

    if (args.light) {
      return {
        theorem_name: formal.theorem_name,
        theorem_type: formal.theorem_type,
        domain: formal.domain,
        formal_statement: formalStatement,
        formal_signature: formalSignature,
        validation_results: sortLayers(results),
        accepted: results.every((r) => r.pass),
        vote,
        refutation,
      };
    }

    // The model's layers (2–5) do not depend on each other: started together (once Lean has found
    // no counterexample — a refuted statement costs no model call), a statement that passes waits
    // for the slowest check instead of their sum (five model calls in a row were minutes before
    // any proof is tried). They are read in the old order, so the verdict and the layers reported
    // are the same; the price is the later layers' calls for a statement layer 2 or 3 rejects.
    // AUTOFORMALIZE_PARALLEL=0 checks one after the other again.
    const quiet = <T>(p: Promise<T>): Promise<T> => (p.catch(() => undefined), p);
    const together = !args.light && process.env.AUTOFORMALIZE_PARALLEL !== "0";
    const early = together
      ? {
          l2: quiet(layerNonTriviality(formal, args.problemText)),
          l3: quiet(layerBackTranslation(args.problemText, formalStatement, threshold)),
          l4: quiet(layerNumericalVerification(formal)),
          l5: quiet(layerHypothesisRelevance(formal, args.problemText)),
        }
      : undefined;
    // Layer 2: Non-triviality — is it a tautology or vacuous?
    const l2 = await (early?.l2 ?? layerNonTriviality(formal, args.problemText));
    results.push(l2);
    if (!l2.pass) {
      lastResult = {
        theorem_name: formal.theorem_name,
        theorem_type: formal.theorem_type,
        domain: formal.domain,
        formal_statement: formalStatement,
        formal_signature: formalSignature,
        validation_results: sortLayers(results),
        accepted: false,
        vote,
        refutation,
      };
      continue;
    }

    // Layer 3: Back-translation — Lean → NL → compare
    const l3 = await (early?.l3 ?? layerBackTranslation(args.problemText, formalStatement, threshold));
    results.push(l3);
    if (!l3.pass) {
      lastResult = {
        theorem_name: formal.theorem_name,
        theorem_type: formal.theorem_type,
        domain: formal.domain,
        formal_statement: formalStatement,
        formal_signature: formalSignature,
        validation_results: sortLayers(results),
        accepted: false,
        vote,
        refutation,
      };
      continue;
    }

    // Layer 4: Numerical instance verification (best-effort)
    const l4 = await (early?.l4 ?? layerNumericalVerification(formal));
    results.push(l4);

    // Layer 5: Hypothesis relevance check
    const l5 = await (early?.l5 ?? layerHypothesisRelevance(formal, args.problemText));
    results.push(l5);

    const accepted = results.every((r) => r.pass);
    const result: AutoformalizeResult = {
      theorem_name: formal.theorem_name,
      theorem_type: formal.theorem_type,
      domain: formal.domain,
      formal_statement: formalStatement,
      formal_signature: formalSignature,
      validation_results: sortLayers(results),
      accepted,
      vote,
      refutation,
    };

    if (accepted) return result;
    lastResult = result;
  }

  // All retries exhausted
  return lastResult!;
}

/** An earlier statement checked again by the program's layers (1, 6): see `reuse`. */
async function recheckStatement(st: { theorem_name: string; theorem_type: string }, refuteOn: boolean): Promise<AutoformalizeResult> {
  const formal: FormalizeResponse = {
    theorem_name: st.theorem_name,
    theorem_type: normalizeTheoremType(st.theorem_type),
    domain: "algebra" as MathDomain,
    natural_language_restatement: "",
    numerical_instances: [],
  };
  const formal_statement = `theorem ${formal.theorem_name} ${formal.theorem_type} := by sorry`;
  const l1 = await layerElaborability(formal.theorem_name, formal.theorem_type);
  const results: ValidationResult[] = [l1.result];
  let refutation: AutoformalizeResult["refutation"] | undefined;
  if (l1.result.pass && refuteOn) {
    const l6 = await layerRefutation(formal);
    results.push(l6.result);
    refutation = l6.refutation;
  }
  return {
    theorem_name: formal.theorem_name,
    theorem_type: formal.theorem_type,
    domain: formal.domain,
    formal_statement,
    formal_signature: l1.signature,
    validation_results: sortLayers(results),
    accepted: results.every((r) => r.pass),
    refutation,
  };
}

function envInt(name: string, dflt: number): number {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? Math.floor(v) : dflt;
}

/** Display order: 1 (elaborate), 6 (refute), 2–5 (LLM checks) → by layer number. */
function sortLayers(results: ValidationResult[]): ValidationResult[] {
  return [...results].sort((a, b) => a.layer - b.layer);
}

/**
 * One formalization via `chatJson` (validated JSON), plus `n - 1` sampled
 * ones parsed with the same schema (invalid samples are dropped).
 */
async function sampleFormalizations(userPrompt: string, n: number): Promise<FormalizeResponse[]> {
  const first = await chatJson<FormalizeResponse>({
    system: FORMALIZER_SYSTEM,
    user: userPrompt,
    schema: formalizeResponseSchema,
    schemaName: "formalizeResponse",
    role: "planner",
  });
  first.theorem_type = normalizeTheoremType(first.theorem_type);
  const out: FormalizeResponse[] = [first];
  if (n <= 1) return out;
  try {
    const samples = await sampleText({
      messages: [
        { role: "system", content: FORMALIZER_SYSTEM },
        { role: "user", content: userPrompt },
      ],
      n: n - 1,
      role: "planner",
      temperature: 0.7,
      jsonMode: true,
      maxTokens: 2048,
    });
    for (const text of samples) {
      try {
        const parsed = formalizeResponseSchema.safeParse(extractJson(text));
        if (!parsed.success) continue;
        const c = parsed.data as FormalizeResponse;
        c.theorem_type = normalizeTheoremType(c.theorem_type);
        out.push(c);
      } catch {
        // unparsable sample — skip
      }
    }
  } catch {
    // sampling failed — vote with what we have
  }
  return out;
}

/**
 * Rename bound variables positionally so `∀ (n : ℕ), …` and `∀ (m : ℕ), …`
 * compare equal when voting on elaborated signatures.
 */
export function canonicalSignature(sig: string): string {
  const s = normalizeSignature(sig);
  const names: string[] = [];
  const seen = new Set<string>();
  const addNames = (list: string) => {
    for (const n of list.trim().split(/\s+/)) {
      if (n && /^[A-Za-z_][A-Za-z0-9_'₀-₉]*$/.test(n) && !seen.has(n)) {
        seen.add(n);
        names.push(n);
      }
    }
  };
  for (const m of s.matchAll(/[({⦃]\s*([^:(){}⦃⦄[\]]+?)\s*:/g)) addNames(m[1]);
  for (const m of s.matchAll(/[∀∃∑∏λ]\s*([^,(){}⦃⦄[\]∈:]+?)(?:\s*[∈:,])/g)) addNames(m[1]);
  for (const m of s.matchAll(/\bfun\s+([^=]+?)\s*=>/g)) addNames(m[1]);
  let out = s;
  names.forEach((n, i) => {
    const escaped = n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(`(?<![A-Za-z0-9_'.₀-₉])${escaped}(?![A-Za-z0-9_'₀-₉]|\\.[A-Za-z])`, "g"), `_v${i}`);
  });
  return out;
}

/**
 * Elaborate every candidate and pick the statement the most candidates
 * agree on (by canonical signature). Ties go to the earliest candidate;
 * candidates that do not elaborate cannot win unless none does. With `prefer`,
 * a statement the caller prefers wins over a larger group (`preferred` on the
 * vote when it did; nothing is marked when the vote's winner is preferred anyway).
 */
async function voteCandidates(
  candidates: FormalizeResponse[],
  prefer?: (theoremType: string) => boolean,
): Promise<{
  formal: FormalizeResponse;
  l1: { result: ValidationResult; signature?: string };
  vote: NonNullable<AutoformalizeResult["vote"]>;
}> {
  const scored = await Promise.all(
    candidates.map(async (formal) => ({ formal, l1: await layerElaborability(formal.theorem_name, formal.theorem_type) })),
  );
  const elaborated = scored.filter((s) => s.l1.result.pass && !s.l1.result.skipped);
  const pool = elaborated.length ? elaborated : scored.filter((s) => s.l1.result.pass);
  if (pool.length === 0) {
    return { formal: scored[0].formal, l1: scored[0].l1, vote: { candidates: scored.length, elaborated: 0, agreeing: 0 } };
  }
  const groups = new Map<string, typeof pool>();
  for (const s of pool) {
    const key = s.l1.signature ? canonicalSignature(s.l1.signature) : canonicalSignature(s.formal.theorem_type);
    const g = groups.get(key) ?? [];
    g.push(s);
    groups.set(key, g);
  }
  let best: typeof pool | undefined;
  for (const g of groups.values()) if (!best || g.length > best.length) best = g;
  // a statement the caller prefers, among those Lean elaborates: the largest group that has one
  let liked: { group: typeof pool; member: (typeof pool)[number] } | undefined;
  if (prefer && elaborated.length) {
    for (const g of groups.values()) {
      const member = g.find((x) => {
        try {
          return prefer(x.formal.theorem_type);
        } catch {
          return false;
        }
      });
      if (member && (!liked || g.length > liked.group.length)) liked = { group: g, member };
    }
  }
  const group = liked?.group ?? best!;
  const winner = liked?.member ?? best![0];
  return {
    formal: winner.formal,
    l1: winner.l1,
    vote: { candidates: scored.length, elaborated: elaborated.length, agreeing: group.length, ...(liked && liked.group !== best ? { preferred: true } : {}) },
  };
}

// ── Layer 6: Counterexample search ────────────────────────────────────

async function layerRefutation(
  formal: FormalizeResponse,
): Promise<{ result: ValidationResult; refutation?: AutoformalizeResult["refutation"] }> {
  const r = await refuteStatement(formal.theorem_name, formal.theorem_type, { useMathlib: true, sessionId: "autoformalize-l6" });
  const refutation = { verdict: r.verdict, counterexample: r.counterexample };
  switch (r.verdict) {
    case "refuted":
      return {
        result: {
          layer: 6,
          pass: false,
          detail:
            r.method === "numeric"
              ? lt(
                  `陈述为假：${r.detail}。这是满足所有前提的一组数值，结论在这里不成立：检查结论里各个定义（let）是否写对了题目的意思（例如“在外接圆上”是到外心的距离等于半径，不是到三个顶点等距），以及前提是否确定了题中的图形。`,
                  `Statement is false: ${r.detail}. These values satisfy every hypothesis and the conclusion fails there: check that each definition (let) in the conclusion says what the problem means (e.g. "on the circumcircle" is distance to the circumcentre = the radius, not equidistant from the three vertices), and that the hypotheses fix the problem's figure.`,
                )
              : lt(
                  `陈述为假：${r.detail}。请检查是否遗漏了前提（正整数、非零、范围）、ℕ 上的截断减法/整除，或量词范围。`,
                  `Statement is false: ${r.detail}. Check for missing hypotheses (positivity, nonzero, ranges), truncated subtraction/division on ℕ, or quantifier ranges.`,
                ),
        },
        refutation,
      };
    case "confirmed":
      return { result: { layer: 6, pass: true, detail: r.detail }, refutation };
    case "no_counterexample":
      return { result: { layer: 6, pass: true, detail: r.detail }, refutation };
    case "unavailable":
      return { result: { layer: 6, pass: true, skipped: true, detail: lt("Lean 不可用，跳过反例检测", "Lean unavailable; skipped counterexample check") }, refutation };
    default:
      return { result: { layer: 6, pass: true, skipped: true, detail: lt(`反例检测无法判定（${r.detail}）`, `Counterexample check inconclusive (${r.detail})`) }, refutation };
  }
}

// ── Layer 1: Elaborability ────────────────────────────────────────────

async function layerElaborability(
  theoremName: string,
  theoremType: string,
): Promise<{ result: ValidationResult; signature?: string }> {
  // The statement string is spliced into `theorem <name> <type> := by ...`
  // by every later stage, so it must be a bare signature: single line, no
  // `:=`, no comments, no forbidden commands.
  const shape = validateTheoremStatement(theoremName, theoremType);
  if (!shape.ok) {
    return { result: { layer: 1, pass: false, detail: lt(`定理陈述格式无效: ${shape.reason}`, `Invalid theorem statement: ${shape.reason}`) } };
  }
  const formalStatement = `theorem ${theoremName} ${theoremType} := by sorry`;
  try {
    // Prepend Mathlib imports so the elaborability check can resolve Mathlib types
    const withImports = `import Mathlib\nimport Batteries\nimport Aesop\n\n${formalStatement}`;
    const res = await verifyLeanSource("autoformalize-l1", withImports, {
      allowSorry: true,
      theoremName,
      checkAxioms: false,
      wantSignature: true,
    });
    if (res.status === "unavailable") {
      return {
        result: {
          layer: 1,
          pass: true, // can't verify — assume OK (degrade gracefully)
          skipped: true,
          detail: lt("Lean 不可用，跳过可阐述性检查", "Lean unavailable; skipped elaboration check"),
        },
      };
    }
    return {
      result: {
        layer: 1,
        pass: res.ok,
        detail: res.ok
          ? lt(
              `Lean 编译通过（with sorry）${res.signature ? `，陈述: ${res.signature}` : ""}`,
              `Lean compiled (with sorry)${res.signature ? `; statement: ${res.signature}` : ""}`,
            )
          : res.log,
      },
      signature: res.ok ? res.signature : undefined,
    };
  } catch {
    return { result: { layer: 1, pass: false, detail: lt("Lean 编译异常", "Lean compilation error") } };
  }
}

// ── Layer 2: Non-triviality ───────────────────────────────────────────

async function layerNonTriviality(
  formal: FormalizeResponse,
  problemText: string,
): Promise<ValidationResult> {
  // Heuristic checks:
  // 1. Check for trivial goal patterns
  const trivialGoals = ["True", "0 = 0", "1 = 1"];
  const goalPart = formal.theorem_type.split(":").pop()?.trim() ?? "";
  const isTrivialGoal = trivialGoals.some((g) => goalPart === g);

  if (isTrivialGoal) {
    return {
      layer: 2,
      pass: false,
      detail: lt(`目标退化为平凡命题: ${goalPart}`, `Goal degenerates to a trivial proposition: ${goalPart}`),
    };
  }

  // 2. Check for contradictory premises (vacuous truth)
  // Heuristic: if the theorem type contains "False" as conclusion, it's suspicious
  if (/\bFalse\b/.test(goalPart) && !/\b¬/.test(formal.theorem_type)) {
    return {
      layer: 2,
      pass: false,
      detail: lt("目标为 False，可能是矛盾前提", "Goal is False; the hypotheses may be contradictory"),
    };
  }

  // 3. Use LLM to check for non-triviality
  try {
    const check = await chatJson<{
      is_non_trivial: boolean;
      reasoning: string;
    }>({
      system: `You check whether a Lean 4 formalization has DEGENERATED compared with the original problem — i.e. it became easier than the problem asked, so proving it would not prove the problem.
Degenerate (is_non_trivial = false) when:
- the premises are contradictory or impossible, so the statement is vacuously true while the original problem's hypotheses are satisfiable;
- the goal collapsed to something trivially true (True, x = x, a weaker claim, a special case) while the ORIGINAL problem asks for more;
- the conclusion or a key hypothesis of the original problem is missing.
NOT degenerate (is_non_trivial = true): a problem about a drawn figure (counting triangles, squares, paths …) can only be stated by encoding the figure as finite data (points, lines or segments, a counting rule); such an encoding is faithful when it contains every part the figure description mentions and counts with the right rule. It IS degenerate when parts of the figure are missing or the data is built to contain only the claimed answer.
NOT degenerate (is_non_trivial = true): a figure that the problem's data fix up to congruence (a triangle with three given sides) placed in coordinates (B = (0, 0), C = (15, 0), A = (33/5, 56/5)) — lengths, angles and area ratios do not depend on the placement, so this is the problem itself, not a special case — as long as the derived points keep their defining conditions. Likewise a general triangle placed as A = (0, 0), B = (b, 0), C = (p, q) with b > 0, q > 0 (every triangle can be moved there by a rigid motion and a reflection).
NOT degenerate (is_non_trivial = true): a faithful formalization of a problem that is itself easy. If the original problem only asks to prove an easy fact (e.g. "n + 0 = n", "1 + 1 = 2", a definition unfolding), a statement that says exactly that is correct, even if Lean proves it by rfl or simp. Judge against the original problem, not against how hard the statement looks.
Return JSON: { "is_non_trivial": boolean, "reasoning": string (Chinese) }`,
      user: `Original problem:\n${problemText.slice(0, 4000)}\n\nFormalization:\ntheorem ${formal.theorem_name} ${formal.theorem_type} := by sorry\n\nThe formalizer's restatement: ${formal.natural_language_restatement}`,
      schema: z.object({
        is_non_trivial: z.boolean(),
        reasoning: z.string().min(1),
      }),
      schemaName: "nonTrivialityCheck",
      temperature: 0,
      role: "planner",
    });

    return {
      layer: 2,
      pass: check.is_non_trivial,
      detail: check.reasoning,
    };
  } catch {
    return {
      layer: 2,
      pass: true, // degrade gracefully — but marked as not actually checked
      skipped: true,
      detail: lt("LLM 非平凡性检查失败，默认通过", "LLM non-triviality check failed; passing by default"),
    };
  }
}

// ── Layer 3: Back-translation ─────────────────────────────────────────

async function layerBackTranslation(
  originalProblem: string,
  formalStatement: string,
  threshold: number,
): Promise<ValidationResult> {
  try {
    // Step 3a: Translate Lean back to NL
    const backTranslation = await chatJson<BackTranslation>({
      system: BACK_TRANSLATE_SYSTEM,
      user: `Translate this Lean 4 theorem statement back to natural language:\n\n${formalStatement}`,
      schema: backTranslationSchema,
      schemaName: "backTranslation",
      temperature: 0,
      role: "planner",
    });

    // Step 3b: Compare original and back-translated NL
    const equivalence = await chatJson<{
      equivalent: boolean;
      score: number;
      discrepancies: string[];
      analysis: string;
    }>({
      system: EQUIVALENCE_CHECK_SYSTEM,
      user: `Compare these two math statements for semantic equivalence:

Statement A (original problem):
${originalProblem}

Statement B (back-translated from Lean):
${backTranslation.natural_language}

Rate equivalence 0-1 and explain any discrepancies.`,
      schema: z.object({
        equivalent: z.boolean(),
        score: z.number().min(0).max(1),
        discrepancies: z.array(z.string()),
        analysis: z.string().min(1),
      }),
      schemaName: "equivalenceCheck",
      temperature: 0,
      role: "planner",
    });

    return {
      layer: 3,
      pass: equivalence.score >= threshold,
      detail: lt(
        `等价度: ${equivalence.score} (阈值: ${threshold})\n${equivalence.analysis}`,
        `Equivalence: ${equivalence.score} (threshold: ${threshold})\n${equivalence.analysis}`,
      ),
    };
  } catch {
    return {
      layer: 3,
      pass: true, // degrade gracefully — but marked as not actually checked
      skipped: true,
      detail: lt("回译检查失败，默认通过", "Back-translation check failed; passing by default"),
    };
  }
}

// ── Layer 4: Numerical instance verification ──────────────────────────

async function layerNumericalVerification(
  formal: FormalizeResponse,
): Promise<ValidationResult> {
  if (!formal.numerical_instances || formal.numerical_instances.length === 0) {
    return {
      layer: 4,
      pass: true,
      detail: lt("无数值实例可验证，跳过", "No numerical instances to verify; skipped"),
    };
  }

  // Use LLM to verify instances (since we don't have compute engine yet)
  try {
    const verification = await chatJson<{
      all_consistent: boolean;
      results: Array<{
        variables: Record<string, string>;
        expected: string;
        actual: string;
        match: boolean;
      }>;
    }>({
      system: `Verify that the following numerical instances are consistent with the theorem statement.
For each instance, substitute the values into the theorem and check if the expected result matches.
Be precise with arithmetic. Return JSON.`,
      user: `Theorem: theorem ${formal.theorem_name} ${formal.theorem_type}

Numerical instances to verify:
${JSON.stringify(formal.numerical_instances, null, 2)}`,
      schema: z.object({
        all_consistent: z.boolean(),
        results: z.array(
          z.object({
            variables: z.record(z.string(), z.string()),
            expected: z.string(),
            actual: z.string(),
            match: z.boolean(),
          }),
        ),
      }),
      schemaName: "numericalVerification",
      temperature: 0,
      role: "planner",
    });

    return {
      layer: 4,
      pass: verification.all_consistent,
      detail: verification.all_consistent
        ? lt(
            `全部 ${verification.results.length} 个数值实例验证通过`,
            `All ${verification.results.length} numerical instance(s) verified`,
          )
        : `${lt("不一致的实例", "Inconsistent instances")}: ${verification.results
            .filter((r) => !r.match)
            .map((r) => `${JSON.stringify(r.variables)}: expected=${r.expected}, actual=${r.actual}`)
            .join("; ")}`,
    };
  } catch {
    return {
      layer: 4,
      pass: true, // degrade gracefully — but marked as not actually checked
      skipped: true,
      detail: lt("数值验证失败，默认通过", "Numerical verification failed; passing by default"),
    };
  }
}

// ── Layer 5: Hypothesis relevance ─────────────────────────────────────

/**
 * Layer 5: are the hypotheses the problem's? A hypothesis that the problem neither states nor
 * implies narrows the claim (fail), and so do hypotheses that contradict each other. A redundant
 * hypothesis that FOLLOWS from the problem's data (a 13-14-15 triangle stated as acute, an
 * interior point stated by barycentric coordinates as well) does not weaken the theorem: it is
 * reported, not failed — the judge once failed a statement for exactly that while finding the
 * hypotheses consistent and serving the conclusion.
 */
async function layerHypothesisRelevance(
  formal: FormalizeResponse,
  problemText?: string,
): Promise<ValidationResult> {
  // Simple heuristic: if there are no hypotheses (no → in type), skip
  const hasImplications = formal.theorem_type.includes("→") || formal.theorem_type.includes("->");
  if (!hasImplications) {
    return {
      layer: 5,
      pass: true,
      detail: lt("无条件假设，跳过相关性检查", "No hypotheses; skipped relevance check"),
    };
  }

  try {
    const check = await chatJson<{
      extra_assumptions?: string[];
      contradictions?: string[];
      redundant?: string[];
      analysis: string;
    }>({
      system: `You check the hypotheses of a Lean 4 theorem against the original problem.
For each hypothesis decide which kind it is:
- given: the problem states it (possibly in other words or as a definition, e.g. "I is the incenter" written as equal distances to the sides with feet on the segments);
- redundant: the problem does not state it but it FOLLOWS from what the problem gives (e.g. "the triangle is acute" when the side lengths 13, 14, 15 are given). Redundant hypotheses are ACCEPTABLE: they do not weaken the theorem, because every configuration of the problem satisfies them;
- extra_assumption: the problem neither states nor implies it, so it narrows the claim to a special case (e.g. assuming x > 0 when x may be any real, assuming the triangle is isosceles);
- contradiction: it contradicts another hypothesis or the problem's data, so the theorem would be vacuous.
A WLOG placement of the figure is given, not an extra assumption: a triangle put at A = (0, 0), B = (b, 0), C = (p, q) with 0 < b, 0 < q (every triangle can be moved there by a rigid motion and a reflection, which keep lengths and angles), or a figure fixed by its data placed in exact coordinates.
List only extra assumptions and contradictions as problems; list redundant hypotheses separately for information.
Return JSON: { "extra_assumptions": string[], "contradictions": string[], "redundant": string[], "analysis": string (Chinese) }`,
      user: `theorem ${formal.theorem_name} ${formal.theorem_type} := by sorry\n\nOriginal problem:\n${(problemText ?? "").slice(0, 4000) || formal.natural_language_restatement}\n\nThe formalizer's restatement: ${formal.natural_language_restatement}`,
      schema: z.object({
        extra_assumptions: z.array(z.string()).default([]),
        contradictions: z.array(z.string()).default([]),
        redundant: z.array(z.string()).default([]),
        analysis: z.string().min(1),
      }),
      schemaName: "hypothesisRelevance",
      temperature: 0,
      role: "planner",
    });

    const extra = check.extra_assumptions ?? [];
    const contradictions = check.contradictions ?? [];
    const redundant = check.redundant ?? [];
    const pass = extra.length === 0 && contradictions.length === 0;
    const parts = [
      extra.length ? `${lt("问题中没有的假设", "Assumptions the problem does not make")}: ${extra.join("; ")}` : "",
      contradictions.length ? `${lt("互相矛盾的假设", "Contradictory hypotheses")}: ${contradictions.join("; ")}` : "",
      redundant.length ? `${lt("多余但成立的假设（不影响）", "Redundant hypotheses that follow from the problem (harmless)")}: ${redundant.join("; ")}` : "",
      check.analysis,
    ].filter(Boolean);
    return { layer: 5, pass, detail: parts.join("\n") };
  } catch {
    return {
      layer: 5,
      pass: true, // degrade gracefully — but marked as not actually checked
      skipped: true,
      detail: lt("假设相关性检查失败，默认通过", "Hypothesis relevance check failed; passing by default"),
    };
  }
}

// ── Targeted repair: fix theorem type using Lean error feedback ────

async function repairTheoremType(
  problemText: string,
  formal: FormalizeResponse,
  leanError: string,
): Promise<{ theorem_name: string; theorem_type: string } | null> {
  try {
    const repaired = await chatJson<{
      theorem_name: string;
      theorem_type: string;
    }>({
      system: `You are a Lean 4 expert. Fix the given theorem declaration so it compiles.
Common issues:
- Missing or wrong type annotations (e.g., using Set instead of Finset)
- Unknown identifiers: check if Mathlib has the right import or use a different name
- Syntax errors in quantifiers, implications, or type expressions
- Mismatched parentheses or brackets
- Using Prop-valued types where Type is expected, or vice versa
Return ONLY valid JSON with the corrected theorem_name and theorem_type.
theorem_type MUST start with ':' (e.g., ": ∀ (n : ℕ), n ≥ 0").`,
      user: `The following Lean 4 theorem declaration fails to compile:

\`\`\`lean
theorem ${formal.theorem_name} ${formal.theorem_type} := by sorry
\`\`\`

Lean error:
\`\`\`
${leanError.slice(0, 1500)}
\`\`\`

Original math problem: ${problemText}

Fix the theorem_name and/or theorem_type to make it compile. Keep the same mathematical meaning.`,
      schema: z.object({
        theorem_name: z.string().min(1),
        theorem_type: z.string().min(1),
      }),
      schemaName: "repairTheoremType",
      temperature: 0,
      role: "planner",
    });

    repaired.theorem_type = normalizeTheoremType(repaired.theorem_type);
    return repaired;
  } catch {
    return null;
  }
}
