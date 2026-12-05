import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ chatJson: vi.fn() }));
vi.mock("@/lib/llm/client", async (orig) => ({ ...(await orig<typeof import("@/lib/llm/client")>()), chatJson: m.chatJson }));
vi.mock("@/lib/compute/engine", async (orig) => {
  const real = await orig<typeof import("@/lib/compute/engine")>();
  return { ...real, ComputeEngine: class { async isAvailable() { return false; } } };
});

import { FindAllNotApplicable, singleParameter, solveFindAll } from "@/lib/compute/find-all-solver";

const analysis = (lo: string, hi: string, candidates: string[]) => ({ necessary_conditions: ["c"], search_lower_bound: lo, search_upper_bound: hi, candidate_values: candidates, verification_method: "v", completeness_strategy: "s", analysis: "a" });
/** The model's replies by schema: the analysis, a verdict per candidate (true for `good`), the argument. */
function model(a: ReturnType<typeof analysis>, good: string[] = []) {
  m.chatJson.mockImplementation(async (o: { schemaName: string; user: string }) => {
    if (o.schemaName === "findAllAnalyze") return a;
    if (o.schemaName === "findAllVerify") {
      const v = /= (\S+)\n/.exec(o.user)![1];
      return { candidate_value: v, satisfies: good.includes(v), verification_details: "d", confidence: 1 };
    }
    return { completeness_argument: "arg", key_insight: "k", bounding_argument: "b" };
  });
}
const calls = (name: string) => m.chatJson.mock.calls.filter((c) => c[0].schemaName === name);

beforeEach(() => {
  m.chatJson.mockReset();
});

describe("the find-all search knows what it is for", () => {
  it("is for one number: pairs and lists of unknowns are not searched, and the model is not asked", async () => {
    expect(["m", "k", "n_0", "α", "$m$", undefined].every(singleParameter)).toBe(true);
    expect(["(x, y)", "x, y", "x and y", "(p,x,y)", "a/b"].some(singleParameter)).toBe(false);
    await expect(solveFindAll({ problemText: "5^x - 2^y = 1", hints: { parameter: "(x, y)", parameter_domain: "positive_integer", condition_description: "c" } })).rejects.toBeInstanceOf(FindAllNotApplicable);
    expect(m.chatJson).not.toHaveBeenCalled();
  });

  it("does not answer 'no solution' from a range with nothing in it", async () => {
    model(analysis("1", "0", ["(1, 2)"]));
    await expect(solveFindAll({ problemText: "p", hints: { parameter: "m", condition_description: "c" } })).rejects.toMatchObject({ reason: "no_range" });
    model(analysis("5", "9", ["12"]));
    await expect(solveFindAll({ problemText: "p", hints: { parameter: "m", parameter_domain: "real", condition_description: "c" } })).rejects.toMatchObject({ reason: "no_candidates" });
    expect(calls("findAllVerify")).toHaveLength(0);
  });

  it("asks the model about a few candidates, not about every value of the range", async () => {
    model(analysis("1", "100", ["7", "40"]), ["7"]);
    const seen: string[] = [];
    const r = await solveFindAll({ problemText: "p", hints: { parameter: "m", parameter_domain: "positive_integer", condition_description: "c" }, onProgress: (d) => seen.push(d) });
    const asked = calls("findAllVerify").map((c) => /= (\S+)\n/.exec(c[0].user)![1]);
    expect(asked).toHaveLength(12);
    // the model's own candidates are among them, then the smallest of the range
    expect(asked).toEqual(expect.arrayContaining(["7", "40", "2", "3"]));
    expect(calls("findAllVerify").every((c) => c[0].reasoningEffort === "low" && c[0].timeoutMs === 90_000)).toBe(true);
    expect(r.valid_values).toEqual(["7"]);
    expect(r.unchecked).toBe(99 - 12);
    expect(r.deterministic).toBe(false);
    expect(r.solution_steps.join("\n")).toContain("逐一检查了 12 个候选值；范围内另有 87 个没有逐一检查");
    expect(calls("findAllComplete")[0][0].user).toContain("87 more values of the range were NOT checked one by one");
    expect(seen[0]).toContain("第 1 / 12 个");
  });

  it("checks a short list in full", async () => {
    model(analysis("2", "6", ["3"]), ["3"]);
    const r = await solveFindAll({ problemText: "p", hints: { parameter: "m", parameter_domain: "integer", condition_description: "c" } });
    expect(calls("findAllVerify")).toHaveLength(5);
    expect(r.unchecked).toBe(0);
    expect(r.answer).toBe("m = 3");
  });
});
