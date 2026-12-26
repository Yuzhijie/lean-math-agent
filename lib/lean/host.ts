/**
 * The prover's one seam to the program around it. The prover (everything under lib/lean) proves a
 * Lean statement without a model and imports nothing outside its own folder; the few things it
 * needs from whoever runs it come through here, each with a default that is right when nobody
 * provides it (a command-line run: never cancelled, Chinese messages, no usage scope, no
 * evaluation mode, no formalizer — Lean statements only).
 *
 * In this app the owners of those things register themselves when they load — lib/jobs.ts (the
 * running job's cancel signal), lib/llm/output-locale.ts (the language of messages),
 * lib/llm/usage-tracker.ts (time spent in Lean per solve), lib/eval-mode.ts (evaluation runs must
 * not write the proof memory). A process that never loads one of them has no job, no forced
 * language, no usage scope or no evaluation run, so the default is the truth there.
 * tests/prover-boundary.test.ts keeps the boundary.
 */

/** The work was cancelled (thrown through every prover; lib/jobs.ts re-exports it for the app). */
export class CancelledError extends Error {
  constructor(message = "cancelled") {
    super(message);
    this.name = "CancelledError";
  }
}

/** A problem in words, with its answer when it asks for one ("find …"). */
export interface FormalizeInput {
  problem: string;
  answer?: string;
}

/** A check a formalizer made on its statement (does Lean accept it, does it say what the problem says, …). */
export interface FormalizeCheck {
  label: string;
  pass: boolean;
  detail: string;
  /** The check could not run; `pass` is a default, not a verdict. */
  skipped?: boolean;
}

export type Formalized =
  | { ok: true; name: string; type: string; /** Every check passed: the statement may be taken for the problem. */ accepted: boolean; checks: FormalizeCheck[] }
  | { ok: false; reason: string };

export interface ProverHost {
  /** The cancel signal of the work in progress (undefined: nothing to cancel). */
  signal(): AbortSignal | undefined;
  /** Whether messages for people are to be English (else Chinese). */
  english(): boolean;
  /** One Lean check took this long. */
  recordVerification(backend: string, durationMs: number): void;
  /** An evaluation run: the proof memory and the learned rules are read, never written. */
  evalMode(): boolean;
  /**
   * A problem in words written as a Lean statement. The prover has none of its own — that work needs
   * a model, and the prover has no model; a formalizer is plugged in (in this app:
   * lib/lean-formalizer.ts, which the command line loads when asked for `--problem`).
   */
  formalize?: (input: FormalizeInput) => Promise<Formalized>;
}

const host: ProverHost = {
  signal: () => undefined,
  english: () => false,
  recordVerification: () => {},
  evalMode: () => false,
};

/** Provide some of what the prover asks its host for (the rest keeps its default). */
export function setProverHost(h: Partial<ProverHost>): void {
  Object.assign(host, h);
}

export const currentSignal = (): AbortSignal | undefined => host.signal();

/** Throw CancelledError when the work in progress was cancelled. */
export function throwIfCancelled(): void {
  if (host.signal()?.aborted) throw new CancelledError();
}

/** The Chinese or the English text of a message for people. */
export const lt = (zh: string, en: string): string => (host.english() ? en : zh);

export const recordVerification = (backend: string, durationMs: number): void => host.recordVerification(backend, durationMs);

export const evalMode = (): boolean => host.evalMode();

/** The formalizer plugged in, if any. */
export const formalizer = (): ProverHost["formalize"] => host.formalize;
