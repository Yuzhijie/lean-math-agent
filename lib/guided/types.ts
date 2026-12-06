/**
 * 在线解题 (guided solving): a problem cut into steps along one way of solving it; each step shows
 * what to do, how to write it (a line with blanks) and, on request or after a wrong try, hints —
 * and the next step opens only when this one is filled in correctly.
 * Browser-safe: zod and pure functions only.
 */
import { z } from "zod";

/** A blank in a step's line, as the writer marks it: three or more underscores. */
export const BLANK = /_{3,}/g;
export const blankCount = (format: string): number => format.match(BLANK)?.length ?? 0;

/** Wrong tries on one step before its full writing is shown. */
export const DEMO_AFTER = 3;
export const HINT_LEVELS = 3;

const text = (max: number) => z.string().trim().min(1).max(max);

export const guidedBlankSchema = z.object({
  /** What belongs in the blank: short — a number, an expression, an equation, a name. */
  answer: text(200),
  /** Other ways of writing it that are just as right. */
  accept: z.array(text(200)).max(6).nullish().transform((v) => v ?? []),
});

export const guidedStepSchema = z
  .object({
    /** What this step is for — never its result. */
    goal: text(300),
    /** The line as it is written on paper, each thing the student fills in as "____". */
    format: text(600),
    blanks: z.array(guidedBlankSchema).min(1).max(4),
    /** Three levels: the direction, the method or formula, how the line starts. */
    hints: z.array(text(400)).length(HINT_LEVELS),
  })
  .superRefine((s, ctx) => {
    const n = blankCount(s.format);
    if (n !== s.blanks.length) ctx.addIssue({ code: "custom", path: ["format"], message: `format has ${n} blank(s) "____" but blanks lists ${s.blanks.length}` });
  });

export const guidedPlanSchema = z.object({
  /** One sentence: the way of solving the steps follow. */
  approach: text(400),
  // the writer is asked for at most 10; a closing answer line may be added to it
  steps: z.array(guidedStepSchema).min(2).max(12),
  final_answer: text(400),
  /** How hard the problem is, 1 (one idea, a routine computation) – 5 (competition level): the number of steps follows it. */
  difficulty: z.number().int().min(1).max(5).optional(),
});

/**
 * How many steps a problem of a difficulty is cut into (the owner, 2026-12-06: "在线解题的步数应和题目的
 * 难度匹配。难度低的步减少，难度高则步数增加" — every problem used to get "2–8 steps", and an easy one
 * was drawn out as far as a hard one).
 */
export const STEPS_BY_DIFFICULTY: Record<number, [number, number]> = { 1: [2, 3], 2: [3, 4], 3: [4, 6], 4: [5, 8], 5: [7, 10] };
export function stepRange(difficulty: number | undefined): [number, number] {
  return STEPS_BY_DIFFICULTY[Math.min(5, Math.max(1, Math.round(difficulty ?? 3)))];
}

export type GuidedBlank = z.infer<typeof guidedBlankSchema>;
export type GuidedStep = z.infer<typeof guidedStepSchema>;
export type GuidedPlan = z.infer<typeof guidedPlanSchema>;

export interface GuidedAttempt {
  answers: string[];
  correct: boolean[];
  at: number;
}

export interface GuidedStepState {
  attempts: GuidedAttempt[];
  /** Hint levels shown so far (0–3). */
  hints: number;
  /** The full writing was shown (after DEMO_AFTER wrong tries). */
  demo: boolean;
  done_at?: number;
  /** 助教: what the teaching assistant said about this step, once asked for. */
  tutor?: GuidedTutor;
}

/** 助教 for one step: the background knowledge, how to work the step out, and an example with other numbers — never a blank's answer. */
export interface GuidedTutor {
  background: string;
  guidance: string[];
  example?: string;
  at: number;
}

export interface GuidedSession {
  id: string;
  owner: string;
  problem_text: string;
  figure?: string;
  /** The problem's pictures: a bank question's images, a generated question's drawn figure. */
  images?: { bank_id: string; asset: string; caption?: string }[];
  svg?: string;
  /** Where the problem and its solution came from. */
  source:
    | { kind: "text" }
    | { kind: "session"; session_id: string }
    | { kind: "bank"; bank_id: string; item_id: string }
    | { kind: "candidate"; bank_id: string; generation_id: string; candidate_id: string };
  /** The plan was written along an answer that was there already (a solved session's, the bank's), or by the model alone. */
  reference: "session" | "bank" | "model";
  plan: GuidedPlan;
  /** Index of the step being worked on; = plan.steps.length when done. */
  current: number;
  steps: GuidedStepState[];
  created_at: number;
  updated_at: number;
}

/**
 * The line with its blanks filled in. A value set right against a formula's `$` gets a space
 * between: "$|A_i\\cap A_j|=$12" is not read as a formula followed by 12 — a `$` before a digit
 * is taken for a price (lib/math-segments.ts), the formulas of the whole line then pair up wrongly
 * and the page shows the line's source (the owner, 2026-12-04, on a finished step).
 */
export function fillFormat(format: string, values: string[]): string {
  let i = 0;
  return format.replace(BLANK, (blank: string, at: number) => {
    const v = values[i++] ?? "____";
    const before = format[at - 1] === "$" ? " " : "";
    const after = format[at + blank.length] === "$" ? " " : "";
    return `${before}${v}${after}`;
  });
}

/** The line cut at its blanks: text, blank, text, … (always odd length, starting and ending with text). */
export function formatParts(format: string): string[] {
  return format.split(BLANK);
}

export const wrongTries = (s: GuidedStepState): number => s.attempts.filter((a) => a.correct.some((c) => !c)).length;

/** What the student's page gets of one step. Nothing of a step not reached; an answer only once given or shown. */
export interface GuidedStepView {
  index: number;
  goal: string;
  format: string;
  blanks: number;
  hints: string[];
  hints_left: number;
  tries: number;
  wrong: number;
  /** The last try, to show which blanks were wrong. */
  last?: { answers: string[]; correct: boolean[] };
  /** The full writing, once shown. */
  demo?: string;
  /** 助教's words for this step, once asked for. */
  tutor?: Omit<GuidedTutor, "at">;
  /** A finished step: the line as accepted. */
  done?: string;
}

export interface GuidedView {
  id: string;
  problem_text: string;
  figure?: string;
  images?: GuidedSession["images"];
  svg?: string;
  reference: GuidedSession["reference"];
  approach?: string;
  /** 1–5, when the plan has one. */
  difficulty?: number;
  total: number;
  current: number;
  done: boolean;
  steps: GuidedStepView[];
  final_answer?: string;
  /** How it went, once done. */
  summary?: { tries: number; hints: number; demos: number; tutors: number };
  created_at: number;
  updated_at: number;
}

export interface GuidedSummary {
  id: string;
  problem_text: string;
  total: number;
  current: number;
  done: boolean;
  created_at: number;
  updated_at: number;
}

export function guidedView(s: GuidedSession): GuidedView {
  const total = s.plan.steps.length;
  const done = s.current >= total;
  const steps: GuidedStepView[] = [];
  for (let i = 0; i < Math.min(total, s.current + 1); i++) {
    const step = s.plan.steps[i];
    const st = s.steps[i] ?? { attempts: [], hints: 0, demo: false };
    const last = st.attempts[st.attempts.length - 1];
    const finished = i < s.current;
    steps.push({
      index: i,
      goal: step.goal,
      format: step.format,
      blanks: step.blanks.length,
      hints: step.hints.slice(0, st.hints),
      hints_left: HINT_LEVELS - st.hints,
      tries: st.attempts.length,
      wrong: wrongTries(st),
      ...(last ? { last: { answers: last.answers, correct: last.correct } } : {}),
      ...(st.tutor ? { tutor: { background: st.tutor.background, guidance: st.tutor.guidance, ...(st.tutor.example ? { example: st.tutor.example } : {}) } } : {}),
      ...(st.demo ? { demo: fillFormat(step.format, step.blanks.map((b) => b.answer)) } : {}),
      ...(finished ? { done: fillFormat(step.format, last?.answers ?? step.blanks.map((b) => b.answer)) } : {}),
    });
  }
  return {
    id: s.id,
    problem_text: s.problem_text,
    ...(s.figure ? { figure: s.figure } : {}),
    ...(s.images?.length ? { images: s.images } : {}),
    ...(s.svg ? { svg: s.svg } : {}),
    reference: s.reference,
    // the approach names the method: shown once the first step is done
    ...(s.current > 0 ? { approach: s.plan.approach } : {}),
    ...(s.plan.difficulty ? { difficulty: s.plan.difficulty } : {}),
    total,
    current: s.current,
    done,
    steps,
    ...(done
      ? {
          final_answer: s.plan.final_answer,
          summary: { tries: s.steps.reduce((n, x) => n + x.attempts.length, 0), hints: s.steps.reduce((n, x) => n + x.hints, 0), demos: s.steps.filter((x) => x.demo).length, tutors: s.steps.filter((x) => x.tutor).length },
        }
      : {}),
    created_at: s.created_at,
    updated_at: s.updated_at,
  };
}

export function guidedSummary(s: GuidedSession): GuidedSummary {
  return { id: s.id, problem_text: s.problem_text.slice(0, 200), total: s.plan.steps.length, current: s.current, done: s.current >= s.plan.steps.length, created_at: s.created_at, updated_at: s.updated_at };
}
