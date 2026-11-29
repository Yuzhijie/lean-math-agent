import { describe, expect, it } from "vitest";
import { towerOrbit, towerScripts, towerShape } from "@/lib/lean/tower-residues";

const SESSION =
  "(a p : ℕ) (ha : 0 < a) (hp : p < 100) (hprime : Nat.Prime p) (hodd : Odd p) : (p ∣ 3 ^ (2 ^ a) + 1) ↔ ((a = 1 ∧ p = 5) ∨ (a = 2 ∧ p = 41) ∨ (a = 3 ∧ p = 17))";

describe("p ∣ b ^ (c ^ a) + d with p below a bound", () => {
  it("reads the statement: variables, numbers, bounds, the listed pairs, the hypotheses about p", () => {
    expect(towerShape(SESSION)).toEqual({ a: "a", p: "p", base: 3, tower: 2, add: 1, bound: 100, low: 0, from: 1, pairs: [[1, 5], [2, 41], [3, 17]], intros: [], pHyps: ["hprime", "hodd"], reversed: false });
  });

  it("reads binders after the colon, a lower bound on p, the pairs and the ↔ the other way round", () => {
    const s = towerShape(": ∀ a p : ℕ, 1 ≤ a → p ≤ 99 → Nat.Prime p → 2 < p → ((p = 5 ∧ a = 1) ∨ ((a, p) = (2, 41)) ↔ p ∣ 3 ^ (2 ^ a) + 1)");
    expect(s).toMatchObject({ bound: 100, low: 3, from: 1, pairs: [[1, 5], [2, 41]], intros: ["a", "p", "htw1_", "htw2_", "htw3_", "htw4_"], pHyps: ["htw3_"], reversed: true });
  });

  it("the residues run into a cycle; the solutions lie before it", () => {
    const s = { base: 3, tower: 2, add: 1, from: 1 };
    expect(towerOrbit(s, 5)).toEqual({ start: 2, cycle: [1], solutions: [1], endless: false }); // 9 ≡ −1, then 1 for ever
    expect(towerOrbit(s, 17).solutions).toEqual([3]);
    expect(towerOrbit(s, 41).solutions).toEqual([2]);
    expect(towerOrbit(s, 7)).toMatchObject({ cycle: [2, 4], solutions: [], endless: false });
    expect(towerOrbit(s, 2).endless).toBe(true); // an even number for every a
  });

  it("writes one case per modulus: the cycle's facts for a real case, the statement's own conditions for the others", () => {
    const [script] = towerScripts(SESSION);
    expect(script).toContain("interval_cases p");
    expect(script).toContain("have hmem_ := tw_inv_ 41 3 [1] (by decide +kernel) (by decide +kernel) a (by omega)");
    expect(script).toContain("obtain rfl : a = 2 := by omega");
    expect(script).toContain("first | (revert hprime; decide) | (norm_num at hprime; done) | (revert hodd; decide)");
    expect(script.split("\n").filter((l) => /^· /.test(l))).toHaveLength(100);
    expect(script).not.toMatch(/sorry|native_decide/);
  });

  it("starts the cases where the modulus's lower bound puts them", () => {
    const [script] = towerScripts(": ∀ a p : ℕ, 1 ≤ a → p < 100 → Nat.Prime p → 2 < p → (p ∣ 3 ^ (2 ^ a) + 1 ↔ (p = 5 ∧ a = 1) ∨ (p = 41 ∧ a = 2) ∨ (p = 17 ∧ a = 3))");
    expect(script.split("\n")[0]).toBe("intro a p htw1_ htw2_ htw3_ htw4_");
    expect(script.split("\n").filter((l) => /^· /.test(l))).toHaveLength(97);
  });

  it("is not for other statements", () => {
    expect(towerScripts("(n : ℕ) (h : n ∣ 2 ^ n - 1) : n = 1")).toEqual([]);
    // another condition on the exponent, no bound on the modulus, a pair outside the bound
    expect(towerShape(SESSION.replace("(ha : 0 < a)", "(ha : Even a)"))).toBeUndefined();
    expect(towerShape(SESSION.replace("(hp : p < 100) ", ""))).toBeUndefined();
    expect(towerScripts(SESSION.replace("p = 17", "p = 117"))).toEqual([]);
    // a modulus with solutions the statement does not list, and nothing said about the modulus
    expect(towerScripts("(a p : ℕ) (hp : p < 100) : p ∣ 3 ^ (2 ^ a) + 1 ↔ (a = 1 ∧ p = 5)")).toEqual([]);
  });
});
