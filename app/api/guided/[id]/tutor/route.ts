import { bankRoute, jsonBody } from "@/lib/bank/http";
import { askTutor, defaultDeps } from "@/lib/guided/service";

export const maxDuration = 120;

/**
 * POST {step?} — 助教 for a step the caller has reached (default: the current one): the background
 * knowledge and the detailed guidance, written once by the model and kept on the session. A model route.
 */
export const POST = bankRoute<{ id: string }>(
  async ({ req, owner, params }) => {
    const body = ((await jsonBody(req)) ?? {}) as Record<string, unknown>;
    return { session: await askTutor(owner, params.id, body, await defaultDeps()) };
  },
  { model: true },
);
