/**
 * "How many pairs (x, y) with 0 ≤ x, y < N satisfy y² ≡ x² + b x + c (mod N)?" (a session: N = 2027²,
 * y² ≡ x² + x + 1, the answer 2027 · 2026 — the set has 2027⁴ pairs, so nothing is counted by the
 * kernel; the model's agent loop gave no proof in six of nine drafts and searched for the totient
 * lemma's name instead). The program writes the argument:
 *
 *   4 y² − (2 x + b)² = 4 c − b² =: D, so with u = 2 y − 2 x − b and s = 2 y + 2 x + b the condition is
 *   u · s = D. For N odd, (x, y) ↦ (u, s) is a bijection of (ℤ/N)² (4 is invertible), and for D prime
 *   to N the solutions of u · s = D are u a unit with s = D · u⁻¹: as many as the units, φ(N).
 *
 * In Lean: the statement's set is in bijection with (ZMod N)ˣ — (x, y) ↦ the unit u, built with its
 * inverse s · D⁻¹ (Units.mkOfMulEqOne); injective because u fixes s and then x, y, which lie in
 * [0, N); surjective by x = (s − u − 2 b) / 4, y = (u + s) / 4 taken as residues. Every identity is one
 * `linear_combination` from four facts about numbers the program computes (N = 0, 4 · 4⁻¹ = 1,
 * D · D⁻¹ = 1 and 4 c − b² = D in ZMod N), and the count is ZMod.card_units_eq_totient with the
 * totient of N's factorization (Nat.totient_mul, Nat.totient_prime_pow). The set is never restated:
 * the count is proved for any Finset with that membership, then applied to the statement's.
 *
 * Read: `((Finset.Icc (0:ℤ) (M - 1) ×ˢ Finset.Icc (0:ℤ) (M - 1)).filter (fun q : ℤ × ℤ =>
 * Int.ModEq M (q.2 ^ 2) (q.1 ^ 2 + b * q.1 + c))).card = V` — M a number, a power or a product of them, the condition also
 * as `q.2 ^ 2 ≡ … [ZMOD M]`, any name for the pair, the middle and last terms optional. No script
 * unless N is odd, D is prime to N and V is φ(N). Not read: an even modulus or one sharing a factor
 * with D (the count is then not φ(N)), natural-number ranges (`Finset.range`), the two variables as
 * separate binders, other curves (x y ≡ c, y² ≡ x³ + …). Pure: a statement in, a script out.
 */

export interface ConicCountShape {
  /** The modulus as the statement writes it ("2027^2") and its value. */
  modulusText: string;
  n: bigint;
  /** y² ≡ x² + b x + c. */
  b: bigint;
  c: bigint;
  /** The right-hand side as written, with `@` for the variable (the script writes it back with its own atoms). */
  rhs: string;
  /** The count the statement claims. */
  value: bigint;
}

const ID = String.raw`[A-Za-z_][\w']*`;
export const CONIC_MAX_MODULUS = BigInt(10) ** BigInt(12);

/** A product of numbers, powers of numbers and differences of two numbers ("2027 * 2026", "2027 ^ 2 * (2027 - 1)"). */
function closedProduct(text: string): bigint | undefined {
  let v = BigInt(1);
  for (const raw of text.split("*")) {
    const f = raw.trim();
    let m: RegExpMatchArray | null;
    if ((m = f.match(/^(\d+)$/))) v *= BigInt(m[1]);
    else if ((m = f.match(/^(\d+) ?\^ ?(\d+)$/)) && Number(m[2]) <= 64) v *= BigInt(m[1]) ** BigInt(m[2]);
    else if ((m = f.match(/^\((\d+) ?- ?(\d+)\)$/))) v *= BigInt(m[1]) - BigInt(m[2]);
    else return undefined;
  }
  return v;
}

export function conicCountShape(theoremType: string): ConicCountShape | undefined {
  const t = theoremType.replace(/\s+/g, " ").trim().replace(/^: ?/, "");
  const F = String.raw`\d+(?: ?\^ ?\d+)?`;
  const M = `(${F}(?: \\* ${F})*)`;
  const icc = String.raw`Finset\.Icc \(0 ?: ?ℤ\) \(\1 - 1\)`;
  const m = t.match(new RegExp(String.raw`^\(\(Finset\.Icc \(0 ?: ?ℤ\) \(${M} - 1\) ×ˢ ${icc}\)\.filter \(fun (${ID}) : ℤ × ℤ => (.+)\)\)\.card = (.+)$`));
  if (!m) return undefined;
  const [, modulusText, q, body, valueText] = m;
  const n = closedProduct(modulusText);
  const value = closedProduct(valueText.trim());
  if (n === undefined || value === undefined) return undefined;
  const esc = modulusText.replace(/[\^*]/g, "\\$&");
  const sq = String.raw`${q}\.2 ?\^ ?2`;
  const cond = body.match(new RegExp(String.raw`^Int\.ModEq \(?${esc}\)? \(${sq}\) \((.+)\)$`)) ?? body.match(new RegExp(String.raw`^${sq} ≡ (.+) \[ZMOD \(?${esc}\)?\]$`));
  if (!cond) return undefined;
  // x ^ 2 [+ b * x | + x] [+ c]
  const terms = cond[1].split(" + ").map((x) => x.trim());
  const x = `${q}.1`;
  if (terms.shift()?.replace(/ /g, "") !== `${x}^2`) return undefined;
  let b = BigInt(0);
  let c = BigInt(0);
  if (terms.length && terms[0] === x) {
    b = BigInt(1);
    terms.shift();
  } else if (terms.length) {
    const lin = terms[0].match(/^(\d+) \* (.+)$/);
    if (lin && lin[2] === x) {
      b = BigInt(lin[1]);
      terms.shift();
    }
  }
  if (terms.length && /^\d+$/.test(terms[0])) c = BigInt(terms.shift() as string);
  if (terms.length) return undefined;
  return { modulusText, n, b, c, rhs: cond[1].split(x).join("@"), value };
}

/** The prime factorization of n (n ≤ 10¹²: trial division). */
export function factorize(n: bigint): [bigint, number][] {
  const out: [bigint, number][] = [];
  let m = n;
  for (let p = BigInt(2); p * p <= m; p += p === BigInt(2) ? BigInt(1) : BigInt(2)) {
    let k = 0;
    while (m % p === BigInt(0)) {
      m /= p;
      k++;
    }
    if (k) out.push([p, k]);
  }
  if (m > BigInt(1)) out.push([m, 1]);
  return out;
}

export function totient(n: bigint): bigint {
  return factorize(n).reduce((v, [p, k]) => v * p ** BigInt(k - 1) * (p - BigInt(1)), BigInt(1));
}

const gcd = (a: bigint, b: bigint): bigint => (b === BigInt(0) ? (a < 0 ? -a : a) : gcd(b, a % b));
const mod = (a: bigint, n: bigint) => ((a % n) + n) % n;

function inverse(a: bigint, n: bigint): bigint {
  let [r0, r1, s0, s1] = [n, mod(a, n), BigInt(0), BigInt(1)];
  while (r1 !== BigInt(0)) {
    const k = r0 / r1;
    [r0, r1, s0, s1] = [r1, r0 - k * r1, s1, s0 - k * s1];
  }
  return mod(s0, n);
}

/** The count when the argument applies (N odd, 4 c − b² prime to N), else undefined. */
export function conicCount(s: Pick<ConicCountShape, "n" | "b" | "c">): bigint | undefined {
  const d = BigInt(4) * s.c - s.b * s.b;
  if (s.n < BigInt(3) || s.n > CONIC_MAX_MODULUS || s.n % BigInt(2) === BigInt(0) || gcd(d, s.n) !== BigInt(1)) return undefined;
  return totient(s.n);
}

/** One declaration; nothing in it is heavy, the limit is for the casts of a long modulus. */
export const CONIC_HEARTBEATS = 4_000_000;

export function conicCountScripts(theoremType: string): string[] {
  const s = conicCountShape(theoremType);
  if (!s) return [];
  const count = conicCount(s);
  if (count === undefined || count !== s.value) return [];
  const N = s.n;
  const R = `ZMod ${N}`;
  const d = BigInt(4) * s.c - s.b * s.b;
  const dn = mod(d, N);
  const c4 = inverse(BigInt(4), N);
  const di = inverse(dn, N);
  const num = (v: bigint) => (v < 0 ? `(${v} : ${R})` : `(${v} : ${R})`);
  // the multiples of N behind the three facts
  const k4 = (BigInt(4) * c4 - BigInt(1)) / N;
  const kd = (dn * di - BigInt(1)) / N;
  const kD = (d - dn) / N;
  const [B, C] = [s.b, s.c];
  const rhs = (atom: string) => s.rhs.split("@").join(atom);
  const cx = (who: string) => `(${who}.1 : ${R})`;
  const cy = (who: string) => `(${who}.2 : ${R})`;
  const u = (who: string) => `(2 * ${cy(who)} - 2 * ${cx(who)} - ${B})`;
  const sv = (who: string) => `(2 * ${cy(who)} + 2 * ${cx(who)} + ${B})`;
  const member = `(0 ≤ q.1 ∧ q.1 < ${N}) ∧ (0 ≤ q.2 ∧ q.2 < ${N}) ∧ (${cy("q")} ^ 2 = ${rhs(cx("q"))})`;
  // φ(N) from the factorization
  const fs = factorize(N);
  const power = ([p, k]: [bigint, number]) => `${p} ^ ${k}`;
  const product = fs.map(power).reduceRight((acc, f) => (acc ? `${f} * (${acc})` : f), "");
  const totientRw = [
    `show (${N}:ℕ) = ${product} by norm_num`,
    ...fs.slice(0, -1).map(() => "Nat.totient_mul (by norm_num)"),
    ...fs.map(() => "Nat.totient_prime_pow (by norm_num) (by norm_num)"),
  ].join(", ");
  const lines = [
    `have : NeZero (${N}:ℕ) := ⟨by norm_num⟩`,
    `have h0 : ((${N}:ℕ) : ${R}) = 0 := ZMod.natCast_self _`,
    "push_cast at h0",
    `have h4 : (4 : ${R}) * ${c4} = 1 := by linear_combination ${num(k4)} * h0`,
    `have hD : (4 : ${R}) * ${C} - ${B} ^ 2 = ${dn} := by linear_combination ${num(kD)} * h0`,
    `have hdi : (${dn} : ${R}) * ${di} = 1 := by linear_combination ${num(kd)} * h0`,
    `have hcard : Fintype.card (${R})ˣ = ${count} := by`,
    `  rw [ZMod.card_units_eq_totient, ${totientRw}]`,
    "  norm_num",
    `have hval : ∀ x : ${R}, (((x.val : ℕ) : ℤ) : ${R}) = x := fun x => by`,
    "  rw [Int.cast_natCast, ZMod.natCast_zmod_val]",
    `have main : ∀ S : Finset (ℤ × ℤ), (∀ q : ℤ × ℤ, q ∈ S ↔ ${member}) → S.card = Fintype.card (${R})ˣ := by`,
    "  intro S hmem",
    `  have key : ∀ q : ℤ × ℤ, (${cy("q")} ^ 2 = ${rhs(cx("q"))}) → ${u("q")} * (${sv("q")} * ${di}) = 1 := by`,
    "    intro q h",
    `    linear_combination (4 * ${di} : ${R}) * h + (${di} : ${R}) * hD + hdi`,
    `  have hcast : ∀ x y : ℤ, 0 ≤ x → x < ${N} → 0 ≤ y → y < ${N} → (x : ${R}) = (y : ${R}) → x = y := by`,
    "    intro x y hx0 hx hy0 hy h",
    `    obtain ⟨k, hk⟩ := (ZMod.intCast_eq_intCast_iff_dvd_sub x y ${N}).1 h`,
    "    push_cast at hk",
    "    omega",
    "  refine Finset.card_eq_of_equiv_fintype (Equiv.ofBijective (fun q : S => Units.mkOfMulEqOne _ _ (key q.1 ((hmem q.1).1 q.2).2.2)) ⟨?_, ?_⟩)",
    "  · rintro ⟨q1, hq1⟩ ⟨q2, hq2⟩ he",
    "    have m1 := (hmem q1).1 hq1",
    "    have m2 := (hmem q2).1 hq2",
    "    have k1 := key q1 m1.2.2",
    "    have k2 := key q2 m2.2.2",
    "    have hu := congrArg Units.val he",
    "    simp only [Units.val_mkOfMulEqOne] at hu",
    `    have hv : ${sv("q1")} = ${sv("q2")} := by`,
    `      linear_combination (-${sv("q1")}) * k2 + ${sv("q2")} * k1 - ${sv("q1")} * ${sv("q2")} * ${di} * hu`,
    `    have hb : ${cy("q1")} = ${cy("q2")} := by`,
    `      linear_combination (${c4} : ${R}) * hu + (${c4} : ${R}) * hv - (${cy("q1")} - ${cy("q2")}) * h4`,
    `    have ha : ${cx("q1")} = ${cx("q2")} := by`,
    `      linear_combination (${c4} : ${R}) * hv - (${c4} : ${R}) * hu - (${cx("q1")} - ${cx("q2")}) * h4`,
    "    exact Subtype.ext (Prod.ext (hcast _ _ m1.1.1 m1.1.2 m2.1.1 m2.1.2 ha) (hcast _ _ m1.2.1.1 m1.2.1.2 m2.2.1.1 m2.2.1.2 hb))",
    "  · intro u",
    `    obtain ⟨w, hw⟩ : ∃ w : ${R}, (u : ${R}) * w = 1 := ⟨((u⁻¹ : (${R})ˣ) : ${R}), Units.mul_inv u⟩`,
    `    obtain ⟨a, ha⟩ : ∃ a : ${R}, a = (${dn} * w - (u : ${R}) - 2 * ${B}) * ${c4} := ⟨_, rfl⟩`,
    `    obtain ⟨b, hb⟩ : ∃ b : ${R}, b = ((u : ${R}) + ${dn} * w) * ${c4} := ⟨_, rfl⟩`,
    `    have ha4 : 4 * a = ${dn} * w - (u : ${R}) - 2 * ${B} := by rw [ha]; linear_combination (${dn} * w - (u : ${R}) - 2 * ${B}) * h4`,
    `    have hb4 : 4 * b = (u : ${R}) + ${dn} * w := by rw [hb]; linear_combination ((u : ${R}) + ${dn} * w) * h4`,
    `    have h16 : 16 * (b ^ 2 - (a ^ 2 + ${B} * a + ${C})) = 0 := by`,
    `      linear_combination (4 * b + ((u : ${R}) + ${dn} * w)) * hb4 - (4 * a + (${dn} * w - (u : ${R}) - 2 * ${B})) * ha4 - 4 * ${B} * ha4 + 4 * ${dn} * hw - 4 * hD`,
    `    have heq : b ^ 2 = ${rhs("a")} := by`,
    `      linear_combination (${c4} : ${R}) ^ 2 * h16 - (4 * ${c4} + 1) * (b ^ 2 - (a ^ 2 + ${B} * a + ${C})) * h4`,
    "    have hq : (((a.val : ℕ) : ℤ), ((b.val : ℕ) : ℤ)) ∈ S := by",
    "      rw [hmem]",
    "      have la := ZMod.val_lt a",
    "      have lb := ZMod.val_lt b",
    "      refine ⟨⟨Int.natCast_nonneg _, ?_⟩, ⟨Int.natCast_nonneg _, ?_⟩, ?_⟩",
    `      · show ((a.val : ℕ) : ℤ) < ${N}`,
    "        exact_mod_cast la",
    `      · show ((b.val : ℕ) : ℤ) < ${N}`,
    "        exact_mod_cast lb",
    `      show (((b.val : ℕ) : ℤ) : ${R}) ^ 2 = ${rhs(`(((a.val : ℕ) : ℤ) : ${R})`)}`,
    "      rw [hval, hval]",
    "      exact heq",
    "    refine ⟨⟨_, hq⟩, ?_⟩",
    "    apply Units.ext",
    "    simp only [Units.val_mkOfMulEqOne]",
    "    rw [hval, hval, ha, hb]",
    `    linear_combination ((u : ${R}) + ${B}) * h4`,
    `rw [show ((${s.modulusText.replace(/^(\d+)/, "($1:ℤ)")})) = ((${N}:ℕ):ℤ) by norm_num]`,
    "refine (main _ (fun q => ?_)).trans (hcard.trans (by norm_num))",
    "rw [Finset.mem_filter, Finset.mem_product, Finset.mem_Icc, Finset.mem_Icc, ← ZMod.intCast_eq_intCast_iff]",
    "push_cast",
    "constructor",
    "· rintro ⟨⟨⟨a, b⟩, c, d⟩, e⟩; exact ⟨⟨a, by omega⟩, ⟨c, by omega⟩, e⟩",
    "· rintro ⟨⟨a, b⟩, ⟨c, d⟩, e⟩; exact ⟨⟨⟨a, by omega⟩, c, by omega⟩, e⟩",
  ];
  return [lines.join("\n")];
}
