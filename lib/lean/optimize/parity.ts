/**
 * Families with pairwise even intersections — "any two different members meet in an even number of
 * elements", with or without "every member has even size" (Eventown). The compatible subsets
 * cannot be coloured with M colours (Eventown on 7 points; a session's statement: no condition on
 * the sizes, 7 points, at most 9), and the plain search for a family of M + 1 members is over a
 * hundred thousand nodes. The bound is linear algebra over 𝔽₂, the same for every ground set:
 *
 *   with k members of odd size, |F| ≤ k + 2 ^ ⌊(n − k) / 2⌋ and k ≤ n.
 *
 * The odd members' indicator vectors have the identity as Gram matrix (independent: they span a
 * k-dimensional Wo); the even members are orthogonal to every member, themselves included, so their
 * span We lies in the orthogonal complement of Wo ⊔ We, and Wo ⊓ We = 0: k + 2 dim We ≤ n; the even
 * members are different vectors of We, at most 2 ^ dim We. PARITY_LEMMA is that proof as one `have`
 * over any type (Mathlib: LinearMap.BilinForm.finrank_orthogonal for the dot product); the script
 * then reads the statement's own conditions by a decided bridge over the ground set's subsets
 * (however they are spelled), and ends with arithmetic over k.
 *
 * Checked in Lean 4.33.1 + Mathlib (axioms propext, Classical.choice, Quot.sound).
 */
import { hypPattern, opening, unaryArg, type FamilyGraph, type FamilyStatement } from "./family";

export const PARITY_LEMMA = String.raw`have even_family_bound : ∀ {α : Type} [DecidableEq α] (U : Finset α) (F : Finset (Finset α)),
    (∀ A ∈ F, A ⊆ U) → (∀ A ∈ F, ∀ B ∈ F, A ≠ B → Even (A ∩ B).card) →
    (F.filter (fun A => Odd A.card)).card ≤ U.card ∧
    F.card ≤ (F.filter (fun A => Odd A.card)).card + 2 ^ ((U.card - (F.filter (fun A => Odd A.card)).card) / 2) := by
  intro α _ U F hsub heven
  classical
  let v : Finset α → (U → ZMod 2) := fun A x => if (x : α) ∈ A then 1 else 0
  have hdot : ∀ A B, A ⊆ U → B ⊆ U → (∑ x : U, v A x * v B x) = ((A ∩ B).card : ZMod 2) := by
    intro A B hA hB
    have : ∀ x : U, v A x * v B x = if (x : α) ∈ A ∩ B then 1 else 0 := by
      intro x; simp only [v, Finset.mem_inter]; split_ifs <;> simp_all
    simp only [this]
    rw [Finset.sum_coe_sort U (fun x => if x ∈ A ∩ B then (1 : ZMod 2) else 0), Finset.sum_boole,
      Finset.filter_mem_eq_inter, Finset.inter_eq_right.mpr (Finset.inter_subset_left.trans hA)]
  have hinj : ∀ A B, A ⊆ U → B ⊆ U → v A = v B → A = B := by
    intro A B hA hB h
    ext x
    by_cases hx : x ∈ U
    · have := congrFun h ⟨x, hx⟩
      simp only [v] at this
      by_cases h1 : x ∈ A <;> by_cases h2 : x ∈ B <;> simp_all
    · exact ⟨fun h1 => absurd (hA h1) hx, fun h2 => absurd (hB h2) hx⟩
  let Bf : LinearMap.BilinForm (ZMod 2) (U → ZMod 2) := Matrix.toBilin' (1 : Matrix U U (ZMod 2))
  have hB : ∀ x y : U → ZMod 2, Bf x y = ∑ i : U, x i * y i := by
    intro x y
    simp [Bf, Matrix.toBilin'_apply', dotProduct]
  have hnd : Bf.Nondegenerate := Matrix.nondegenerate_toBilin'_iff.mpr (Matrix.nondegenerate_of_det_ne_zero (by simp))
  set Fo := F.filter (fun A => Odd A.card) with hFo
  set Fe := F.filter (fun A => ¬ Odd A.card) with hFe
  have hmo : ∀ A ∈ Fo, A ∈ F ∧ Odd A.card := fun A h => Finset.mem_filter.mp h
  have hme : ∀ A ∈ Fe, A ∈ F ∧ ¬ Odd A.card := fun A h => Finset.mem_filter.mp h
  -- Gram matrix on the odd members is the identity
  have hgram : ∀ i j : Fo, Bf (v i) (v j) = if i = j then 1 else 0 := by
    intro i j
    rw [hB, hdot _ _ (hsub _ (hmo _ i.2).1) (hsub _ (hmo _ j.2).1)]
    split_ifs with h
    · subst h
      rw [Finset.inter_self]
      exact ZMod.natCast_eq_one_iff_odd.mpr (hmo _ i.2).2
    · exact ZMod.natCast_eq_zero_iff_even.mpr (heven _ (hmo _ i.2).1 _ (hmo _ j.2).1 (fun h' => h (Subtype.ext h')))
  have hcoef : ∀ (g : Fo → ZMod 2) (j : Fo), Bf (v j) (∑ i, g i • v i) = g j := by
    intro g j
    simp only [map_sum, map_smul, smul_eq_mul, hgram]
    simp
  have hli : LinearIndependent (ZMod 2) (fun A : Fo => v A) := by
    rw [Fintype.linearIndependent_iff]
    intro g hg j
    have := hcoef g j
    rw [hg, map_zero] at this
    exact this.symm
  set Wo := Submodule.span (ZMod 2) (Set.range (fun A : Fo => v A)) with hWo
  set We := Submodule.span (ZMod 2) (Set.range (fun A : Fe => v A)) with hWe
  have hko : Module.finrank (ZMod 2) Wo = Fo.card := by
    rw [hWo, finrank_span_eq_card hli, Fintype.card_coe]
  -- every member is orthogonal to every even member
  have horth : ∀ A ∈ F, ∀ e : Fe, Bf (v A) (v e) = 0 := by
    intro A hA e
    rw [hB, hdot _ _ (hsub _ hA) (hsub _ (hme _ e.2).1)]
    by_cases h : A = (e : Finset α)
    · rw [h, Finset.inter_self]
      exact ZMod.natCast_eq_zero_iff_even.mpr (Nat.not_odd_iff_even.mp (hme _ e.2).2)
    · exact ZMod.natCast_eq_zero_iff_even.mpr (heven _ hA _ (hme _ e.2).1 h)
  have hT : Wo ⊔ We ≤ Bf.orthogonal We := by
    intro t ht
    rw [LinearMap.BilinForm.mem_orthogonal_iff]
    intro w hw
    -- B w t = 0 for w ∈ We, t ∈ Wo ⊔ We
    have key : ∀ e : Fe, ∀ t ∈ Wo ⊔ We, Bf (v e) t = 0 := by
      intro e
      have hle : Wo ⊔ We ≤ LinearMap.ker (Bf (v e)) := by
        rw [hWo, hWe, ← Submodule.span_union, Submodule.span_le]
        rintro x (⟨a, rfl⟩ | ⟨a, rfl⟩)
        · show Bf (v e) (v a) = 0
          have h1 := horth a (hmo _ a.2).1 e
          rw [hB] at h1 ⊢
          rw [← h1]
          exact Finset.sum_congr rfl (fun i _ => mul_comm _ _)
        · show Bf (v e) (v a) = 0
          have h1 := horth a (hme _ a.2).1 e
          rw [hB] at h1 ⊢
          rw [← h1]
          exact Finset.sum_congr rfl (fun i _ => mul_comm _ _)
      exact fun t ht => hle ht
    have hle2 : We ≤ LinearMap.ker (Bf.flip t) := by
      rw [hWe, Submodule.span_le]
      rintro x ⟨e, rfl⟩
      show Bf (v e) t = 0
      exact key e t ht
    exact LinearMap.mem_ker.mp (hle2 hw)
  have hinf : Wo ⊓ We = ⊥ := by
    rw [eq_bot_iff]
    rintro x ⟨hxo, hxe⟩
    obtain ⟨g, rfl⟩ := (Submodule.mem_span_range_iff_exists_fun (ZMod 2)).mp hxo
    have hg : ∀ j : Fo, g j = 0 := by
      intro j
      rw [← hcoef g j]
      have h1 := hT (Submodule.mem_sup_left (Submodule.subset_span ⟨j, rfl⟩) : v j ∈ Wo ⊔ We)
      rw [LinearMap.BilinForm.mem_orthogonal_iff] at h1
      have h2 := h1 _ hxe
      -- h2 : Bf (∑ …) (v j) = 0 ; symmetric
      rw [hB] at h2 ⊢
      rw [← h2]
      exact Finset.sum_congr rfl (fun i _ => mul_comm _ _)
    simp [hg]
  have hdim : Fo.card + Module.finrank (ZMod 2) We + Module.finrank (ZMod 2) We ≤ U.card := by
    have h1 := Submodule.finrank_sup_add_finrank_inf_eq Wo We
    rw [hinf, finrank_bot, add_zero, hko] at h1
    have h2 := Submodule.finrank_mono hT
    rw [LinearMap.BilinForm.finrank_orthogonal hnd, Module.finrank_fintype_fun_eq_card, Fintype.card_coe] at h2
    have h3 : Module.finrank (ZMod 2) We ≤ U.card := by
      have := Submodule.finrank_le We
      rwa [Module.finrank_fintype_fun_eq_card, Fintype.card_coe] at this
    omega
  have hcardE : Fe.card ≤ 2 ^ Module.finrank (ZMod 2) We := by
    have hc : Fintype.card We = 2 ^ Module.finrank (ZMod 2) We := by
      rw [Module.card_eq_pow_finrank (K := ZMod 2) (V := We), ZMod.card]
    rw [← hc, ← Fintype.card_coe Fe]
    refine Fintype.card_le_of_injective (fun e : Fe => (⟨v e, Submodule.subset_span ⟨e, rfl⟩⟩ : We)) ?_
    intro a b hab
    have := congrArg Subtype.val hab
    exact Subtype.ext (hinj _ _ (hsub _ (hme _ a.2).1) (hsub _ (hme _ b.2).1) this)
  have hsplit : F.card = Fo.card + Fe.card :=
    (Finset.card_filter_add_card_filter_not (s := F) (fun A => Odd A.card)).symm
  refine ⟨by omega, ?_⟩
  rw [hsplit]
  refine Nat.add_le_add_left (hcardE.trans (Nat.pow_le_pow_right (by norm_num) ?_)) _
  omega`;

export interface ParityShape {
  /** "mixed": no condition on the members' sizes; "even": every allowed member has even size */
  kind: "mixed" | "even";
  /** the ground set's size */
  n: number;
  /** what the lemma gives: max over k of k + 2 ^ ⌊(n − k) / 2⌋, or 2 ^ ⌊n / 2⌋ */
  bound: number;
}

/**
 * Is the family's compatibility graph, as Lean computed it from the statement's own conditions,
 * exactly "different subsets are compatible when they meet in an even number of elements", with
 * every subset allowed or exactly the even ones? Read off the graph, not off the text.
 */
export function parityShape(g: FamilyGraph): ParityShape | undefined {
  const count = g.sets.length;
  const n = Math.round(Math.log2(count));
  if (count < 2 || 2 ** n !== count) return undefined;
  const meet = (a: number[], b: number[]) => a.filter((x) => b.includes(x)).length;
  for (let i = 0; i < count; i++)
    for (let j = 0; j < count; j++) {
      if (i === j || !g.ok[i] || !g.ok[j]) continue;
      if (g.compat[i][j] !== (meet(g.sets[i], g.sets[j]) % 2 === 0)) return undefined;
    }
  const kind = g.ok.every((x) => x) ? "mixed" : g.ok.every((x, i) => x === (g.sets[i].length % 2 === 0)) ? "even" : undefined;
  if (!kind) return undefined;
  const each = Array.from({ length: n + 1 }, (_, k) => k + 2 ** Math.floor((n - k) / 2));
  return { kind, n, bound: kind === "even" ? each[0] : Math.max(...each) };
}

const setText = (s: number[]) => (s.length ? `{${s.join(", ")}}` : "∅");

/** The whole tactic script (after the statement): the witness decided, the bound from the lemma. */
export function parityScript(st: FamilyStatement, g: FamilyGraph, shape: ParityShape, witness: number[]): string {
  const T = st.memberType;
  const D = st.domain;
  const hyp = (i: number) => `hc${i}`;
  const odd = "(F_.filter (fun A => Odd A.card)).card";
  const F = st.family;
  const sub =
    st.domainItem.kind === "univ"
      ? `fun A _ => Finset.subset_univ A`
      : st.domainItem.kind === "subset"
        ? `fun A hA => (${hyp(st.domainItem.index)} A hA)${st.domainItem.proj ?? ""}`
        : `fun A hA => Finset.mem_powerset.mp (${hyp(st.domainItem.index)} hA)`;
  // the statement's own conditions on one member and on two, as premises of the decided bridges
  const one = st.unary.map((u) => ({ prop: (X: string) => `(fun (${u.v} : ${T}) => ${u.body}) ${X}`, arg: (X: string, hX: string) => unaryArg(u, hyp(u.index), X, hX) }));
  const two = st.pairwise.map((p) => ({ prop: `(fun (${p.a} ${p.b} : ${T}) => ${p.body}) A B`, arg: `(${hyp(p.index)} A hA B hB)` }));
  const pre = [...one.map((o) => o.prop("A")), ...one.map((o) => o.prop("B")), ...two.map((t) => t.prop)];
  const args = [...one.map((o) => o.arg("A", "hA")), ...one.map((o) => o.arg("B", "hB")), ...two.map((t) => t.arg)];
  return [
    ...opening(st),
    PARITY_LEMMA,
    `have hpair_ : ∀ A ∈ (${D}).powerset, ∀ B ∈ (${D}).powerset, A ≠ B → ${pre.map((p) => `${p} → `).join("")}Even (A ∩ B).card := by`,
    `  decide +kernel`,
    ...(shape.kind === "even" ? [`have hsize_ : ∀ A ∈ (${D}).powerset, ${one.map((o) => `${o.prop("A")} → `).join("")}¬ Odd A.card := by`, `  decide +kernel`] : []),
    `have hn_ : (${D}).card = ${shape.n} := by`,
    `  decide +kernel`,
    `have harith_ : ∀ k : ℕ, k ≤ ${shape.kind === "even" ? 0 : shape.n} → k + 2 ^ ((${shape.n} - k) / 2) ≤ ${st.M} := by`,
    `  decide`,
    `refine ⟨⟨{${witness.map((i) => setText(g.sets[i])).join(", ")}}, ?_⟩, ?_⟩`,
    `· decide +kernel`,
    `· rintro t ⟨${F}, ${hypPattern(st)}, rfl⟩`,
    `  have hsub_ : ∀ A ∈ ${F}, A ⊆ ${D} := ${sub}`,
    `  have hD_ : ∀ A ∈ ${F}, A ∈ (${D}).powerset := fun A hA => Finset.mem_powerset.mpr (hsub_ A hA)`,
    `  have hev_ : ∀ A ∈ ${F}, ∀ B ∈ ${F}, A ≠ B → Even (A ∩ B).card :=`,
    `    fun A hA B hB hne => hpair_ A (hD_ A hA) B (hD_ B hB) hne ${args.join(" ")}`,
    `  obtain ⟨hk_, hb_⟩ := even_family_bound (${D}) ${F} hsub_ hev_`,
    `  rw [hn_] at hk_ hb_`,
    ...(shape.kind === "even"
      ? [
          `  have hodd_ : ${odd.replace("F_", F)} = 0 := by`,
          `    rw [Finset.card_eq_zero, Finset.filter_eq_empty_iff]`,
          `    intro A hA`,
          `    exact hsize_ A (hD_ A hA) ${one.map((o) => o.arg("A", "hA")).join(" ")}`,
          `  rw [hodd_] at hb_`,
          `  exact hb_.trans (harith_ 0 (Nat.le_refl 0))`,
        ]
      : [`  exact hb_.trans (harith_ _ hk_)`]),
  ].join("\n");
}
