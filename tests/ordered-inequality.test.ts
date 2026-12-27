import { describe, expect, it } from "vitest";
import { orderedInequalityScripts, orderedShape } from "@/lib/lean/inequality/ordered";
import { planStages } from "@/lib/lean/prover-stages";

const SESSION = ": IsLeast {l : ℝ | ∀ a b c : ℝ, 0 < a → 0 < b → 0 < c → (a^2+b^2+c^2)/(a*b+b*c+c*a) + l*(a*b*c)/((a+b)*(b+c)*(c+a)) ≥ 2} 8";
const NESBITT = "(a b c : ℝ) (ha : 0 < a) (hb : 0 < b) (hc : 0 < c) : a/(b+c) + b/(c+a) + c/(a+b) ≥ 3/2";

describe("inequalities proved by ordering the variables", () => {
  it("reads the three kinds of statement", () => {
    expect(orderedShape(SESSION)).toMatchObject({ kind: "constant", vars: ["a", "b", "c"], strict: true, parameter: "l", extremum: "IsLeast", constant: "8" });
    expect(orderedShape(NESBITT)).toMatchObject({ kind: "plain", vars: ["a", "b", "c"], strict: true, inequality: "a/(b+c) + b/(c+a) + c/(a+b) ≥ 3/2" });
    expect(orderedShape(": ∀ x y : ℝ, 0 ≤ x → y ≥ 0 → x^2 + y^2 ≥ 2*x*y")).toMatchObject({ kind: "forall", vars: ["x", "y"], strict: false });
  });

  it("does not read other hypotheses, a variable without a sign, or other types", () => {
    expect(orderedShape("(a b c : ℝ) (ha : 0 < a) (hb : 0 < b) (hc : 0 < c) (h : a + b + c = 3) : a*b + b*c + c*a ≤ 3")).toBeUndefined();
    expect(orderedShape("(a b : ℝ) (ha : 0 < a) : a^2 + b^2 ≥ 2*a*b")).toBeUndefined();
    expect(orderedShape("(a b : ℕ) (ha : 0 < a) (hb : 0 < b) : a^2 + b^2 ≥ 2*a*b")).toBeUndefined();
    expect(orderedShape(": IsLeast {l : ℝ | ∀ a b : ℝ, 0 < a → 0 < b → a + b = 1 → l ≥ a*b} (1/4)")).toBeUndefined();
  });

  it("the session's statement: the certificate on all six orders and the point (1, 1, 1)", () => {
    const [script] = orderedInequalityScripts(SESSION);
    expect(script).toContain("have hN : ∀ a b c : ℝ, 0 ≤ a → 0 ≤ b → 0 ≤ c → 0 ≤ ");
    expect(script.match(/exact le_of_le_of_eq \(by positivity/g)).toHaveLength(6);
    expect(script.match(/rcases le_total/g)).toHaveLength(5);
    // no negative coefficient in what positivity is given
    for (const m of script.matchAll(/by positivity : \(0:ℝ\) ≤ ([^)]*)\) \(by ring\)/g)) expect(m[1]).not.toMatch(/ - |^-/);
    expect(script).toContain("refine ⟨?_, ?_⟩");
    expect(script).toContain("+ 8*(a*b*c)/((a+b)*(b+c)*(c+a))) - (2)");
    expect(script).toContain("have h := hl 1 1 1 (by norm_num) (by norm_num) (by norm_num)");
  });

  it("writes plain inequalities with and without fractions, in two to four variables", () => {
    expect(orderedInequalityScripts(NESBITT)[0]).toContain("have hd0 : b+c ≠ 0 := by positivity");
    const schur = orderedInequalityScripts(": ∀ a b c : ℝ, 0 ≤ a → 0 ≤ b → 0 ≤ c → a^3 + b^3 + c^3 + 3*a*b*c ≥ a^2*b + a^2*c + b^2*a + b^2*c + c^2*a + c^2*b")[0];
    expect(schur).toContain("intro a b c hp0 hp1 hp2");
    expect(schur).not.toContain("field_simp");
    expect(orderedInequalityScripts("(x y : ℝ) (hx : 0 < x) (hy : 0 < y) : x/y + y/x ≥ 2")).toHaveLength(1);
    expect(orderedInequalityScripts("(a b : ℝ) (ha : 0 ≤ a) (hb : 0 ≤ b) : a^2*b + a*b^2 ≤ a^3 + b^3")).toHaveLength(1);
    expect(orderedInequalityScripts("(a b c d : ℝ) (ha : 0 ≤ a) (hb : 0 ≤ b) (hc : 0 ≤ c) (hd : 0 ≤ d) : a^2 + b^2 + c^2 + d^2 ≥ a*b + b*c + c*d + d*a")[0].match(/by positivity/g)).toHaveLength(24);
    // every coefficient already nonnegative: no cases
    expect(orderedInequalityScripts("(a b : ℝ) (ha : 0 ≤ a) (hb : 0 ≤ b) : a^2 + a*b ≥ 0")[0]).not.toContain("rcases");
  });

  it("no script for a false inequality, a wrong constant, or a constant no small point attains", () => {
    expect(orderedInequalityScripts("(a b c : ℝ) (ha : 0 < a) (hb : 0 < b) (hc : 0 < c) : a/(b+c) + b/(c+a) + c/(a+b) ≥ 2")).toEqual([]);
    expect(orderedInequalityScripts(SESSION.replace(/8$/, "7"))).toEqual([]);
    // 9 is admissible too (the inequality is weaker), but it is not the least: no point gives l ≥ 9
    expect(orderedInequalityScripts(SESSION.replace(/8$/, "9"))).toEqual([]);
    // fractions with variables that may be 0
    expect(orderedInequalityScripts("(x y : ℝ) (hx : 0 ≤ x) (hy : 0 ≤ y) : x/y + y/x ≥ 2")).toEqual([]);
    // the parameter squared
    expect(orderedInequalityScripts(": IsLeast {l : ℝ | ∀ a b : ℝ, 0 < a → 0 < b → l^2*(a^2 + b^2) ≥ 2*a*b} 1")).toEqual([]);
  });

  it("the largest constant", () => {
    const [script] = orderedInequalityScripts(": IsGreatest {k : ℝ | ∀ a b c : ℝ, 0 < a → 0 < b → 0 < c → a^2 + b^2 + c^2 ≥ k*(a*b+b*c+c*a)} 1");
    expect(script).toContain("intro k hl");
    expect(script).toContain("have h := hl 1 1 1");
    expect(orderedInequalityScripts(": IsGreatest {k : ℝ | ∀ a b c : ℝ, 0 < a → 0 < b → 0 < c → a^2 + b^2 + c^2 ≥ k*(a*b+b*c+c*a)} 2")).toEqual([]);
  });

  it("the inequality stage takes the statement", () => {
    const plan = planStages({ sessionId: "t", theoremName: "t", theoremType: SESSION, useMathlib: true });
    expect(plan.find((x) => x.stage.id === "inequality")?.fit).toBe(2);
  });
});
