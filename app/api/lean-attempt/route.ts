import { getSessionForRequest } from "@/lib/session-access";
import { NextResponse } from "next/server";
import { listSessionsFromDisk, sessionOwner, updateSession } from "@/lib/session-store";
import type { Session } from "@/lib/types";
import { withUsageScope } from "@/lib/llm/usage-tracker";
import { answerCandidates, attemptLeanFormalization, leanAttemptRetryable, problemKey, statementWasAccepted } from "@/lib/pipeline/lean-attempt";
import { lt } from "@/lib/llm/output-locale";
import { modelRoute } from "@/lib/model-route";
import { withRequestEvalMode } from "@/lib/eval-mode";

/**
 * The last solving step, started by hand: Lean 4 formalization of a solved
 * computational / optimization / find-all-values problem (the statement says "the answer is
 * X"), or of a proof problem (proof_problem: the claim itself is formalized, no answer).
 */
async function handlePOST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { session_id?: string; use_model?: boolean };
  if (!body.session_id?.trim()) {
    return NextResponse.json({ error: "session_id required" }, { status: 400 });
  }
  const session = await getSessionForRequest(body.session_id);
  if (!session) {
    return NextResponse.json({ error: lt("会话不存在", "session not found") }, { status: 404 });
  }
  // A proof that succeeded is kept; a failed attempt may be run again.
  if (!leanAttemptRetryable(session.lean_proof_attempt)) {
    return NextResponse.json({ lean_proof_attempt: session.lean_proof_attempt });
  }
  // An evaluation run (header x-eval-run) leaves the proof memory and learned rules as they are.
  return withRequestEvalMode(req, () => withUsageScope(async (metrics) => {
    // A page reopened meanwhile sees this stage and waits for the result (the request goes on without its client).
    updateSession(session.id, { pipeline_stage: "lean_attempting" });
    let attempt;
    try {
      attempt = await attemptLeanFormalization(session.problem_text, {
        answers: session.proof_problem ? [] : answerCandidates(session),
        solution: session.nl_solution,
        sessionId: session.id,
        // "Try again" after a failure searches harder than the first attempt.
        ...(session.lean_proof_attempt?.attempted ? { budget: "normal", previous: session.lean_proof_attempt } : {}),
        // The program first; the model only when the user asks for it after the program failed (it costs
        // money). An evaluation run measures the whole product in one call, as before.
        ...(req.headers.get("x-eval-run") ? {} : { prover: body.use_model === true ? ("model" as const) : ("program" as const) }),
        pool: await statementsElsewhere(session),
      });
    } catch (e) {
      updateSession(session.id, { pipeline_stage: "complete" });
      throw e;
    }
    updateSession(session.id, { lean_proof_attempt: attempt, pipeline_stage: "complete" });
    return NextResponse.json({ lean_proof_attempt: attempt, metrics: metrics() });
  }));
}

/** Statements of the same problem that passed the checks in the caller's other sessions (newest first). */
async function statementsElsewhere(session: Session): Promise<string[]> {
  const key = problemKey(session.problem_text);
  if (!key) return [];
  try {
    const owner = sessionOwner(session);
    const out: string[] = [];
    for (const s of await listSessionsFromDisk(owner)) {
      if (s.id === session.id || problemKey(s.problem_text) !== key) continue;
      const a = s.lean_proof_attempt;
      if (a?.formal_statement && (a.success || statementWasAccepted(a))) out.push(a.formal_statement);
      out.push(...(a?.earlier_statements ?? []));
    }
    return out.slice(0, 8);
  } catch {
    return [];
  }
}

// Signed-in caller, spend limit and rate limit checked; model calls charged to the caller (lib/model-route.ts).
export const POST = modelRoute(handlePOST);
