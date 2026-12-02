/**
 * Is what the student typed into a blank what belongs there? Decided by the program where it can
 * (the same text, or grading's compareAnswers: numbers with units, choice letters, sets, tuples,
 * named values); only an entry it cannot decide — another way of writing an expression or an
 * equation, a word — goes to the model, all such blanks of the step in one call.
 */
import { z } from "zod";
import { compareAnswers } from "../grading/mark";
import type { GuidedBlank, GuidedStep } from "./types";

/** Text as typed → comparable: no spaces, `$`, LaTeX spacing; full-width forms and the usual operator look-alikes folded. */
export function normalizeEntry(s: string): string {
  return s
    .normalize("NFKC")
    .replace(/\$|\\[,;! ]|\\left|\\right|\\displaystyle/g, "")
    .replace(/\\times|\\cdot|[×·∙⋅]/g, "*")
    .replace(/\\div|÷/g, "/")
    .replace(/[−–—]/g, "-")
    .replace(/\\leq?(?![a-zA-Z])|≤/g, "<=")
    .replace(/\\geq?(?![a-zA-Z])|≥/g, ">=")
    .replace(/\\neq?(?![a-zA-Z])|≠/g, "!=")
    .replace(/[。．.，,；;]+$/g, "")
    .replace(/\s+/g, "")
    .toLowerCase();
}

/** true / false when the program can tell, undefined when the forms need judgement. An empty entry is wrong. */
export function programVerdict(entry: string, blank: GuidedBlank): boolean | undefined {
  const e = normalizeEntry(entry);
  if (!e) return false;
  const refs = [blank.answer, ...blank.accept];
  if (refs.some((r) => normalizeEntry(r) === e)) return true;
  let undecided = false;
  for (const r of refs) {
    const v = compareAnswers(entry, r);
    if (v === true) return true;
    if (v === undefined) undecided = true;
  }
  return undecided ? undefined : false;
}

export interface JudgeRequest {
  problem: string;
  goal: string;
  format: string;
  /** The blanks the program could not decide: position in the line (1-based), expected, entered. */
  blanks: { no: number; expected: string; accept: string[]; entered: string }[];
}
/** One verdict per requested blank, in order. */
export type BlankJudge = (req: JudgeRequest) => Promise<boolean[]>;

export const judgeReplySchema = z.object({ verdicts: z.array(z.object({ no: z.number().int(), equivalent: z.boolean() })) });

export const JUDGE_SYSTEM = `You check one line of a student's worked solution. The line has blanks; for each blank you get what belongs there and what the student typed. Decide for each blank whether the student's entry is correct in that place: mathematically the same as the expected entry (another order of terms or factors, an equivalent form of the expression or equation, another equally exact way of writing the number, a synonym of the named method or theorem) counts as correct. A different value, a missing or wrong unit where the expected entry has one, an equation that is not equivalent, or an entry that only describes instead of giving what is asked is wrong. Do not be lenient with a wrong result and do not penalise notation. Return JSON only: {"verdicts":[{"no":1,"equivalent":true}]} with one item per blank you were given.`;

export function judgeUserMessage(req: JudgeRequest): string {
  return [
    `Problem:\n${req.problem}`,
    `This step: ${req.goal}`,
    `The line: ${req.format}`,
    ...req.blanks.map((b) => `Blank ${b.no}: expected "${b.expected}"${b.accept.length ? ` (also right: ${b.accept.map((a) => `"${a}"`).join(", ")})` : ""}; the student typed "${b.entered}"`),
  ].join("\n\n");
}

/** Every blank of the step: right or wrong. The judge is asked only for what the program left open. */
export async function checkStep(problem: string, step: GuidedStep, answers: string[], judge: BlankJudge): Promise<{ correct: boolean[]; judged: number }> {
  const verdicts = step.blanks.map((b, i) => programVerdict(answers[i] ?? "", b));
  const open = verdicts.flatMap((v, i) => (v === undefined ? [i] : []));
  if (open.length) {
    const got = await judge({ problem, goal: step.goal, format: step.format, blanks: open.map((i) => ({ no: i + 1, expected: step.blanks[i].answer, accept: step.blanks[i].accept, entered: answers[i] })) });
    if (got.length !== open.length) throw new Error("the judge did not answer every blank");
    open.forEach((i, k) => (verdicts[i] = got[k]));
  }
  return { correct: verdicts.map((v) => v === true), judged: open.length };
}
