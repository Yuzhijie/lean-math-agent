/**
 * The step plan of a problem, written by the model once per session: along the solution of a
 * solved session when there is one (its answer was cross-checked), else along the model's own
 * solution (marked "model" — the page says the steps were not checked independently).
 * The schema refuses a line whose blanks do not match its listed entries (one retry by the client).
 */
import { chatJson } from "../llm/client";
import { outputLanguageNote } from "./language";
import { guidedPlanSchema, stepRange, STEPS_BY_DIFFICULTY, type GuidedPlan } from "./types";

export interface PlanInput {
  problem: string;
  figure?: string;
  /** A worked solution to follow, and its final answer. */
  solution?: string;
  answer?: string;
  /** The problem's difficulty when it is known (a bank question's 1–5); else the writer judges it. */
  difficulty?: number;
}

export const PLAN_SYSTEM = `You prepare a guided, step-by-step exercise from a maths problem: the student will write the solution one line at a time, and each next line opens only when the current one is right.

Cut ONE way of solving the problem into steps, in the order a model answer is written on paper. The NUMBER of steps follows the problem's difficulty — first judge it on this scale (or take the difficulty given with the problem), and report it as "difficulty":
- 1 = one idea, a routine computation or a direct use of a formula → ${STEPS_BY_DIFFICULTY[1].join("–")} steps
- 2 = a standard exercise with two or three moves → ${STEPS_BY_DIFFICULTY[2].join("–")} steps
- 3 = a full textbook problem: set up, work through, conclude → ${STEPS_BY_DIFFICULTY[3].join("–")} steps
- 4 = a hard exam problem: several ideas or cases → ${STEPS_BY_DIFFICULTY[4].join("–")} steps
- 5 = competition level: a key insight and a long argument → ${STEPS_BY_DIFFICULTY[5].join("–")} steps
An easy problem is NOT drawn out: do not split one computation into several lines to fill a quota. A hard one is NOT rushed: every idea, case and justification the student must supply gets its own step. For each step give:
- "goal": what this step is for, as an instruction ("Set the unknown and write the equation") — never its result or any number the student is to find.
- "format": the line exactly as it should be written in a well-set-out answer, in the conventions of the problem's language and level (for example "解：设____为 x，依题意得 ____", "∵ ____，∴ ____（____）", "Let ____ be x. Then ____."), with each thing the student must supply replaced by "____" (four underscores). 1–4 blanks. Keep the words that teach the layout; blank only what the student should produce: a quantity, an expression, an equation, a value with its unit, the name of the theorem used. Do not put a blank inside a LaTeX formula; put maths outside blanks in $…$.
- "blanks": one entry per "____", in order: "answer" = exactly what belongs there, short, as the student would type it on a keyboard (plain text maths such as 60x + 80x = 480, 3/4, x = 5, 12 cm; no LaTeX commands, no $), and "accept" = other spellings that are equally right (another order, an equivalent form), at most 6.
- "hints": exactly three, each more specific: (1) the direction to look in, (2) the method, relation or formula to use, (3) how the line starts or a partly filled version. No hint states a blank's full answer.

Rules: every step must follow from the ones before it; a blank's answer must be determined by the problem and the earlier steps (never a free choice such as the name of a variable — fix such choices in the line itself); the LAST step must be the answer line: it gives the final answer in the form the problem asks for (with its unit; for a multiple-choice question the letter of the option), and that answer is one of its blanks — never end on an intermediate computation. "approach": one sentence naming the way of solving. "final_answer": the answer alone.

Return JSON only: {"difficulty":3,"approach":"…","steps":[{"goal":"…","format":"…","blanks":[{"answer":"…","accept":["…"]}],"hints":["…","…","…"]}],"final_answer":"…"}`;

export function planUserMessage(input: PlanInput): string {
  return [
    `Problem:\n${input.problem}`,
    ...(input.figure ? [`Its figure, described:\n${input.figure}`] : []),
    ...(input.solution ? [`A checked solution — follow this way of solving and its results:\n${input.solution}`] : []),
    ...(input.answer ? [`The final answer: ${input.answer}`] : []),
    ...(input.difficulty ? [`The problem's difficulty is ${input.difficulty} of 5: write ${stepRange(input.difficulty).join("–")} steps.`] : []),
    ...(input.solution || input.answer ? [] : ["No solution is given: solve the problem carefully first, check the result, then cut that solution into steps."]),
    outputLanguageNote(),
  ].join("\n\n");
}

/** The plan's step count against its difficulty: what to tell the writer, or nothing when it fits. */
export function stepCountNote(plan: GuidedPlan, difficulty: number): string | undefined {
  const [lo, hi] = stepRange(difficulty);
  const n = plan.steps.length;
  if (n >= lo && n <= hi) return undefined;
  return n < lo
    ? `Your plan has ${n} steps. For a problem of difficulty ${difficulty} of 5 write ${lo}–${hi}: give each idea, case and justification the student must supply its own line. Write the whole plan again.`
    : `Your plan has ${n} steps. For a problem of difficulty ${difficulty} of 5 write ${lo}–${hi}: join lines that are one computation, and leave out lines that only restate the problem. Write the whole plan again.`;
}

export async function writePlan(input: PlanInput): Promise<GuidedPlan> {
  const ask = (extra?: string) =>
    chatJson({
      system: PLAN_SYSTEM,
      user: [planUserMessage(input), ...(extra ? [extra] : [])].join("\n\n"),
      schema: guidedPlanSchema,
      schemaName: "guidedPlan",
      reasoningEffort: input.solution ? "medium" : "high",
      temperature: 0.2,
    });
  // a known difficulty (a bank question's) wins over the writer's own judgement
  const settle = (p: GuidedPlan): GuidedPlan => ({ ...p, difficulty: input.difficulty ?? p.difficulty ?? 3 });
  const first = settle(await ask());
  const note = stepCountNote(first, first.difficulty!);
  if (!note) return first;
  // one more try at the right length; a second plan that is no closer, or no plan, leaves the first
  try {
    const second = settle({ ...(await ask(`${note} Keep "difficulty": ${first.difficulty}.`)), difficulty: first.difficulty });
    const off = (p: GuidedPlan) => {
      const [lo, hi] = stepRange(first.difficulty);
      return Math.max(0, lo - p.steps.length, p.steps.length - hi);
    };
    return off(second) < off(first) ? second : first;
  } catch {
    return first;
  }
}
