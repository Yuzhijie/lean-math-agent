import { describe, expect, it } from "vitest";
import { cubePowerScripts, cubePowerShape } from "@/lib/lean/cube-prime-power";
import { summarizeFailure } from "@/lib/lean/feedback";
import type { LeanVerifyResult } from "@/lib/lean/sandbox";

const SESSION = "(p x y : ℕ) : (Nat.Prime p ∧ 0 < x ∧ 0 < y ∧ y ^ 3 + 1 = p ^ x) ↔ ((p = 2 ∧ x = 1 ∧ y = 1) ∨ (p = 3 ∧ x = 2 ∧ y = 2))";

describe("y ^ 3 + 1 = p ^ x", () => {
  it("reads the three names and how the statement is put", () => {
    expect(cubePowerShape(SESSION)).toEqual({ p: "p", x: "x", y: "y", intro: false, iff: { equationFirst: true, conjuncts: 4 } });
    expect(cubePowerShape("(q a b : ℕ) : ((q, a, b) = (3, 2, 2) ∨ (q, a, b) = (2, 1, 1)) ↔ (0 < b ∧ q.Prime ∧ q ^ a = b ^ 3 + 1 ∧ 1 ≤ a)")).toEqual({ p: "q", x: "a", y: "b", intro: false, iff: { equationFirst: false, conjuncts: 4 } });
    expect(cubePowerShape("(p x y : ℕ) (hp : Nat.Prime p) (hy : 0 < y) (h : y ^ 3 + 1 = p ^ x) : (p = 2 ∧ x = 1 ∧ y = 1) ∨ (p = 3 ∧ x = 2 ∧ y = 2)")).toEqual({ p: "p", x: "x", y: "y", intro: false });
    expect(cubePowerShape(": ∀ p x y : ℕ, Nat.Prime p → 0 < y → (y ^ 3 + 1 = p ^ x ↔ (p = 2 ∧ x = 1 ∧ y = 1) ∨ (p = 3 ∧ x = 2 ∧ y = 2))")).toEqual({ p: "p", x: "x", y: "y", intro: true, iff: { equationFirst: true, conjuncts: 1 } });
  });

  it("leaves other equations alone", () => {
    for (const t of [
      "(p x y : ℕ) : (Nat.Prime p ∧ 0 < y ∧ y ^ 2 + 1 = p ^ x) ↔ p = 2", // a square
      "(p x y : ℕ) : (Nat.Prime p ∧ 0 < y ∧ y ^ 3 + 2 = p ^ x) ↔ p = 3", // another constant
      "(p x y : ℕ) : (0 < y ∧ y ^ 3 + 1 = p ^ x) ↔ p = 2", // p not said to be prime
      "(p x y : ℤ) : (Prime p ∧ 0 < y ∧ y ^ 3 + 1 = p ^ x) ↔ p = 2", // integers
      "(p y : ℕ) : (Nat.Prime p ∧ 0 < y ∧ y ^ 3 + 1 = p ^ y) ↔ p = 2", // the exponent is y
    ])
      expect(cubePowerScripts(t)).toEqual([]);
  });

  it("writes the lemma once and a glue for the form", () => {
    const [s] = cubePowerScripts(SESSION);
    expect(s).toContain("have cube_key_ : ∀ p x y : ℕ, Nat.Prime p → 0 < y → y ^ 3 + 1 = p ^ x →");
    expect(s).toContain("obtain ⟨H1_, H2_, H3_, H4_⟩ := H_");
    expect(s).toContain("have K_ := cube_key_ p x y");
    expect(s.indexOf("obtain ⟨H1_")).toBeLessThan(s.indexOf("have V_ :"));
    const [r] = cubePowerScripts("(q a b : ℕ) : ((q, a, b) = (3, 2, 2) ∨ (q, a, b) = (2, 1, 1)) ↔ (0 < b ∧ q.Prime ∧ q ^ a = b ^ 3 + 1 ∧ 1 ≤ a)");
    expect(r).toContain("cube_key_ q a b");
    expect(r.indexOf("have V_ : (q = 2 ∧ a = 1 ∧ b = 1)")).toBeLessThan(r.indexOf("obtain ⟨H1_"));
    const [f] = cubePowerScripts(": ∀ p x y : ℕ, Nat.Prime p → 0 < y → (y ^ 3 + 1 = p ^ x ↔ (p = 2 ∧ x = 1 ∧ y = 1) ∨ (p = 3 ∧ x = 2 ∧ y = 2))");
    expect(f).toContain("\nintro p x y\nintros\nconstructor\n· intro H_\n  have H1_ := H_");
    expect(f).not.toContain("sorry");
  });
});

describe("a failure in one line", () => {
  it("keeps what an application type mismatch is about", () => {
    const r = { ok: false, log: "", status: "fail", backend: "repl", sorries: [], goals: [], infos: [], durationMs: 1, messages: [{ severity: "error", line: 9, column: 4, message: "Application type mismatch: The argument\n  hx\nhas type\n  0 < x\nbut is expected to have type\n  x ≠ 0\nin the application\n  dvd_pow_self p hx" }] } as LeanVerifyResult;
    expect(summarizeFailure(r)).toBe("Application type mismatch: The argument hx has type 0 < x but is expected to have type x ≠ 0 in the application dvd_pow_self p hx");
  });
});
