import { describe, expect, it } from "vitest";
import { WOLSTENHOLME_LEMMA, wolstenholmeScripts, wolstenholmeShape, wolstenholmeBinomialShape } from "@/lib/lean/wolstenholme";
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

describe("Wolstenholme's theorem in its binomial form", () => {
  const SESSION = "(p : ℕ) (hp : p.Prime) (h5 : 5 ≤ p) : Nat.choose (2 * p - 1) (p - 1) % p ^ 3 = 1";

  it("reads the remainder, the congruence and the divisibility, the binders before or after the colon", () => {
    expect(wolstenholmeBinomialShape(SESSION)).toEqual({ p: "p", form: "mod", exponent: 3, universal: false });
    expect(wolstenholmeBinomialShape(": ∀ q : ℕ, 5 ≤ q → Nat.Prime q → (2 * q - 1).choose (q - 1) ≡ 1 [MOD q ^ 3]")).toEqual({ p: "q", form: "modeq", exponent: 3, universal: true });
    expect(wolstenholmeBinomialShape("(p : ℕ) (h : 4 < p) (hp : Nat.Prime p) : p ^ 2 ∣ Nat.choose (2 * p - 1) (p - 1) - 1")).toEqual({ p: "p", form: "dvd", exponent: 2, universal: false });
    expect(wolstenholmeBinomialShape(SESSION.replace("% p ^ 3", "% p"))?.exponent).toBe(1);
  });

  it("does not read what is not the theorem", () => {
    for (const t of [
      SESSION.replace("= 1", "= 2"),
      SESSION.replace("p ^ 3", "p ^ 4"), // false in general
      SESSION.replace("(h5 : 5 ≤ p)", "(h5 : 3 ≤ p)"), // p = 3: C(5, 2) = 10 ≢ 1 mod 27
      SESSION.replace("(hp : p.Prime) ", "(hp : 0 < p) "),
      SESSION.replace("Nat.choose (2 * p - 1) (p - 1)", "Nat.choose (2 * p) p"),
      "(n : ℕ) : n + 0 = n",
    ]) {
      expect(wolstenholmeBinomialShape(t)).toBeUndefined();
      expect(wolstenholmeScripts(t)).toEqual([]);
    }
  });

  it("writes the lemma and a glue for the form", () => {
    const [a] = wolstenholmeScripts(SESSION);
    expect(a).toContain("have wol_nat :");
    expect(a).toContain("have hd : p ^ 3 ∣ Nat.choose (2 * p - 1) (p - 1) - 1 :=");
    expect(a.trimEnd().endsWith("exact Nat.mod_eq_of_lt (Nat.one_lt_pow (by norm_num) (by omega))")).toBe(true);
    const [b] = wolstenholmeScripts(": ∀ q : ℕ, 5 ≤ q → Nat.Prime q → (2 * q - 1).choose (q - 1) ≡ 1 [MOD q ^ 3]");
    expect(b).toContain("\nintro p wh1 wh2\nhave wp : p.Prime := by assumption\n");
    expect(b.trimEnd().endsWith("exact ((Nat.modEq_iff_dvd' hpos).2 hde).symm")).toBe(true);
    expect(a).not.toMatch(/sorry|undefined/);
  });
});
