/**
 * What the /api/guided routes do. The rules of a step:
 * - every blank right → the step is done and the next one opens;
 * - a wrong try shows which blanks are wrong and opens the next hint level by itself;
 * - after DEMO_AFTER wrong tries the full line is shown — and still has to be typed in correctly;
 * - a hint can also be asked for (one level at a time, three levels).
 * The answers and the steps not yet reached never leave the server (guidedView).
 */
import { BankError } from "../bank/store";
import { chatJson } from "../llm/client";
import { lt } from "../llm/output-locale";
import { solutionText } from "../grading/reference";
import { answerCandidates } from "../pipeline/lean-attempt";
import type { Session } from "../types";
import { checkStep, JUDGE_SYSTEM, judgeReplySchema, judgeUserMessage, type BlankJudge } from "./check";
import { writePlan, type PlanInput } from "./plan";
import { deleteGuided, guidedList, guidedOf, newGuidedId, putGuided } from "./store";
import { DEMO_AFTER, HINT_LEVELS, guidedSummary, guidedView, wrongTries, type GuidedPlan, type GuidedSession, type GuidedSummary, type GuidedView } from "./types";

export const MAX_PROBLEM_CHARS = 6000;
export const MAX_ENTRY_CHARS = 300;

export interface GuidedDeps {
  getSession: (id: string) => Promise<Session | undefined>;
  plan: (input: PlanInput) => Promise<GuidedPlan>;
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

/** A new session: the problem as typed (or read from a photo by the page), or a solved session's problem with its solution. */
export async function createGuided(owner: string, body: { problem_text?: unknown; figure?: unknown; session_id?: unknown }, deps: Pick<GuidedDeps, "getSession" | "plan" | "now">): Promise<GuidedView> {
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  let problem = str(body.problem_text);
  let figure = str(body.figure);
  let solution: string | undefined;
  let answer: string | undefined;
  let source: GuidedSession["source"] = { kind: "text" };
  const sessionId = str(body.session_id);
  if (sessionId) {
    const s = await deps.getSession(sessionId);
    if (!s) throw new BankError(lt("没有找到这道已求解的题", "Solved problem not found"), 404);
    problem = problem || s.problem_text;
    figure = figure || s.figure_description || "";
    solution = solutionText(s.nl_solution);
    answer = answerCandidates(s)[0];
    source = { kind: "session", session_id: s.id };
  }
  if (!problem) throw new BankError(lt("请填写题目", "Enter the problem"), 400);
  if (problem.length > MAX_PROBLEM_CHARS) throw new BankError(lt("题目太长", "The problem is too long"), 400);
  let plan: GuidedPlan;
  try {
    plan = await deps.plan({ problem, ...(figure ? { figure } : {}), ...(solution ? { solution } : {}), ...(answer ? { answer } : {}) });
  } catch (e) {
    if (e instanceof BankError) throw e;
    throw new BankError(lt(`没能把这道题分成步骤：${(e as Error).message}`.slice(0, 300), `Could not cut this problem into steps: ${(e as Error).message}`.slice(0, 300)), 502);
  }
  const at = deps.now();
  const doc: GuidedSession = {
    id: newGuidedId(),
    owner,
    problem_text: problem,
    ...(figure ? { figure } : {}),
    source,
    reference: solution || answer ? "session" : "model",
    plan,
    current: 0,
    steps: plan.steps.map(() => ({ attempts: [], hints: 0, demo: false })),
    created_at: at,
    updated_at: at,
  };
  return guidedView(putGuided(doc));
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

export const defaultDeps = async (): Promise<GuidedDeps> => {
  const { getSessionForRequest } = await import("../session-access");
  return { getSession: getSessionForRequest, plan: writePlan, judge: modelJudge, now: Date.now };
};
