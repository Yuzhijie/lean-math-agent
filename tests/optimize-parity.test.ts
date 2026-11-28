import { describe, expect, it } from "vitest";
import { parseFamily, type FamilyGraph } from "@/lib/lean/optimize/family";
import { PARITY_LEMMA, parityScript, parityShape } from "@/lib/lean/optimize/parity";

/** every subset of {0 … n − 1}; `ok` and `compat` as the conditions say */
function graph(n: number, ok: (s: number[]) => boolean, compat: (a: number[], b: number[]) => boolean): FamilyGraph {
  const sets = Array.from({ length: 2 ** n }, (_, m) => Array.from({ length: n }, (_, i) => i).filter((i) => (m >> i) & 1));
  return { sets, ok: sets.map(ok), compat: sets.map((a) => sets.map((b) => compat(a, b))) };
}
const meet = (a: number[], b: number[]) => a.filter((x) => b.includes(x)).length;
const evenMeet = (a: number[], b: number[]) => meet(a, b) % 2 === 0;

const SESSION = ": IsGreatest {t : ℕ | ∃ F : Finset (Finset (Fin 7)), (∀ A ∈ F, ∀ B ∈ F, A ≠ B → Even ((A ∩ B).card)) ∧ t = F.card} 9";

describe("parityShape", () => {
  it("reads pairwise even intersections off the graph, with the bound of the linear algebra", () => {
    expect(parityShape(graph(7, () => true, evenMeet))).toEqual({ kind: "mixed", n: 7, bound: 9 });
    expect(parityShape(graph(6, () => true, evenMeet))).toEqual({ kind: "mixed", n: 6, bound: 8 });
    expect(parityShape(graph(4, () => true, evenMeet))?.bound).toBe(5);
  });
  it("reads Eventown", () => {
    expect(parityShape(graph(7, (s) => s.length % 2 === 0, evenMeet))).toEqual({ kind: "even", n: 7, bound: 8 });
    expect(parityShape(graph(6, (s) => s.length % 2 === 0, evenMeet))?.bound).toBe(8);
  });
  it("is not for other conditions", () => {
    expect(parityShape(graph(5, () => true, (a, b) => meet(a, b) > 0))).toBeUndefined();
    expect(parityShape(graph(5, () => true, (a, b) => meet(a, b) % 2 === 1))).toBeUndefined();
    // members of size 3 only: neither "every subset" nor "the even ones"
    expect(parityShape(graph(6, (s) => s.length === 3, evenMeet))).toBeUndefined();
  });
});

describe("parityScript", () => {
  it("writes the lemma, the decided bridge from the statement's own condition and the arithmetic over k", () => {
    const st = parseFamily(SESSION)!;
    expect(st).toBeDefined();
    const g = graph(7, () => true, evenMeet);
    const shape = parityShape(g)!;
    const s = parityScript(st, g, shape, [0, 3, 12, 15, 48, 51, 60, 63, 64]);
    expect(s).toContain(PARITY_LEMMA);
    expect(s).toContain("LinearMap.BilinForm.finrank_orthogonal");
    expect(s).toMatch(/have hpair_ : ∀ A ∈ \(.*\)\.powerset, ∀ B ∈ \(.*\)\.powerset, A ≠ B → \(fun \(A B : Finset \(Fin 7\)\) => .*Even.*\) A B → Even \(A ∩ B\)\.card := by\n {2}decide \+kernel/);
    expect(s).toContain("∀ k : ℕ, k ≤ 7 → k + 2 ^ ((7 - k) / 2) ≤ 9");
    expect(s).toContain("refine ⟨⟨{∅, {0, 1}, {2, 3}, {0, 1, 2, 3}, {4, 5}, {0, 1, 4, 5}, {2, 3, 4, 5}, {0, 1, 2, 3, 4, 5}, {6}}, ?_⟩, ?_⟩");
    expect(s).not.toMatch(/sorry|native_decide|first\n/);
  });
  it("Eventown: the odd members are none", () => {
    const st = parseFamily(": IsGreatest {t : ℕ | ∃ F : Finset (Finset (Fin 7)), (∀ A ∈ F, Even A.card) ∧ (∀ A ∈ F, ∀ B ∈ F, A ≠ B → Even ((A ∩ B).card)) ∧ t = F.card} 8")!;
    const g = graph(7, (s) => s.length % 2 === 0, evenMeet);
    const s = parityScript(st, g, parityShape(g)!, [0, 3, 12, 15, 48, 51, 60, 63]);
    expect(s).toContain("have hsize_ :");
    expect(s).toContain("∀ k : ℕ, k ≤ 0 → k + 2 ^ ((7 - k) / 2) ≤ 8");
    expect(s).toContain("Finset.filter_eq_empty_iff");
  });
});
