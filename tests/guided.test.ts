import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkStep, normalizeEntry, programVerdict } from "@/lib/guided/check";
import { askTutor, createGuided, nextHint, plainAnswer, removeGuided, submitStep, viewGuided, listGuided, withFinalAnswerStep } from "@/lib/guided/service";
import { guidedOf } from "@/lib/guided/store";
import { addItems, createBank, putGeneration } from "@/lib/bank/store";
import { blankCount, fillFormat, formatParts, guidedPlanSchema, type GuidedPlan } from "@/lib/guided/types";
import { planUserMessage, type PlanInput } from "@/lib/guided/plan";
import { redactAnswers, tutorUserMessage, withoutAnswers, type TutorInput } from "@/lib/guided/tutor";

const PLAN: GuidedPlan = guidedPlanSchema.parse({
  approach: "相遇问题：两车路程之和等于全程，列方程求时间。",
  steps: [
    { goal: "设未知数，并根据题意列出方程", format: "解：设 ____ 小时后相遇，依题意得 ____", blanks: [{ answer: "x" }, { answer: "60x + 80x = 480", accept: ["80x + 60x = 480", "(60 + 80)x = 480"] }], hints: ["找出相等的两个量", "路程 = 速度 × 时间", "60x + ____ = 480"] },
    { goal: "解方程", format: "解得 x = ____", blanks: [{ answer: "24/7" }], hints: ["先合并同类项", "140x = 480", "x = 480 ÷ 140"] },
    { goal: "写出答案", format: "答：____ 小时后相遇。", blanks: [{ answer: "24/7" }], hints: ["把结果写进答句", "带上单位", "答：… 小时后相遇"] },
  ],
  final_answer: "24/7 小时",
});

let dir: string;
let clock = 1000;
const now = () => ++clock;
const judge = vi.fn(async (req: { blanks: { entered: string }[] }) => req.blanks.map((b) => b.entered.includes("140")));
const describeFigures = vi.fn(async (_: { figures: { asset: string }[] }) => ({ description: "一条 480 千米的线段，两端各有一辆车" }));
const tutor = vi.fn(async (_: TutorInput) => ({ background: "相遇问题里，两车走的路程加起来等于两地的距离。", guidance: ["先设时间为未知数。", "分别写出两车的路程。", "相加等于全程。"], example: "相距 100 千米，速度 20 和 30：$20t + 30t = 100$。" }));
const deps = { getSession: async () => undefined, describeFigures, tutor, plan: vi.fn(async (_: PlanInput) => PLAN), judge, now };

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "guided-"));
  process.env.GUIDED_STORE_PATH = dir;
  process.env.BANK_STORE_PATH = path.join(dir, "banks");
  describeFigures.mockClear();
  tutor.mockClear();
  judge.mockClear();
  deps.plan.mockClear();
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.GUIDED_STORE_PATH;
  delete process.env.BANK_STORE_PATH;
});

describe("a step's line", () => {
  it("counts, cuts at and fills its blanks", () => {
    expect(blankCount("设 ____ 为 x，得 ______")).toBe(2);
    expect(formatParts("设 ____ 为 x，得 ____")).toEqual(["设 ", " 为 x，得 ", ""]);
    expect(fillFormat("设 ____ 为 x，得 ____", ["时间", "3x = 6"])).toBe("设 时间 为 x，得 3x = 6");
  });

  it("keeps a filled value off a formula's dollar sign, so the line still renders", async () => {
    const { splitMathSegments } = await import("@/lib/math-segments");
    const line = fillFormat("若 $j=i+1$，则 $|A_i\\cap A_j|=$____；若 $j\\ge i+2$，则 $|A_i\\cap A_j|=$____；故 $\\sum|A_i\\cap A_j|=$____。", ["12", "24", "108"]);
    expect(line).toContain("$|A_i\\cap A_j|=$ 12；");
    const math = splitMathSegments(line).filter((x) => x.kind !== "text").map((x) => x.content);
    expect(math).toEqual(["j=i+1", "|A_i\\cap A_j|=", "j\\ge i+2", "|A_i\\cap A_j|=", "\\sum|A_i\\cap A_j|="]);
    expect(fillFormat("共 ____$\\text{种}$", ["14"])).toBe("共 14 $\\text{种}$");
  });

  it("refuses a plan whose line and listed blanks do not match", () => {
    const bad = { ...PLAN, steps: [{ ...PLAN.steps[0], format: "解：设 x，依题意得 ____" }, PLAN.steps[1]] };
    expect(guidedPlanSchema.safeParse(bad).success).toBe(false);
    expect(guidedPlanSchema.safeParse({ ...PLAN, steps: [PLAN.steps[0]] }).success).toBe(false);
  });
});

describe("checking an entry", () => {
  it("folds spacing, full-width forms and operator look-alikes", () => {
    expect(normalizeEntry(" 60x ＋ 80x ＝ 480 。")).toBe("60x+80x=480");
    expect(normalizeEntry("$3 \\times 4$")).toBe("3*4");
    expect(normalizeEntry("x ≤ 5")).toBe("x<=5");
  });

  it("is decided by the program when it can be", () => {
    const b = PLAN.steps[0].blanks[1];
    expect(programVerdict("60x+80x=480", b)).toBe(true);
    expect(programVerdict("(60+80)x = 480", b)).toBe(true);
    expect(programVerdict("", b)).toBe(false);
    expect(programVerdict("140x = 480", b)).toBeUndefined();
    const n = PLAN.steps[1].blanks[0];
    expect(programVerdict("24/7", n)).toBe(true);
    expect(programVerdict("3", n)).toBe(false);
  });

  it("asks the judge only for the blanks the program left open, all in one call", async () => {
    const r = await checkStep("p", PLAN.steps[0], ["x", "140x = 480"], judge);
    expect(r).toEqual({ correct: [true, true], judged: 1 });
    expect(judge).toHaveBeenCalledTimes(1);
    expect(judge.mock.calls[0][0].blanks).toEqual([{ no: 2, expected: "60x + 80x = 480", accept: ["80x + 60x = 480", "(60 + 80)x = 480"], entered: "140x = 480" }]);
    await checkStep("p", PLAN.steps[1], ["24/7"], judge);
    expect(judge).toHaveBeenCalledTimes(1);
  });
});

describe("a guided session", () => {
  const start = () => createGuided("u1", { problem_text: "甲、乙两车相距 480 千米，相向而行，几小时后相遇？" }, deps);

  it("shows the first step only, and nothing of its answers", async () => {
    const v = await start();
    expect(v.total).toBe(3);
    expect(v.steps).toHaveLength(1);
    expect(v.steps[0]).toMatchObject({ index: 0, goal: "设未知数，并根据题意列出方程", blanks: 2, hints: [], hints_left: 3, tries: 0 });
    const sent = JSON.stringify(v);
    expect(sent).not.toContain("60x + 80x");
    expect(sent).not.toContain("24/7");
    expect(sent).not.toContain("相遇问题");
    expect(v.reference).toBe("model");
  });

  it("opens the next step only when every blank is right", async () => {
    const v = await start();
    const wrong = await submitStep("u1", v.id, { step: 0, answers: ["x", "60x = 480"] }, deps);
    expect(wrong.correct).toEqual([true, false]);
    expect(wrong.all_correct).toBe(false);
    expect(wrong.view.current).toBe(0);
    expect(wrong.view.steps).toHaveLength(1);
    // a wrong try opens the next hint by itself
    expect(wrong.view.steps[0].hints).toEqual(["找出相等的两个量"]);
    const right = await submitStep("u1", v.id, { step: 0, answers: ["x", "60x + 80x = 480"] }, deps);
    expect(right.all_correct).toBe(true);
    expect(right.view.current).toBe(1);
    expect(right.view.steps.map((s) => s.index)).toEqual([0, 1]);
    expect(right.view.steps[0].done).toBe("解：设 x 小时后相遇，依题意得 60x + 80x = 480");
    expect(right.view.approach).toContain("相遇问题");
    expect(JSON.stringify(right.view.steps[1])).not.toContain("24/7");
  });

  it("gives hints one level at a time, three in all", async () => {
    const v = await start();
    expect(nextHint("u1", v.id, now).steps[0].hints).toHaveLength(1);
    nextHint("u1", v.id, now);
    const third = nextHint("u1", v.id, now);
    expect(third.steps[0].hints).toEqual(PLAN.steps[0].hints);
    expect(third.steps[0].hints_left).toBe(0);
    expect(() => nextHint("u1", v.id, now)).toThrow(/提示已经全部给出|already shown/);
  });

  it("shows the full line after three wrong tries, and still wants it typed in", async () => {
    const v = await start();
    let r = await submitStep("u1", v.id, { step: 0, answers: ["x", "1"] }, deps);
    r = await submitStep("u1", v.id, { step: 0, answers: ["x", "2"] }, deps);
    expect(r.view.steps[0].demo).toBeUndefined();
    r = await submitStep("u1", v.id, { step: 0, answers: ["x", "3"] }, deps);
    expect(r.view.steps[0].demo).toBe("解：设 x 小时后相遇，依题意得 60x + 80x = 480");
    expect(r.view.current).toBe(0);
    r = await submitStep("u1", v.id, { step: 0, answers: ["x", "60x + 80x = 480"] }, deps);
    expect(r.view.current).toBe(1);
  });

  it("ends with the answer and how it went", async () => {
    const v = await start();
    await submitStep("u1", v.id, { step: 0, answers: ["x", "60x+80x=480"] }, deps);
    await submitStep("u1", v.id, { step: 1, answers: ["2"] }, deps);
    await submitStep("u1", v.id, { step: 1, answers: ["24/7"] }, deps);
    const end = await submitStep("u1", v.id, { step: 2, answers: ["24/7"] }, deps);
    expect(end.view.done).toBe(true);
    expect(end.view.final_answer).toBe("24/7 小时");
    expect(end.view.summary).toEqual({ tries: 4, hints: 1, demos: 0, tutors: 0 });
    await expect(submitStep("u1", v.id, { answers: ["1"] }, deps)).rejects.toThrow(/做完|finished/);
    expect(listGuided("u1")[0]).toMatchObject({ id: v.id, done: true, total: 3 });
  });

  it("refuses a stale page, a wrong number of blanks and an empty try", async () => {
    const v = await start();
    await expect(submitStep("u1", v.id, { step: 1, answers: ["24/7"] }, deps)).rejects.toMatchObject({ status: 409 });
    await expect(submitStep("u1", v.id, { step: 0, answers: ["x"] }, deps)).rejects.toMatchObject({ status: 400 });
    await expect(submitStep("u1", v.id, { step: 0, answers: ["", " "] }, deps)).rejects.toMatchObject({ status: 400 });
    expect(guidedOf("u1", v.id).steps[0].attempts).toHaveLength(0);
  });

  it("does not count a try the judge could not decide", async () => {
    const v = await start();
    const failing = { ...deps, judge: async () => Promise.reject(new Error("model down")) };
    await expect(submitStep("u1", v.id, { step: 0, answers: ["x", "140x = 480"] }, failing)).rejects.toMatchObject({ status: 502 });
    expect(guidedOf("u1", v.id).steps[0].attempts).toHaveLength(0);
  });

  it("belongs to its owner", async () => {
    const v = await start();
    expect(() => viewGuided("u2", v.id)).toThrow();
    expect(() => removeGuided("u2", v.id)).toThrow();
    expect(listGuided("u2")).toEqual([]);
    expect(() => viewGuided("u1", "../../etc/passwd")).toThrow();
    removeGuided("u1", v.id);
    expect(listGuided("u1")).toEqual([]);
  });

  it("follows a solved session's solution when started from one", async () => {
    const session = { id: "s1", problem_text: "480 千米，60 和 80，几小时相遇？", figure_description: "一条线段", nl_solution: undefined, answer_candidates: [] } as never;
    const v = await createGuided("u1", { session_id: "s1" }, { ...deps, getSession: async () => session });
    expect(v.problem_text).toBe("480 千米，60 和 80，几小时相遇？");
    expect(v.figure).toBe("一条线段");
    expect(deps.plan.mock.calls[0][0]).toMatchObject({ problem: "480 千米，60 和 80，几小时相遇？", figure: "一条线段" });
    await expect(createGuided("u1", { session_id: "nope" }, deps)).rejects.toMatchObject({ status: 404 });
    await expect(createGuided("u1", {}, deps)).rejects.toMatchObject({ status: 400 });
  });

  it("starts from a bank question: stem and options, the bank's answer and solution, its pictures", async () => {
    const bankId = createBank("u1", { name: "b" }).id;
    const [choice, plain] = addItems("u1", bankId, [
      { fields: { stem: "两车几小时后相遇？", type: "multiple_choice", options: ["3", "24/7", "4", "6"], answer: "B", solution: "60x + 80x = 480", knowledge_points: [], tags: [], images: [{ asset: "fig1.png", caption: "线段图" }] }, origin: "imported" },
      { fields: { stem: "1 + 1 = ?", type: "other", knowledge_points: [], tags: [], images: [] }, origin: "imported" },
    ]);
    const v = await createGuided("u1", { bank_id: bankId, item_id: choice.id }, deps);
    expect(v.problem_text).toBe("两车几小时后相遇？\nA. 3\nB. 24/7\nC. 4\nD. 6");
    expect(v.reference).toBe("bank");
    expect(v.images).toEqual([{ bank_id: bankId, asset: "fig1.png", caption: "线段图" }]);
    expect(describeFigures).toHaveBeenCalledTimes(1);
    expect(deps.plan.mock.calls[0][0]).toEqual({ problem: v.problem_text, figure: "线段图\n一条 480 千米的线段，两端各有一辆车", solution: "60x + 80x = 480", answer: "B" });
    expect(guidedOf("u1", v.id).source).toEqual({ kind: "bank", bank_id: bankId, item_id: choice.id });
    // a question without an answer: the model solves it, and the page says so
    const w = await createGuided("u1", { bank_id: bankId, item_id: plain.id }, deps);
    expect(w.reference).toBe("model");
    expect(describeFigures).toHaveBeenCalledTimes(1);
    // someone else's bank, an unknown question
    await expect(createGuided("u2", { bank_id: bankId, item_id: choice.id }, deps)).rejects.toMatchObject({ status: 404 });
    await expect(createGuided("u1", { bank_id: bankId, item_id: "nope" }, deps)).rejects.toMatchObject({ status: 404 });
  });

  it("starts from a generated candidate with its drawn figure", async () => {
    const bankId = createBank("u1", { name: "b" }).id;
    const ok = { ok: true, detail: "" };
    const g = putGeneration("u1", bankId, {
      template: {},
      template_label: "t",
      mode: "same_type",
      requested: 1,
      candidates: [{ id: "c1", stem: "相距 480 千米，几小时相遇？", type: "numeric", answer: "24/7", hints: [], knowledge_points: [], checks: { format: ok, answer: ok, novelty: ok, fit: ok }, figure: { spec: {}, svg: "<svg/>", description: "一条线段", source: "program", verified: true }, passed: true }],
    } as never);
    const v = await createGuided("u1", { bank_id: bankId, generation_id: g.id, candidate_id: "c1" }, deps);
    expect(v).toMatchObject({ problem_text: "相距 480 千米，几小时相遇？", svg: "<svg/>", figure: "一条线段", reference: "bank" });
    await expect(createGuided("u1", { bank_id: bankId, generation_id: g.id, candidate_id: "c9" }, deps)).rejects.toMatchObject({ status: 404 });
  });

  it("says so when the problem could not be cut into steps", async () => {
    await expect(createGuided("u1", { problem_text: "1 + 1 = ?" }, { ...deps, plan: async () => Promise.reject(new Error("Invalid LLM JSON")) })).rejects.toMatchObject({ status: 502 });
  });
});

describe("difficulty", () => {
  it("is shown with the session when the plan has one", async () => {
    const v = await createGuided("u1", { problem_text: "3 + 4 = ?" }, { ...deps, plan: vi.fn(async (_: PlanInput) => ({ ...PLAN, difficulty: 2 })) });
    expect(v.difficulty).toBe(2);
    expect((await createGuided("u1", { problem_text: "3 + 4 = ?" }, deps)).difficulty).toBeUndefined();
  });
});

describe("the teaching assistant", () => {
  const start = () => createGuided("u1", { problem_text: "甲、乙两车相距 480 千米，相向而行，几小时后相遇？" }, deps);

  it("explains the current step once, with what the student has tried, and keeps it", async () => {
    const v = await start();
    expect(v.steps[0].tutor).toBeUndefined();
    await submitStep("u1", v.id, { step: 0, answers: ["x", "60x = 480"] }, deps);
    const t = await askTutor("u1", v.id, {}, deps);
    expect(t.steps[0].tutor).toEqual({ background: "相遇问题里，两车走的路程加起来等于两地的距离。", guidance: ["先设时间为未知数。", "分别写出两车的路程。", "相加等于全程。"], example: "相距 100 千米，速度 20 和 30：$20t + 30t = 100$。" });
    expect(tutor.mock.calls[0][0]).toMatchObject({ approach: PLAN.approach, done: [], tries: [["x", "60x = 480"]] });
    expect(tutor.mock.calls[0][0].step.goal).toBe("设未知数，并根据题意列出方程");
    // asked again: what is stored, no second call
    await askTutor("u1", v.id, { step: 0 }, deps);
    expect(tutor).toHaveBeenCalledTimes(1);
    // the try made before is still there
    expect(guidedOf("u1", v.id).steps[0].attempts).toHaveLength(1);
  });

  it("is there for a finished step too, with the lines before it, but not for a step not reached", async () => {
    const v = await start();
    await expect(askTutor("u1", v.id, { step: 1 }, deps)).rejects.toMatchObject({ status: 400 });
    await submitStep("u1", v.id, { step: 0, answers: ["x", "60x+80x=480"] }, deps);
    await askTutor("u1", v.id, { step: 1 }, deps);
    expect(tutor.mock.calls[0][0].done).toEqual(["解：设 x 小时后相遇，依题意得 60x+80x=480"]);
    const back = await askTutor("u1", v.id, { step: 0 }, deps);
    expect(back.steps[0].tutor).toBeDefined();
    expect(back.steps[0].done).toBeDefined();
    await expect(askTutor("u2", v.id, {}, deps)).rejects.toMatchObject({ status: 404 });
  });

  it("counts in the closing summary, and a failure says to ask again", async () => {
    const v = await start();
    await expect(askTutor("u1", v.id, {}, { ...deps, tutor: async () => Promise.reject(new Error("down")) })).rejects.toMatchObject({ status: 502 });
    await askTutor("u1", v.id, {}, deps);
    await submitStep("u1", v.id, { step: 0, answers: ["x", "60x+80x=480"] }, deps);
    await submitStep("u1", v.id, { step: 1, answers: ["24/7"] }, deps);
    const end = await submitStep("u1", v.id, { step: 2, answers: ["24/7"] }, deps);
    expect(end.view.summary).toEqual({ tries: 3, hints: 0, demos: 0, tutors: 1 });
  });

  it("is told the answers only to keep them back, and the program takes out one that slips through", () => {
    const step = PLAN.steps[0];
    const msg = tutorUserMessage({ problem: "P", approach: "A", done: [], step, tries: [["x", ""]] });
    expect(msg).toContain("which you must NOT reveal: (1) x; (2) 60x + 80x = 480");
    expect(msg).toContain("[x | —]");
    const known = "甲车每小时 60 千米，乙车每小时 80 千米，相距 480 千米";
    const r = redactAnswers("所以方程是 $60x+80x=480$，也可以写成 60x + 80x = 480。注意 480 是全程。", step, known);
    expect(r).toEqual({ text: "所以方程是 $□$，也可以写成 □。注意 480 是全程。", redacted: 2 });
    // a short answer (x) and numbers the problem itself gives are left alone; a number is never cut out of a longer one
    expect(redactAnswers("设 x 为时间，全程 480。", step, known).redacted).toBe(0);
    const num = { ...PLAN.steps[1], blanks: [{ answer: "120", accept: [] }] };
    expect(redactAnswers("共 120 种，而不是 1200 或 0.120。", num, "").text).toBe("共 □ 种，而不是 1200 或 0.120。");
    const w = withoutAnswers({ background: "b", guidance: ["得到 120。", "检查"], example: "例：120" }, num, "");
    expect(w).toEqual({ tutor: { background: "b", guidance: ["得到 □。", "检查"], example: "例：□" }, redacted: 2 });
  });
});

describe("the last step gives the final answer", () => {
  it("leaves a plan alone whose last line already holds the answer", () => {
    expect(withFinalAnswerStep(PLAN, "几小时后相遇？")).toBe(PLAN);
    const eq = { ...PLAN, steps: [PLAN.steps[0], PLAN.steps[1]], final_answer: "24/7" };
    expect(withFinalAnswerStep(eq, "几小时后相遇？")).toBe(eq);
    // the value without what the problem asks it in is not the answer line yet
    expect(withFinalAnswerStep({ ...eq, final_answer: "24/7 小时" }, "几小时后相遇？").steps).toHaveLength(3);
  });

  it("adds the answer line to a plan that ends on a computation", async () => {
    const cut = { ...PLAN, steps: [PLAN.steps[0], { ...PLAN.steps[1], format: "合并同类项，得 ____", blanks: [{ answer: "140x = 480", accept: [] }] }], final_answer: "$\\boxed{\\dfrac{24}{7}}$ 小时" };
    const full = withFinalAnswerStep(cut, "甲、乙两车几小时后相遇？");
    expect(full.steps).toHaveLength(3);
    expect(full.steps[2]).toMatchObject({ goal: "写出最终答案", format: "答：____", blanks: [{ answer: "24/7 小时", accept: ["$\\boxed{\\dfrac{24}{7}}$ 小时"] }] });
    expect(full.steps[2].hints.join(" ")).not.toContain("24");
    expect(withFinalAnswerStep(cut, "After how many hours do they meet?").steps[2].format).toBe("Answer: ____");
    // through the service: the session has the extra step, and it is the last thing asked
    const v = await createGuided("u1", { problem_text: "甲、乙两车几小时后相遇？" }, { ...deps, plan: async () => cut });
    expect(v.total).toBe(3);
    await submitStep("u1", v.id, { step: 0, answers: ["x", "60x+80x=480"] }, deps);
    const r = await submitStep("u1", v.id, { step: 1, answers: ["140x = 480"] }, deps);
    expect(r.view.done).toBe(false);
    expect(r.view.steps[2]).toMatchObject({ goal: "写出最终答案", format: "答：____" });
    const end = await submitStep("u1", v.id, { step: 2, answers: ["24/7 小时"] }, deps);
    expect(end.view.done).toBe(true);
  });

  it("writes an answer as it is typed", () => {
    expect(plainAnswer("$\\boxed{508}$")).toBe("508");
    expect(plainAnswer("$x = \\frac{3}{4}$")).toBe("x = 3/4");
    expect(plainAnswer("B")).toBe("B");
  });
});

describe("the problem in the solver's box", () => {
  it("takes its figure along: a description, a used bank question's images, a drawn figure", async () => {
    const bankId = createBank("u1", { name: "b" }).id;
    const v = await createGuided("u1", { problem_text: "图中有几个三角形？", figure: "一个大三角形", figures: [{ bank_id: bankId, asset: "a.png" }, { nope: 1 }], svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><script>x</script><rect width="5" height="5"/></svg>' }, deps);
    expect(v.images).toEqual([{ bank_id: bankId, asset: "a.png" }]);
    expect(v.figure).toBe("一个大三角形\n一条 480 千米的线段，两端各有一辆车");
    expect(v.svg).toContain("<rect");
    expect(v.svg).not.toContain("script");
    // images of a bank that is not the caller's
    await expect(createGuided("u2", { problem_text: "p", figures: [{ bank_id: bankId, asset: "a.png" }] }, deps)).rejects.toMatchObject({ status: 404 });
  });
});

describe("the plan writer's message", () => {
  it("carries the solution to follow, or asks for a careful solve", () => {
    expect(planUserMessage({ problem: "P", solution: "S", answer: "A" })).toMatch(/follow this way[\s\S]*S[\s\S]*The final answer: A/);
    expect(planUserMessage({ problem: "P" })).toContain("solve the problem carefully first");
  });
});
