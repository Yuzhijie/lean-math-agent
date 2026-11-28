import { describe, expect, it } from "vitest";
import { WOLSTENHOLME_LEMMA, wolstenholmeScripts, wolstenholmeShape } from "@/lib/lean/wolstenholme";
import { planStages, PROVER_STAGES } from "@/lib/lean/prover-stages";

const INT =
  ": IsGreatest {K : ℕ | 0 < K ∧ ∀ p : ℕ, Nat.Prime p → 5 ≤ p → ((p : ℤ) ^ K ∣ (((Nat.factorial (2 * p - 1) : ℕ) : ℤ) - ((Nat.factorial p : ℕ) : ℤ) * ((Nat.factorial (p - 1) : ℕ) : ℤ)))} 4";
const NAT = ": IsGreatest {K : ℕ | 0 < K ∧ ∀ p : ℕ, Nat.Prime p → 5 ≤ p → p ^ K ∣ (Nat.factorial (2 * p - 1) - Nat.factorial p * Nat.factorial (p - 1))} 4";

describe("wolstenholmeShape", () => {
  it("reads the session's two formalizations", () => {
    expect(wolstenholmeShape(INT)).toEqual({ kind: "greatest", int: true, positive: true });
    expect(wolstenholmeShape(NAT)).toEqual({ kind: "greatest", int: false, positive: true });
  });
  it("reads the divisibility on its own, in either spelling of the factorial", () => {
    expect(wolstenholmeShape(": ∀ p : ℕ, Nat.Prime p → 5 ≤ p → p ^ 4 ∣ (2 * p - 1).factorial - p.factorial * (p - 1).factorial")).toEqual({ kind: "dvd", int: false, exponent: 4 });
    expect(wolstenholmeShape("(p : ℕ) (hp : p.Prime) (h : p ≥ 5) : p ^ 3 ∣ Nat.factorial (2 * p - 1) - Nat.factorial p * Nat.factorial (p - 1)")?.exponent).toBe(3);
    expect(wolstenholmeShape(": IsGreatest {K : ℕ | ∀ p : ℕ, p ≥ 5 → Nat.Prime p → p ^ K ∣ (Nat.factorial (2 * p - 1) - Nat.factorial p * Nat.factorial (p - 1))} 4")).toEqual({ kind: "greatest", int: false, positive: false });
  });
  it("leaves what the theorem does not give", () => {
    // 5 is too much (5 ^ 5 does not divide 360000), and p ^ 5 is not the theorem
    expect(wolstenholmeShape(NAT.replace(/4$/, "5"))).toBeUndefined();
    expect(wolstenholmeShape(": ∀ p : ℕ, Nat.Prime p → 5 ≤ p → p ^ 5 ∣ (2 * p - 1).factorial - p.factorial * (p - 1).factorial")).toBeUndefined();
    // every prime, 2 and 3 included: false at p = 3 (120 − 12 = 108 = 3³ · 4)
    expect(wolstenholmeShape(": ∀ p : ℕ, Nat.Prime p → p ^ 4 ∣ (2 * p - 1).factorial - p.factorial * (p - 1).factorial")).toBeUndefined();
    expect(wolstenholmeShape(": ∀ n : ℕ, 0 < n → 7 ∣ 2 ^ n - 1 → 3 ≤ n")).toBeUndefined();
    expect(wolstenholmeScripts(": ∀ n : ℕ, n.factorial ∣ (2 * n - 1).factorial")).toEqual([]);
  });
});

describe("wolstenholmeScripts", () => {
  it("writes the lemma and the glue for the form, without a shortcut", () => {
    const [s] = wolstenholmeScripts(INT);
    expect(s.startsWith(WOLSTENHOLME_LEMMA)).toBe(true);
    expect(s).toContain("eq_of_degree_sub_lt_of_eval_finset_eq");
    expect(s).toContain("exact wol_int p (by assumption) (by omega)");
    expect(s).toContain("have h55 : (5 : ℤ) ^ 5 ∣ (5 : ℤ) ^ K");
    expect(s).not.toMatch(/sorry|native_decide/);
    expect(wolstenholmeScripts(NAT)[0]).toContain("exact wol_nat p (by assumption) (by omega)");
  });
});

describe("the stage table", () => {
  it("tries the order stage right after the cascade", () => {
    const s = { sessionId: "t", theoremName: "t", theoremType: INT, useMathlib: true, huge: false };
    expect(PROVER_STAGES.find((x) => x.id === "order")!.fit(s)).toBe(2);
    expect(planStages(s).map((x) => x.stage.id).indexOf("order")).toBe(1);
  });
});
