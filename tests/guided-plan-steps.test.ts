import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ chatJson: vi.fn() }));
vi.mock("@/lib/llm/client", async (orig) => ({ ...(await orig<typeof import("@/lib/llm/client")>()), chatJson: m.chatJson }));

import { PLAN_SYSTEM, planUserMessage, stepCountNote, writePlan } from "@/lib/guided/plan";
import { guidedPlanSchema, stepRange, type GuidedPlan } from "@/lib/guided/types";

const step = (i: number) => ({ goal: `g${i}`, format: `第 ${i} 行 ____`, blanks: [{ answer: String(i), accept: [] }], hints: ["a", "b", "c"] });
const plan = (n: number, difficulty?: number): GuidedPlan => guidedPlanSchema.parse({ approach: "a", steps: Array.from({ length: n }, (_, i) => step(i + 1)), final_answer: "1", ...(difficulty ? { difficulty } : {}) });

beforeEach(() => {
  m.chatJson.mockReset();
});

describe("the number of steps follows the difficulty", () => {
  it("fewer for an easy problem, more for a hard one", () => {
    expect([1, 2, 3, 4, 5].map((d) => stepRange(d))).toEqual([[2, 3], [3, 4], [4, 6], [5, 8], [7, 10]]);
    expect(stepRange(undefined)).toEqual([4, 6]);
    expect(stepRange(9)).toEqual([7, 10]);
    // the writer is told the scale, and a known difficulty with its range
    expect(PLAN_SYSTEM).toMatch(/1 = one idea[^\n]*2–3 steps[\s\S]*5 = competition level[^\n]*7–10 steps/);
    expect(PLAN_SYSTEM).toContain("An easy problem is NOT drawn out");
    expect(planUserMessage({ problem: "p", difficulty: 1 })).toContain("difficulty is 1 of 5: write 2–3 steps");
    expect(planUserMessage({ problem: "p" })).not.toContain("of 5");
  });

  it("takes a plan whose length fits, with the writer's difficulty or the known one", async () => {
    m.chatJson.mockResolvedValue(plan(3, 1));
    expect(await writePlan({ problem: "3 + 4 = ?" })).toMatchObject({ difficulty: 1, steps: { length: 3 } });
    expect(m.chatJson).toHaveBeenCalledTimes(1);
    // a bank question's own difficulty wins over what the writer says
    m.chatJson.mockResolvedValue(plan(8, 2));
    const p = await writePlan({ problem: "hard", difficulty: 5 });
    expect(p.difficulty).toBe(5);
    expect(m.chatJson).toHaveBeenCalledTimes(2);
  });

  it("asks once more for a plan that is too long or too short, and keeps the closer one", async () => {
    // an easy problem drawn out over 7 lines → asked again → 3
    m.chatJson.mockResolvedValueOnce(plan(7, 1)).mockResolvedValueOnce(plan(3, 1));
    const easy = await writePlan({ problem: "3 + 4 = ?" });
    expect(easy.steps).toHaveLength(3);
    expect(m.chatJson.mock.calls[1][0].user).toMatch(/Your plan has 7 steps\. For a problem of difficulty 1 of 5 write 2–3: join lines/);
    // a hard one rushed in 3 → asked again → 8
    m.chatJson.mockReset();
    m.chatJson.mockResolvedValueOnce(plan(3, 5)).mockResolvedValueOnce(plan(8, 3));
    const hard = await writePlan({ problem: "IMO" });
    expect(hard).toMatchObject({ difficulty: 5, steps: { length: 8 } });
    expect(m.chatJson.mock.calls[1][0].user).toMatch(/write 7–10: give each idea, case and justification/);
    // a second plan that is no closer, or none at all, leaves the first; never a third call
    m.chatJson.mockReset();
    m.chatJson.mockResolvedValueOnce(plan(5, 1)).mockResolvedValueOnce(plan(6, 1));
    expect((await writePlan({ problem: "p" })).steps).toHaveLength(5);
    m.chatJson.mockReset();
    m.chatJson.mockResolvedValueOnce(plan(5, 1)).mockRejectedValueOnce(new Error("down"));
    expect((await writePlan({ problem: "p" })).steps).toHaveLength(5);
    expect(m.chatJson).toHaveBeenCalledTimes(2);
    expect(stepCountNote(plan(4, 3), 3)).toBeUndefined();
  });
});
