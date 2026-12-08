/**
 * "Ten cards 0 – 9 are arranged into k numbers, none starting with 0; what is the smallest total?"
 * (a session: four numbers, 450 — the model's agent loop proved that 450 is reached and left
 * "no arrangement gives less" open through nine drafts and forty minutes). The arrangements are far
 * too many to decide, and a case split over the lengths of the numbers is 84 cases of ten digits
 * each. The program writes a proof with no case split, from a certificate it carries per k:
 *
 *   numbers g(0) … g(9), P(0) … P(8), α, β with
 *     d · 10 ^ m ≥ g(d) + P(m)                         for every digit d and place m,
 *     d · 10 ^ m + P(0) + … + P(m − 1) ≥ g(d) + α m + β   for every first digit d ≥ 1 of a number with m more digits,
 *     g(0) + … + g(9) + α (10 − k) + k β = the minimum.
 *   So a number with digits d, t₁ … t_m is at least g(d) + Σ g(tⱼ) + α m + β (the first inequality by
 *   induction along the digits, the second for the first digit), and adding the k numbers up, the
 *   g's are those of all ten cards and the m's add up to 10 − k.
 *
 * The certificate is the dual of the assignment problem "which card at which place" (found once by
 * linear programming, kept here as whole numbers); checkCertificate proves the three lines again by
 * plain arithmetic, so a table entry cannot be wrong without a test failing — and Lean checks every
 * case of them in the proof anyway (`interval_cases`). The half "the minimum is reached" is the
 * arrangement itself, decided.
 *
 * Read: `IsLeast {S : ℕ | ∃ ℓ : Fin k → List ℕ, List.Perm (List.flatten (List.ofFn ℓ)) (List.range 10) ∧
 * (∀ i, ∃ d t, ℓ i = d :: t ∧ d ≠ 0) ∧ S = ∑ i, Nat.ofDigits 10 (ℓ i).reverse} M` — any names, the
 * three conditions in any order, the permutation written `A.Perm B` or `List.Perm A B`, the first digit
 * `d ≠ 0` or `0 < d`, the sum on either side; k from 2 to 8. No script for a value that is not the
 * minimum. Not read: cards other than 0 – 9, the largest total, a product or a difference instead of
 * the sum, numbers written as functions on Fin or as Finsets. Pure: a statement in, a script out.
 */
import { splitTop, unwrap } from "./tower-residues";

export interface DigitCardsShape {
  k: number;
  value: number;
  names: { S: string; l: string };
  /** The three conditions in the statement's order. */
  order: ("perm" | "heads" | "sum")[];
}

export interface CardsCertificate {
  opt: number;
  /** An arrangement that reaches the minimum, each number as its digits. */
  numbers: number[][];
  g: number[];
  p: number[];
  alpha: number;
  beta: number;
}

/** The minimum, an arrangement reaching it and the lower bound's certificate, per number of numbers. */
export const CARDS: Record<number, CardsCertificate> = {
  2: { opt: 34047, numbers: [[1, 0, 4, 6, 8], [2, 3, 5, 7, 9]], g: [0, -8000, 2000, 3000, 3100, 3200, 3210, 3220, 3221, 3222], p: [-3213, -3150, -2700, 0, 0, 0, 0, 0, 0], alpha: 18000, beta: -63063 },
  3: { opt: 1674, numbers: [[1, 0, 4, 7], [2, 5, 8], [3, 6, 9]], g: [0, -170, -70, 30, 40, 50, 60, 61, 62, 63], p: [-54, 0, 0, 0, 0, 0, 0, 0, 0], alpha: 900, beta: -1584 },
  4: { opt: 450, numbers: [[1, 0, 6], [2, 3, 7], [4, 8], [5, 9]], g: [0, -80, 20, 30, 40, 50, 51, 52, 53, 54], p: [-45, 0, 0, 0, 0, 0, 0, 0, 0], alpha: 180, beta: -225 },
  5: { opt: 180, numbers: [[1, 0], [2, 6], [3, 7], [4, 8], [5, 9]], g: [0, -35, -25, -15, -5, 5, 6, 7, 8, 9], p: [0, 0, 0, 0, 0, 0, 0, 0, 0], alpha: 45, beta: 0 },
  6: { opt: 135, numbers: [[1, 0], [2, 5], [3, 6], [4, 7], [8], [9]], g: [0, -26, -16, -6, 4, 5, 6, 7, 8, 9], p: [0, 0, 0, 0, 0, 0, 0, 0, 0], alpha: 36, beta: 0 },
  7: { opt: 99, numbers: [[1, 0], [2, 4], [3, 5], [6], [7], [8], [9]], g: [0, -17, -7, 3, 4, 5, 6, 7, 8, 9], p: [0, 0, 0, 0, 0, 0, 0, 0, 0], alpha: 27, beta: 0 },
  8: { opt: 72, numbers: [[1, 0], [2, 3], [4], [5], [6], [7], [8], [9]], g: [0, -8, 2, 3, 4, 5, 6, 7, 8, 9], p: [0, 0, 0, 0, 0, 0, 0, 0, 0], alpha: 18, beta: 0 },
};

/** The three lines of the certificate, by plain arithmetic; undefined = sound, else the line that fails. */
export function checkCertificate(k: number, c: CardsCertificate): string | undefined {
  const cards = c.numbers.flat().sort((a, b) => a - b);
  if (c.numbers.length !== k || cards.join() !== "0,1,2,3,4,5,6,7,8,9" || c.numbers.some((n) => n[0] === 0)) return "the arrangement does not use the ten cards in k numbers without a leading 0";
  if (c.numbers.reduce((s, n) => s + Number(n.join("")), 0) !== c.opt) return "the arrangement does not add up to the minimum";
  for (let m = 0; m <= 8; m++) for (let d = 0; d <= 9; d++) if (d * 10 ** m < c.g[d] + c.p[m]) return `place ${m}, digit ${d}`;
  for (let m = 0; m <= 9; m++) {
    const before = c.p.slice(0, m).reduce((s, x) => s + x, 0);
    for (let d = 1; d <= 9; d++) if (d * 10 ** m + before < c.g[d] + c.alpha * m + c.beta) return `first digit ${d} before ${m} more`;
  }
  if (c.g.reduce((s, x) => s + x, 0) + c.alpha * (10 - k) + k * c.beta !== c.opt) return "the bound does not add up to the minimum";
  return undefined;
}

const ID = String.raw`[A-Za-z_ℓ][\w']*`;

export function digitCardsShape(theoremType: string): DigitCardsShape | undefined {
  const t = theoremType.replace(/\s+/g, " ").trim().replace(/^: ?/, "");
  const m = t.match(new RegExp(String.raw`^IsLeast \{ ?(${ID}) : ℕ \| ∃ (${ID}) : Fin (\d+) → List ℕ, (.+)\} (\d+)$`));
  if (!m) return undefined;
  const [, S, l, kText, body, value] = m;
  const k = Number(kText);
  if (!(k >= 2 && k <= 8)) return undefined;
  const parts = splitTop(body.trim(), "∧").map((p) => unwrap(p.trim()));
  if (parts.length !== 3) return undefined;
  const flat = String.raw`(?:List\.flatten \(List\.ofFn ${l}\)|\(List\.ofFn ${l}\)\.flatten)`;
  const perm = new RegExp(String.raw`^(?:List\.Perm \(?${flat}\)? \(List\.range 10\)|\(?${flat}\)?\.Perm \(List\.range 10\))$`);
  const heads = new RegExp(String.raw`^∀ (${ID})(?: : Fin ${k})?, ∃ (${ID})(?: : ℕ)?,? (?:∃ )?(${ID})(?: : List ℕ)?, ${l} \1 = \2 :: \3 ∧ (?:\2 ≠ 0|0 < \2|\2 > 0)$`);
  const term = String.raw`∑ (${ID})(?: : Fin ${k})?, Nat\.ofDigits 10 \(${l} \1\)\.reverse`;
  // two patterns: the term has a back-reference of its own
  const sums = [new RegExp(String.raw`^${S} = ${term}$`), new RegExp(String.raw`^${term} = ${S}$`)];
  const order = parts.map((p) => (perm.test(p) ? "perm" : heads.test(p) ? "heads" : sums.some((r) => r.test(p)) ? "sum" : undefined));
  if (order.some((o) => !o) || new Set(order).size !== 3) return undefined;
  return { k, value: Number(value), names: { S, l }, order: order as DigitCardsShape["order"] };
}

/** The lower bound's two lemmas. «G», «P» = the certificate's lists, «A», «B» = α, β. */
const LEMMAS = String.raw`obtain ⟨g, hg⟩ : ∃ g : ℕ → ℤ, g = fun d => («G» : List ℤ).getD d 0 := ⟨_, rfl⟩
obtain ⟨P, hP⟩ : ∃ P : ℕ → ℤ, P = fun m => («P» : List ℤ).getD m 0 := ⟨_, rfl⟩
-- a digit that is not the first: d * 10 ^ m ≥ g d + P m
have tail : ∀ t : List ℕ, t.length ≤ 9 → (∀ x ∈ t, x < 10) →
    (t.map g).sum + ((List.range t.length).map P).sum ≤ ((Nat.ofDigits 10 t.reverse : ℕ) : ℤ) := by
  intro t
  induction t with
  | nil => intro _ _; simp [Nat.ofDigits]
  | cons x t ih =>
    intro hl hx
    have hx10 : x < 10 := hx x (by simp)
    have hl' : t.length ≤ 8 := by simp at hl; omega
    have ih' := ih (by omega) (fun y hy => hx y (by simp [hy]))
    obtain ⟨m, hm⟩ : ∃ m, t.length = m := ⟨_, rfl⟩
    have key : g x + P m ≤ (10:ℤ) ^ m * (x:ℤ) := by
      rw [hm] at hl'
      subst hg hP
      interval_cases m <;> interval_cases x <;> simp
    have e : Nat.ofDigits 10 (x :: t).reverse = Nat.ofDigits 10 t.reverse + 10 ^ m * x := by
      rw [List.reverse_cons, Nat.ofDigits_append, Nat.ofDigits_singleton, List.length_reverse, hm]
    simp only [List.map_cons, List.sum_cons, List.length_cons, List.range_succ, List.map_append, List.sum_append, List.map_nil, List.sum_nil, add_zero]
    rw [hm] at ih' ⊢
    rw [e]
    push_cast
    push_cast at ih'
    linarith
-- a whole number: its first digit is not 0
have head : ∀ (d : ℕ) (t : List ℕ), d ≠ 0 → d < 10 → t.length ≤ 9 → (∀ x ∈ t, x < 10) →
    g d + (t.map g).sum + («A» * (t.length : ℤ) + («B»)) ≤ ((Nat.ofDigits 10 (d :: t).reverse : ℕ) : ℤ) := by
  intro d t hd hd10 hl hx
  have ht := tail t hl hx
  obtain ⟨m, hm⟩ : ∃ m, t.length = m := ⟨_, rfl⟩
  rw [hm] at ht hl
  have hd1 : 1 ≤ d := Nat.pos_of_ne_zero hd
  have key : g d + («A» * (m:ℤ) + («B»)) ≤ ((List.range m).map P).sum + (10:ℤ) ^ m * (d:ℤ) := by
    subst hg hP
    interval_cases m <;> interval_cases d <;> simp [List.range_succ]
  have e : Nat.ofDigits 10 (d :: t).reverse = Nat.ofDigits 10 t.reverse + 10 ^ m * d := by
    rw [List.reverse_cons, Nat.ofDigits_append, Nat.ofDigits_singleton, List.length_reverse, hm]
  rw [e, hm]
  push_cast
  push_cast at ht
  linarith`;

const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight"];

/** One declaration: ninety decided cases twice over. */
export const DIGIT_CARDS_HEARTBEATS = 4_000_000;

export function digitCardsScripts(theoremType: string): string[] {
  const s = digitCardsShape(theoremType);
  if (!s) return [];
  const c = CARDS[s.k];
  if (!c || s.value !== c.opt || checkCertificate(s.k, c)) return [];
  const idx = Array.from({ length: s.k }, (_, i) => i);
  const list = (xs: number[]) => `[${xs.join(", ")}]`;
  const int = (n: number) => (n < 0 ? `(${n})` : String(n));
  // the minimum is reached: the arrangement, each condition where the statement has it
  const witness: Record<DigitCardsShape["order"][number], string[]> = {
    perm: ["· decide"],
    heads: ["· intro i", "  fin_cases i", ...c.numbers.map((n) => `  · exact ⟨${n[0]}, ${list(n.slice(1))}, rfl, by decide⟩`)],
    sum: ["· first | (simp [Fin.sum_univ_succ, Nat.ofDigits]; done) | (simp [Fin.sum_univ_succ]; norm_num [Nat.ofDigits]) | decide"],
  };
  const reached = [`· refine ⟨![${c.numbers.map(list).join(", ")}], ?_, ?_, ?_⟩`, ...s.order.flatMap((o) => witness[o].map((x) => `  ${x}`))];
  // no arrangement gives less
  const pattern = s.order.map((o) => (o === "perm" ? "hperm" : o === "heads" ? "hne" : "rfl")).join(", ");
  const chain = (f: (i: number) => string) => idx.reduceRight((acc, i) => `${f(i)} ++ (${acc})`, "[]").replace(/ \+\+ \(\[\]\)/, " ++ []");
  const lemmas = LEMMAS.replace("«G»", list(c.g)).replace("«P»", list(c.p)).replace(/«A»/g, int(c.alpha)).replace(/«B»/g, String(c.beta));
  const hs = idx.map((i) => `h${i}`).join(", ");
  const value = (i: number) => `Nat.ofDigits 10 (d${i} :: t${i}).reverse`;
  const bound = [
    `rintro S ⟨ℓ, ${pattern}⟩`,
    lemmas,
    ...idx.map((i) => `obtain ⟨d${i}, t${i}, h${i}, hd${i}⟩ := hne ${i}`),
    `have hflat : List.flatten (List.ofFn ℓ) = ${chain((i) => `ℓ ${i}`)} := by`,
    "  simp [List.ofFn_succ]",
    `rw [hflat, ${hs}] at hperm`,
    "have hlen := hperm.length_eq",
    `have hmem : ∀ x ∈ (${chain((i) => `d${i} :: t${i}`)}), x < 10 := fun x hx => List.mem_range.1 (hperm.subset hx)`,
    "have hsum := (hperm.map g).sum_eq",
    `have hG : ((List.range 10).map g).sum = ${int(c.g.reduce((a, b) => a + b, 0))} := by subst hg; decide`,
    "rw [hG] at hsum",
    "simp only [List.map_append, List.sum_append, List.map_cons, List.sum_cons, List.map_nil, List.sum_nil, List.length_append, List.length_cons, List.length_nil, List.length_range] at hsum hlen",
    ...idx.map((i) => `have b${i} := head d${i} t${i} (by omega) (hmem d${i} (by simp)) (by omega) (fun x hx => hmem x (by simp [hx]))`),
    `rw [Fin.sum_univ_${WORDS[s.k]}, ${hs}]`,
    `have hL : ${idx.map((i) => `(t${i}.length : ℤ)`).join(" + ")} = ${10 - s.k} := by omega`,
    `have hfin : (${c.opt}:ℤ) ≤ ((${idx.map(value).join(" + ")} : ℕ) : ℤ) := by`,
    "  push_cast",
    `  push_cast at ${idx.map((i) => `b${i}`).join(" ")}`,
    "  linarith",
    "exact_mod_cast hfin",
  ];
  const indent = (text: string) => text.split("\n").map((x) => `  ${x}`).join("\n");
  return [["constructor", ...reached, `· ${indent(bound.join("\n")).trimStart()}`].join("\n")];
}
