import { describe, expect, it } from "vitest";
import { pairBlocks, pairCoverScript, pairCoverShape } from "@/lib/lean/optimize/paircover";

// "n sets, any two with a common element, no element in more than k of them: the union has at least m elements"
// — the double count over the pairs of sets.

const SESSION =
  "{α : Type*} [DecidableEq α] (U : Finset α) (A : Fin 7 → Finset α) (hsub : ∀ i : Fin 7, A i ⊆ U) (hcover : ∀ x : α, x ∈ U ↔ ∃ i : Fin 7, x ∈ A i) (hpair : ∀ i j : Fin 7, i ≠ j → ∃ x : α, x ∈ A i ∧ x ∈ A j) (hatmost : ∀ x : α, x ∈ U → ((Finset.univ : Finset (Fin 7)).filter (fun i : Fin 7 => x ∈ A i)).card ≤ 3) : 7 ≤ U.card ∧ ∃ A0 : Fin 7 → Finset (Fin 7), (∀ i : Fin 7, A0 i ⊆ (Finset.univ : Finset (Fin 7))) ∧ (∀ i j : Fin 7, i ≠ j → ∃ x : Fin 7, x ∈ A0 i ∧ x ∈ A0 j) ∧ (Finset.univ : Finset (Fin 7)).card = 7";

describe("the statement's shape", () => {
  it("reads the session's statement", () => {
    expect(pairCoverShape(SESSION)).toMatchObject({
      n: 7,
      k: 3,
      m: 7,
      U: "U",
      A: "A",
      pair: { name: "hpair", form: "exists" },
      degree: "hatmost",
      inU: { name: "hsub", form: "subset" },
      witness: { points: 7 },
    });
  });

  it("reads other spellings: a nonempty intersection, the union as an equation, `∀ x ∈ U`, other names", () => {
    const st = pairCoverShape(
      "{α : Type*} [DecidableEq α] (U : Finset α) (B : Fin 6 → Finset α) (hU : U = Finset.univ.biUnion B) (hmeet : ∀ a b : Fin 6, a ≠ b → (B a ∩ B b).Nonempty) (hdeg : ∀ x ∈ U, (Finset.univ.filter (fun i => x ∈ B i)).card ≤ 2) : 15 ≤ U.card",
    )!;
    expect(st).toMatchObject({ n: 6, k: 2, m: 15, A: "B", pair: { name: "hmeet", form: "nonempty" }, degree: "hdeg", inU: { name: "hU", form: "union" } });
    expect(st.rest).toBeUndefined();
    expect(pairCoverShape("(U : Finset ℕ) (A : Fin 4 → Finset ℕ) (h1 : ∀ i : Fin 4, A i ⊆ U) (h2 : ∀ i j : Fin 4, i ≠ j → A i ∩ A j ≠ ∅) (h3 : ∀ x : ℕ, x ∈ U → (Finset.univ.filter (fun i : Fin 4 => x ∈ A i)).card ≤ 2) : 6 ≤ U.card")?.pair.form).toBe("ne_empty");
  });

  it("is not for a statement without one of the three hypotheses, or about something else", () => {
    // nothing says the common elements are in U
    expect(pairCoverShape("(U : Finset ℕ) (A : Fin 4 → Finset ℕ) (h2 : ∀ i j : Fin 4, i ≠ j → A i ∩ A j ≠ ∅) (h3 : ∀ x : ℕ, x ∈ U → (Finset.univ.filter (fun i : Fin 4 => x ∈ A i)).card ≤ 2) : 6 ≤ U.card")).toBeUndefined();
    expect(pairCoverShape("(U : Finset ℕ) (A : Fin 4 → Finset ℕ) (h1 : ∀ i : Fin 4, A i ⊆ U) (h3 : ∀ x : ℕ, x ∈ U → (Finset.univ.filter (fun i : Fin 4 => x ∈ A i)).card ≤ 2) : 6 ≤ U.card")).toBeUndefined();
    expect(pairCoverShape(": ∀ n : ℕ, 0 ≤ n")).toBeUndefined();
    expect(pairCoverShape("(a b : ℝ) (h : 0 < a) : a ≤ a + b ^ 2")).toBeUndefined();
  });
});

describe("a configuration that attains the bound", () => {
  const covers = (blocks: number[][], n: number) => {
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (!blocks.some((b) => b.includes(i) && b.includes(j))) return false;
    return true;
  };

  it("finds the Fano plane: 7 blocks of 3 over 7 sets", () => {
    const blocks = pairBlocks(7, 3, 7)!;
    expect(blocks).toHaveLength(7);
    expect(blocks.every((b) => b.length === 3)).toBe(true);
    expect(covers(blocks, 7)).toBe(true);
  });

  it("finds the pairs themselves for k = 2, and says when there is none", () => {
    const blocks = pairBlocks(4, 2, 6)!;
    expect(covers(blocks, 4)).toBe(true);
    // 4 sets, 3 at an element: the count allows 2 elements, but two blocks of 3 leave a pair open
    expect(pairBlocks(4, 3, 2)).toBeUndefined();
    expect(pairBlocks(4, 3, 3)).toBeDefined();
  });
});

describe("the script", () => {
  it("uses the statement's own hypotheses, decides the two finite facts and writes the witness as a table", () => {
    const { tactics } = pairCoverScript(pairCoverShape(SESSION)!);
    expect(tactics).toContain("hpair i j hne");
    expect(tactics).toContain("hsub i hx1");
    expect(tactics).toContain("exact hatmost x hx");
    expect(tactics).toContain("21 ≤ 3 * U.card");
    expect(tactics).toMatch(/List \(List \(Fin 7\)\)\)\.getD i\.val \[\]\)\.toFinset/);
    expect(tactics).not.toMatch(/native_decide|sorry/);
  });

  it("ends with the count alone when nothing more is asked", () => {
    const { tactics } = pairCoverScript(pairCoverShape("(U : Finset ℕ) (A : Fin 4 → Finset ℕ) (h1 : ∀ i : Fin 4, A i ⊆ U) (h2 : ∀ i j : Fin 4, i ≠ j → A i ∩ A j ≠ ∅) (h3 : ∀ x : ℕ, x ∈ U → (Finset.univ.filter (fun i : Fin 4 => x ∈ A i)).card ≤ 2) : 6 ≤ U.card")!);
    expect(tactics!.trim().endsWith("omega")).toBe(true);
    expect(tactics).toContain("Finset.nonempty_iff_ne_empty.mpr (h2 i j hne)");
  });

  it("refuses a bound the count does not give", () => {
    const r = pairCoverScript({ ...pairCoverShape(SESSION)!, m: 8 });
    expect(r.tactics).toBeUndefined();
    expect(r.reason).toMatch(/only 7 ≤ \|U\|/);
  });
});
