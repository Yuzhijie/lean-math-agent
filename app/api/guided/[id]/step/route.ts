import { bankRoute, jsonBody } from "@/lib/bank/http";
import { defaultDeps, submitStep } from "@/lib/guided/service";

export const maxDuration = 120;

/**
 * POST {step, answers: string[]} — one try at the current step: which blanks are right, and the
 * session as it is now (the next step when all were). A model route: an entry the program cannot
 * compare is judged by the model.
 */
export const POST = bankRoute<{ id: string }>(
  async ({ req, owner, params }) => {
    const body = ((await jsonBody(req)) ?? {}) as Record<string, unknown>;
    const r = await submitStep(owner, params.id, body, await defaultDeps());
    return { correct: r.correct, all_correct: r.all_correct, session: r.view };
  },
  { model: true },
);
