import { describe, expect, it } from "vitest";
import { finalAnswerOf, looksLikeWorking, splitAnswer } from "@/lib/llm/answer-split";
import { verifyAndFixAnswer } from "@/lib/llm/answer-verifier";
import { checkIssues, withoutAnswers } from "@/lib/bank/generation-view";
import { generatedProblemSchema } from "@/lib/schemas";
import { proofBudgetMs } from "@/lib/llm/verify-generated";
import type { GeneratedProblem } from "@/lib/types";

const WORKING =
  "设真话者记为 $1$，假话者记为 $0$，分别记甲、乙、丙、丁、戊为 $a,b,c,d,e$。\n由第三、四式得 $d=1$ 当且仅当 $a=e$。\n分四种情况讨论，只有一种情况成立。所以说真话的是丙、戊。";

describe("splitAnswer", () => {
  it("leaves a short answer alone", () => {
    const p = { answer: "丙、戊" };
    expect(splitAnswer(p)).toBe(p);
    expect(looksLikeWorking("$x = 3$ 或 $x = -1$")).toBe(false);
  });
  it("moves a worked solution out of the answer and keeps its conclusion", () => {
    const r = splitAnswer({ answer: WORKING });
    expect(r.answer).toBe("说真话的是丙、戊");
    expect(r.solution).toBe(WORKING);
  });
  it("takes the boxed part", () => {
    expect(finalAnswerOf("先配方……\n因此最小值在 $x=3$ 取得，为 $\\boxed{\\frac{5}{2}}$。")).toBe("\\frac{5}{2}");
  });
  it("keeps the text when no conclusion can be read, but it is in solution too", () => {
    const long = "第一步……".repeat(30);
    const r = splitAnswer({ answer: long });
    expect(r.answer).toBe(long);
    expect(r.solution).toBe(long);
    expect(finalAnswerOf("所以 $a=1$；又因为 b 更大，继续讨论。接着还要算很多很多步才知道结果是多少，这里没有写完整个结论，后面还有别的内容")).toBeUndefined();
  });
  it("adds to a solution the writer gave", () => {
    const r = splitAnswer({ answer: WORKING, solution: "思路：逐个假设。" });
    expect(r.solution).toContain("思路：逐个假设。");
    expect(r.solution).toContain("分四种情况");
  });
});

describe("the arithmetic fix", () => {
  const base: Omit<GeneratedProblem, "id" | "statement" | "answer"> = { hints: ["h"], grade_level: "middle", difficulty: "competition", domain: "competition_number_theory", suggested_techniques: [], source_inspiration: "x", estimated_solve_time: "5" };
  it("does not touch the answer of a problem that merely contains a product", () => {
    const p = { ...base, statement: "设 $n$ 是使 $5 \\times 11$ 整除 $2^n - 1$ 的最小正整数的所有正因数之和，求这个和。", answer: "931095" };
    expect(verifyAndFixAnswer(p).answer).toBe("931095");
  });
  it("still corrects a bare computation", () => {
    expect(verifyAndFixAnswer({ ...base, statement: "计算 $908 \\times 56$", answer: "58088" }).answer).toBe("50848");
  });
});

describe("the card's words", () => {
  it("say a disagreement without the answers", () => {
    const d = "独立解答为 丙、丁、戊，与答案 设真话者记为 $1$…… 不一致（高强度复核）";
    expect(withoutAnswers(d)).toBe("独立解答与题目答案不一致（两个答案见“检查详情”）（高强度复核）");
    expect(withoutAnswers("the independent answer is 480, not 4 (high-effort re-check)")).not.toMatch(/480|\b4\b/);
    expect(withoutAnswers("independent answer is 12, not 13")).not.toMatch(/12|13/);
  });
  it("say an agreement without the answer", () => {
    expect(withoutAnswers("独立解答一致：931095（程序比对）")).toBe("独立解答一致（程序比对）");
    expect(withoutAnswers("程序计算核对：908*56 = 50848")).toBe("程序计算核对一致");
    expect(withoutAnswers("答案“12”无法与独立解答“x=12”比较")).not.toMatch(/12/);
  });
  it("leave every other reason as it is", () => {
    const d = "题目不完整或有矛盾：条件有两个满足者。";
    expect(withoutAnswers(d)).toBe(d);
    expect(withoutAnswers("Lean 陈述有反例：n = 3")).toBe("Lean 陈述有反例：n = 3");
  });
  it("are what the card's reason lines use", () => {
    const issues = checkIssues({ checks: { answer: { ok: false, detail: "独立解答为 7，与答案 49 不一致" } } });
    expect(issues[0].detail).not.toMatch(/7|49/);
  });
});

describe("schema and budget", () => {
  it("reads an optional solution", () => {
    const p = generatedProblemSchema.parse({ statement: "求 $1+2+\\cdots+100$ 的值。", answer: "5050", solution: " 首尾配对。 ", hints: ["配对"], grade_level: "elementary", difficulty: "standard", domain: "sequence", source_inspiration: "x", estimated_solve_time: "2" });
    expect(p.solution).toBe("首尾配对。");
    expect(generatedProblemSchema.parse({ statement: "求 $1+2+\\cdots+100$ 的值。", answer: "5050", solution: null, hints: ["配对"], grade_level: "elementary", difficulty: "standard", domain: "sequence", source_inspiration: "x", estimated_solve_time: "2" }).solution).toBeUndefined();
  });
  it("gives the proof attempt 30 s unless told otherwise", () => {
    const old = process.env.GENERATE_LEAN_PROOF_MS;
    delete process.env.GENERATE_LEAN_PROOF_MS;
    expect(proofBudgetMs()).toBe(30_000);
    process.env.GENERATE_LEAN_PROOF_MS = "0";
    expect(proofBudgetMs()).toBe(0);
    process.env.GENERATE_LEAN_PROOF_MS = "abc";
    expect(proofBudgetMs()).toBe(30_000);
    if (old === undefined) delete process.env.GENERATE_LEAN_PROOF_MS;
    else process.env.GENERATE_LEAN_PROOF_MS = old;
  });
});
