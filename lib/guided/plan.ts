/**
 * The step plan of a problem, written by the model once per session: along the solution of a
 * solved session when there is one (its answer was cross-checked), else along the model's own
 * solution (marked "model" — the page says the steps were not checked independently).
 * The schema refuses a line whose blanks do not match its listed entries (one retry by the client).
 */
import { chatJson } from "../llm/client";
import { outputLanguageNote } from "./language";
import { guidedPlanSchema, type GuidedPlan } from "./types";

export interface PlanInput {
  problem: string;
  figure?: string;
  /** A worked solution to follow, and its final answer. */
  solution?: string;
  answer?: string;
}

export const PLAN_SYSTEM = `You prepare a guided, step-by-step exercise from a maths problem: the student will write the solution one line at a time, and each next line opens only when the current one is right.

Cut ONE way of solving the problem into 2–8 steps, in the order a model answer is written on paper. For each step give:
- "goal": what this step is for, as an instruction ("Set the unknown and write the equation") — never its result or any number the student is to find.
- "format": the line exactly as it should be written in a well-set-out answer, in the conventions of the problem's language and level (for example "解：设____为 x，依题意得 ____", "∵ ____，∴ ____（____）", "Let ____ be x. Then ____."), with each thing the student must supply replaced by "____" (four underscores). 1–4 blanks. Keep the words that teach the layout; blank only what the student should produce: a quantity, an expression, an equation, a value with its unit, the name of the theorem used. Do not put a blank inside a LaTeX formula; put maths outside blanks in $…$.
- "blanks": one entry per "____", in order: "answer" = exactly what belongs there, short, as the student would type it on a keyboard (plain text maths such as 60x + 80x = 480, 3/4, x = 5, 12 cm; no LaTeX commands, no $), and "accept" = other spellings that are equally right (another order, an equivalent form), at most 6.
- "hints": exactly three, each more specific: (1) the direction to look in, (2) the method, relation or formula to use, (3) how the line starts or a partly filled version. No hint states a blank's full answer.

Rules: every step must follow from the ones before it; a blank's answer must be determined by the problem and the earlier steps (never a free choice such as the name of a variable — fix such choices in the line itself); the LAST step must be the answer line: it gives the final answer in the form the problem asks for (with its unit; for a multiple-choice question the letter of the option), and that answer is one of its blanks — never end on an intermediate computation. "approach": one sentence naming the way of solving. "final_answer": the answer alone.

Return JSON only: {"approach":"…","steps":[{"goal":"…","format":"…","blanks":[{"answer":"…","accept":["…"]}],"hints":["…","…","…"]}],"final_answer":"…"}`;

export function planUserMessage(input: PlanInput): string {
  return [
    `Problem:\n${input.problem}`,
    ...(input.figure ? [`Its figure, described:\n${input.figure}`] : []),
    ...(input.solution ? [`A checked solution — follow this way of solving and its results:\n${input.solution}`] : []),
    ...(input.answer ? [`The final answer: ${input.answer}`] : []),
    ...(input.solution || input.answer ? [] : ["No solution is given: solve the problem carefully first, check the result, then cut that solution into steps."]),
    outputLanguageNote(),
  ].join("\n\n");
}

export async function writePlan(input: PlanInput): Promise<GuidedPlan> {
  return chatJson({
    system: PLAN_SYSTEM,
    user: planUserMessage(input),
    schema: guidedPlanSchema,
    schemaName: "guidedPlan",
    reasoningEffort: input.solution ? "medium" : "high",
    temperature: 0.2,
  });
}
