import { describe, expect, it } from "vitest";
import { programSanity } from "@/lib/llm/verify-generated";
import { sanityIssue, solvedIssue } from "@/lib/bank/generate";
import { bareEquation, choiceIssue, equationIssue, plausibilityIssue, questionSentence, singleNumber, statementOptions, uniquenessIssue } from "@/lib/problem-sanity";

describe("is the answer one that can be an answer?", () => {
  it("reads one plain number out of an answer", () => {
    expect(singleNumber("12 个")).toBe(12);
    expect(singleNumber("$\\frac{7}{2}$")).toBe(3.5);
    expect(singleNumber("7/2 人")).toBe(3.5);
    expect(singleNumber("x = 4")).toBe(4);
    expect(singleNumber("-3 cm")).toBe(-3);
    expect(singleNumber("2 或 3")).toBeUndefined();
    expect(singleNumber("A")).toBeUndefined();
    expect(singleNumber("2x + 1")).toBeUndefined();
  });

  it("a count is a whole number that is not negative", () => {
    expect(plausibilityIssue("一辆车坐 40 人，共 140 人。至少需要几辆车？", "3.5")).toBeUndefined(); // "至少": left alone
    expect(plausibilityIssue("鸡兔同笼，共 10 个头、28 只脚。鸡有多少只？", "6.5")?.zh).toContain("不是整数");
    expect(plausibilityIssue("班里男生比女生多 4 人，共 30 人。女生有多少人？", "13 人")).toBeUndefined();
    expect(plausibilityIssue("A shop sold 120 pens in 3 boxes. How many pens are in each box?", "-40")?.en).toContain("negative");
    expect(plausibilityIssue("How many buses are needed?", "$\\frac{7}{2}$")?.en).toContain("not a whole number");
  });

  it("leaves averages, rates and measures written with 'how many' alone", () => {
    expect(plausibilityIssue("三人共有 10 个苹果，平均每人多少个？", "10/3")).toBeUndefined();
    expect(plausibilityIssue("每人分到多少个？", "2.5")).toBeUndefined();
    expect(plausibilityIssue("How many kilometres did she walk?", "3.5")).toBeUndefined();
    expect(plausibilityIssue("How many hours does it take?", "2.4")).toBeUndefined();
    expect(plausibilityIssue("求 x 的值。", "-3.5")).toBeUndefined();
  });

  it("a statement that works in parts of a thing may ask for a part", () => {
    expect(plausibilityIssue("一个披萨吃了半个，又吃了 1 个，一共吃了多少个？", "1.5")).toBeUndefined();
    expect(plausibilityIssue("Each jar holds 2.5 litres. How many jars can 10 litres fill?", "4")).toBeUndefined();
    expect(plausibilityIssue("一个披萨吃了半个，又吃了 1 个，一共吃了多少个？", "-1")?.zh).toContain("负数");
  });

  it("a size is not negative, unless the question is about something that can be", () => {
    expect(plausibilityIssue("长方形的周长是 20 cm，长是 12 cm，宽是多少？", "-2 cm")?.zh).toContain("负数");
    expect(plausibilityIssue("What is the area of the triangle?", "-6")?.en).toContain("negative");
    expect(plausibilityIssue("早上气温 3 度，晚上下降 8 度，晚上的气温是多少度？这时温度多高？", "-5")).toBeUndefined();
    expect(plausibilityIssue("长方形的宽是多少？", "2.5 cm")).toBeUndefined();
  });

  it("finds the sentence that asks", () => {
    expect(questionSentence("小明有 5 个苹果。他又买了 3 个。现在有多少个？")).toBe("现在有多少个？");
  });
});

describe("the options of a choice question", () => {
  it("two options with the same value are no single correct option", () => {
    expect(choiceIssue(["1/2", "0.25", "0.5", "2"])?.zh).toContain("选项 A 和 C");
    expect(choiceIssue(["12 cm", "12cm", "10 cm", "8 cm"])?.en).toContain("options A and B");
    expect(choiceIssue(["3", "4", "5", "6"])).toBeUndefined();
    expect(choiceIssue(["等腰三角形", "直角三角形", "等边三角形"])).toBeUndefined();
  });

  it("the value worked out without the options must be one of them", () => {
    expect(choiceIssue(["3", "4", "5", "6"], "7")?.zh).toContain("没有一个选项等于它");
    expect(choiceIssue(["3", "4", "5", "6"], "5")).toBeUndefined();
    expect(choiceIssue(["3", "4", "5", "6"], "C")).toBeUndefined(); // a letter is no value
    // an option the program cannot compare may be the value: nothing is said
    expect(choiceIssue(["3", "4", "x + 1", "6"], "7")).toBeUndefined();
  });

  it("reads the options off a statement", () => {
    expect(statementOptions("下列哪个数最大？\nA. 1/2\nB. 0.4\nC. 3/5\nD. 0.55")).toEqual(["1/2", "0.4", "3/5", "0.55"]);
    expect(statementOptions("求 A 的值。")).toEqual([]);
  });
});

describe("is the answer the only one?", () => {
  it("takes the solver's other answer only when it is another value", () => {
    expect(uniquenessIssue({ unique: false, other: "8", answer: "6" })?.zh).toBe("答案不唯一：独立解题认为 8 也符合条件");
    expect(uniquenessIssue({ unique: false, other: "6.0", answer: "6" })).toBeUndefined();
    expect(uniquenessIssue({ unique: false, other: "", answer: "6" })).toBeUndefined();
    expect(uniquenessIssue({ unique: true, other: "8", answer: "6" })).toBeUndefined();
    expect(uniquenessIssue({ unique: null, other: "8", answer: "6" })).toBeUndefined();
  });

  it("reads a bare equation and writes it for SymPy", () => {
    expect(bareEquation("解方程：x² − 5x + 6 = 0")).toEqual({ equation: "x**2-5*x+6 = 0", variable: "x" });
    expect(bareEquation("Solve the equation 2(x + 3) = 4x - 1.")).toEqual({ equation: "2*(x+3) = 4*x-1", variable: "x" });
    expect(bareEquation("解方程 $\\frac{x}{2} + 1 = 3$")).toEqual({ equation: "((x)/(2))+1 = 3", variable: "x" });
    expect(bareEquation("解方程组：x + y = 3, x - y = 1")).toBeUndefined();
    expect(bareEquation("小明解方程 2x = 6 时把 2 看成了 3，求他得到的解。")).toBeUndefined();
    expect(bareEquation("解方程 \\sqrt{x} = 2")).toBeUndefined();
  });

  it("every real root of the equation is in the answer", () => {
    expect(equationIssue(["2", "3"], "x = 2")?.zh).toBe("方程有 2 个实数解（2，3），答案里没有 3");
    expect(equationIssue(["2", "3"], "x = 2 或 x = 3")).toBeUndefined();
    expect(equationIssue(["2", "3"], "3, 2")).toBeUndefined();
    expect(equationIssue(["5/2"], "2.5")).toBeUndefined();
    expect(equationIssue([], "1")?.en).toBe("the equation has no real solution");
    expect(equationIssue(undefined, "1")).toBeUndefined();
    // an answer the program cannot read is not called incomplete
    expect(equationIssue(["1 - sqrt(2)", "1 + sqrt(2)"], "1 ± √2")).toBeUndefined();
  });
});

describe("the checks in the two generators", () => {
  it("built-in: fails before any model on options, plausibility and the roots of an equation", async () => {
    const none = async () => undefined;
    expect((await programSanity({ statement: "下列哪个数等于一半？\nA. 1/2\nB. 0.5\nC. 2\nD. 1", answer: "A" }, none))?.zh).toContain("选项 A 和 B");
    expect((await programSanity({ statement: "鸡兔同笼，共 10 个头、27 只脚。兔有多少只？\nA. 3\nB. 3.5\nC. 4\nD. 5", answer: "B" }, none))?.zh).toContain("不是整数");
    expect((await programSanity({ statement: "解方程：x² − 5x + 6 = 0", answer: "x = 2" }, async () => ["2", "3"]))?.zh).toContain("答案里没有 3");
    expect(await programSanity({ statement: "解方程：x² − 5x + 6 = 0", answer: "x = 2" }, none)).toBeUndefined(); // no compute engine: nothing said
    expect(await programSanity({ statement: "解方程：x² − 5x + 6 = 0", answer: "x = 2 或 x = 3" }, async () => ["2", "3"])).toBeUndefined();
    expect(await programSanity({ statement: "证明：有多少个人就有多少顶帽子。", answer: "-1" }, none)).toBeUndefined();
  });

  it("bank: the same checks on a draft", () => {
    expect(sanityIssue({ stem: "哪个最大？", type: "multiple_choice", options: ["0.5", "1/2", "3"], answer: "C" })?.zh).toContain("选项 A 和 B");
    expect(sanityIssue({ stem: "停车场有多少辆车？", type: "multiple_choice", options: ["7", "7.5", "8"], answer: "B" })?.zh).toContain("不是整数");
    expect(sanityIssue({ stem: "停车场有多少辆车？", type: "numeric", answer: "-2" })?.zh).toContain("负数");
    expect(sanityIssue({ stem: "停车场有多少辆车？", type: "numeric", answer: "8 辆" })).toBeUndefined();
    expect(sanityIssue({ stem: "选出所有等于 1/2 的数。", type: "multiple_choice", options: ["0.5", "2/4", "3"], answer: "A, B" })?.zh).toContain("选项 A 和 B");
    expect(solvedIssue({ stem: "求 a 的值", type: "multiple_choice", options: ["3", "4", "5"], answer: "A" }, { value: "7" })?.zh).toContain("没有一个选项");
    expect(solvedIssue({ stem: "求 a 的值", type: "multiple_choice", options: ["3", "4", "5"], answer: "A" }, { value: "3" })).toBeUndefined();
    expect(solvedIssue({ stem: "等腰三角形两边长 3 和 7，求周长", type: "numeric", answer: "17" }, { other: "13" })?.zh).toContain("13 也符合条件");
    expect(solvedIssue({ stem: "解方程 x^2 = 4", type: "numeric", answer: "2" }, { roots: ["-2", "2"] })?.zh).toContain("答案里没有 -2");
    expect(solvedIssue({ stem: "求 a", type: "numeric", answer: "2" }, {})).toBeUndefined();
  });
});
