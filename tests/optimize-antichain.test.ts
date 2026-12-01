import { describe, expect, it } from "vitest";
import { antichainScript, antichainShape, sizeAllowed } from "@/lib/lean/optimize/antichain";

const SESSION = ": IsGreatest {t : ℕ | ∃ F : Finset (Finset (Fin 8)), (∀ A ∈ F, Odd A.card) ∧ (∀ A ∈ F, ∀ B ∈ F, A ≠ B → ¬ A ⊆ B ∧ ¬ B ⊆ A) ∧ t = F.card} 56";

describe("the largest family with no member inside another", () => {
  it("reads the statement: the ground set, the size condition, how the antichain condition is written", () => {
    expect(antichainShape(SESSION)).toEqual({ t: "t", family: "F", n: 8, M: 56, items: [{ kind: "size", v: "A", body: "Odd A.card" }, { kind: "anti", a: "A", b: "B", form: "both" }] });
    expect(antichainShape(": IsGreatest {t : ℕ | ∃ F : Finset (Finset (Fin 10)), (∀ A ∈ F, ∀ B ∈ F, A ≠ B → ¬ A ⊆ B) ∧ t = F.card} 252")?.items).toEqual([{ kind: "anti", a: "A", b: "B", form: "one" }]);
    expect(antichainShape(": IsGreatest {t : ℕ | ∃ F : Finset (Finset (Fin 9)), (∀ S ∈ F, ∀ T ∈ F, S ≠ T → ¬ (S ⊆ T ∨ T ⊆ S)) ∧ (∀ S ∈ F, S.card ≤ 3) ∧ t = F.card} 84")?.items[0]).toMatchObject({ form: "or" });
  });

  it("evaluates a condition on a size", () => {
    expect([0, 1, 2, 3].map((r) => sizeAllowed("Odd A.card", "A", r))).toEqual([false, true, false, true]);
    expect([2, 3, 4].map((r) => sizeAllowed("2 ≤ A.card ∧ A.card ≠ 3", "A", r))).toEqual([true, false, true]);
    expect([0, 3, 4].map((r) => sizeAllowed("A.card % 3 = 0 ∨ A.card = 4", "A", r))).toEqual([true, true, true]);
    expect(sizeAllowed("Nat.Prime A.card", "A", 3)).toBeUndefined();
  });

  it("writes the proof by the LYM inequality: a forbidden size has no member, an allowed one has C(n, r) ≤ M", () => {
    const script = antichainScript(antichainShape(SESSION)!)!;
    const lines = script.split("\n");
    expect(lines[1]).toBe("· refine ⟨Finset.powersetCard 3 Finset.univ, ?_, ?_, ?_⟩");
    expect(lines).toContain("  have hlym_ := Finset.sum_card_slice_div_choose_le_one (𝕜 := ℚ) hA_");
    expect(lines).toContain("    · have he_ : F.slice 4 = ∅ := by");
    expect(lines.filter((l) => l.includes("div_le_div_of_nonneg_left"))).toHaveLength(4); // sizes 1, 3, 5, 7
    expect(lines.filter((l) => l.includes("have he_"))).toHaveLength(5); // sizes 0, 2, 4, 6, 8
    expect(script).not.toMatch(/sorry|native_decide|first \|/);
  });

  it("no size condition is Sperner's theorem, for a ground set of any size", () => {
    const script = antichainScript(antichainShape(": IsGreatest {t : ℕ | ∃ F : Finset (Finset (Fin 12)), (∀ A ∈ F, ∀ B ∈ F, A ≠ B → ¬ A ⊆ B) ∧ t = F.card} 924")!)!;
    expect(script).toContain("Finset.powersetCard 6 Finset.univ");
    expect(script).not.toContain("have he_");
  });

  it("writes nothing for a wrong value, a condition it does not read, or another statement", () => {
    expect(antichainScript(antichainShape(SESSION.replace("} 56", "} 70"))!)).toBeUndefined();
    expect(antichainScript(antichainShape(SESSION.replace("Odd A.card", "Nat.Prime A.card"))!)).toBeUndefined();
    // a condition on the member itself, a family that must be intersecting
    expect(antichainShape(SESSION.replace("Odd A.card", "0 ∈ A"))).toBeUndefined();
    expect(antichainShape(": IsGreatest {t : ℕ | ∃ F : Finset (Finset (Fin 6)), (∀ A ∈ F, A.card = 3) ∧ (∀ A ∈ F, ∀ B ∈ F, A ≠ B → (A ∩ B).card ≤ 1) ∧ t = F.card} 4")).toBeUndefined();
  });
});
