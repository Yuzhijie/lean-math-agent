/**
 * "Find all n with n ∣ a ^ (n − 1) + 1" (a even) and "n ∣ 2 ^ n − 1": only n = 1. The modulus is
 * the variable itself, so nothing can be decided or bounded — induction on n has no step, and the
 * search has no lemma to find; the proof is one argument about the order of a modulo a prime
 * factor of n, the same for every such statement, and the program writes it out:
 *
 *  - a ^ (n − 1) ≡ −1 (mod n), a even: n is odd; n − 1 = 2 ^ s · m with m odd; for a prime p ∣ n
 *    the order of a ^ m modulo p is exactly 2 ^ (s + 1) (its 2 ^ s-th power is −1 ≠ 1), so
 *    2 ^ (s + 1) ∣ p − 1; then every divisor of n, and n itself, is ≡ 1 modulo 2 ^ (s + 1) —
 *    against n − 1 = 2 ^ s · m.
 *  - 2 ^ n ≡ 1 (mod n): p the least prime factor of n; the order of 2 modulo p divides n and
 *    p − 1, so its prime factors divide n and are below p: the order is 1, and p ∣ 1.
 *
 * Pure: a statement in, a tactic script out (the "order" stage verifies it as a whole).
 */

export interface SelfDivisorShape {
  family: "pow_pred_add_one" | "two_pow_sub_one" | "sq_two_pow_add_one";
  /** The base (2 for the second family). */
  base: number;
  /** How the statement is put: D ↔ n = 1 (iff / iff_rev), D → n = 1 (eq), ¬ D for n > 1 (not), {n | … ∧ D} = {1} (set). */
  kind: "iff" | "iff_rev" | "eq" | "not" | "set";
}

const ID = String.raw`[A-Za-z_][\w']*`;

export function selfDivisorShape(theoremType: string): SelfDivisorShape | undefined {
  const t = theoremType.replace(/^\s*:\s*/, "").replace(/\s+/g, " ").trim();
  // nothing but the one natural number and the one divisibility
  if (/[∃∑∏√ℝℤℚ]|Finset|Nat\.Prime|let /.test(t)) return undefined;
  const a = t.match(new RegExp(String.raw`(${ID}) ∣ \(?(\d+) \^ \(\1 - 1\) \+ 1\)?`));
  const b = a ? null : t.match(new RegExp(String.raw`(${ID}) ∣ \(?2 \^ \1 - 1\)?`));
  // n² ∣ 2ⁿ + 1 (IMO 1990/3): n = 1 or n = 3
  const c = a || b ? null : t.match(new RegExp(String.raw`(${ID}) \^ 2 ∣ \(?2 \^ \1 \+ 1\)?`));
  const m = a ?? b ?? c;
  if (!m) return undefined;
  const n = m[1];
  const base = a ? Number(a[2]) : 2;
  if (a && (base < 2 || base % 2 || base > 1_000_000)) return undefined;
  if (t.split("∣").length !== 2) return undefined;
  const rest = t.replace(m[0], "§").replace(/\(\s*§\s*\)/g, "§");
  const one = c ? String.raw`\(?(?:${n} = 1 ∨ ${n} = 3|${n} = 3 ∨ ${n} = 1)\)?` : String.raw`${n} = 1`;
  const values = c ? String.raw`(?:1, ?3|3, ?1)` : "1";
  let kind: SelfDivisorShape["kind"] | undefined;
  if (new RegExp(String.raw`^\{ ?${n} ?(?:: ?ℕ ?)?\| ?(?:[^{}]*∧ ?)?§ ?\} = \{ ?${values} ?\}$`).test(rest)) kind = "set";
  else if (new RegExp(String.raw`§ ↔ ${one}\)?$`).test(rest)) kind = "iff";
  else if (new RegExp(String.raw`${one} ↔ §\)?$`).test(rest)) kind = "iff_rev";
  else if (new RegExp(String.raw`¬ ?§$`).test(rest)) kind = "not";
  else if (new RegExp(String.raw`§.*[→:] ?${one}$`).test(rest)) kind = "eq";
  if (!kind) return undefined;
  if (c && kind === "not") return undefined;
  return { family: a ? "pow_pred_add_one" : b ? "two_pow_sub_one" : "sq_two_pow_add_one", base, kind };
}

const KEY = "self_dvd_key_";

function keyPowPred(a: number): string {
  return `have ${KEY} : ∀ n : ℕ, n ∣ ${a} ^ (n - 1) + 1 → n = 1 := by
  intro n h
  by_contra hne
  have hn0 : n ≠ 0 := by
    rintro rfl
    simp at h
  have hodd : ¬ 2 ∣ n := by
    intro h2
    have h3 : 2 ∣ ${a} ^ (n - 1) + 1 := dvd_trans h2 h
    have h4 : 2 ∣ ${a} ^ (n - 1) := dvd_pow (by norm_num) (by omega)
    have h5 := (Nat.dvd_add_right h4).mp h3
    omega
  obtain ⟨s, m, hm, hsm⟩ := Nat.exists_eq_two_pow_mul_odd (show n - 1 ≠ 0 by omega)
  have hp : ∀ p : ℕ, p.Prime → p ∣ n → 2 ^ (s + 1) ∣ p - 1 := by
    intro p pp hpn
    have := Fact.mk pp
    have hp2 : p ≠ 2 := by
      rintro rfl
      exact hodd hpn
    have : Fact (2 < p) := ⟨lt_of_le_of_ne pp.two_le (Ne.symm hp2)⟩
    have h1 : (((${a} : ℕ) : ZMod p) ^ m) ^ 2 ^ s = -1 := by
      have h0 : ((${a} ^ (n - 1) + 1 : ℕ) : ZMod p) = 0 := (ZMod.natCast_eq_zero_iff _ _).mpr (dvd_trans hpn h)
      push_cast at h0
      rw [hsm, mul_comm, pow_mul] at h0
      push_cast
      linear_combination h0
    have hord : orderOf (((${a} : ℕ) : ZMod p) ^ m) = 2 ^ (s + 1) := by
      apply orderOf_eq_prime_pow
      · rw [h1]
        exact ZMod.neg_one_ne_one
      · rw [pow_succ, pow_mul, h1]
        norm_num
    rw [← hord]
    apply ZMod.orderOf_dvd_card_sub_one
    intro h0
    rw [h0, zero_pow (by positivity)] at h1
    exact absurd h1.symm (neg_ne_zero.mpr one_ne_zero)
  have hall : ∀ d : ℕ, d ∣ n → 2 ^ (s + 1) ∣ d - 1 := by
    intro d
    induction d using Nat.strong_induction_on with
    | _ d ih =>
      intro hd
      rcases Nat.lt_or_ge d 2 with h2 | h2
      · exact ⟨0, by omega⟩
      · have pp := Nat.minFac_prime (show d ≠ 1 by omega)
        obtain ⟨e, he⟩ := Nat.minFac_dvd d
        have he0 : e ≠ 0 := by
          rintro rfl
          omega
        have hlt : e < d := by
          have := pp.two_le
          nlinarith
        have hq := hp _ pp (dvd_trans (Nat.minFac_dvd d) hd)
        have hr := ih e hlt (dvd_trans (Dvd.intro_left d.minFac he.symm) hd)
        have hsplit : d - 1 = (d.minFac - 1) * e + (e - 1) := by
          have := pp.one_le
          rw [Nat.sub_mul]
          have : e ≤ d.minFac * e := Nat.le_mul_of_pos_left e pp.pos
          omega
        rw [hsplit]
        exact dvd_add (Dvd.dvd.mul_right hq e) hr
  have hfin := hall n dvd_rfl
  rw [hsm, pow_succ] at hfin
  have h2m := (Nat.mul_dvd_mul_iff_left (by positivity)).mp hfin
  exact hm.not_two_dvd_nat h2m`;
}

const KEY_TWO_POW = `have ${KEY} : ∀ n : ℕ, n ≠ 0 → n ∣ 2 ^ n - 1 → n = 1 := by
  intro n hn0 h
  by_contra hne
  have pp := Nat.minFac_prime hne
  have := Fact.mk pp
  have h1 : (((2 : ℕ) : ZMod n.minFac)) ^ n = 1 := by
    have h0 : ((2 ^ n - 1 : ℕ) : ZMod n.minFac) = 0 := (ZMod.natCast_eq_zero_iff _ _).mpr (dvd_trans (Nat.minFac_dvd n) h)
    rw [Nat.cast_sub Nat.one_le_two_pow] at h0
    push_cast at h0
    push_cast
    linear_combination h0
  have hne0 : ((2 : ℕ) : ZMod n.minFac) ≠ 0 := by
    intro h0
    rw [h0, zero_pow hn0] at h1
    exact zero_ne_one h1
  have ho1 : orderOf ((2 : ℕ) : ZMod n.minFac) ∣ n := orderOf_dvd_of_pow_eq_one h1
  have ho2 : orderOf ((2 : ℕ) : ZMod n.minFac) ∣ n.minFac - 1 := ZMod.orderOf_dvd_card_sub_one hne0
  have hone : orderOf ((2 : ℕ) : ZMod n.minFac) = 1 := by
    by_contra h'
    have qq := Nat.minFac_prime h'
    have hq1 := dvd_trans (Nat.minFac_dvd _) ho1
    have hq2 := Nat.le_of_dvd (by have := pp.two_le; omega) (dvd_trans (Nat.minFac_dvd _) ho2)
    have hq3 := Nat.minFac_le_of_dvd qq.two_le hq1
    have := pp.two_le
    omega
  rw [orderOf_eq_one_iff] at hone
  have hz : ((1 : ℕ) : ZMod n.minFac) = 0 := by
    push_cast at hone
    push_cast
    linear_combination hone
  have hd1 := (ZMod.natCast_eq_zero_iff _ _).mp hz
  have := pp.two_le
  have := Nat.le_of_dvd one_pos hd1
  omega`;

/**
 * n² ∣ 2ⁿ + 1 ⇒ n = 1 or n = 3 (IMO 1990, problem 3). n is odd; its least prime factor p has
 * 2 ^ gcd(2n, p − 1) ≡ 1 with gcd(2n, p − 1) ∣ 2 (n is coprime to p − 1), so p ∣ 3; lifting the
 * exponent (padicValNat.pow_add_pow) gives v₃(2ⁿ + 1) = 1 + v₃(n) ≥ 2·v₃(n), so n = 3m with 3 ∤ m;
 * the least prime factor q of m has 2 ^ gcd(6m, q − 1) ≡ 1 with that gcd ∣ 6, so q ∣ 63 and q = 7,
 * but 2 ^ (3m) ≡ 1 (mod 7), not −1.
 */
const KEY_SQUARE = String.raw`have self_dvd_key_ : ∀ n : ℕ, n ≠ 0 → n ^ 2 ∣ 2 ^ n + 1 → n = 1 ∨ n = 3 := by
  intro n hn0 h
  have hdn : n ∣ 2 ^ n + 1 := dvd_trans (dvd_pow_self n (by norm_num)) h
  have hodd : ¬ 2 ∣ n := by
    intro h2
    have h3 : 2 ∣ 2 ^ n + 1 := dvd_trans h2 hdn
    have h4 : 2 ∣ 2 ^ n := dvd_pow_self 2 hn0
    have h5 := (Nat.dvd_add_right h4).mp h3
    omega
  have hord : ∀ q : ℕ, q.Prime → q ∣ n → ∀ e : ℕ, (n * 2).gcd (q - 1) ∣ e → q ∣ 2 ^ e - 1 := by
    intro q hq hqn e he
    have := Fact.mk hq
    have h1 : (2 : ZMod q) ^ n = -1 := by
      have h0 : ((2 ^ n + 1 : ℕ) : ZMod q) = 0 := (ZMod.natCast_eq_zero_iff _ _).mpr (dvd_trans hqn hdn)
      push_cast at h0
      linear_combination h0
    have h2 : (2 : ZMod q) ^ (n * 2) = 1 := by
      rw [pow_mul, h1]
      norm_num
    have h20 : (2 : ZMod q) ≠ 0 := by
      intro h0
      rw [h0, zero_pow hn0] at h1
      exact absurd h1.symm (neg_ne_zero.mpr one_ne_zero)
    have h3 : (2 : ZMod q) ^ (q - 1) = 1 := ZMod.pow_card_sub_one_eq_one h20
    have h4 : (2 : ZMod q) ^ (n * 2).gcd (q - 1) = 1 := pow_gcd_eq_one.mpr ⟨h2, h3⟩
    obtain ⟨c, rfl⟩ := he
    have h5 : (2 : ZMod q) ^ ((n * 2).gcd (q - 1) * c) = 1 := by rw [pow_mul, h4, one_pow]
    rw [← ZMod.natCast_eq_zero_iff, Nat.cast_sub Nat.one_le_two_pow]
    push_cast
    rw [h5, sub_self]
  by_contra hne
  rw [not_or] at hne
  obtain ⟨hn1, hn3⟩ := hne
  have hp := Nat.minFac_prime hn1
  have hcop : n.Coprime (n.minFac - 1) :=
    Nat.coprime_of_lt_minFac (by have := hp.two_le; omega) (by have := hp.two_le; omega)
  have h3n : 3 ∣ n := by
    have h1 := hord _ hp (Nat.minFac_dvd n) 2 (by
      rw [hcop.gcd_mul_left_cancel]
      exact Nat.gcd_dvd_left _ _)
    have h3 : n.minFac ∣ 3 := by simpa using h1
    have hp3 := (Nat.prime_dvd_prime_iff_eq hp Nat.prime_three).mp h3
    exact hp3 ▸ Nat.minFac_dvd n
  have := Fact.mk Nat.prime_three
  have hv : padicValNat 3 (2 ^ n + 1) = 1 + padicValNat 3 n := by
    have h1 := padicValNat.pow_add_pow (x := 2) (y := 1) (p := 3) (by decide) (by norm_num) (by norm_num)
      (n := n) (Nat.odd_iff.mpr (by omega))
    rw [one_pow] at h1
    rw [h1]
    norm_num
  have ha1 : 1 ≤ padicValNat 3 n := one_le_padicValNat_of_dvd hn0 h3n
  have ha2 : padicValNat 3 n ≤ 1 := by
    have h1 : (3 ^ padicValNat 3 n) ^ 2 ∣ 2 ^ n + 1 := dvd_trans (pow_dvd_pow_of_dvd pow_padicValNat_dvd 2) h
    rw [← pow_mul, padicValNat_dvd_iff_le (by positivity), hv] at h1
    omega
  obtain ⟨m, rfl⟩ := h3n
  have hm3 : ¬ 3 ∣ m := by
    rintro ⟨k, rfl⟩
    have h9 : 3 ^ 2 ∣ 3 * (3 * k) := ⟨k, by ring⟩
    have := (padicValNat_dvd_iff_le hn0).mp h9
    omega
  have hm1 : m ≠ 1 := by
    rintro rfl
    exact hn3 (by norm_num)
  have hm0 : m ≠ 0 := by
    rintro rfl
    exact hn0 (by norm_num)
  have hq := Nat.minFac_prime hm1
  have hcop2 : m.Coprime (m.minFac - 1) :=
    Nat.coprime_of_lt_minFac (by have := hq.two_le; omega) (by have := hq.two_le; omega)
  have hqn : m.minFac ∣ 3 * m := Dvd.dvd.mul_left (Nat.minFac_dvd m) 3
  have h63 : m.minFac ∣ 2 ^ 6 - 1 := hord _ hq hqn 6 (by
    rw [show 3 * m * 2 = m * 6 by ring, hcop2.gcd_mul_left_cancel]
    exact Nat.gcd_dvd_left _ _)
  have hq3 : m.minFac ≠ 3 := fun h3 => hm3 (h3 ▸ Nat.minFac_dvd m)
  have h7 : m.minFac = 7 := by
    have h1 : m.minFac ∣ 3 * (3 * 7) := by
      norm_num at h63 ⊢
      exact h63
    rcases (Nat.Prime.dvd_mul hq).mp h1 with h2 | h2
    · exact absurd ((Nat.prime_dvd_prime_iff_eq hq Nat.prime_three).mp h2) hq3
    · rcases (Nat.Prime.dvd_mul hq).mp h2 with h2 | h2
      · exact absurd ((Nat.prime_dvd_prime_iff_eq hq Nat.prime_three).mp h2) hq3
      · exact (Nat.prime_dvd_prime_iff_eq hq (by norm_num)).mp h2
  have h7n : 7 ∣ 2 ^ (3 * m) + 1 := dvd_trans (h7 ▸ hqn) hdn
  have hmod : (2 ^ (3 * m) + 1) % 7 = 2 := by
    rw [pow_mul, Nat.add_mod, Nat.pow_mod]
    norm_num
  omega`;

function squareScripts(kind: SelfDivisorShape["kind"]): string[] {
  const viaKey = (h: string) => `${KEY} _ (by omega) ${h}`;
  const back = "by rcases hval_ with rfl | rfl <;> norm_num";
  const glue: Partial<Record<SelfDivisorShape["kind"], string>> = {
    iff: `intros\nexact ⟨fun hdvd_ => by have hval_ := ${viaKey("hdvd_")}; omega, fun hval_ => ${back}⟩`,
    iff_rev: `intros\nexact ⟨fun hval_ => ${back}, fun hdvd_ => by have hval_ := ${viaKey("hdvd_")}; omega⟩`,
    eq: `have hflip_ : ∀ n : ℕ, n ^ 2 ∣ 2 ^ n + 1 → n ≠ 0 → n = 1 ∨ n = 3 := fun n h h0 => ${KEY} n h0 h\nintros\nhave hval_ := hflip_ _ ‹_ ∣ _› (by omega)\nomega`,
    set: `ext n\nconstructor\n· rintro ⟨hpos_, hdvd_⟩\n  rcases ${viaKey("hdvd_")} with rfl | rfl <;> simp\n· intro hmem_\n  have hval_ : n = 1 ∨ n = 3 := by\n    rcases hmem_ with rfl | rfl\n    · omega\n    · omega\n  rcases hval_ with rfl | rfl <;> exact ⟨by norm_num, by norm_num⟩`,
  };
  const g = glue[kind];
  return g ? [`${KEY_SQUARE}\n${g}`] : [];
}

/** The proof of a statement of this kind (empty when it is not one). */
export function selfDivisorScripts(theoremType: string): string[] {
  const s = selfDivisorShape(theoremType);
  if (!s) return [];
  if (s.family === "sq_two_pow_add_one") return squareScripts(s.kind);
  const two = s.family === "two_pow_sub_one";
  const key = two ? KEY_TWO_POW : keyPowPred(s.base);
  // the second family's lemma needs n ≠ 0, which the statement gives in some form (0 < n, 1 ≤ n, n ≠ 0)
  const apply = (h: string) => (two ? `${KEY} _ (by omega) ${h}` : `${KEY} _ ${h}`);
  const back = "by subst hone_; norm_num";
  const glue: Record<SelfDivisorShape["kind"], string> = {
    iff: `intros\nexact ⟨fun hdvd_ => ${apply("hdvd_")}, fun hone_ => ${back}⟩`,
    iff_rev: `intros\nexact ⟨fun hone_ => ${back}, fun hdvd_ => ${apply("hdvd_")}⟩`,
    eq: `intros\nexact ${apply("‹_ ∣ _›")}`,
    not: `intros\nintro hdvd_\nhave hone_ := ${apply("hdvd_")}\nomega`,
    set: `ext n\nconstructor\n· rintro ⟨hpos_, hdvd_⟩\n  exact ${apply("hdvd_")}\n· intro hone_\n  obtain rfl : n = 1 := hone_\n  exact ⟨by norm_num, by norm_num⟩`,
  };
  return [`${key}\n${glue[s.kind]}`];
}
