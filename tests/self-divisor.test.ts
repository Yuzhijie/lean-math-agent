import { describe, expect, it } from "vitest";
import { selfDivisorScripts, selfDivisorShape } from "@/lib/lean/self-divisor";
import { planStages, PROVER_STAGES } from "@/lib/lean/prover-stages";

const SESSION = ": ∀ n : ℕ, 0 < n → (n ∣ 2 ^ (n - 1) + 1 ↔ n = 1)";

describe("selfDivisorShape", () => {
  it("reads the session's statement", () => {
    expect(selfDivisorShape(SESSION)).toEqual({ family: "pow_pred_add_one", base: 2, kind: "iff" });
  });
  it("reads the other ways of putting it", () => {
    expect(selfDivisorShape("(n : ℕ) (hn : 0 < n) : n ∣ 2 ^ (n - 1) + 1 ↔ n = 1")?.kind).toBe("iff");
    expect(selfDivisorShape("(n : ℕ) : n = 1 ↔ n ∣ 4 ^ (n - 1) + 1")).toEqual({ family: "pow_pred_add_one", base: 4, kind: "iff_rev" });
    expect(selfDivisorShape(": ∀ n : ℕ, n ∣ 6 ^ (n - 1) + 1 → n = 1")?.kind).toBe("eq");
    expect(selfDivisorShape(": ∀ n : ℕ, 1 < n → ¬ n ∣ 10 ^ (n - 1) + 1")?.kind).toBe("not");
    expect(selfDivisorShape(": {n : ℕ | 0 < n ∧ n ∣ 2 ^ (n - 1) + 1} = {1}")?.kind).toBe("set");
    expect(selfDivisorShape("(n : ℕ) (hn : 1 ≤ n) (h : n ∣ 2 ^ n - 1) : n = 1")).toEqual({ family: "two_pow_sub_one", base: 2, kind: "eq" });
    expect(selfDivisorShape(": ∀ m : ℕ, 0 < m → (m ∣ (2 ^ m - 1) ↔ m = 1)")?.family).toBe("two_pow_sub_one");
  });
  it("leaves what the argument does not prove", () => {
    // an odd base: n = 2 divides 3 + 1
    expect(selfDivisorShape(": ∀ n : ℕ, 0 < n → (n ∣ 3 ^ (n - 1) + 1 ↔ n = 1)")).toBeUndefined();
    // n = 3 divides 2 ^ 3 + 1
    expect(selfDivisorShape(": ∀ n : ℕ, 0 < n → (n ∣ 2 ^ n + 1 ↔ n = 1)")).toBeUndefined();
    // n = 2 divides 3 ^ 2 - 1
    expect(selfDivisorShape(": ∀ n : ℕ, 0 < n → (n ∣ 3 ^ n - 1 ↔ n = 1)")).toBeUndefined();
    // a fixed modulus is the order stage's other kind of statement
    expect(selfDivisorShape(": ∀ n : ℕ, 0 < n → 7 ∣ 2 ^ n - 1 → 3 ≤ n")).toBeUndefined();
    expect(selfDivisorShape(": ∀ n k : ℕ, n ∣ 2 ^ (k - 1) + 1 → n = 1")).toBeUndefined();
    expect(selfDivisorScripts(": ∀ n : ℕ, n + 0 = n")).toEqual([]);
  });
});

describe("selfDivisorScripts", () => {
  it("writes the order argument with the statement's base and no shortcut", () => {
    const [s] = selfDivisorScripts(": ∀ n : ℕ, n ∣ 6 ^ (n - 1) + 1 → n = 1");
    expect(s).toContain("n ∣ 6 ^ (n - 1) + 1 → n = 1");
    expect(s).toContain("orderOf_eq_prime_pow");
    expect(s).not.toMatch(/sorry|native_decide|first \|/);
  });
  it("gives the second family its n ≠ 0", () => {
    const [s] = selfDivisorScripts(": ∀ n : ℕ, 0 < n → (n ∣ 2 ^ n - 1 ↔ n = 1)");
    expect(s).toContain("self_dvd_key_ _ (by omega) hdvd_");
  });
});

describe("the stage table", () => {
  it("tries the order stage right after the cascade on such a statement", () => {
    const s = { sessionId: "t", theoremName: "t", theoremType: SESSION, useMathlib: true, huge: false };
    const order = PROVER_STAGES.find((x) => x.id === "order")!;
    expect(order.fit(s)).toBe(2);
    const plan = planStages(s).map((x) => x.stage.id);
    expect(plan.indexOf("order")).toBe(1);
    expect(plan.indexOf("order")).toBeLessThan(plan.indexOf("induction"));
  });
});

describe("n² ∣ 2ⁿ + 1 (IMO 1990/3)", () => {
  it("reads the session's statement and the other ways of putting it", () => {
    expect(selfDivisorShape("(n : ℕ) (hn : 0 < n) : n ^ 2 ∣ 2 ^ n + 1 ↔ n = 1 ∨ n = 3")).toEqual({ family: "sq_two_pow_add_one", base: 2, kind: "iff" });
    expect(selfDivisorShape(": ∀ n : ℕ, 0 < n → (n ^ 2 ∣ 2 ^ n + 1 ↔ n = 1 ∨ n = 3)")?.kind).toBe("iff");
    expect(selfDivisorShape(": {n : ℕ | 0 < n ∧ n ^ 2 ∣ 2 ^ n + 1} = {1, 3}")?.kind).toBe("set");
    expect(selfDivisorShape(": ∀ n : ℕ, 1 ≤ n → n ^ 2 ∣ 2 ^ n + 1 → n = 3 ∨ n = 1")?.kind).toBe("eq");
    expect(selfDivisorShape("(n : ℕ) (hn : 0 < n) : (n = 1 ∨ n = 3) ↔ n ^ 2 ∣ 2 ^ n + 1")?.kind).toBe("iff_rev");
  });
  it("leaves a wrong list of values and other exponents", () => {
    expect(selfDivisorShape("(n : ℕ) (hn : 0 < n) : n ^ 2 ∣ 2 ^ n + 1 ↔ n = 1")).toBeUndefined();
    expect(selfDivisorShape("(n : ℕ) (hn : 0 < n) : n ^ 2 ∣ 2 ^ n + 1 ↔ n = 1 ∨ n = 9")).toBeUndefined();
    expect(selfDivisorShape("(n : ℕ) (hn : 0 < n) : n ^ 3 ∣ 2 ^ n + 1 ↔ n = 1 ∨ n = 3")).toBeUndefined();
    expect(selfDivisorShape("(n : ℕ) (hn : 0 < n) : n ^ 2 ∣ 3 ^ n + 1 ↔ n = 1 ∨ n = 3")).toBeUndefined();
  });
  it("writes the order argument and the lifting of the exponent, without a shortcut", () => {
    const [s] = selfDivisorScripts("(n : ℕ) (hn : 0 < n) : n ^ 2 ∣ 2 ^ n + 1 ↔ n = 1 ∨ n = 3");
    expect(s).toContain("padicValNat.pow_add_pow");
    expect(s).toContain("Nat.coprime_of_lt_minFac");
    expect(s).toContain("self_dvd_key_ _ (by omega) hdvd_");
    expect(s).not.toMatch(/sorry|native_decide|push_neg/);
  });
});
