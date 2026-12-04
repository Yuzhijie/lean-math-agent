/**
 * 助教 (the owner, 2026-12-04): for one step of a guided problem, on the student's request, the
 * background knowledge the step rests on and a detailed walk through how to think about it —
 * more than the three hints, less than the answer. Written by the model once per step and kept on
 * the session; the program checks that no blank's answer is given away (redactAnswers).
 */
import { z } from "zod";
import { chatJson } from "../llm/client";
import { normalizeEntry } from "./check";
import { outputLanguageNote } from "./language";
import { fillFormat, type GuidedStep, type GuidedTutor } from "./types";

export const tutorSchema = z.object({
  /** The concepts, definitions and formulas this step uses, explained from the ground up. */
  background: z.string().trim().min(1).max(2500),
  /** How to work this step out, in order — each a sentence or two; never the content of a blank. */
  guidance: z.array(z.string().trim().min(1).max(800)).min(2).max(8),
  /** A small worked example of the same idea with other numbers. */
  example: z.string().trim().max(1500).nullish().transform((v) => v || undefined),
});

export interface TutorInput {
  problem: string;
  figure?: string;
  approach: string;
  /** The lines already accepted, in order. */
  done: string[];
  step: GuidedStep;
  /** What the student has entered on this step so far, wrong tries included. */
  tries: string[][];
}
export type TutorWriter = (input: TutorInput) => Promise<Omit<GuidedTutor, "at">>;

export const TUTOR_SYSTEM = `You are a patient teaching assistant sitting next to a student who is working a maths problem one line at a time and is stuck on the current line. The student pressed "ask the assistant". Write what a good tutor would say for THIS step only:

- "background": the knowledge this step rests on, explained from the ground up for a student who may not remember it — what the concept or method is, the definition or formula with what each symbol means, why it applies here, and the usual mistake to avoid. Plain language first, then the formula. 80–250 words.
- "guidance": 3–6 ordered instructions that walk the student through THIS step: what to look at in the problem, what to set up, what to compute and in which order, how to check the result is reasonable. Each one concrete and tied to this problem's own quantities. If the student's wrong entries show a specific misunderstanding, address it in one of the instructions without scolding.
- "example": one short worked example of the same idea with DIFFERENT numbers or a simpler situation, worked to its result. Optional; leave it out when it would not help.

Hard rule: never state what belongs in a blank of the current line — not the number, not the expression, not the equation, not in the example either (the example must use other numbers so its result differs). The student has to produce those themselves. You may restate anything from the lines already finished. Maths inside $…$. Do not mention blanks, hints, the system or yourself.

Return JSON only: {"background":"…","guidance":["…","…","…"],"example":"…"}`;

export function tutorUserMessage(input: TutorInput): string {
  const { step } = input;
  return [
    `Problem:\n${input.problem}`,
    ...(input.figure ? [`Its figure, described:\n${input.figure}`] : []),
    `The way of solving being followed: ${input.approach}`,
    input.done.length ? `Lines already finished:\n${input.done.map((l, i) => `${i + 1}. ${l}`).join("\n")}` : "No line is finished yet: this is the first step.",
    `The current step: ${step.goal}`,
    `The line to be written (____ = what the student must supply): ${step.format}`,
    `For your eyes only — what belongs in the blanks, which you must NOT reveal: ${step.blanks.map((b, i) => `(${i + 1}) ${b.answer}`).join("; ")}`,
    ...(input.tries.length ? [`The student's entries so far on this step (each try in order): ${input.tries.map((t) => `[${t.map((x) => x || "—").join(" | ")}]`).join(", ")}`] : []),
    outputLanguageNote(),
  ].join("\n\n");
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The text with every blank's answer taken out ("□"). Only an answer long enough to be told from the
 * problem's own numbers is looked for (three characters or more once normalized, and not something
 * the problem or the line itself already says); a number is matched as a whole number, never inside
 * a longer one.
 */
export function redactAnswers(text: string, step: GuidedStep, known: string): { text: string; redacted: number } {
  let out = text;
  let redacted = 0;
  const given = normalizeEntry(known);
  for (const blank of step.blanks) {
    for (const a of [blank.answer, ...blank.accept]) {
      const key = normalizeEntry(a);
      if (key.length < 3 || given.includes(key)) continue;
      // the answer as written, spaces between its characters allowed
      const body = [...a.replace(/\s+/g, "")].map(escape).join("\\s*");
      const re = new RegExp(`(?<![\\d.])${body}(?![\\d])`, "g");
      out = out.replace(re, () => (redacted++, "□"));
    }
  }
  return { text: out, redacted };
}

/** The tutor's words with the answers of the step's blanks checked out of every part. */
export function withoutAnswers(t: Omit<GuidedTutor, "at">, step: GuidedStep, known: string): { tutor: Omit<GuidedTutor, "at">; redacted: number } {
  let n = 0;
  const clean = (s: string) => {
    const r = redactAnswers(s, step, known);
    n += r.redacted;
    return r.text;
  };
  return { tutor: { background: clean(t.background), guidance: t.guidance.map(clean), ...(t.example ? { example: clean(t.example) } : {}) }, redacted: n };
}

export const writeTutor: TutorWriter = async (input) => {
  const known = `${input.problem} ${input.step.format} ${input.done.join(" ")}`;
  const ask = (extra: string) =>
    chatJson({ system: TUTOR_SYSTEM, user: tutorUserMessage(input) + extra, schema: tutorSchema, schemaName: "guidedTutor", reasoningEffort: "medium", temperature: 0.3 });
  const first = withoutAnswers(await ask(""), input.step, known);
  if (!first.redacted) return first.tutor;
  // it gave an answer away: once more, told so; what still slips through stays blanked out
  try {
    const again = withoutAnswers(
      await ask("\n\nYour previous reply stated what belongs in a blank of the current line. Write it again without stating any of those values anywhere, and give the example other numbers."),
      input.step,
      known,
    );
    return again.redacted <= first.redacted ? again.tutor : first.tutor;
  } catch {
    return first.tutor;
  }
};

/** The line of a finished step, for the tutor's context. */
export const finishedLine = (step: GuidedStep, answers: string[] | undefined) => fillFormat(step.format, answers ?? step.blanks.map((b) => b.answer));
