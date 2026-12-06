/**
 * What the /api/guided routes do. The rules of a step:
 * - every blank right → the step is done and the next one opens;
 * - a wrong try shows which blanks are wrong and opens the next hint level by itself;
 * - after DEMO_AFTER wrong tries the full line is shown — and still has to be typed in correctly;
 * - a hint can also be asked for (one level at a time, three levels).
 * The answers and the steps not yet reached never leave the server (guidedView).
 */
import { BankError, getBank, getGeneration, getItem } from "../bank/store";
import { sanitizeSvg } from "../figure/visual";
import { chatJson } from "../llm/client";
import { lt } from "../llm/output-locale";
import { bankProblemText, solutionText } from "../grading/reference";
import { answerCandidates } from "../pipeline/lean-attempt";
import type { Session } from "../types";
import { checkStep, JUDGE_SYSTEM, judgeReplySchema, judgeUserMessage, normalizeEntry, programVerdict, type BlankJudge } from "./check";
import { writePlan, type PlanInput } from "./plan";
import { finishedLine, writeTutor, type TutorWriter } from "./tutor";
import { deleteGuided, guidedList, guidedOf, newGuidedId, putGuided } from "./store";
import { DEMO_AFTER, HINT_LEVELS, fillFormat, guidedSummary, guidedView, wrongTries, type GuidedPlan, type GuidedSession, type GuidedTutor, type GuidedSummary, type GuidedView } from "./types";

export const MAX_PROBLEM_CHARS = 6000;
export const MAX_ENTRY_CHARS = 300;

export interface GuidedDeps {
  getSession: (id: string) => Promise<Session | undefined>;
  /** A bank question's images read into words (the plan's writer cannot see them); undefined when they were not read. */
  describeFigures: (args: { owner: string; problemText: string; figures: { bank_id: string; asset: string }[] }) => Promise<{ description?: string; note?: string }>;
  plan: (input: PlanInput) => Promise<GuidedPlan>;
  tutor: TutorWriter;
  judge: BlankJudge;
  now: () => number;
}

export const modelJudge: BlankJudge = async (req) => {
  const reply = await chatJson({ system: JUDGE_SYSTEM, user: judgeUserMessage(req), schema: judgeReplySchema, schemaName: "guidedJudge", reasoningEffort: "low", temperature: 0, maxRetries: 1 });
  return req.blanks.map((b) => reply.verdicts.find((v) => v.no === b.no)?.equivalent === true);
};

export const listGuided = (owner: string): GuidedSummary[] => guidedList(owner).map(guidedSummary);
export const viewGuided = (owner: string, id: string): GuidedView => guidedView(guidedOf(owner, id));
export const removeGuided = (owner: string, id: string): void => deleteGuided(owner, id);

/**
 * A new session: the problem as typed (or read from a photo by the page), a solved session's
 * problem with its solution, a bank question ({bank_id, item_id}: stem + options, its answer and
 * solution, its images — shown on the page and read into words for the plan's writer) or a
 * generated candidate ({bank_id, generation_id, candidate_id}: likewise, with its drawn figure).
 */
export async function createGuided(
  owner: string,
  body: { problem_text?: unknown; figure?: unknown; figures?: unknown; svg?: unknown; session_id?: unknown; bank_id?: unknown; item_id?: unknown; generation_id?: unknown; candidate_id?: unknown },
  deps: Pick<GuidedDeps, "getSession" | "plan" | "now" | "describeFigures">,
): Promise<GuidedView> {
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  let problem = str(body.problem_text);
  let figure = str(body.figure);
  let solution: string | undefined;
  let answer: string | undefined;
  let source: GuidedSession["source"] = { kind: "text" };
  let reference: GuidedSession["reference"] = "model";
  let images: GuidedSession["images"];
  let svg: string | undefined;
  let difficulty: number | undefined;
  const sessionId = str(body.session_id);
  const bankId = str(body.bank_id);
  if (bankId && str(body.item_id)) {
    const item = getItem(owner, bankId, str(body.item_id));
    problem = bankProblemText(item);
    images = item.images.map((i) => ({ bank_id: bankId, asset: i.asset, ...(i.caption ? { caption: i.caption } : {}) }));
    const captions = item.images.map((i) => i.caption).filter(Boolean).join("; ");
    let read: string | undefined;
    if (images.length) read = (await deps.describeFigures({ owner, problemText: problem, figures: images })).description;
    figure = [captions, read].filter(Boolean).join("\n");
    answer = item.answer?.trim() || undefined;
    solution = item.solution?.trim() || undefined;
    difficulty = item.difficulty;
    source = { kind: "bank", bank_id: bankId, item_id: item.id };
    if (answer || solution) reference = "bank";
  } else if (bankId && str(body.generation_id) && str(body.candidate_id)) {
    if (!getBank(owner, bankId)) throw new BankError("bank not found", 404);
    const c = getGeneration(owner, bankId, str(body.generation_id)).candidates.find((x) => x.id === str(body.candidate_id));
    if (!c) throw new BankError(lt("没有找到这道候选题", "Candidate not found"), 404);
    problem = bankProblemText(c);
    figure = c.figure?.description ?? "";
    svg = c.figure?.svg;
    answer = c.answer.trim() || undefined;
    solution = c.solution?.trim() || undefined;
    difficulty = (c as { difficulty?: number }).difficulty;
    source = { kind: "candidate", bank_id: bankId, generation_id: str(body.generation_id), candidate_id: c.id };
    if (answer || solution) reference = "bank";
  } else if (sessionId) {
    const s = await deps.getSession(sessionId);
    if (!s) throw new BankError(lt("没有找到这道已求解的题", "Solved problem not found"), 404);
    problem = problem || s.problem_text;
    figure = figure || s.figure_description || "";
    solution = solutionText(s.nl_solution);
    answer = answerCandidates(s)[0];
    source = { kind: "session", session_id: s.id };
    if (solution || answer) reference = "session";
  }
  if (source.kind === "text") {
    // the problem in the solver's box: a used bank question's images (read into words here), a generated question's drawing
    const refs = (Array.isArray(body.figures) ? body.figures : [])
      .map((f) => (f && typeof f === "object" ? { bank_id: str((f as { bank_id?: unknown }).bank_id), asset: str((f as { asset?: unknown }).asset) } : { bank_id: "", asset: "" }))
      .filter((f) => f.bank_id && f.asset)
      .slice(0, 6);
    if (problem && refs.length) {
      for (const id of new Set(refs.map((f) => f.bank_id))) getBank(owner, id);
      images = refs;
      const read = (await deps.describeFigures({ owner, problemText: problem, figures: refs })).description;
      figure = [figure, read].filter(Boolean).join("\n");
    }
    const drawn = str(body.svg);
    if (drawn && drawn.length <= 200_000) svg = sanitizeSvg(drawn) ?? undefined;
  }
  if (!problem) throw new BankError(lt("请填写题目", "Enter the problem"), 400);
  if (problem.length > MAX_PROBLEM_CHARS) throw new BankError(lt("题目太长", "The problem is too long"), 400);
  let plan: GuidedPlan;
  try {
    plan = await deps.plan({ problem, ...(figure ? { figure } : {}), ...(solution ? { solution } : {}), ...(answer ? { answer } : {}), ...(difficulty ? { difficulty } : {}) });
  } catch (e) {
    if (e instanceof BankError) throw e;
    throw new BankError(lt(`没能把这道题分成步骤：${(e as Error).message}`.slice(0, 300), `Could not cut this problem into steps: ${(e as Error).message}`.slice(0, 300)), 502);
  }
  plan = withFinalAnswerStep(plan, problem);
  const at = deps.now();
  const doc: GuidedSession = {
    id: newGuidedId(),
    owner,
    problem_text: problem,
    ...(figure ? { figure } : {}),
    ...(images?.length ? { images } : {}),
    ...(svg ? { svg } : {}),
    source,
    reference,
    plan,
    current: 0,
    steps: plan.steps.map(() => ({ attempts: [], hints: 0, demo: false })),
    created_at: at,
    updated_at: at,
  };
  return guidedView(putGuided(doc));
}

/** The answer as it is typed into a blank: no `$`, no \boxed, the usual LaTeX fractions and signs as plain text. */
export function plainAnswer(answer: string): string {
  return answer
    .replace(/\\d?frac\{([^{}]*)\}\{([^{}]*)\}/g, "$1/$2")
    .replace(/\\boxed\{([^{}]*)\}/g, "$1")
    .replace(/\\times/g, "×")
    .replace(/\\div/g, "÷")
    .replace(/\\(?:left|right|,|;|!)/g, "")
    .replace(/\\text\{([^{}]*)\}/g, "$1")
    .replace(/\$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The last step must give the final answer (the owner, 2026-12-03: a plan had ended on its last
 * computation and the answer only appeared on the closing card). When no blank of the last step
 * is the final answer, a closing step is added: the answer sentence with the answer as its blank.
 */
export function withFinalAnswerStep(plan: GuidedPlan, problem: string): GuidedPlan {
  const final = plainAnswer(plan.final_answer);
  if (!final) return plan;
  const last = plan.steps[plan.steps.length - 1];
  const key = normalizeEntry(final);
  // given: the last line, filled in, holds the whole answer (value and unit) — "答：24/7 小时后相遇。", "x = 24/7" for 24/7.
  // A long answer sentence is not asked for again word by word: there a blank with its value is enough.
  const line = normalizeEntry(fillFormat(last.format, last.blanks.map((x) => x.answer)));
  const given = line.includes(key) || (final.length > 40 && last.blanks.some((b) => programVerdict(final, b) === true));
  if (given) return plan;
  const zh = /[\u4e00-\u9fff]/.test(problem);
  const raw = plan.final_answer.trim();
  return {
    ...plan,
    steps: [
      ...plan.steps,
      {
        goal: zh ? "写出最终答案" : "State the final answer",
        format: zh ? "答：____" : "Answer: ____",
        blanks: [{ answer: final, accept: raw !== final ? [raw] : [] }],
        hints: zh
          ? ["回到题目，看它最后问的是什么。", "把前面求出的结果按题目要求的形式写出来，需要单位时带上单位。", "答句只写题目所问的那个结果，不用再写过程。"]
          : ["Go back to the problem: what exactly does it ask for?", "Write the result you found in the form the problem asks for, with its unit where one is needed.", "The answer line holds only the result asked for, not the working."],
      },
    ],
  };
}

export interface StepResult {
  correct: boolean[];
  all_correct: boolean;
  view: GuidedView;
}

/** One try at the current step. `step` is the index the page was showing: a stale page (the step moved on meanwhile) gets 409. */
export async function submitStep(owner: string, id: string, body: { step?: unknown; answers?: unknown }, deps: Pick<GuidedDeps, "judge" | "now">): Promise<StepResult> {
  const s = guidedOf(owner, id);
  const step = s.plan.steps[s.current];
  if (!step) throw new BankError(lt("这道题已经做完了", "This problem is already finished"), 409);
  if (typeof body.step === "number" && body.step !== s.current) throw new BankError(lt("这一步已经变了，请刷新页面", "This step has moved on; reload the page"), 409);
  const answers = Array.isArray(body.answers) ? body.answers.map((a) => (typeof a === "string" ? a.trim().slice(0, MAX_ENTRY_CHARS) : "")) : [];
  if (answers.length !== step.blanks.length) throw new BankError(lt(`这一步有 ${step.blanks.length} 个空`, `This step has ${step.blanks.length} blank(s)`), 400);
  if (answers.every((a) => !a)) throw new BankError(lt("请先填写", "Fill in the blanks first"), 400);
  let correct: boolean[];
  try {
    ({ correct } = await checkStep(s.problem_text, step, answers, deps.judge));
  } catch (e) {
    if (e instanceof BankError) throw e;
    throw new BankError(lt("这一步暂时无法判定，请再提交一次", "This step could not be checked just now; submit it again"), 502);
  }
  // the session as it is now: a hint asked for while the judge was thinking is kept
  const now = guidedOf(owner, id);
  if (now.current !== s.current) throw new BankError(lt("这一步已经变了，请刷新页面", "This step has moved on; reload the page"), 409);
  const st = now.steps[now.current];
  const at = deps.now();
  st.attempts.push({ answers, correct, at });
  const all = correct.every(Boolean);
  if (all) {
    st.done_at = at;
    now.current += 1;
  } else {
    st.hints = Math.min(HINT_LEVELS, st.hints + 1);
    if (wrongTries(st) >= DEMO_AFTER) st.demo = true;
  }
  now.updated_at = at;
  return { correct, all_correct: all, view: guidedView(putGuided(now)) };
}

/** The next hint level of the current step. */
export function nextHint(owner: string, id: string, now: () => number): GuidedView {
  const s = guidedOf(owner, id);
  const st = s.steps[s.current];
  if (!st) throw new BankError(lt("这道题已经做完了", "This problem is already finished"), 409);
  if (st.hints >= HINT_LEVELS) throw new BankError(lt("这一步的提示已经全部给出", "Every hint of this step is already shown"), 400);
  st.hints += 1;
  s.updated_at = now();
  return guidedView(putGuided(s));
}

/**
 * 助教 for a step the student has reached (the current one, or a finished one to read again): the
 * background knowledge and the detailed guidance, written once and kept — a second request returns
 * what is stored. The steps not reached yet are refused: their lines are not the student's to see.
 */
export async function askTutor(owner: string, id: string, body: { step?: unknown }, deps: Pick<GuidedDeps, "tutor" | "now">): Promise<GuidedView> {
  const s = guidedOf(owner, id);
  const total = s.plan.steps.length;
  const index = typeof body.step === "number" && Number.isInteger(body.step) ? body.step : Math.min(s.current, total - 1);
  if (index < 0 || index >= total || index > s.current) throw new BankError(lt("还没有做到这一步", "This step has not been reached yet"), 400);
  if (s.steps[index].tutor) return guidedView(s);
  const step = s.plan.steps[index];
  let written: Omit<GuidedTutor, "at">;
  try {
    written = await deps.tutor({
      problem: s.problem_text,
      ...(s.figure ? { figure: s.figure } : {}),
      approach: s.plan.approach,
      done: s.plan.steps.slice(0, index).map((st, i) => finishedLine(st, s.steps[i].attempts[s.steps[i].attempts.length - 1]?.answers)),
      step,
      tries: s.steps[index].attempts.map((a) => a.answers),
    });
  } catch (e) {
    if (e instanceof BankError) throw e;
    throw new BankError(lt("助教暂时没能准备好这一步的讲解，请再点一次", "The assistant could not prepare this step just now; ask again"), 502);
  }
  // the session as it is now: a try or a hint made while the assistant was writing is kept
  const now = guidedOf(owner, id);
  if (!now.steps[index].tutor) {
    now.steps[index].tutor = { ...written, at: deps.now() };
    now.updated_at = deps.now();
    putGuided(now);
  }
  return guidedView(now);
}

export const defaultDeps = async (): Promise<GuidedDeps> => {
  const { getSessionForRequest } = await import("../session-access");
  const { describeProblemFigures } = await import("../bank/problem-figures");
  return { getSession: getSessionForRequest, describeFigures: describeProblemFigures, plan: writePlan, tutor: writeTutor, judge: modelJudge, now: Date.now };
};
