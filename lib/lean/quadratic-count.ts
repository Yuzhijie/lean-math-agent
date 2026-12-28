/**
 * The pairs (a, b) below a prime P with a quadratic in a and b in a given residue class modulo P
 * (2026-12-28: a² + ab + b² ≡ 1 modulo 2027 has 2028 solutions. Four million pairs: the kernel
 * needs about 50 µs and 12 kB for each, so they cannot be tried one by one).
 *
 * The statement:
 *
 *   : ((Finset.range 2027 ×ˢ Finset.range 2027).filter (fun q : ℕ × ℕ =>
 *        (q.1 ^ 2 + q.1 * q.2 + q.2 ^ 2) % 2027 = 1 % 2027)).card = 2028
 *
 * For each a the condition is a quadratic equation in b over the field ZMod P,
 * C b² + (B a + E) b + (A a² + D a + F − R) = 0, and the program hands Lean what settles it:
 *
 *   - two roots b₁, b₂ (maybe equal) with C (b₁ + b₂) ≡ −(B a + E) and C b₁ b₂ ≡ A a² + D a + F − R:
 *     then C (b − b₁)(b − b₂) is the quadratic, and a field has no zero divisors — 1 or 2 solutions;
 *   - or a number s ≢ 0 with discriminant ≡ G s², G a fixed non-square modulo P: a root b would make
 *     (2 C b + B a + E)² = G s², so G a square — no solution.
 *
 * The two tables (one entry per a) are two big numbers, entry a being T / (P + 1) ^ a % (P + 1); the
 * kernel checks the P lines and adds up the counts (`decide +kernel`, a fraction of a second), and
 * that G is not a square by squaring every x below P — each in pieces of 500, since the kernel
 * refuses a range of 2999 in one go ("deep recursion"). The two facts above are proved once, for any a.
 * No script when the stated number is not the count.
 */
import { evalNatExpr } from "./nat-expr";

/** The largest prime taken: the tables have P entries of about log2 P bits, and the program finds the roots by trying. */
export const QUADRATIC_COUNT_MAX_PRIME = 5000;
export const QUADRATIC_COUNT_HEARTBEATS = 400_000;
/** The kernel walks a range one step deeper per element and gives up ("deep recursion") between 2027 and 2999: the ranges are checked in pieces of this length. */
const PIECE = 500;

const ID = "[A-Za-z_][A-Za-z0-9_']*";

export interface QuadraticCountShape {
  /** The prime modulus (also the bound of both ranges). */
  p: number;
  /** The filter's variable. */
  variable: string;
  /** The quadratic as the statement writes it, with the variable's `.1` and `.2`. */
  exprText: string;
  /** The whole condition as the statement writes it. */
  predText: string;
  /** A a² + B a b + C b² + D a + E b + F, each coefficient below P. */
  coef: { A: number; B: number; C: number; D: number; E: number; F: number };
  /** The residue asked for, below P. */
  r: number;
  valueText: string;
  value: bigint;
}

function isPrime(n: number): boolean {
  if (n < 2) return false;
  for (let d = 2; d * d <= n; d++) if (n % d === 0) return false;
  return true;
}

function stripParens(text: string): string {
  let t = text.trim();
  for (;;) {
    if (!t.startsWith("(") || !t.endsWith(")")) return t;
    let depth = 0;
    for (let i = 0; i < t.length - 1; i++) {
      if (t[i] === "(") depth++;
      else if (t[i] === ")" && --depth === 0) return t;
    }
    t = t.slice(1, -1).trim();
  }
}

/** The condition with the pair's two parts replaced by two texts. */
function withParts(text: string, variable: string, first: string, second: string): string {
  return text.replace(new RegExp(`(?<![A-Za-z0-9_'.])${variable}\\.([12])(?![0-9])`, "g"), (_, k) => (k === "1" ? first : second));
}

export function quadraticCountShape(theoremType: string): QuadraticCountShape | undefined {
  const t = theoremType.trim().replace(/^:\s*/, "");
  const RANGE = String.raw`\(?\s*Finset\.range\s+(\d+)\s*\)?`;
  const FUN = String.raw`\(\s*fun\s+(${ID})\s*(?::\s*ℕ\s*×\s*ℕ\s*)?=>\s*(.+)\)`;
  const post = new RegExp(String.raw`^\(\s*\(\s*${RANGE}\s*×ˢ\s*${RANGE}\s*\)\s*\.filter\s*${FUN}\s*\)\s*\.card\s*=\s*(.+)$`).exec(t);
  const pre = new RegExp(String.raw`^\(\s*Finset\.filter\s*${FUN}\s*\(\s*${RANGE}\s*×ˢ\s*${RANGE}\s*\)\s*\)\s*\.card\s*=\s*(.+)$`).exec(t);
  let n1: string, n2: string, variable: string, body: string, valueText: string;
  if (post) [, n1, n2, variable, body, valueText] = post;
  else if (pre) [, variable, body, n1, n2, valueText] = pre;
  else return undefined;
  if (n1 !== n2) return undefined;
  const p = Number(n1);
  if (!(p >= 3 && p <= QUADRATIC_COUNT_MAX_PRIME) || !isPrime(p)) return undefined;
  const value = evalNatExpr(valueText);
  if (value === undefined) return undefined;

  // EXPR % P = r   or   EXPR % P = r % P
  const predText = body.trim();
  const eq = new RegExp(String.raw`^(.+)%\s*${p}\s*=\s*(\d+)(?:\s*%\s*${p})?$`).exec(predText);
  if (!eq) return undefined;
  const exprText = stripParens(eq[1]);
  const r = Number(eq[2]);
  if (!(r < p)) return undefined;
  // only + * ^, numbers and the two parts: a polynomial with natural coefficients
  const bare = withParts(exprText, variable, "", "");
  if (!/^[\d\s+*^()]*$/.test(bare) || bare === exprText) return undefined;
  const at = (a: number, b: number) => evalNatExpr(withParts(exprText, variable, `(${a})`, `(${b})`));
  const v = (a: number, b: number) => {
    const x = at(a, b);
    return x === undefined ? NaN : Number(x);
  };
  const F = v(0, 0);
  const A = (v(2, 0) - 2 * v(1, 0) + F) / 2;
  const D = v(1, 0) - F - A;
  const C = (v(0, 2) - 2 * v(0, 1) + F) / 2;
  const E = v(0, 1) - F - C;
  const B = v(1, 1) - A - C - D - E - F;
  const coef = { A, B, C, D, E, F };
  if (Object.values(coef).some((c) => !Number.isInteger(c) || c < 0 || c >= p)) return undefined;
  // it is that quadratic and nothing of a higher degree
  for (const [a, b] of [[3, 5], [7, 2], [11, 13], [4, 9], [6, 1], [10, 17]]) {
    const x = at(a, b);
    if (x === undefined || x !== BigInt(A * a * a + B * a * b + C * b * b + D * a + E * b + F)) return undefined;
  }
  // a quadratic in b for every a
  if (C === 0) return undefined;
  return { p, variable, exprText, predText, coef, r, valueText: valueText.trim(), value };
}

export interface QuadraticCountTables {
  /** The least non-square modulo P. */
  g: number;
  /** For each a: a root, or the s with discriminant ≡ g s². */
  w1: number[];
  /** For each a: the other root, or P when there is none. */
  w2: number[];
  count: number;
}

export function quadraticCountTables(s: Pick<QuadraticCountShape, "p" | "coef" | "r">): QuadraticCountTables {
  const { p, r } = s;
  const { A, B, C, D, E, F } = s.coef;
  const m = (x: number) => ((x % p) + p) % p;
  const mul = (x: number, y: number) => Number((BigInt(x) * BigInt(y)) % BigInt(p));
  const pow = (x: number, e: number) => {
    let acc = 1;
    for (let b = m(x); e > 0; e = Math.floor(e / 2), b = mul(b, b)) if (e % 2) acc = mul(acc, b);
    return acc;
  };
  const inv = (x: number) => pow(x, p - 2);
  const root = new Array<number>(p).fill(-1);
  for (let x = 0; x < p; x++) if (root[mul(x, x)] < 0) root[mul(x, x)] = x;
  let g = 2;
  while (root[g] >= 0) g++;
  const half = inv(2 * C);
  const ginv = inv(g);
  const w1: number[] = [];
  const w2: number[] = [];
  let count = 0;
  for (let a = 0; a < p; a++) {
    const beta = m(mul(B, a) + E);
    const gamma = m(mul(A, mul(a, a)) + mul(D, a) + F - r);
    const disc = m(mul(beta, beta) - mul(4 * C, gamma));
    if (root[disc] >= 0) {
      const b1 = mul(m(-beta + root[disc]), half);
      const b2 = mul(m(-beta - root[disc]), half);
      w1.push(b1);
      w2.push(b2);
      count += b1 === b2 ? 1 : 2;
    } else {
      w1.push(root[mul(disc, ginv)]);
      w2.push(p);
    }
  }
  return { g, w1, w2, count };
}

/** One number for a table: entry a is T / q ^ a % q. */
function pack(entries: number[], q: number): string {
  let t = BigInt(0);
  for (let a = entries.length - 1; a >= 0; a--) t = t * BigInt(q) + BigInt(entries[a]);
  return `0x${t.toString(16)}`;
}

export function quadraticCountScripts(theoremType: string): string[] {
  const s = quadraticCountShape(theoremType);
  if (!s) return [];
  const { g, w1, w2, count } = quadraticCountTables(s);
  if (BigInt(count) !== s.value) return [];
  const P = s.p;
  const Q = P + 1;
  const { A, B, C, D, E, F } = s.coef;
  const R = s.r;
  const Z = `ZMod ${P}`;
  const pred = (a: string, b: string) => withParts(s.predText, s.variable, a, b);
  const expr = (a: string, b: string) => withParts(s.exprText, s.variable, a, b);
  const W1 = (a: string) => `T1 / ${Q} ^ ${a} % ${Q}`;
  const W2 = (a: string) => `T2 / ${Q} ^ ${a} % ${Q}`;
  // the checks, in ℕ modulo P and without subtraction
  const v1 = (a: string, b1: string, b2: string) => `(${C} * (${b1} + ${b2}) + (${B} * ${a} + ${E})) % ${P} = 0 % ${P}`;
  const v2 = (a: string, b1: string, b2: string) => `(${C} * (${b1} * ${b2}) + ${R}) % ${P} = (${A} * (${a} * ${a}) + ${D} * ${a} + ${F}) % ${P}`;
  const dq = (a: string, x: string) => `((${B} * ${a} + ${E}) ^ 2 + 4 * ${C} * ${R}) % ${P} = (4 * ${C} * (${A} * (${a} * ${a}) + ${D} * ${a} + ${F}) + ${g} * (${x} * ${x})) % ${P}`;
  const cnt = (a: string) => `(if ${W2(a)} = ${P} then 0 else if ${W1(a)} = ${W2(a)} then 1 else 2)`;
  const rec = (o: number) => `Nat.rec (motive := fun _ => ℕ) 0 (fun x acc => acc + ${cnt(`(${o} + x)`)})`;
  const body = (a: string) =>
    `(${W2(a)} = ${P} ∧ (${W1(a)}) % ${P} ≠ 0 % ${P} ∧ ${dq(a, `(${W1(a)})`)}) ∨ (${W1(a)} < ${P} ∧ ${W2(a)} < ${P} ∧ ${v1(a, `(${W1(a)})`, `(${W2(a)})`)} ∧ ${v2(a, `(${W1(a)})`, `(${W2(a)})`)})`;
  const square = (x: string) => `${x} * ${x} % ${P} ≠ ${g} % ${P}`;
  // the pieces [o, o + len) of the range, and the count of each
  const pieces: Array<{ o: number; len: number; c: number }> = [];
  for (let o = 0; o < P; o += PIECE) {
    const len = Math.min(PIECE, P - o);
    let c = 0;
    for (let a = o; a < o + len; a++) c += w2[a] === P ? 0 : w1[a] === w2[a] ? 1 : 2;
    pieces.push({ o, len, c });
  }
  const upTo = (i: number) => pieces.slice(0, i).reduce((n, x) => n + x.c, 0);
  const filter = `((Finset.range ${P}).filter (fun b => ${pred("a", "b")})).card`;
  const z = (x: string) => `(${x} : ${Z})`;
  const lin = `(${z(`2 * ${C}`)} * ${z("b")} + (${z(String(B))} * ${z("a")} + ${z(String(E))}))`;

  const lines = [
    `have hp : Nat.Prime ${P} := by norm_num`,
    `have : Fact (Nat.Prime ${P}) := ⟨hp⟩`,
    `have hsplit : ∀ (p : ℕ → Prop) (o L : ℕ), (∀ x < o, p x) → (∀ x < L, p (o + x)) → ∀ x < o + L, p x := by`,
    `  intro p o L h1 h2 x hx`,
    `  by_cases h : x < o`,
    `  · exact h1 x h`,
    `  · have h3 := h2 (x - o) (by omega)`,
    `    rwa [Nat.add_sub_cancel' (by omega)] at h3`,
    `have hg0 : ∀ x < 0, ${square("x")} := fun x h => absurd h (Nat.not_lt_zero x)`,
    ...pieces.map(({ o, len }, i) => `have hg${i + 1} : ∀ x < ${o + len}, ${square("x")} := hsplit (fun x => ${square("x")}) ${o} ${len} hg${i} (by decide +kernel)`),
    `have hGn := hg${pieces.length}`,
    `obtain ⟨T1, T2, ${pieces.map((_, i) => `hq${i}, hc${i}`).join(", ")}⟩ : ∃ T1 T2 : ℕ, ${pieces.map(({ o, len, c }) => `(∀ x < ${len}, ${body(`(${o} + x)`)}) ∧ ${rec(o)} ${len} = ${c}`).join(" ∧ ")} :=`,
    `  ⟨${pack(w1, Q)}, ${pack(w2, Q)}, ${pieces.map(() => "by decide +kernel, by decide +kernel").join(", ")}⟩`,
    `have hk0 : ∀ a < 0, ${body("a")} := fun a h => absurd h (Nat.not_lt_zero a)`,
    ...pieces.map(({ o, len }, i) => `have hk${i + 1} : ∀ a < ${o + len}, ${body("a")} := hsplit (fun a => ${body("a")}) ${o} ${len} hk${i} hq${i}`),
    `have hchk := hk${pieces.length}`,
    `have hfin : (${count} : ℕ) = ${s.valueText} := by norm_num`,
    `have hcast : ∀ x y : ℕ, x % ${P} = y % ${P} → ((x : ℕ) : ${Z}) = ((y : ℕ) : ${Z}) := fun x y h => (ZMod.natCast_eq_natCast_iff' x y ${P}).2 h`,
    `have hlt : ∀ x y : ℕ, x < ${P} → y < ${P} → ((x : ℕ) : ${Z}) = ((y : ℕ) : ${Z}) → x = y := by`,
    `  intro x y hx hy h`,
    `  have h' := (ZMod.natCast_eq_natCast_iff' x y ${P}).1 h`,
    `  rwa [Nat.mod_eq_of_lt hx, Nat.mod_eq_of_lt hy] at h'`,
    `have hC : ${z(String(C))} ≠ 0 := fun h => absurd (hlt ${C} 0 (by norm_num) (by norm_num) (by push_cast; exact h)) (by norm_num)`,
    `have hG : ∀ x : ${Z}, x * x ≠ ((${g} : ℕ) : ${Z}) := by`,
    `  intro x h`,
    `  refine hGn x.val (ZMod.val_lt x) ((ZMod.natCast_eq_natCast_iff' _ _ _).1 ?_)`,
    `  rw [Nat.cast_mul, ZMod.natCast_zmod_val]`,
    `  exact h`,
    `have hr : ∀ a b : ℕ, (${pred("a", "b")}) ↔ ((${expr("a", "b")} : ℕ) : ${Z}) = ((${R} : ℕ) : ${Z}) := by`,
    `  intro a b`,
    `  constructor`,
    `  · intro h`,
    `    exact hcast _ _ (h.trans (by decide))`,
    `  · intro h`,
    `    exact ((ZMod.natCast_eq_natCast_iff' _ _ _).1 h).trans (by decide)`,
    `have hroot : ∀ a b1 b2 : ℕ, b1 < ${P} → b2 < ${P} → ${v1("a", "b1", "b2")} → ${v2("a", "b1", "b2")} → ${filter} = if b1 = b2 then 1 else 2 := by`,
    `  intro a b1 b2 h1 h2 v1 v2`,
    `  have e1 := hcast _ _ v1`,
    `  have e2 := hcast _ _ v2`,
    `  push_cast at e1 e2`,
    `  have hset : (Finset.range ${P}).filter (fun b => ${pred("a", "b")}) = {b1, b2} := by`,
    `    ext b`,
    `    simp only [Finset.mem_filter, Finset.mem_range, Finset.mem_insert, Finset.mem_singleton]`,
    `    constructor`,
    `    · rintro ⟨hb, h⟩`,
    `      have h' := (hr a b).1 h`,
    `      push_cast at h'`,
    `      have hz : ${z(String(C))} * (${z("b")} - ${z("b1")}) * (${z("b")} - ${z("b2")}) = 0 := by linear_combination h' - ${z("b")} * e1 + e2`,
    `      rcases mul_eq_zero.1 hz with hz | hz`,
    `      · rcases mul_eq_zero.1 hz with hz | hz`,
    `        · exact absurd hz hC`,
    `        · exact Or.inl (hlt b b1 hb h1 (sub_eq_zero.1 hz))`,
    `      · exact Or.inr (hlt b b2 hb h2 (sub_eq_zero.1 hz))`,
    `    · rintro (rfl | rfl)`,
    `      · exact ⟨h1, (hr _ _).2 (by push_cast; linear_combination ${z("b")} * e1 - e2)⟩`,
    `      · exact ⟨h2, (hr _ _).2 (by push_cast; linear_combination ${z("b")} * e1 - e2)⟩`,
    `  rw [hset]`,
    `  split_ifs with h`,
    `  · subst h`,
    `    simp`,
    `  · exact Finset.card_pair h`,
    `have hnone : ∀ a s : ℕ, s % ${P} ≠ 0 % ${P} → ${dq("a", "s")} → ${filter} = 0 := by`,
    `  intro a s hs d`,
    `  have e := hcast _ _ d`,
    `  push_cast at e`,
    `  have hs' : ${z("s")} ≠ 0 := fun h => hs ((ZMod.natCast_eq_natCast_iff' _ _ _).1 (h.trans Nat.cast_zero.symm))`,
    `  rw [Finset.card_eq_zero, Finset.filter_eq_empty_iff]`,
    `  intro b _ h`,
    `  have h' := (hr a b).1 h`,
    `  push_cast at h'`,
    `  have hsq : ${lin} ^ 2 = ${z(String(g))} * ${z("s")} ^ 2 := by linear_combination ${z(`4 * ${C}`)} * h' + e`,
    `  have hi : ${z("s")} * ${z("s")}⁻¹ = 1 := mul_inv_cancel₀ hs'`,
    `  exact hG (${lin} * ${z("s")}⁻¹) (by push_cast; linear_combination (${z("s")}⁻¹) ^ 2 * hsq + ${z(String(g))} * (${z("s")} * ${z("s")}⁻¹ + 1) * hi)`,
    `have hkey : ∀ a ∈ Finset.range ${P}, ${filter} = ${cnt("a")} := by`,
    `  intro a ha`,
    `  rcases hchk a (Finset.mem_range.1 ha) with ⟨k, hs, d⟩ | ⟨h1, h2, v1, v2⟩`,
    `  · rw [if_pos k]`,
    `    exact hnone a _ hs d`,
    `  · rw [if_neg (Nat.ne_of_lt h2)]`,
    `    exact hroot a _ _ h1 h2 v1 v2`,
    `have hS : ∀ o m : ℕ, ∑ x ∈ Finset.range m, ${cnt("(o + x)")} = Nat.rec (motive := fun _ => ℕ) 0 (fun x acc => acc + ${cnt("(o + x)")}) m := by`,
    `  intro o m`,
    `  induction m with`,
    `  | zero => exact Finset.sum_range_zero _`,
    `  | succ k ih => rw [Finset.sum_range_succ, ih]`,
    `have hs0 : ∑ a ∈ Finset.range 0, ${cnt("a")} = 0 := Finset.sum_range_zero _`,
    ...pieces.map(({ o, len }, i) => `have hs${i + 1} : ∑ a ∈ Finset.range ${o + len}, ${cnt("a")} = ${upTo(i + 1)} := (Finset.sum_range_add (fun a => ${cnt("a")}) ${o} ${len}).trans (by rw [hs${i}, hS ${o} ${len}, hc${i}])`),
    `rw [Finset.card_filter, Finset.sum_product]`,
    `exact ((Finset.sum_congr rfl (fun a ha => (Finset.card_filter _ _).symm.trans (hkey a ha))).trans hs${pieces.length}).trans hfin`,
  ];
  return [lines.join("\n")];
}
