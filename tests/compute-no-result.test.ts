import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ chatJson: vi.fn(), setupEquations: vi.fn(), solve: vi.fn() }));
vi.mock("@/lib/llm/client", async (orig) => ({ ...(await orig<typeof import("@/lib/llm/client")>()), chatJson: m.chatJson }));
vi.mock("@/lib/llm/equation-setup", () => ({ setupEquations: m.setupEquations }));
vi.mock("@/lib/compute/engine", () => ({
  ComputeEngine: class {
    isAvailable = async () => true;
    // nothing the engine is asked comes back with a result
    solveEquations = async () => ({ success: false, solutions: [] });
  },
}));

import { solveComputational } from "@/lib/compute/solver";
import { computeProgressEn, computeProgressZh } from "@/lib/compute/progress-line";

const SETUP = { variables: [{ name: "a", domain: "positive_integer" }], equations: [{ lhs: "a + 2*b + 5*c", rhs: "20", description: "total" }], constraints: ["a >= 1"], target_expression: "count", target_description: "number of solutions", solution_methods: [] };
const PROBLEM = "1 元、2 元、5 元纸币付 20 元，三种都至少一张，共有多少种付法？";

beforeEach(() => {
  m.chatJson.mockReset();
  m.setupEquations.mockReset();
  m.setupEquations.mockResolvedValue(SETUP);
});

describe("a problem the computation engine does not solve", () => {
  it("is solved by the model, and the result says nothing computed it", async () => {
    m.chatJson.mockImplementation(async ({ schemaName }: { schemaName: string }) =>
      schemaName === "llmFallbackSolve"
        ? { valid_roots: [], extraneous_roots: [], final_answer: "13", final_answer_decimal: "13", verification_details: "7 + 4 + 2" }
        : { steps: ["按 c 分类：7 + 4 + 2", "所以共 $\\boxed{13}$ 种"] },
    );
    const r = await solveComputational({ problemText: PROBLEM });
    expect(r.answer).toBe("13");
    expect(r.methods_used).toEqual(["llm_fallback"]);
    expect(r.cross_validated).toBe(false);
    expect(r.checks.join(" ")).toMatch(/未经程序验算|not checked by the program/);
    // the explainer was given the answer, never "≈NaN"
    const explain = m.chatJson.mock.calls.find((c) => c[0].schemaName === "solutionExplanation")![0].user as string;
    expect(explain).toContain("Solution: 13");
    expect(explain).not.toMatch(/NaN|N\/A/);
  });

  it("takes the answer the explanation arrives at when the model's solve fails too", async () => {
    m.chatJson.mockImplementation(async ({ schemaName, user }: { schemaName: string; user: string }) => {
      if (schemaName === "llmFallbackSolve") throw new Error("Invalid LLM JSON");
      expect(user).toContain("No solution has been computed");
      expect(user).not.toMatch(/NaN/);
      return { steps: ["分类计数", "共 $\\boxed{13}$ 种"] };
    });
    const r = await solveComputational({ problemText: PROBLEM });
    expect(r.answer).toBe("13");
    expect(r.methods_used).toEqual(["explanation"]);
    expect(r.answer_decimal).toBe("13");
  });

  it("says so when nobody arrives at an answer", async () => {
    m.chatJson.mockImplementation(async ({ schemaName }: { schemaName: string }) => {
      if (schemaName === "llmFallbackSolve") throw new Error("down");
      return { steps: ["无法确定"] };
    });
    const r = await solveComputational({ problemText: PROBLEM });
    expect(r.answer).toBe("");
    expect(r.checks.join(" ")).toMatch(/都没有得出答案|Neither/);
  });
});

describe("the progress line after the computation", () => {
  const base = { answer: "13", answer_decimal: "13", cross_validated: false, methods_used: ["llm_fallback"] };
  it("names how the answer was reached and never prints an empty answer with ≈N/A", () => {
    expect(computeProgressZh(base)).toBe("答案: 13 [模型推导，未经程序验算]");
    expect(computeProgressEn({ ...base, answer: "14/5", answer_decimal: "2.8", methods_used: ["explicit_solve"] })).toBe("Answer: 14/5 (≈2.8) [single method]");
    expect(computeProgressZh({ ...base, methods_used: ["explicit_solve", "vieta"], cross_validated: true })).toBe("答案: 13 [交叉验证通过]");
    expect(computeProgressZh({ answer: "", answer_decimal: "N/A", cross_validated: false, methods_used: [] })).toBe("计算引擎没有得出答案，由解答步骤推导");
  });
});
