import { describe, expect, it } from "vitest";
import { polyDivisorScripts, polyDivisorShape } from "@/lib/lean/poly-divisor";

const SESSION = "(n : ℕ) : 0 < n → (n ^ 2 + n + 1 ∣ n ^ 2025 + 2 * n + 3 ↔ n = 1)";

describe("g(n) ∣ f(n) for polynomials", () => {
  it("reads the statement", () => {
    expect(polyDivisorShape(SESSION)).toMatchObject({ n: "n", gText: "n ^ 2 + n + 1", fText: "n ^ 2025 + 2 * n + 3", g: [1n, 1n, 1n], from: 1, values: [1], intros: ["hpd1_"], reversed: false });
    expect(polyDivisorShape("(n : ℕ) (hn : 0 < n) : n = 3 ∨ n = 1 ↔ n ^ 2 + 1 ∣ n ^ 3 + 3")).toMatchObject({ from: 1, values: [1, 3], intros: [], reversed: true });
    expect(polyDivisorShape(": ∀ n : ℕ, 1 ≤ n → (n ^ 2 + 1 ∣ n ^ 1001 + n ^ 2 + 5 ↔ False)")).toMatchObject({ values: [], intros: ["n", "hpd1_"] });
  });

  it("writes the remainder as a chain of congruences, never the expanded power", () => {
    const [script] = polyDivisorScripts(SESSION);
    expect(script).toContain("have red_ : ∀ x : ℤ, 1 * x ^ 2025 + 2 * x ^ 1 + 3 * x ^ 0 ≡ 4 + 2 * x [ZMOD 1 + x + x ^ 2]");
    expect(script).toContain("have e : x ^ 2025 = x ^ 1012 * x ^ 1013 := by ring");
    expect(script).toContain("have pw_3 : x ^ 3 ≡ 1 [ZMOD 1 + x + x ^ 2]");
    expect(script).toContain("→ n < 3");
    expect(script).toContain("obtain rfl : n = 1 := by omega");
    expect(script.split("\n").length).toBeLessThan(250);
    expect(script).not.toMatch(/sorry|native_decide|first \|/);
  });

  it("a remainder that vanishes at a small n: the bound starts after it", () => {
    const [script] = polyDivisorScripts("(n : ℕ) (hn : 0 < n) : n = 1 ∨ n = 3 ↔ n ^ 2 + 1 ∣ n ^ 3 + 3");
    expect(script).toContain("→ n < 4");
    expect(script).toContain("have hval_ : n = 1 ∨ n = 3 := by omega");
    expect(script).toContain("apply Iff.symm");
  });

  it("writes nothing for a wrong list, a divisor that is not monic, a divisor of every value, or coefficients out of reach", () => {
    expect(polyDivisorScripts(SESSION.replace("n = 1)", "n = 1 ∨ n = 2)"))).toEqual([]);
    expect(polyDivisorScripts("(n : ℕ) : 0 < n → (2 * n ^ 2 + 1 ∣ n ^ 5 + 3 ↔ n = 1)")).toEqual([]);
    expect(polyDivisorScripts("(n : ℕ) : 0 < n → (n ^ 2 + n + 1 ∣ n ^ 3 + 2 * n ^ 2 + 2 * n + 1 ↔ n = 1)")).toEqual([]);
    expect(polyDivisorScripts(": ∀ n : ℕ, 1 ≤ n → (n ^ 3 + n + 1 ∣ n ^ 100 + 7 ↔ n = 1)")).toEqual([]);
    expect(polyDivisorScripts("(n : ℕ) (h : n ∣ 2 ^ n - 1) : n = 1")).toEqual([]);
    expect(polyDivisorShape("(n : ℕ) (hn : Even n) : n ^ 2 + 1 ∣ n ^ 3 + 3 ↔ False")).toBeUndefined();
  });
});
