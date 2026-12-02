import { bankRoute, jsonBody } from "@/lib/bank/http";
import { createGuided, defaultDeps, listGuided } from "@/lib/guided/service";

export const maxDuration = 300;

/** The caller's guided-solving sessions, latest first. */
export const GET = bankRoute(async ({ owner }) => ({ sessions: listGuided(owner) }));

/**
 * POST {problem_text, figure?} or {session_id} (a solved problem of the caller's: its solution is
 * the way the steps follow) — the problem cut into steps; the reply holds the first step only.
 * A model route.
 */
export const POST = bankRoute(
  async ({ req, owner }) => {
    const body = ((await jsonBody(req)) ?? {}) as Record<string, unknown>;
    return { session: await createGuided(owner, body, await defaultDeps()) };
  },
  { model: true },
);
