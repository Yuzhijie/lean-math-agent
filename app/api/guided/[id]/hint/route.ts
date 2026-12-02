import { bankRoute } from "@/lib/bank/http";
import { nextHint } from "@/lib/guided/service";

/** POST — the next hint level of the current step (three levels). */
export const POST = bankRoute<{ id: string }>(async ({ owner, params }) => ({ session: nextHint(owner, params.id, Date.now) }));
