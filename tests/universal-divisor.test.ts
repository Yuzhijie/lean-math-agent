import { describe, expect, it } from "vitest";
import { universalDivisorScripts, universalDivisorShape } from "@/lib/lean/universal-divisor";

const SESSION = ": IsGreatest {D : ℕ | 0 < D ∧ ∀ n : ℕ, 0 < n → (D : ℤ) ∣ (n : ℤ)^25 - (n : ℤ)} 2730";

describe("M divides P(n) for every n", () => {
  it("reads the greatest-divisor statement", () => {
    expect(universalDivisorShape(SESSION)).toMatchObject({ kind: "greatest", n: "n", d: "D", natVar: true, intDvd: true, exprX: "x^25 - x", modulus: 2730, from: 1, guarded: true });
  });

  it("reads a plain divisibility: binders before or after the colon, integers or naturals", () => {
    expect(universalDivisorShape("(n : ℤ) : 30 ∣ n ^ 5 - n")).toMatchObject({ kind: "all", natVar: false, intDvd: true, modulus: 30, intros: [] });
    expect(universalDivisorShape("(n : ℕ) (h : 1 ≤ n) : 6 ∣ n ^ 3 + 5 * n")).toMatchObject({ kind: "all", natVar: true, intDvd: false, from: 1, intros: [] });
    // a piece as Lean prints it: with no ℤ in the text the arrows are nothing
    expect(universalDivisorShape(": ∀ (n : ℕ), 0 < n → 7 ∣ ↑n ^ 25 - ↑n")).toMatchObject({ intDvd: false, expr: "n ^ 25 - n", intros: ["n", "hud_"] });
  });

  it("one kernel check per prime power, the congruence along the expression, a few values whose gcd is the answer", () => {
    const [script] = universalDivisorScripts(SESSION);
    for (const q of [2, 3, 5, 7, 13]) expect(script).toContain(`have key_${q} : ∀ r : ℕ, r < ${q} → (${q} : ℤ) ∣ (r : ℤ)^25 - (r : ℤ) := by decide +kernel`);
    expect(script).toContain("[ZMOD 13] := ((h0.pow 25).sub h0)");
    expect(script).toContain("have d0 : D ∣ 33554430 := by exact_mod_cast h0"); // 2 ^ 25 − 2
    expect(script).toContain("= 2730 := by norm_num");
    expect(script).not.toMatch(/sorry|native_decide|first \|/);
  });

  it("the congruence follows products, sums and brackets", () => {
    const [script] = universalDivisorScripts(": IsGreatest {D : ℕ | 0 < D ∧ ∀ n : ℤ, (D : ℤ) ∣ n * (n + 1) * (n + 2)} 6");
    expect(script).toContain("((h0.mul (h0.add (Int.ModEq.refl _))).mul (h0.add (Int.ModEq.refl _)))");
  });

  it("writes nothing for a wrong answer or another kind of statement", () => {
    expect(universalDivisorScripts(SESSION.replace("2730", "1365"))).toEqual([]); // divides, but is not the greatest
    expect(universalDivisorScripts(SESSION.replace("2730", "5460"))).toEqual([]); // does not divide
    expect(universalDivisorScripts("(n : ℤ) : 7 ∣ n ^ 5 - n")).toEqual([]);
    expect(universalDivisorScripts("(n : ℕ) : 6 ∣ n ^ 3 - 2 * n + n")).toEqual([]); // a truncated subtraction the cast does not go through
    expect(universalDivisorShape("(n : ℕ) (h : Nat.Prime n) : 24 ∣ n ^ 2 - 1")).toBeUndefined();
    expect(universalDivisorShape("(n : ℕ) (h : n ∣ 2 ^ n - 1) : n = 1")).toBeUndefined();
  });
});
