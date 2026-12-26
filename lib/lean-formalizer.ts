/**
 * The app's formalizer, plugged into the prover (lib/lean/host.ts `formalize`): a problem in words →
 * a Lean statement, by the same model call and the same checks the solving pipeline uses
 * (lib/llm/autoformalize.ts; the answer goes into the problem the way the pipeline puts it there,
 * and a statement the program has a proof script for is preferred). Loading this file plugs it in;
 * the prover's command line loads it for `--problem` (lib/lean/cli.ts). It calls the model the app
 * is configured with — a paid call.
 */
import { programReads, setProverHost, type FormalizeInput, type Formalized } from "./lean";
import { autoformalize } from "./llm/autoformalize";
import { formalizeCandidates, problemWithAnswer } from "./pipeline/lean-attempt";

export async function formalizeForProver(input: FormalizeInput): Promise<Formalized> {
  const problem = input.problem.trim();
  if (!problem) return { ok: false, reason: "empty problem" };
  try {
    const answer = input.answer?.trim() || undefined;
    const r = await autoformalize({ problemText: answer ? problemWithAnswer(problem, answer) : problem, candidates: formalizeCandidates(), prefer: programReads });
    if (!r.theorem_type?.trim()) return { ok: false, reason: "the formalizer returned no statement" };
    return {
      ok: true,
      name: r.theorem_name,
      type: r.theorem_type,
      accepted: r.accepted,
      checks: r.validation_results.map((v) => ({ label: `L${v.layer}`, pass: v.pass, detail: v.detail, ...(v.skipped ? { skipped: true } : {}) })),
    };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : String(e) };
  }
}

setProverHost({ formalize: formalizeForProver });
