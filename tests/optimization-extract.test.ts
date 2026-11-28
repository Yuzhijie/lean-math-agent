import { beforeEach, describe, expect, it, vi } from "vitest";

const { chatJson } = vi.hoisted(() => ({ chatJson: vi.fn() }));
vi.mock("@/lib/llm/client", async (orig) => ({ ...(await orig<typeof import("@/lib/llm/client")>()), chatJson }));

import { CostCapError, LlmError } from "@/lib/llm/client";
import { optimizationStructureFits, optimizationStructureSchema, tryExtractOptimizationStructure } from "@/lib/llm/optimization-extract";

const fits = {
  objective: "maximize" as const,
  objective_coefficients: { m: 3, n: 4 },
  objective_description: "3m + 4n",
  target_sum: 1987,
  target_description: "总和 1987",
  categories: [
    { id: "even", description: "正偶数", count_variable: "m", integer_type: "even" as const, min_sum_formula: "m(m+1)" },
    { id: "odd", description: "正奇数", count_variable: "n", integer_type: "odd" as const, min_sum_formula: "n^2" },
  ],
  key_insight: "最小和",
};
const none = { ...fits, objective: "minimize" as const, objective_coefficients: {}, target_sum: 0, categories: [], key_insight: "不是这一类" };

beforeEach(() => {
  chatJson.mockReset(); // a block: a returned mock would be run as the teardown
});

describe("a problem the optimization search has no model for", () => {
  it("the schema lets the model say so with no categories", () => {
    expect(optimizationStructureSchema.safeParse(none).success).toBe(true);
    expect(optimizationStructureFits(none)).toBe(false);
    expect(optimizationStructureFits(fits)).toBe(true);
  });

  it("a forced structure does not fit: a count without a coefficient, no sum", () => {
    expect(optimizationStructureFits({ ...fits, objective_coefficients: { m: 3 } })).toBe(false);
    expect(optimizationStructureFits({ ...fits, target_sum: 0 })).toBe(false);
  });

  it("no structure → undefined, so the caller solves it as a computation", async () => {
    chatJson.mockResolvedValue(none);
    expect(await tryExtractOptimizationStructure("求最小的正整数 n，使得 n ∣ 2^n + 1 …")).toBeUndefined();
    chatJson.mockResolvedValue(fits);
    expect(await tryExtractOptimizationStructure("p")).toEqual(fits);
  });

  it("a reply that is no structure at all is the same", async () => {
    chatJson.mockRejectedValue(new LlmError('Invalid LLM JSON for optimizationStructure: [{"path":["categories"],"message":"Too small"}]'));
    expect(await tryExtractOptimizationStructure("p")).toBeUndefined();
  });

  it("the cost cap passes through", async () => {
    chatJson.mockImplementation(async () => {
      throw new CostCapError("cost cap");
    });
    let got: unknown;
    try {
      await tryExtractOptimizationStructure("p");
    } catch (e) {
      got = e;
    }
    expect(got).toBeInstanceOf(CostCapError);
  });

  it("a configuration error passes through", async () => {
    chatJson.mockImplementation(async () => {
      throw new LlmError("LLM_API_KEY is not set");
    });
    let got = "no error";
    try {
      await tryExtractOptimizationStructure("p");
    } catch (e) {
      got = (e as Error).message;
    }
    expect(got).toBe("LLM_API_KEY is not set");
  });
});
