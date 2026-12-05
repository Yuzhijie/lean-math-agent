/**
 * Before the paid model is offered a proof: is the problem a known deep theorem? (The owner,
 * 2026-12-05, after a session spent 40 minutes of deepseek/deepseek-v4-pro on x² + 7 = 2ⁿ — the
 * Ramanujan–Nagell equation, proved in 1948 with the arithmetic of ℚ(√−7); the model proved the easy
 * half and searched the lemma index for the theorem's name three times.) One short, low-effort call
 * of the general model; its answer is shown next to the button as a warning — the user still
 * decides. Any failure, doubt or timeout means no warning.
 */
import { z } from "zod";
import { chatJson } from "../llm/client";

export interface KnownTheorem {
  /** The result's usual name ("Ramanujan–Nagell theorem"). */
  name: string;
  /** One sentence: what its proof needs. */
  reason: string;
}

const schema = z.object({
  known_deep_theorem: z.boolean(),
  name: z.string().default(""),
  reason: z.string().default(""),
  confidence: z.number().min(0).max(1).default(0),
});

export const KNOWN_THEOREM_SYSTEM = `You judge one thing about a mathematics problem: is the WHOLE problem (not a step of it) equivalent to, or a direct instance of, a named theorem whose known proofs need machinery well beyond olympiad methods — for example unique factorization in a number field, class field theory, Baker's linear forms in logarithms, elliptic curves or modular forms, Mihăilescu's theorem (Catalan), Fermat's Last Theorem for an exponent, the Ramanujan–Nagell equation, Ljunggren / Lebesgue–Nagell type equations, Zsigmondy's theorem in full, the four-colour theorem, an open conjecture?

Answer true ONLY when you recognize the specific result and are sure no elementary (olympiad-level) proof is standard. Competition problems are designed to have elementary solutions: for an ordinary competition problem — including hard ones, and ones that merely resemble a famous equation but have small exponents or an elementary factoring / modular / descent solution — answer false. When in doubt, answer false.

Reply with JSON: {"known_deep_theorem": boolean, "name": "the result's usual name, or empty", "reason": "one sentence: what the known proofs need, or empty", "confidence": number between 0 and 1}.`;

/** LEAN_HARD_CHECK=off skips the check. */
export function hardCheckEnabled(): boolean {
  return !/^(off|false|0)$/i.test(process.env.LEAN_HARD_CHECK ?? "");
}

export async function knownHardTheorem(args: { problemText?: string; statement: string }): Promise<KnownTheorem | undefined> {
  if (!hardCheckEnabled()) return undefined;
  try {
    const r = await chatJson({
      system: KNOWN_THEOREM_SYSTEM,
      user: `${args.problemText?.trim() ? `Problem:\n${args.problemText.trim().slice(0, 2500)}\n\n` : ""}Its formal statement (Lean 4):\n${args.statement.slice(0, 2500)}`,
      schema,
      schemaName: "knownTheorem",
      temperature: 0,
      reasoningEffort: "low",
      timeoutMs: 45_000,
    });
    const name = r.name.trim();
    if (!r.known_deep_theorem || r.confidence < 0.75 || !name) return undefined;
    return { name: name.slice(0, 120), reason: r.reason.trim().slice(0, 300) };
  } catch {
    return undefined;
  }
}
