import { describe, expect, it } from "vitest";
import { fermatSumScripts, fermatSumShape } from "@/lib/lean/fermat-sum";

const SESSION = ": ∀ (p : ℕ), (Nat.Prime p ∧ p ∣ (2 ^ p + 3 ^ p + 7 ^ p + 11 ^ p)) ↔ p = 23";

describe("a prime p dividing a sum of p-th powers", () => {
  it("reads the three ways of putting it", () => {
    expect(fermatSumShape(SESSION)).toMatchObject({ p: "p", expr: "2 ^ p + 3 ^ p + 7 ^ p + 11 ^ p", values: [23], form: "iff_conj", primeFirst: true, reversed: false, intros: ["p"] });
    expect(fermatSumShape("(p : ℕ) (hp : p.Prime) : p ∣ 2 ^ p + 3 ^ p + 1 ↔ p = 3 ∨ p = 2")).toMatchObject({ form: "iff_dvd", hPrime: "hp", values: [2, 3] });
    expect(fermatSumShape("(p : ℕ) (hp : Nat.Prime p) (h : p ∣ 5 ^ p + 2 * 3 ^ p + 4) : p = 3 ∨ p = 5")).toMatchObject({ form: "implies", hPrime: "hp", hDvd: "h" });
    expect(fermatSumShape(": ∀ p : ℕ, p = 7 ↔ (p ∣ 3 ^ p + 4 ^ p ∧ Nat.Prime p)")).toMatchObject({ form: "iff_conj", primeFirst: false, reversed: true });
  });

  it("Fermat in ZMod p, then the prime factors of the sum of the bases", () => {
    const [script] = fermatSumScripts(SESSION);
    expect(script).toContain("have h2 : ((23 : ℕ) : ZMod p) = 0 := by");
    expect(script).toContain("simp only [ZMod.pow_card]");
    expect(script).toContain("have h3 : p ∣ 23 := (ZMod.natCast_eq_zero_iff _ _).mp h2");
    expect(script).toContain("exact ⟨by norm_num, by decide +kernel⟩");
    expect(script).not.toMatch(/sorry|native_decide|first \|/);
  });

  it("a sum with several prime factors: one case each, the ones that do not divide refuted by computing", () => {
    // 5 + 2·3 + 4 = 15 = 3 · 5
    const [script] = fermatSumScripts("(p : ℕ) (hp : Nat.Prime p) (h : p ∣ 5 ^ p + 2 * 3 ^ p + 4) : p = 3 ∨ p = 5");
    expect(script).toContain("have e3 : (15 : ℕ) = 3 * (5) := by norm_num");
    expect(script).toContain("rcases hk_ with rfl | rfl");
    // 2 + 3 + 1 = 6: both 2 and 3 divide their own value
    expect(fermatSumScripts("(p : ℕ) (hp : p.Prime) : p ∣ 2 ^ p + 3 ^ p + 1 ↔ p = 2 ∨ p = 3")).toHaveLength(1);
    // 3 + 4 = 7; 2 ^ p + 5: the sum is 7, and 7 ∣ 2 ^ 7 + 5 = 133
    expect(fermatSumScripts("(p : ℕ) (hp : Nat.Prime p) : p ∣ 2 ^ p + 5 ↔ p = 7")).toHaveLength(1);
  });

  it("writes nothing for a wrong list or another statement", () => {
    expect(fermatSumScripts(SESSION.replace("p = 23", "p = 23 ∨ p = 2"))).toEqual([]);
    expect(fermatSumScripts(SESSION.replace("p = 23", "p = 29"))).toEqual([]);
    expect(fermatSumShape("(n : ℕ) (h : n ∣ 2 ^ n - 1) : n = 1")).toBeUndefined();
    expect(fermatSumShape("(p : ℕ) (hp : Nat.Prime p) : p ∣ 2 ^ (p - 1) + 3 ↔ p = 2")).toBeUndefined(); // not a p-th power
    expect(fermatSumShape("(p : ℕ) : p ∣ 2 ^ p + 3 ^ p ↔ p = 5")).toBeUndefined(); // p not said to be prime
  });
});
