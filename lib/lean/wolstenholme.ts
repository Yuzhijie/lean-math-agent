/**
 * Wolstenholme's theorem, for the statements that are it in disguise — a session's problem:
 * "D_p = (2p − 1)! − p!·(p − 1)!; the largest K with p ^ K ∣ D_p for every prime p ≥ 5" (K = 4:
 * D_p = p!·(p − 1)!·(C(2p − 1, p − 1) − 1), and C(2p − 1, p − 1) ≡ 1 mod p³). Mathlib does not
 * have the theorem, no search finds it, and nothing about it can be decided or bounded — the
 * statement is about every prime. The program writes the proof out:
 *
 *   g(x) = (x + 1)(x + 2)…(x + p − 1) = c₀ + c₁x + c₂x² + x³·q(x) over ℤ;
 *   g(−p) = g(0) (the factors in reverse, p − 1 of them: an even number of signs), so
 *   c₁ = c₂·p − p²·q(−p); modulo p the polynomial is x ^ (p − 1) − 1 (the same degree, both monic,
 *   the same p − 1 roots), so p ∣ c₂ for p ≥ 5; hence p² ∣ c₁ and p³ ∣ g(p) − g(0).
 *
 * WOLSTENHOLME_LEMMA — three `have`s: wol_core (p³ ∣ ∏ (p + k) − ∏ k), wol_int and wol_nat
 * (p⁴ ∣ (2p − 1)! − p!·(p − 1)!, over ℤ with casts and over ℕ). Then a glue for how the
 * statement is put. Pure: a statement in, a tactic script out (the "order" stage verifies it).
 *
 * Checked in Lean 4.33.1 + Mathlib (axioms propext, Classical.choice, Quot.sound).
 */

export const WOLSTENHOLME_LEMMA = String.raw`have wol_core : ∀ p : ℕ, p.Prime → 5 ≤ p →
    (p : ℤ) ^ 3 ∣ (∏ i ∈ Finset.range (p - 1), ((p : ℤ) + ((i : ℤ) + 1))) - ∏ i ∈ Finset.range (p - 1), ((i : ℤ) + 1) := by
  intro p hp h5
  open Polynomial in
  classical
  have := Fact.mk hp
  set n := p - 1 with hn
  have hnp : n + 1 = p := by omega
  let g : ℤ[X] := ∏ i ∈ Finset.range n, (X + C ((i : ℤ) + 1))
  have hgp : g.eval (p : ℤ) = ∏ i ∈ Finset.range n, ((p : ℤ) + ((i : ℤ) + 1)) := by
    simp [g, eval_prod]
  have hg0 : g.eval 0 = ∏ i ∈ Finset.range n, ((i : ℤ) + 1) := by
    simp [g, eval_prod]
  have hodd : Odd p := hp.odd_of_ne_two (by omega)
  have hneven : Even n := by
    obtain ⟨k, hk⟩ := hodd
    exact ⟨k, by omega⟩
  have hgn : g.eval (-(p : ℤ)) = ∏ i ∈ Finset.range n, ((i : ℤ) + 1) := by
    have h1 : g.eval (-(p : ℤ)) = ∏ i ∈ Finset.range n, (-(((n - 1 - i : ℕ) : ℤ) + 1)) := by
      simp only [g, eval_prod, eval_add, eval_X, eval_C]
      refine Finset.prod_congr rfl (fun i hi => ?_)
      have hi' := Finset.mem_range.mp hi
      have : ((n - 1 - i : ℕ) : ℤ) = (p : ℤ) - 2 - i := by
        rw [Nat.cast_sub (by omega), Nat.cast_sub (by omega)]
        push_cast
        have : (n : ℤ) = (p : ℤ) - 1 := by
          rw [hn, Nat.cast_sub (by omega)]
          simp
        linarith
      rw [this]
      ring
    rw [h1, Finset.prod_neg, Finset.card_range, hneven.neg_one_pow, one_mul]
    exact Finset.prod_range_reflect (fun j => ((j : ℤ) + 1)) n
  -- the three lowest coefficients and the rest
  obtain ⟨q, hq⟩ : X ^ 3 ∣ g - (C (g.coeff 0) + C (g.coeff 1) * X + C (g.coeff 2) * X ^ 2) := by
    rw [X_pow_dvd_iff]
    intro d hd
    interval_cases d <;>
      first
        | (simp [coeff_X, coeff_X_pow]; done)
        | (simp only [coeff_sub, coeff_add, coeff_C_mul, coeff_C, coeff_X, coeff_X_pow]; norm_num; done)
  have hdec : ∀ x : ℤ, g.eval x = g.coeff 0 + g.coeff 1 * x + g.coeff 2 * x ^ 2 + x ^ 3 * q.eval x := by
    intro x
    have := congrArg (eval x) hq
    simp only [eval_sub, eval_add, eval_mul, eval_C, eval_X, eval_pow] at this
    linarith
  have hc0 : g.coeff 0 = g.eval 0 := by rw [coeff_zero_eq_eval_zero]
  -- Lagrange: modulo p the polynomial is X ^ (p - 1) - 1
  have hmap : g.map (Int.castRingHom (ZMod p)) = X ^ n - C 1 := by
    have hmon : (g.map (Int.castRingHom (ZMod p))).Monic :=
      (monic_prod_of_monic _ _ (fun i _ => monic_X_add_C _)).map _
    have hdeg : (g.map (Int.castRingHom (ZMod p))).natDegree = n := by
      rw [(monic_prod_of_monic _ _ (fun i _ => monic_X_add_C _)).natDegree_map,
        natDegree_prod_of_monic _ _ (fun i _ => monic_X_add_C _),
        Finset.sum_congr rfl (fun i _ => natDegree_X_add_C _)]
      simp
    have hn0 : n ≠ 0 := by omega
    have hmon2 : (X ^ n - C (1 : ZMod p)).Monic := monic_X_pow_sub_C 1 hn0
    have hdeg2 : (X ^ n - C (1 : ZMod p)).natDegree = n := natDegree_X_pow_sub_C
    refine eq_of_degree_sub_lt_of_eval_finset_eq (Finset.univ.erase (0 : ZMod p)) ?_ ?_
    · rw [Finset.card_erase_of_mem (Finset.mem_univ _), Finset.card_univ, ZMod.card]
      have h1 := degree_sub_lt_left (p := g.map (Int.castRingHom (ZMod p))) (q := X ^ n - C (1 : ZMod p))
        (by rw [degree_eq_natDegree hmon.ne_zero, degree_eq_natDegree hmon2.ne_zero, hdeg, hdeg2])
        hmon.ne_zero (by rw [hmon.leadingCoeff, hmon2.leadingCoeff])
      rw [degree_eq_natDegree hmon.ne_zero, hdeg] at h1
      rw [← hn]
      exact h1
    · intro x hx
      have hx0 : x ≠ 0 := (Finset.mem_erase.mp hx).1
      rw [eval_sub, eval_pow, eval_X, eval_C, hn, ZMod.pow_card_sub_one_eq_one hx0, sub_self]
      simp only [g, Polynomial.map_prod, Polynomial.map_add, map_X, map_C, eval_prod, eval_add, eval_X, eval_C]
      -- the factor with i + 1 = (-x).val vanishes
      have hv : 0 < (-x).val := ZMod.val_pos.mpr (neg_ne_zero.mpr hx0)
      have hlt : (-x).val < p := ZMod.val_lt _
      refine Finset.prod_eq_zero (i := (-x).val - 1) (Finset.mem_range.mpr (by omega)) ?_
      have : (((((-x).val - 1 : ℕ) : ℤ) + 1 : ℤ) : ZMod p) = -x := by
        have h2 : ((((-x).val - 1 : ℕ) : ℤ) + 1 : ℤ) = (((-x).val : ℕ) : ℤ) := by
          rw [Nat.cast_sub (by omega)]
          simp
        rw [h2]
        simp
      simp only [eq_intCast, Int.cast_add, Int.cast_natCast, Int.cast_one] at this ⊢
      rw [this]
      ring
  have hc2 : (p : ℤ) ∣ g.coeff 2 := by
    rw [← ZMod.intCast_zmod_eq_zero_iff_dvd]
    have := congrArg (fun f : (ZMod p)[X] => f.coeff 2) hmap
    simp only [coeff_map, eq_intCast, coeff_sub, coeff_X_pow, coeff_C] at this
    rw [this]
    have h2n : (2 : ℕ) ≠ n := by omega
    simp [h2n]
  obtain ⟨c, hc⟩ := hc2
  -- g(-p) = g(0) gives the linear coefficient modulo p ^ 2
  have e1 := hdec (-(p : ℤ))
  have e2 := hdec (p : ℤ)
  rw [hgn, ← hg0, ← hc0] at e1
  rw [hgp] at e2
  have hpz : (p : ℤ) ≠ 0 := by exact_mod_cast hp.ne_zero
  have hc1 : g.coeff 1 = (p : ℤ) ^ 2 * (c - q.eval (-(p : ℤ))) := by
    have h : (p : ℤ) * g.coeff 1 = (p : ℤ) * ((p : ℤ) ^ 2 * (c - q.eval (-(p : ℤ)))) := by
      rw [hc] at e1
      linear_combination e1
    exact mul_left_cancel₀ hpz h
  rw [← hg0, ← hc0]
  refine ⟨(c - q.eval (-(p : ℤ))) + c + q.eval (p : ℤ), ?_⟩
  rw [e2, hc1, hc]
  ring
have wol_int : ∀ p : ℕ, p.Prime → 5 ≤ p →
    (p : ℤ) ^ 4 ∣ (((2 * p - 1).factorial : ℕ) : ℤ) - ((p.factorial : ℕ) : ℤ) * (((p - 1).factorial : ℕ) : ℤ) := by
  intro p hp h5
  have h1 : (2 * p - 1).factorial = p.factorial * ∏ i ∈ Finset.range (p - 1), (p + 1 + i) := by
    rw [← Nat.ascFactorial_eq_prod_range, Nat.factorial_mul_ascFactorial]
    congr 1
    omega
  have h2 : (p - 1).factorial = ∏ i ∈ Finset.range (p - 1), (i + 1) := Nat.factorial_eq_prod_range_add_one _
  have h3 : p.factorial = p * (p - 1).factorial := by
    conv_lhs => rw [show p = (p - 1) + 1 by omega, Nat.factorial_succ]
    congr 1
    omega
  have h4 : (((2 * p - 1).factorial : ℕ) : ℤ) - ((p.factorial : ℕ) : ℤ) * (((p - 1).factorial : ℕ) : ℤ)
      = ((p.factorial : ℕ) : ℤ) * ((∏ i ∈ Finset.range (p - 1), ((p : ℤ) + ((i : ℤ) + 1))) - ∏ i ∈ Finset.range (p - 1), ((i : ℤ) + 1)) := by
    rw [h1, mul_sub]
    congr 1
    · push_cast
      congr 1
      refine Finset.prod_congr rfl (fun i _ => ?_)
      ring
    · rw [h2]
      push_cast
      rfl
  rw [h4, pow_succ', h3]
  push_cast
  rw [mul_assoc]
  exact mul_dvd_mul_left _ (Dvd.dvd.mul_left (wol_core p hp h5) _)
have wol_nat : ∀ p : ℕ, p.Prime → 5 ≤ p →
    p ^ 4 ∣ (2 * p - 1).factorial - p.factorial * (p - 1).factorial := by
  intro p hp h5
  have hle : p.factorial * (p - 1).factorial ≤ (2 * p - 1).factorial := by
    have := Nat.factorial_mul_factorial_dvd_factorial_add p (p - 1)
    rw [show p + (p - 1) = 2 * p - 1 by omega] at this
    exact Nat.le_of_dvd (Nat.factorial_pos _) this
  have := wol_int p hp h5
  rw [← Int.natCast_dvd_natCast]
  push_cast [Nat.cast_sub hle]
  exact_mod_cast this`;

export interface WolstenholmeShape {
  /** "greatest": `IsGreatest {K | [0 < K ∧] ∀ p, … → p ^ K ∣ D} 4`; "dvd": `… → p ^ e ∣ D` with e ≤ 4 */
  kind: "greatest" | "dvd";
  /** the difference is written over ℤ (with casts) */
  int: boolean;
  /** greatest: the set also asks 0 < K */
  positive?: boolean;
  /** dvd: the exponent */
  exponent?: number;
}

const ID = String.raw`[A-Za-z_][\w']*`;

export function wolstenholmeShape(theoremType: string): WolstenholmeShape | undefined {
  const t = theoremType.replace(/^\s*:\s*/, "").replace(/\s+/g, " ").trim();
  if (!/factorial/.test(t) || t.split("∣").length !== 2) return undefined;
  const pm = t.match(new RegExp(String.raw`2 \* (${ID}) - 1\b`));
  if (!pm) return undefined;
  const p = pm[1];
  const fact = (x: string) => new RegExp(String.raw`Nat\.factorial \(?${x}\)?(?![\w.])|\(?${x}\)?\.factorial`);
  // the three factorials, the product of two of them taken off the first, the variable a prime from 5 on
  if (!fact(String.raw`\(?2 \* ${p} - 1\)?`).test(t) || !fact(String.raw`\(${p} - 1\)`).test(t)) return undefined;
  if (!new RegExp(String.raw`Nat\.factorial ${p}\b|\b${p}\.factorial`).test(t)) return undefined;
  if (!new RegExp(String.raw`Nat\.Prime ${p}\b|\b${p}\.Prime`).test(t)) return undefined;
  if (!new RegExp(String.raw`5 ≤ ${p}\b|${p} ≥ 5|4 < ${p}\b|${p} > 4`).test(t)) return undefined;
  if (!/\) - |\)\) - |factorial - /.test(t) || !/\*/.test(t.replace(new RegExp(String.raw`2 \* ${p}`, "g"), ""))) return undefined;
  const int = /ℤ/.test(t);
  const base = String.raw`\(?${p}(?: : ℤ)?\)?`;
  const g = t.match(new RegExp(String.raw`^IsGreatest \{ ?(${ID}) ?(?:: ?ℕ ?)?\| ?(.*)\} 4$`));
  if (g) {
    const K = g[1];
    if (!new RegExp(String.raw`${base} \^ ${K} ∣`).test(g[2])) return undefined;
    const positive = new RegExp(String.raw`^\(?(?:0 < ${K}|${K} > 0|1 ≤ ${K}|${K} ≥ 1)\)? ∧`).test(g[2]);
    if (!positive && !/^∀/.test(g[2])) return undefined;
    return { kind: "greatest", int, positive };
  }
  if (/IsGreatest|IsLeast|∃|↔|¬/.test(t)) return undefined;
  const e = t.match(new RegExp(String.raw`${base}(?: \^ (\d+))? ∣`));
  if (!e) return undefined;
  const exponent = e[1] ? Number(e[1]) : 1;
  if (exponent < 1 || exponent > 4) return undefined;
  return { kind: "dvd", int, exponent };
}

/** The proof of such a statement (empty when it is not one). */
export function wolstenholmeScripts(theoremType: string): string[] {
  const s = wolstenholmeShape(theoremType);
  if (!s) return binomialScripts(theoremType);
  const key = s.int ? "wol_int" : "wol_nat";
  const five = s.int ? "(5 : ℤ)" : "5";
  const glue =
    s.kind === "dvd"
      ? [`intros`, `exact (pow_dvd_pow _ (by norm_num : ${s.exponent} ≤ 4)).trans (by simpa using ${key} _ (by assumption) (by omega))`]
      : [
          `constructor`,
          ...(s.positive ? [`· refine ⟨by norm_num, ?_⟩`, `  intro p h1 h2`] : [`· intro p h1 h2`]),
          `  exact ${key} p (by assumption) (by omega)`,
          s.positive ? `· rintro K ⟨hK0, hK⟩` : `· intro K hK`,
          `  by_contra hgt`,
          // at p = 5 the difference is 360000 = 5 ^ 4 · 576
          `  have h5 := hK 5 (by norm_num) (by norm_num)`,
          `  have h55 : ${five} ^ 5 ∣ ${five} ^ K := pow_dvd_pow _ (by omega)`,
          `  have hbad := h55.trans h5`,
          `  norm_num [Nat.factorial] at hbad`,
        ];
  return [`${WOLSTENHOLME_LEMMA}\n${glue.join("\n")}`];
}

// ── the binomial form ─────────────────────────────────────────────────────────────────────────

/**
 * C(2p − 1, p − 1) ≡ 1 (mod p³) for a prime p ≥ 5 — the theorem as it is usually stated (a session:
 * "the remainder of C(2p − 1, p − 1) on division by p³"; the model's agent loop searched Mathlib for
 * the theorem's name four times and wrote no proof — the library does not have it). From wol_nat:
 * C · (p − 1)! · p! = (2p − 1)!, so p⁴ ∣ (C − 1) · p · (p − 1)!², and (p − 1)! is prime to p.
 *
 * Read: binders `(p : ℕ) (hp : p.Prime) (h5 : 5 ≤ p)` before the colon (the hypotheses in either
 * order, under any names, the bound also as `p ≥ 5`, `4 < p`, `p > 4`) or the same as `∀ p : ℕ, … → … →`;
 * the claim as `Nat.choose (2 * p - 1) (p - 1) % p ^ e = 1`, `… ≡ 1 [MOD p ^ e]` or
 * `p ^ e ∣ Nat.choose (2 * p - 1) (p - 1) - 1`, e from 1 to 3 (`p` for e = 1), the coefficient also
 * as `(2 * p - 1).choose (p - 1)`. Not read: C(2p, p) ≡ 2, the exponent 4 (false in general), a prime
 * below 5, the harmonic-sum form.
 */
export interface WolstenholmeBinomialShape {
  p: string;
  form: "mod" | "modeq" | "dvd";
  exponent: number;
  /** The variable and its two hypotheses stand after the colon as `∀ p : ℕ, … → … →`. */
  universal: boolean;
}

export function wolstenholmeBinomialShape(theoremType: string): WolstenholmeBinomialShape | undefined {
  const t = theoremType.replace(/\s+/g, " ").trim();
  if (!/choose/.test(t)) return undefined;
  const prime = (p: string) => String.raw`(?:Nat\.Prime ${p}|${p}\.Prime)`;
  const bound = (p: string) => String.raw`(?:5 ≤ ${p}|${p} ≥ 5|4 < ${p}|${p} > 4)`;
  let p: string;
  let claim: string;
  let universal = false;
  let m = t.match(new RegExp(String.raw`^\((${ID}) : ℕ\) \(${ID} : ([^)]+)\) \(${ID} : ([^)]+)\) : (.+)$`));
  if (m) {
    p = m[1];
    const hyps = [m[2].trim(), m[3].trim()];
    const isPrime = (h: string) => new RegExp(`^${prime(p)}$`).test(h);
    const isBound = (h: string) => new RegExp(`^${bound(p)}$`).test(h);
    if (!((isPrime(hyps[0]) && isBound(hyps[1])) || (isBound(hyps[0]) && isPrime(hyps[1])))) return undefined;
    claim = m[4];
  } else {
    m = t.match(new RegExp(String.raw`^:? ?∀ (${ID}) : ℕ, (.+?) → (.+?) → (.+)$`));
    if (!m) return undefined;
    p = m[1];
    const hyps = [m[2].trim(), m[3].trim()];
    const isPrime = (h: string) => new RegExp(`^${prime(p)}$`).test(h);
    const isBound = (h: string) => new RegExp(`^${bound(p)}$`).test(h);
    if (!((isPrime(hyps[0]) && isBound(hyps[1])) || (isBound(hyps[0]) && isPrime(hyps[1])))) return undefined;
    claim = m[4];
    universal = true;
  }
  const C = String.raw`\(?(?:Nat\.choose \(2 \* ${p} - 1\) \(${p} - 1\)|\(2 \* ${p} - 1\)\.choose \(${p} - 1\))\)?`;
  const P = String.raw`\(?${p}(?: \^ (\d+))?\)?`;
  const forms: [WolstenholmeBinomialShape["form"], RegExp][] = [
    ["mod", new RegExp(`^${C} % ${P} = 1$`)],
    ["modeq", new RegExp(`^${C} ≡ 1 \\[MOD ${P}\\]$`)],
    ["dvd", new RegExp(`^${P} ∣ ${C} - 1$`)],
  ];
  for (const [form, re] of forms) {
    const f = claim.trim().match(re);
    if (!f) continue;
    const exponent = f[1] ? Number(f[1]) : 1;
    if (exponent < 1 || exponent > 3) return undefined;
    return { p, form, exponent, universal };
  }
  return undefined;
}

function binomialScripts(theoremType: string): string[] {
  const s = wolstenholmeBinomialShape(theoremType);
  if (!s) return [];
  const p = s.universal ? "p" : s.p;
  const glue = [
    ...(s.universal ? ["intro p wh1 wh2"] : []),
    `have wp : ${p}.Prime := by assumption`,
    `have w5 : 5 ≤ ${p} := by omega`,
    `have hw := wol_nat ${p} wp w5`,
    `have hC : Nat.choose (2 * ${p} - 1) (${p} - 1) * (${p} - 1).factorial * ${p}.factorial = (2 * ${p} - 1).factorial := by`,
    `  have h := Nat.choose_mul_factorial_mul_factorial (show ${p} - 1 ≤ 2 * ${p} - 1 by omega)`,
    `  rwa [show 2 * ${p} - 1 - (${p} - 1) = ${p} by omega] at h`,
    `have hpos : 1 ≤ Nat.choose (2 * ${p} - 1) (${p} - 1) := Nat.choose_pos (by omega)`,
    `have hfac : ${p}.factorial = ${p} * (${p} - 1).factorial := (Nat.mul_factorial_pred wp.pos.ne').symm`,
    // (C − 1) · p · (p − 1)!² is the difference of the lemma
    `have he : (2 * ${p} - 1).factorial - ${p}.factorial * (${p} - 1).factorial = ${p} * ((Nat.choose (2 * ${p} - 1) (${p} - 1) - 1) * ((${p} - 1).factorial ^ 2)) := by`,
    `  obtain ⟨c, hc⟩ : ∃ c, Nat.choose (2 * ${p} - 1) (${p} - 1) = c + 1 := ⟨_, (Nat.sub_add_cancel hpos).symm⟩`,
    `  rw [← hC, hfac, hc, Nat.add_sub_cancel]`,
    `  have : (c + 1) * (${p} - 1).factorial * (${p} * (${p} - 1).factorial) = ${p} * (c * (${p} - 1).factorial ^ 2) + ${p} * (${p} - 1).factorial * (${p} - 1).factorial := by ring`,
    `  rw [this, Nat.add_sub_cancel]`,
    `rw [he, show ${p} ^ 4 = ${p} * ${p} ^ 3 by ring] at hw`,
    `have h3 : ${p} ^ 3 ∣ (Nat.choose (2 * ${p} - 1) (${p} - 1) - 1) * ((${p} - 1).factorial ^ 2) := Nat.dvd_of_mul_dvd_mul_left wp.pos hw`,
    `have hcop : Nat.Coprime ${p} (${p} - 1).factorial := (Nat.Prime.coprime_iff_not_dvd wp).2 (fun h => by have := (wp.dvd_factorial).1 h; omega)`,
    `have hd : ${p} ^ 3 ∣ Nat.choose (2 * ${p} - 1) (${p} - 1) - 1 := (Nat.Coprime.pow 3 2 hcop).dvd_of_dvd_mul_right h3`,
    `have hde : ${p} ^ ${s.exponent} ∣ Nat.choose (2 * ${p} - 1) (${p} - 1) - 1 := (pow_dvd_pow ${p} (by norm_num : ${s.exponent} ≤ 3)).trans hd`,
    ...(s.exponent === 1 ? [`rw [pow_one] at hde`] : []),
    ...(s.form === "dvd"
      ? ["exact hde"]
      : s.form === "modeq"
        ? ["exact ((Nat.modEq_iff_dvd' hpos).2 hde).symm"]
        : [
            "obtain ⟨k, hk⟩ := hde",
            `have hCk : Nat.choose (2 * ${p} - 1) (${p} - 1) = ${s.exponent === 1 ? p : `${p} ^ ${s.exponent}`} * k + 1 := by rw [← hk]; exact (Nat.sub_add_cancel hpos).symm`,
            "rw [hCk, Nat.mul_add_mod]",
            `exact Nat.mod_eq_of_lt (${s.exponent === 1 ? "by omega" : `Nat.one_lt_pow (by norm_num) (by omega)`})`,
          ]),
  ];
  return [`${WOLSTENHOLME_LEMMA}\n${glue.join("\n")}`];
}
