/**
 * Solve jobs: a queue with a concurrency limit, and cancellation.
 *
 * Every solve runs as a job. At most SOLVE_CONCURRENCY jobs run at once (default 2: each holds Lean
 * workers and model calls); the rest wait in order and are told their place. A user may have at
 * most JOBS_PER_USER jobs running or waiting (default 2).
 *
 * A job is cancelled by its owner (POST /api/jobs/:id/cancel), or when the client that started it
 * goes away — for a `detachable` job only after SOLVE_DETACH_GRACE_MS (default 2 minutes) with no
 * page watching it: a page that was reloaded or reopened attaches again (attachJob, GET
 * /api/jobs/:id/events), gets the events so far and follows the rest. The cancel signal travels with the job (AsyncLocalStorage): the LLM client refuses new
 * calls and aborts the one in flight, Lean verification refuses to start, and the theorem pipeline
 * stops at the next stage boundary — so a cancelled job stops spending money within one call.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";

import { CancelledError, setProverHost } from "./lean/host";

// The class lives with the prover (which throws it); the app takes it from here.
export { CancelledError };

/** The job ran longer than its time limit (SOLVE_TIME_LIMIT_MIN) and was stopped. */
export class TimeLimitError extends CancelledError {
  constructor(public readonly limitMs: number) {
    super(`time limit of ${Math.round(limitMs / 60_000)} min reached`);
    this.name = "TimeLimitError";
  }
}

/** Wall-clock limit of a solve (SOLVE_TIME_LIMIT_MIN, default 40 minutes; 0 = none). */
export function solveTimeLimitMs(): number | undefined {
  const raw = process.env.SOLVE_TIME_LIMIT_MIN;
  const v = raw === undefined || raw.trim() === "" ? 40 : Number(raw);
  return Number.isFinite(v) && v > 0 ? v * 60_000 : undefined;
}

/** Too many jobs of this user running or waiting. */
export class TooManyJobsError extends Error {
  constructor(public readonly limit: number) {
    super(`at most ${limit} solve(s) at a time per user`);
    this.name = "TooManyJobsError";
  }
}

export type JobState = "queued" | "running" | "done" | "failed" | "cancelled";

export interface JobInfo {
  id: string;
  owner: string;
  kind: string;
  sessionId?: string;
  state: JobState;
  /** 1 = next to start (queued jobs only). */
  position?: number;
  createdAt: number;
  startedAt?: number;
  endedAt?: number;
}

/** A progress / result frame the job's stream sent (replayed to a page that attaches later). */
export type JobEvent = Record<string, unknown>;

interface Job extends JobInfo {
  controller: AbortController;
  start?: () => void;
  onQueued?: (position: number) => void;
  /** Frames sent so far (the first one and the latest MAX_EVENTS) and the pages following them. */
  events: JobEvent[];
  listeners: Set<(e: JobEvent | null) => void>;
  /** Connections watching a detachable job; at 0 the grace timer runs. */
  watchers: number;
  detachable: boolean;
  graceTimer?: ReturnType<typeof setTimeout>;
  /** No more frames will come (the stream finished). */
  closed?: boolean;
}

const MAX_EVENTS = 400;

const jobs = new Map<string, Job>();
const queue: Job[] = [];
let running = 0;
const storage = new AsyncLocalStorage<{ signal: AbortSignal; jobId: string }>();

const envInt = (name: string, dflt: number) => {
  const v = Number(process.env[name]);
  return process.env[name] && Number.isFinite(v) && v >= 1 ? Math.floor(v) : dflt;
};
const concurrency = () => envInt("SOLVE_CONCURRENCY", 2);
const perUser = () => envInt("JOBS_PER_USER", 2);

/** The running job's cancel signal (undefined outside a job). */
export function currentSignal(): AbortSignal | undefined {
  return storage.getStore()?.signal;
}

// The prover asks its host whether the work was cancelled (lib/lean/host.ts).
setProverHost({ signal: currentSignal });

export function currentJobId(): string | undefined {
  return storage.getStore()?.jobId;
}

/** Throw CancelledError when the current job was cancelled. */
export function throwIfCancelled(): void {
  if (storage.getStore()?.signal.aborted) throw new CancelledError();
}

export function isCancelled(e: unknown): boolean {
  return e instanceof CancelledError || (!!storage.getStore()?.signal.aborted && e instanceof Error && /abort/i.test(e.name + e.message));
}

function info(j: Job): JobInfo {
  const { controller: _c, start: _s, onQueued: _q, events: _e, listeners: _l, watchers: _w, detachable: _d, graceTimer: _g, closed: _x, ...rest } = j;
  return { ...rest, ...(j.state === "queued" ? { position: queue.indexOf(j) + 1 } : {}) };
}

function tellPositions(): void {
  queue.forEach((j, i) => j.onQueued?.(i + 1));
}

function next(): void {
  while (running < concurrency() && queue.length) {
    const j = queue.shift()!;
    running++;
    j.start?.();
  }
  tellPositions();
}

/** Forget finished jobs after a while (the list is for the UI, not an archive). */
function prune(): void {
  const cutoff = Date.now() - 10 * 60_000;
  for (const [id, j] of jobs) if (j.endedAt && j.endedAt < cutoff) jobs.delete(id);
}

/**
 * Run `fn` as a job: queued behind the running ones when the limit is reached, cancellable through
 * `cancelJob`, through `opts.signal` (e.g. the request's) and from inside via the signal it gets.
 * `onStart` runs once the job has an id (before it waits), `onQueued` each time its place changes.
 */
export async function runJob<T>(
  opts: {
    owner: string;
    kind: string;
    sessionId?: string;
    signal?: AbortSignal;
    /** Jobs this owner may have running or waiting (the plan's concurrentSolvers; -1 = no limit); default JOBS_PER_USER. */
    maxActive?: number;
    /** Stop the job this long after it started running (not counting the queue): TimeLimitError. */
    timeLimitMs?: number;
    /**
     * The client going away (`signal`) does not cancel at once: the job keeps running for
     * SOLVE_DETACH_GRACE_MS so a reopened page can attach again; cancelled when nobody did.
     */
    detachable?: boolean;
    onStart?: (job: JobInfo) => void;
    onQueued?: (position: number) => void;
  },
  fn: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  prune();
  const active = [...jobs.values()].filter((j) => j.owner === opts.owner && (j.state === "queued" || j.state === "running")).length;
  const limit = opts.maxActive === undefined ? perUser() : opts.maxActive < 0 ? Infinity : Math.max(1, opts.maxActive);
  if (active >= limit) throw new TooManyJobsError(limit);
  const detachable = !!opts.detachable && detachGraceMs() > 0;
  const job: Job = {
    id: randomUUID(),
    owner: opts.owner,
    kind: opts.kind,
    sessionId: opts.sessionId,
    state: "queued",
    createdAt: Date.now(),
    controller: new AbortController(),
    onQueued: opts.onQueued,
    events: [],
    listeners: new Set(),
    watchers: 1,
    detachable,
  };
  jobs.set(job.id, job);
  const outer = opts.signal;
  const onOuterAbort = () => (detachable ? release(job) : job.controller.abort());
  if (outer) {
    if (outer.aborted) onOuterAbort();
    else outer.addEventListener("abort", onOuterAbort, { once: true });
  }
  opts.onStart?.(info(job));
  try {
    // Wait for a slot (or a cancel while waiting).
    await new Promise<void>((resolve, reject) => {
      if (job.controller.signal.aborted) return reject(new CancelledError());
      job.start = resolve;
      job.controller.signal.addEventListener(
        "abort",
        () => {
          const i = queue.indexOf(job);
          if (i >= 0) {
            queue.splice(i, 1);
            tellPositions();
            reject(new CancelledError());
          }
        },
        { once: true },
      );
      queue.push(job);
      next();
    });
  } catch (e) {
    job.state = "cancelled";
    job.endedAt = Date.now();
    outer?.removeEventListener("abort", onOuterAbort);
    throw e;
  }
  job.state = "running";
  job.startedAt = Date.now();
  let timedOut = false;
  const timer =
    opts.timeLimitMs && opts.timeLimitMs > 0
      ? setTimeout(() => {
          timedOut = true;
          job.controller.abort();
        }, opts.timeLimitMs)
      : undefined;
  try {
    const out = await storage.run({ signal: job.controller.signal, jobId: job.id }, () => fn(job.controller.signal));
    job.state = job.controller.signal.aborted ? "cancelled" : "done";
    return out;
  } catch (e) {
    job.state = job.controller.signal.aborted ? "cancelled" : "failed";
    if (timedOut) throw new TimeLimitError(opts.timeLimitMs!);
    if (job.controller.signal.aborted && !(e instanceof CancelledError)) throw new CancelledError();
    throw e;
  } finally {
    if (timer) clearTimeout(timer);
    if (job.graceTimer) clearTimeout(job.graceTimer);
    job.endedAt = Date.now();
    outer?.removeEventListener("abort", onOuterAbort);
    running--;
    next();
  }
}

/** How long a detachable job keeps running with no page watching it (SOLVE_DETACH_GRACE_MS; 0 = cancel at once). */
export function detachGraceMs(): number {
  const raw = process.env.SOLVE_DETACH_GRACE_MS;
  const v = raw === undefined || raw.trim() === "" ? 120_000 : Number(raw);
  return Number.isFinite(v) && v > 0 ? v : 0;
}

/** One watcher fewer; with none left, a running job is cancelled after the grace period. */
function release(job: Job): void {
  job.watchers = Math.max(0, job.watchers - 1);
  if (job.watchers > 0 || job.endedAt || job.graceTimer) return;
  job.graceTimer = setTimeout(() => {
    job.graceTimer = undefined;
    if (job.watchers === 0 && !job.endedAt) job.controller.abort();
  }, detachGraceMs());
  job.graceTimer.unref?.();
}

/** Record a frame of the job's stream and pass it to the pages following it. */
export function publishJobEvent(id: string, event: JobEvent): void {
  const j = jobs.get(id);
  if (!j || j.closed) return;
  j.events.push(event);
  // Keep the first frame (the job id) and the latest ones; progress in between is only history.
  if (j.events.length > MAX_EVENTS) j.events.splice(1, j.events.length - MAX_EVENTS);
  for (const l of j.listeners) l(event);
}

/** The job's stream is over: followers are told (null) and dropped. */
export function closeJobEvents(id: string): void {
  const j = jobs.get(id);
  if (!j || j.closed) return;
  j.closed = true;
  for (const l of j.listeners) l(null);
  j.listeners.clear();
}

/**
 * Follow one of `owner`'s jobs from another connection (a reloaded page): the frames so far, then
 * `listener` for each new one and null at the end. While attached, the job is not cancelled for
 * having no watcher. Undefined when there is no such job (someone else's, or forgotten).
 */
export function attachJob(id: string, owner: string, listener: (e: JobEvent | null) => void): { events: JobEvent[]; closed: boolean; detach: () => void } | undefined {
  const j = jobs.get(id);
  if (!j || j.owner !== owner) return undefined;
  const events = [...j.events];
  if (j.closed) return { events, closed: true, detach: () => undefined };
  j.listeners.add(listener);
  j.watchers++;
  if (j.graceTimer) {
    clearTimeout(j.graceTimer);
    j.graceTimer = undefined;
  }
  let done = false;
  return {
    events,
    closed: false,
    detach: () => {
      if (done) return;
      done = true;
      j.listeners.delete(listener);
      if (j.detachable) release(j);
      else j.watchers = Math.max(0, j.watchers - 1);
    },
  };
}

/** Cancel a job of `owner`; false when there is no such job (or it is someone else's) or it already ended. */
export function cancelJob(id: string, owner: string): boolean {
  const j = jobs.get(id);
  if (!j || j.owner !== owner || (j.state !== "queued" && j.state !== "running")) return false;
  j.controller.abort();
  return true;
}

/** The owner's jobs, newest first. */
export function listJobs(owner: string): JobInfo[] {
  prune();
  return [...jobs.values()].filter((j) => j.owner === owner).map(info).sort((a, b) => b.createdAt - a.createdAt);
}

export function _resetJobsForTests(): void {
  for (const j of jobs.values()) j.controller.abort();
  jobs.clear();
  queue.length = 0;
  running = 0;
}
