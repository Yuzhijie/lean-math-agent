/**
 * "How many n in [A, B] have P ∣ a ^ n + c?" (a session: P = 65537, 3 ^ n + 1, 1 ≤ n ≤ 10⁶, the
 * answer 15 — a million numbers, each a power the kernel would have to build, so nothing is counted;
 * the model's fifth draft had the whole proof but the one step that matters, "65537 ∣ 3 ^ n + 1 ↔
 * n % 65536 = 32768"). The program writes the argument:
 *
 *   a has an order d modulo P (a prime to P); a ^ n depends only on n mod d, and for exponents below d
 *   the powers are distinct. So with h < d the one exponent with a ^ h ≡ −c, the condition is
 *   n ≡ h (mod d), and the n of the range are n₀, n₀ + d, n₀ + 2 d, …: counted by a formula.
 *
 * In Lean: orderOf (a : ZMod P) = d from a ^ d = 1 and a ^ (d / q) ≠ 1 for each prime q ∣ d
 * (orderOf_eq_of_pow_and_pow_div_prime; the closed powers by `decide +kernel` on natural numbers — the
 * kernel computes a ^ d with its big-number arithmetic, which is why d · log₂ a is bounded);
 * x ^ n = x ^ h ↔ n % d = h % d in any monoid (pow_mod_orderOf, pow_injOn_Iio_orderOf), proved with
 * variables so no numeral is ever unfolded; the statement's set is then the image of
 * k ↦ n₀ + d · k on Finset.range V (omega), whose size is V. P need not be prime.
 *
 * Read: `((R).filter (fun n [: ℕ] => C)).card = V` or `Finset.card (Finset.filter (fun n => C) (R)) = V`,
 * R one of Finset.Icc A B, Ico, Ioc, range N (numbers or powers of numbers), C one of
 *   P ∣ a ^ n + c · (a ^ n + c) % P = 0 · a ^ n + c ≡ 0 [MOD P] · P ∣ a ^ n - 1 ·
 *   a ^ n % P = r · a ^ n ≡ r [MOD P]
 * with numbers for P, a, c, r (`(3 : ℕ)` is read as 3). No script unless a is prime to P, its order
 * is at least 2, some exponent gives the wanted residue and V is the count the formula gives (a wrong
 * value gets no script; a count of 0 — no exponent works — is not proved here). Not read: integers,
 * sets (`Set.ncard`), a product in the base, the exponent anything but the variable (2 n, n²).
 * Pure: a statement in, a script out.
 */

export interface PowerResidueShape {
  /** The bound variable of the filter. */
  variable: string;
  /** The range as written and as the numbers lo ≤ n ≤ hi it stands for (hi < lo: empty). */
  rangeText: string;
  lo: bigint;
  hi: bigint;
  /** The condition as written (ascriptions removed). */
  condition: string;
  form: "dvd_plus" | "mod_plus" | "modeq_plus" | "dvd_minus" | "mod_res" | "modeq_res";
  modulus: bigint;
  base: bigint;
  /** form *_plus: a ^ n + c; dvd_minus: a ^ n − 1 (c = 1); *_res: a ^ n ≡ r. */
  c: bigint;
  r: bigint;
  /** The count the statement claims. */
  value: bigint;
}

const ID = String.raw`[A-Za-z_][\w']*`;
const NUM = String.raw`\d+(?: ?\^ ?\d+)?`;
export const POWER_RESIDUE_MAX_MODULUS = 2_000_000;
/** The kernel builds a ^ d: its size in bits. */
export const POWER_RESIDUE_MAX_BITS = 4_000_000;

function closed(text: string): bigint | undefined {
  const m = text.trim().match(/^(\d+)(?: ?\^ ?(\d+))?$/);
  if (!m) return undefined;
  if (m[2] === undefined) return BigInt(m[1]);
  if (Number(m[2]) > 64 || m[1].length > 6) return undefined;
  return BigInt(m[1]) ** BigInt(m[2]);
}

export function powerResidueShape(theoremType: string): PowerResidueShape | undefined {
  const t = theoremType
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^: ?/, "")
    .replace(/\((\d+(?: ?\^ ?\d+)?) ?: ?ℕ\)/g, "$1");
  const ARG = String.raw`(?:\(${NUM}\)|${NUM})`;
  const R = String.raw`Finset\.(?:Icc|Ico|Ioc) ${ARG} ${ARG}|Finset\.range (?:\(${NUM}(?: ?\+ ?1)?\)|${NUM})`;
  const m =
    t.match(new RegExp(String.raw`^\(\((${R})\)\.filter \(?fun (${ID})(?: : ℕ)? => (.+?)\)?\)\.card = (${NUM})$`)) ??
    t.match(new RegExp(String.raw`^Finset\.card \(Finset\.filter \(fun (${ID})(?: : ℕ)? => (.+?)\) \((${R})\)\) = (${NUM})$`));
  if (!m) return undefined;
  const dot = t.startsWith("((");
  const [rangeText, variable, condition, valueText] = dot ? [m[1], m[2], m[3], m[4]] : [m[3], m[1], m[2], m[4]];
  const value = closed(valueText);
  if (value === undefined) return undefined;

  let lo: bigint;
  let hi: bigint;
  const rg = rangeText.match(new RegExp(String.raw`^Finset\.range \(?(${NUM})(?: ?\+ ?(1))?\)?$`));
  const iv = rangeText.match(new RegExp(String.raw`^Finset\.(Icc|Ico|Ioc) \(?(${NUM})\)? \(?(${NUM})\)?$`));
  if (rg) {
    const n = closed(rg[1]);
    if (n === undefined) return undefined;
    lo = BigInt(0);
    hi = n - BigInt(1) + (rg[2] ? BigInt(1) : BigInt(0));
  } else if (iv) {
    const a = closed(iv[2]);
    const b = closed(iv[3]);
    if (a === undefined || b === undefined) return undefined;
    lo = iv[1] === "Ioc" ? a + BigInt(1) : a;
    hi = iv[1] === "Ico" ? b - BigInt(1) : b;
  } else return undefined;

  const n = variable;
  const pw = String.raw`(\d+) ?\^ ?${n}`;
  const big = (x: string) => BigInt(x);
  let c: RegExpMatchArray | null;
  let shape: Pick<PowerResidueShape, "form" | "modulus" | "base" | "c" | "r"> | undefined;
  if ((c = condition.match(new RegExp(String.raw`^(\d+) ∣ \(?${pw} ?\+ ?(\d+)\)?$`)))) shape = { form: "dvd_plus", modulus: big(c[1]), base: big(c[2]), c: big(c[3]), r: BigInt(0) };
  else if ((c = condition.match(new RegExp(String.raw`^(\d+) ∣ \(?${pw} ?- ?1\)?$`)))) shape = { form: "dvd_minus", modulus: big(c[1]), base: big(c[2]), c: BigInt(1), r: BigInt(1) };
  else if ((c = condition.match(new RegExp(String.raw`^\(${pw} ?\+ ?(\d+)\) % (\d+) = 0$`)))) shape = { form: "mod_plus", modulus: big(c[3]), base: big(c[1]), c: big(c[2]), r: BigInt(0) };
  else if ((c = condition.match(new RegExp(String.raw`^${pw} ?\+ ?(\d+) ≡ 0 \[MOD (\d+)\]$`)))) shape = { form: "modeq_plus", modulus: big(c[3]), base: big(c[1]), c: big(c[2]), r: BigInt(0) };
  else if ((c = condition.match(new RegExp(String.raw`^\(?${pw}\)? % (\d+) = (\d+)$`)))) shape = { form: "mod_res", modulus: big(c[2]), base: big(c[1]), c: BigInt(0), r: big(c[3]) };
  else if ((c = condition.match(new RegExp(String.raw`^${pw} ≡ (\d+) \[MOD (\d+)\]$`)))) shape = { form: "modeq_res", modulus: big(c[3]), base: big(c[1]), c: BigInt(0), r: big(c[2]) };
  if (!shape) return undefined;
  if (shape.form.endsWith("_plus") && shape.c < BigInt(1)) return undefined;
  if (shape.form.endsWith("_res") && shape.r >= shape.modulus) return undefined;
  return { variable, rangeText, lo, hi, condition, ...shape, value };
}

export interface PowerResidueCount {
  /** The order of the base modulo the modulus, and its prime factors. */
  order: bigint;
  primes: [bigint, number][];
  /** The exponent below the order with the wanted residue. */
  exponent: bigint;
  /** The first n of the range with n ≡ exponent, and how many there are. */
  first: bigint;
  count: bigint;
}

function factorSmall(n: bigint): [bigint, number][] {
  const out: [bigint, number][] = [];
  let m = n;
  for (let p = BigInt(2); p * p <= m; p += BigInt(1)) {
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

/** The count by the order argument — undefined where the argument (or this program's proof of it) does not apply. */
export function powerResidueCount(s: Pick<PowerResidueShape, "modulus" | "base" | "c" | "r" | "form" | "lo" | "hi">): PowerResidueCount | undefined {
  const P = s.modulus;
  if (P < BigInt(3) || P > BigInt(POWER_RESIDUE_MAX_MODULUS) || s.base < BigInt(2)) return undefined;
  const a = s.base % P;
  const target = s.form.endsWith("_plus") ? (((-s.c) % P) + P) % P : s.r % P;
  let order: bigint | undefined;
  let exponent: bigint | undefined;
  let x = BigInt(1);
  for (let k = BigInt(0); k <= P; k += BigInt(1)) {
    if (k > BigInt(0) && x === BigInt(1)) {
      order = k;
      break;
    }
    if (x === target && exponent === undefined) exponent = k;
    x = (x * a) % P;
    if (x === BigInt(0)) return undefined;
  }
  // no order: the base shares a factor with the modulus; no exponent: the count is 0, another proof
  if (order === undefined || order < BigInt(2) || exponent === undefined) return undefined;
  if (Number(order) * Math.log2(Number(s.base)) > POWER_RESIDUE_MAX_BITS) return undefined;
  const d = order;
  const first = s.lo + ((((exponent - s.lo) % d) + d) % d);
  const count = first > s.hi ? BigInt(0) : (s.hi - first) / d + BigInt(1);
  return { order, primes: factorSmall(order), exponent, first, count };
}

export const POWER_RESIDUE_HEARTBEATS = 4_000_000;

export function powerResidueScripts(theoremType: string): string[] {
  const s = powerResidueShape(theoremType);
  if (!s) return [];
  const k = powerResidueCount(s);
  if (!k || k.count !== s.value) return [];
  const P = s.modulus;
  const a = s.base;
  const d = k.order;
  const h = k.exponent;
  const n = s.variable;
  const X = `((${a}:ℕ) : ZMod ${P})`;
  const plus = s.form.endsWith("_plus");

  // every prime q ∣ d is one of the listed ones
  const factors = k.primes.map(([q, e]) => `${q} ^ ${e}`);
  const product = factors.reduceRight((acc, f) => (acc ? `${f} * (${acc})` : f), "");
  const isQ = (q: bigint, hyp: string) => `(Nat.prime_dvd_prime_iff_eq hq (by norm_num)).1 (hq.dvd_of_dvd_pow ${hyp})`;
  const cases: string[] = [];
  k.primes.forEach(([q], i) => {
    const last = i === k.primes.length - 1;
    if (last) cases.push(`      exact ${isQ(q, "hqd")}`);
    else {
      cases.push(`      rcases (Nat.Prime.dvd_mul hq).1 hqd with hqa | hqd`);
      cases.push(`      · exact Or.inl (${isQ(q, "hqa")})`);
      cases.push(`      refine Or.inr ?_`);
    }
  });
  const alternatives = k.primes.map(([q]) => `q = ${q}`).join(" ∨ ");
  const perPrime = k.primes.map(([q]) =>
    [
      `    · have e2 : (${d}:ℕ) / ${q} = ${d / q} := by norm_num`,
      `      rw [e2]`,
      `      exact hne ${d / q} (by decide +kernel)`,
    ].join("\n"),
  );

  const target = plus
    ? [
        `  have hT : ${X} ^ ${h} + ((${s.c}:ℕ) : ZMod ${P}) = 0 := by`,
        `    have h := (ZMod.natCast_eq_zero_iff (${a} ^ ${h} + ${s.c}) ${P}).2 (Nat.dvd_of_mod_eq_zero (by decide +kernel))`,
        `    rw [Nat.cast_add, Nat.cast_pow] at h`,
        `    exact h`,
        `  have hcore : ∀ m : ℕ, ${P} ∣ ${a} ^ m + ${s.c} ↔ m % ${d} = ${h} := by`,
        `    intro m`,
        `    have k := key _ _ hord (by norm_num) m ${h}`,
        `    have hm : (${h}:ℕ) % ${d} = ${h} := by norm_num`,
        `    rw [hm] at k`,
        `    rw [← k, ← ZMod.natCast_eq_zero_iff, Nat.cast_add, Nat.cast_pow]`,
        `    constructor`,
        `    · intro h`,
        `      exact add_right_cancel (h.trans hT.symm)`,
        `    · intro h`,
        `      rw [h]`,
        `      exact hT`,
      ]
    : [
        `  have hT : ${X} ^ ${h} = ((${s.r}:ℕ) : ZMod ${P}) := by`,
        `    have h := (ZMod.natCast_eq_natCast_iff' (${a} ^ ${h}) ${s.r} ${P}).2 (by decide +kernel)`,
        `    rw [Nat.cast_pow] at h`,
        `    exact h`,
        `  have hr : (${s.r}:ℕ) % ${P} = ${s.r} := by norm_num`,
        `  have hcore : ∀ m : ℕ, ${a} ^ m % ${P} = ${s.r} ↔ m % ${d} = ${h} := by`,
        `    intro m`,
        `    have k := key _ _ hord (by norm_num) m ${h}`,
        `    have hm : (${h}:ℕ) % ${d} = ${h} := by norm_num`,
        `    rw [hm] at k`,
        `    have c := ZMod.natCast_eq_natCast_iff' (${a} ^ m) ${s.r} ${P}`,
        `    rw [Nat.cast_pow, hr] at c`,
        `    rw [← k]`,
        `    constructor`,
        `    · intro h`,
        `      exact (c.2 h).trans hT.symm`,
        `    · intro h`,
        `      exact c.1 (h.trans hT)`,
      ];

  const adapter: Record<PowerResidueShape["form"], string[]> = {
    dvd_plus: [`    exact hcore ${n}`],
    mod_plus: [`    exact ⟨fun h => (hcore ${n}).1 (Nat.dvd_of_mod_eq_zero h), fun h => Nat.mod_eq_zero_of_dvd ((hcore ${n}).2 h)⟩`],
    modeq_plus: [`    exact ⟨fun h => (hcore ${n}).1 ((Nat.modEq_zero_iff_dvd).1 h), fun h => (Nat.modEq_zero_iff_dvd).2 ((hcore ${n}).2 h)⟩`],
    mod_res: [`    exact hcore ${n}`],
    modeq_res: [
      `    constructor`,
      `    · intro h`,
      `      have h' : ${a} ^ ${n} % ${P} = ${s.r} % ${P} := h`,
      `      rw [hr] at h'`,
      `      exact (hcore ${n}).1 h'`,
      `    · intro h`,
      `      have h' := (hcore ${n}).2 h`,
      `      show ${a} ^ ${n} % ${P} = ${s.r} % ${P}`,
      `      rw [hr]`,
      `      exact h'`,
    ],
    dvd_minus: [
      `    have hpos : 1 ≤ ${a} ^ ${n} := Nat.one_le_pow ${n} ${a} (by norm_num)`,
      `    constructor`,
      `    · intro h`,
      `      have h' : 1 % ${P} = ${a} ^ ${n} % ${P} := (Nat.modEq_iff_dvd' hpos).2 h`,
      `      rw [hr] at h'`,
      `      exact (hcore ${n}).1 h'.symm`,
      `    · intro h`,
      `      have h' := (hcore ${n}).2 h`,
      `      apply (Nat.modEq_iff_dvd' hpos).1`,
      `      show 1 % ${P} = ${a} ^ ${n} % ${P}`,
      `      rw [hr]`,
      `      exact h'.symm`,
    ],
  };

  const script = [
    `have hfinal : ∀ S : Finset ℕ, S = ${s.rangeText} → (S.filter (fun ${n} : ℕ => ${s.condition})).card = ${s.value} := by`,
    `  intro S hS`,
    `  have key : ∀ (x : ZMod ${P}) (d : ℕ), orderOf x = d → 0 < d → ∀ n h : ℕ, x ^ n = x ^ h ↔ n % d = h % d := by`,
    `    intro x d hd hpos n h`,
    `    subst hd`,
    `    constructor`,
    `    · intro e`,
    `      rw [← pow_mod_orderOf x n, ← pow_mod_orderOf x h] at e`,
    `      exact pow_injOn_Iio_orderOf (Set.mem_Iio.2 (Nat.mod_lt _ hpos)) (Set.mem_Iio.2 (Nat.mod_lt _ hpos)) e`,
    `    · intro e`,
    `      rw [← pow_mod_orderOf x n, ← pow_mod_orderOf x h, e]`,
    `  have hone : ${X} ^ ${d} = 1 := by`,
    `    have h := (ZMod.natCast_eq_natCast_iff' (${a} ^ ${d}) 1 ${P}).2 (by decide +kernel)`,
    `    rw [Nat.cast_pow, Nat.cast_one] at h`,
    `    exact h`,
    `  have hne : ∀ m : ℕ, ¬ (${a} ^ m % ${P} = 1 % ${P}) → ${X} ^ m ≠ 1 := by`,
    `    intro m hm h`,
    `    apply hm`,
    `    apply (ZMod.natCast_eq_natCast_iff' (${a} ^ m) 1 ${P}).1`,
    `    rw [Nat.cast_pow, Nat.cast_one]`,
    `    exact h`,
    `  have hord : orderOf ${X} = ${d} := by`,
    `    refine orderOf_eq_of_pow_and_pow_div_prime (by norm_num) hone ?_`,
    `    intro q hq hqd`,
    `    have hcase : ${alternatives} := by`,
    `      have e : (${d}:ℕ) = ${product} := by norm_num`,
    `      rw [e] at hqd`,
    ...cases,
    `    rcases hcase with ${k.primes.map(() => "rfl").join(" | ")}`,
    ...perPrime,
    ...target,
    `  have h1 : ∀ ${n} : ℕ, ${s.condition} ↔ ${n} % ${d} = ${h} := by`,
    `    intro ${n}`,
    ...adapter[s.form],
    `  have h2 : S.filter (fun ${n} : ℕ => ${s.condition}) = (Finset.range ${k.count}).image (fun k : ℕ => ${k.first} + ${d} * k) := by`,
    `    subst hS`,
    `    ext ${n}`,
    `    simp only [Finset.mem_filter, ${/Finset\.(Icc|Ico|Ioc)/.exec(s.rangeText) ? `Finset.mem_${(/Finset\.(Icc|Ico|Ioc)/.exec(s.rangeText) as RegExpExecArray)[1]}, ` : ""}Finset.mem_image, Finset.mem_range, h1]`,
    `    constructor`,
    `    · rintro ⟨hA, hC⟩`,
    `      exact ⟨(${n} - ${k.first}) / ${d}, by omega, by omega⟩`,
    `    · rintro ⟨k, hk, rfl⟩`,
    `      refine ⟨by omega, by omega⟩`,
    `  rw [h2, Finset.card_image_of_injective]`,
    `  · simp`,
    `  · intro u v huv`,
    `    simp only at huv`,
    `    omega`,
    `exact hfinal _ rfl`,
  ];
  return [script.join("\n")];
}
