/**
 * Before the paid model is offered a proof: is the problem a known deep theorem? (The owner,
 * 2026-12-05, after a session spent 40 minutes of deepseek/deepseek-v4-pro on x² + 7 = 2ⁿ — the
 * Ramanujan–Nagell equation, proved in 1948 with the arithmetic of ℚ(√−7); the model proved the easy
 * half and searched the lemma index for the theorem's name three times.) One short, low-effort call
 * of the general model; its answer is shown next to the button as a warning — the user still
 * decides. Any failure, doubt or timeout means no warning. The first version only knew number theory: a sharp
 * Wirtinger-type constant (least C with ∫f² ≤ C∫f'², f(0) = 0: 4/π²) got no warning and 40 more minutes.
 *
 * A second kind needs no model to see (the owner, 2026-12-09, after 40 minutes and 11 drafts on a picture
 * question — four cards with holes, two laid over each other after a turn, which shape cannot appear):
 * a statement that writes figures as sets of points of the plane and compares the sets (`Set (ℝ × ℝ)`,
 * regions as set-builders, turned by an angle, their intersection equal to another region). Proving one
 * means arguing about the regions' boundaries for every angle and size; the program's geometry route
 * works on points with polynomial conditions and does not take such a statement, and the model's furthest
 * draft there proved one preparatory fact. regionStatement reads it off the statement itself.
 *
 * A third kind, likewise read off the statement (the owner, 2026-12-11: the permutations with
 * σ(i) − i ∉ {0, 1}, their share of all n! tends to e⁻² — elementary, so the model's judgement above
 * says nothing, yet the proof needs a counting formula for every n (inclusion–exclusion over a board
 * Mathlib has no lemma for) and then a limit taken term by term; the program's decomposition named
 * exactly those four pieces and proved none): countLimitStatement — the limit of a sequence that is
 * defined by counting.
 */
import { z } from "zod";
import { chatJson } from "../llm/client";

export interface KnownTheorem {
  /** The result's usual name ("Ramanujan–Nagell theorem"). */
  name: string;
  /** One sentence: what its proof needs. */
  reason: string;
  /** "regions" = the statement compares figures as point sets (decided by the program; name and reason are then empty and the page has the words). Absent = a known deep theorem, by the model. */
  kind?: "regions" | "count_limit";
}

/**
 * Is the statement the limit of a sequence defined by counting? `Filter.Tendsto` along `atTop` of a
 * function whose body counts something (`.card`, `Finset.card`, `Fintype.card`, `Nat.card`,
 * `Set.ncard`). A limit of a closed formula (`(1 + 1 / n) ^ n`, a sum of explicit terms) is not this.
 */
export function countLimitStatement(statement: string): boolean {
  const t = statement.replace(/\s+/g, " ");
  const m = t.match(/Filter\.Tendsto \((.*)\) \(?Filter\.atTop\)?/) ?? t.match(/Tendsto \((.*)\) \(?atTop\)?/);
  if (!m) return false;
  return /\.card\b|\bFinset\.card\b|\bFintype\.card\b|\bNat\.card\b|\bSet\.ncard\b|\.ncard\b/.test(m[1]);
}

/**
 * Does the statement compare figures as sets of points of the plane? The type `Set (ℝ × ℝ)`, at least
 * one region written as a set of points (`{p | …}` / `{p : ℝ × ℝ | …}`), and the regions compared or
 * combined as sets: an equation or inclusion between sets, or membership of a moved point (`rot α p ∈ …`).
 * A statement about named points with distances and angles (what lib/lean/geometry proves) has none of it.
 */
export function regionStatement(statement: string): boolean {
  const t = statement.replace(/\s+/g, " ");
  if (!/Set \(ℝ × ℝ\)/.test(t)) return false;
  if (!/\{ ?[A-Za-z_][\w']*(?: : ℝ × ℝ)? \|/.test(t)) return false;
  return /\} ?(?:=|⊆|∩|∪) ?[A-Za-z{(]|[A-Za-z)] ?(?:⊆|∩|∪) ?[A-Za-z{(]|= ?\{ ?[A-Za-z_][\w']*(?: : ℝ × ℝ)? \||\) ∈ [A-Za-z]/.test(t);
}

const schema = z.object({
  known_deep_theorem: z.boolean(),
  name: z.string().default(""),
  reason: z.string().default(""),
  confidence: z.number().min(0).max(1).default(0),
});

export const KNOWN_THEOREM_SYSTEM = `You judge one thing about a mathematics problem: would a complete proof of the WHOLE problem (not a step of it) need theory well beyond olympiad methods — so that writing it in Lean 4 means formalizing a theorem, not solving an exercise?

Answer true when the problem is equivalent to, or a direct instance of, a result of that kind. Two families:
1. Number theory and combinatorics: results whose known proofs need unique factorization in a number field, class field theory, Baker's linear forms in logarithms, elliptic curves or modular forms — Mihăilescu's theorem (Catalan), Fermat's Last Theorem for an exponent, the Ramanujan–Nagell equation x² + 7 = 2ⁿ, Ljunggren / Lebesgue–Nagell type equations, Zsigmondy's theorem in full, the four-colour theorem, an open conjecture.
2. Analysis: the SHARP constant or extremal function of a classical functional inequality over a whole function space — Wirtinger / Poincaré / Friedrichs inequalities (for example "the least C with ∫ f² ≤ C ∫ f'² for all f in C¹[0,1] with f(0) = 0" is 4/π²), Hardy, Hilbert, Sobolev, Carleman, Opial, isoperimetric inequalities; eigenvalue problems of differential operators; statements whose proof needs Fourier series, the calculus of variations, spectral theory or measure-theoretic limit arguments. A problem that quantifies over ALL functions of a class and asks for a best constant is of this kind even when no name comes to mind — then name it by what it is ("sharp Poincaré-type inequality").

Answer false for an ordinary competition problem, including hard ones: competition problems are designed to have elementary solutions (factoring, congruences, descent, AM–GM, Cauchy–Schwarz on finitely many numbers, a clever substitution, a single integral computed directly). A problem that merely resembles a famous one but has an elementary solution is false. When in doubt, answer false.

Reply with JSON: {"known_deep_theorem": boolean, "name": "the result's usual name or a short description of the kind, or empty", "reason": "one sentence: what the known proofs need, or empty", "confidence": number between 0 and 1}.`;

/** LEAN_HARD_CHECK=off skips the check. */
export function hardCheckEnabled(): boolean {
  return !/^(off|false|0)$/i.test(process.env.LEAN_HARD_CHECK ?? "");
}

export async function knownHardTheorem(args: { problemText?: string; statement: string }): Promise<KnownTheorem | undefined> {
  if (!hardCheckEnabled()) return undefined;
  if (regionStatement(args.statement)) return { name: "", reason: "", kind: "regions" };
  if (countLimitStatement(args.statement)) return { name: "", reason: "", kind: "count_limit" };
  try {
    const r = await chatJson({
      system: KNOWN_THEOREM_SYSTEM,
      user: `${args.problemText?.trim() ? `Problem:\n${args.problemText.trim().slice(0, 2500)}\n\n` : ""}Its formal statement (Lean 4):\n${args.statement.slice(0, 2500)}`,
      schema,
      schemaName: "knownTheorem",
      temperature: 0,
      reasoningEffort: "low",
      timeoutMs: 45_000,
    });
    const name = r.name.trim();
    if (!r.known_deep_theorem || r.confidence < 0.75 || !name) return undefined;
    return { name: name.slice(0, 120), reason: r.reason.trim().slice(0, 300) };
  } catch {
    return undefined;
  }
}
