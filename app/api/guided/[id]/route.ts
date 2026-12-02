import { bankRoute } from "@/lib/bank/http";
import { removeGuided, viewGuided } from "@/lib/guided/service";

/** One of the caller's sessions: the steps reached so far (no answer of a step not yet done). */
export const GET = bankRoute<{ id: string }>(async ({ owner, params }) => ({ session: viewGuided(owner, params.id) }));

export const DELETE = bankRoute<{ id: string }>(async ({ owner, params }) => {
  removeGuided(owner, params.id);
  return { ok: true };
});
