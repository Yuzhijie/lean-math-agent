/**
 * Lean REPL client — a small pool of `leanprover-community/repl` processes.
 *
 * Protocol (see https://github.com/leanprover-community/repl):
 *   → stdin : one JSON object on a single line, followed by a blank line
 *   ← stdout: the JSON response (pretty-printed over several lines),
 *             followed by a blank line
 *
 * Why the REPL instead of the previous hand-written `lean-server`:
 *   - `{"cmd": "import Mathlib"}` is run ONCE per worker; every later
 *     command reuses that environment via `"env": <id>`. The old server
 *     re-imported all of Mathlib on every request (seconds + GBs each time).
 *   - Responses include `sorries` with the goal at every `sorry`, so a
 *     prefix + `sorry` verification hands back the exact remaining goal.
 *   - It is the same backend Kimina Lean Server, LeanDojo-style pipelines
 *     and most prover papers use, and it is versioned with Lean.
 *
 * The worker runs as `lake env <repl-binary>` inside the sandbox project so
 * LEAN_PATH contains Mathlib/Batteries/Aesop. Build it once with
 * `cd lean-sandbox && lake build repl`.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { CancelledError, currentSignal } from "../jobs";
import { promises as fs } from "node:fs";
import path from "node:path";
import { groupPrivateMb } from "./worker-memory";

// ── Wire types ────────────────────────────────────────────────────────

export interface ReplPos {
  line: number;
  column: number;
}

export interface ReplMessage {
  severity: "error" | "warning" | "info";
  pos: ReplPos;
  endPos?: ReplPos;
  data: string;
}

export interface ReplSorry {
  pos?: ReplPos;
  endPos?: ReplPos;
  goal: string;
  proofState?: number;
}

export interface ReplCommandResponse {
  env: number;
  messages: ReplMessage[];
  sorries: ReplSorry[];
}

/**
 * Response to `{"tactic": …, "proofState": n}` (tactic mode). A tactic that
 * fails to elaborate is reported as `ok: false` with Lean's message — that
 * is a verdict about the tactic, not a worker failure.
 */
export type ReplTacticResponse =
  | {
      ok: true;
      /** New proof state id (worker-local). */
      proofState: number;
      /** Remaining goals, pretty-printed; empty when the branch is closed. */
      goals: string[];
      /** "Completed" | "Incomplete: open goals remain" | "Incomplete: contains sorry" … */
      proofStatus: string;
      /** True when no goals remain and nothing was admitted with `sorry`. */
      solved: boolean;
      messages: ReplMessage[];
    }
  | { ok: false; error: string; messages: ReplMessage[] };

export type ReplFailureKind = "unavailable" | "timeout" | "crashed" | "protocol" | "lean";

export class ReplError extends Error {
  constructor(
    readonly kind: ReplFailureKind,
    message: string,
  ) {
    super(message);
    this.name = "ReplError";
  }
}

// ── Configuration ─────────────────────────────────────────────────────

export interface ReplConfig {
  /** Sandbox (Lake project) directory; `lake env` runs here. */
  cwd: string;
  /** Path to the REPL executable. */
  binPath: string;
  /** Executable used to launch: `lake env <bin>` by default. */
  launcher?: { command: string; args: string[] };
  /** Max workers (processes). */
  workers: number;
  /** Recycle a worker after this many commands (bounds env accumulation). */
  maxUsesPerWorker: number;
  /** Timeout for the header import (`import Mathlib` can take a minute). */
  headerTimeoutMs: number;
  /** Timeout for an ordinary command. */
  commandTimeoutMs: number;
  /** Kill idle workers after this long. */
  idleTimeoutMs: number;
  /**
   * Replace a worker whose own memory has grown past this many MB (LEAN_REPL_MAX_MB, default 2500 — above the 2.3 GB of a worker that has built the library-search index; 0 = never).
   * Lean keeps what a long kernel check allocated, so one heavy proof would otherwise weigh on every later one.
   */
  maxPrivateMb?: number;
  /** When the memory cannot be measured: replace a worker one of whose commands ran this long (LEAN_REPL_HEAVY_MS, default 30000). */
  heavyCommandMs?: number;
  /** The measurement (tests replace it): private MB of the worker's process group. */
  memoryProbe?: (pgid: number) => Promise<number | undefined>;
}

function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function defaultReplBinPath(sandboxRoot: string): string {
  return (
    process.env.LEAN_REPL_BIN ??
    path.join(sandboxRoot, ".lake", "packages", "repl", ".lake", "build", "bin", "repl")
  );
}

/**
 * `LEAN_REPL_COMMAND` overrides how a worker is launched (space-separated,
 * e.g. `"/opt/repl/bin/repl"` inside a container whose LEAN_PATH is already
 * set, or `"node tests/fixtures/fake-repl.mjs"` in tests). Default:
 * `lake env <binPath>` run in the sandbox directory.
 */
export function replLauncherFromEnv(): { command: string; args: string[] } | undefined {
  const raw = process.env.LEAN_REPL_COMMAND?.trim();
  if (!raw) return undefined;
  const [command, ...args] = raw.split(/\s+/);
  return { command, args };
}

export function loadReplConfig(sandboxRoot: string): ReplConfig {
  const launcher = replLauncherFromEnv();
  return {
    cwd: sandboxRoot,
    binPath: launcher ? launcher.args[launcher.args.length - 1] ?? launcher.command : defaultReplBinPath(sandboxRoot),
    launcher,
    workers: Math.min(8, envInt("LEAN_REPL_WORKERS", 1)),
    maxUsesPerWorker: envInt("LEAN_REPL_MAX_USES", 100),
    headerTimeoutMs: envInt("LEAN_SERVER_STARTUP_MS", 180_000),
    commandTimeoutMs: envInt("LEAN_BUILD_TIMEOUT_MS", 120_000),
    idleTimeoutMs: envInt("LEAN_SERVER_IDLE_TIMEOUT_MS", 300_000),
    maxPrivateMb: process.env.LEAN_REPL_MAX_MB?.trim() === "0" ? 0 : envInt("LEAN_REPL_MAX_MB", 2500),
    heavyCommandMs: envInt("LEAN_REPL_HEAVY_MS", 30_000),
  };
}

// ── Worker ────────────────────────────────────────────────────────────

interface Pending {
  resolve: (r: unknown) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  /** `cmd` responses carry `env`; `tactic` responses carry `proofState`. */
  kind: "cmd" | "tactic";
}

export class ReplWorker {
  private proc: ChildProcess | null = null;
  private stdoutBuf = "";
  private frameLines: string[] = [];
  private stderrTail = "";
  private pending: Pending | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  private readonly headerEnvs = new Map<string, number>();
  /** Number of commands sent (for recycling). */
  uses = 0;
  dead = false;
  private exitInfo = "";
  /** The longest a command has run since the worker's memory was last looked at (the import aside). */
  longestMs = 0;
  /** The worker runs in a process group of its own (so that all of it can be stopped and measured). */
  private grouped = false;

  constructor(
    private readonly config: ReplConfig,
    private readonly id: number,
  ) {}

  get isRunning(): boolean {
    return this.proc !== null && !this.dead;
  }

  async start(): Promise<void> {
    try {
      await fs.access(this.config.binPath);
    } catch {
      throw new ReplError(
        "unavailable",
        `Lean REPL binary not found at ${this.config.binPath}. Run \`cd lean-sandbox && lake build repl\` (LEAN_REPL_BIN overrides the path).`,
      );
    }
    const launcher = this.config.launcher ?? { command: "lake", args: ["env", this.config.binPath] };
    const child = spawn(launcher.command, launcher.args, {
      cwd: this.config.cwd,
      env: process.env,
      stdio: ["pipe", "pipe", "pipe"],
      // A group of its own: the worker is usually `lake env <repl>`, and killing `lake` alone leaves the Lean
      // process running — after a timeout it went on computing with its GB of memory until its command ended.
      detached: process.platform !== "win32",
    });
    this.proc = child;
    this.grouped = process.platform !== "win32";

    await new Promise<void>((resolve, reject) => {
      child.once("spawn", () => resolve());
      child.once("error", (err) => {
        this.dead = true;
        reject(new ReplError("unavailable", `Failed to start Lean REPL (${launcher.command}): ${err.message}`));
      });
    });

    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => this.onStdout(chunk));
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      this.stderrTail = (this.stderrTail + chunk).slice(-4000);
    });
    child.on("exit", (code, signal) => {
      this.dead = true;
      this.exitInfo = `code=${code} signal=${signal}`;
      const p = this.pending;
      this.pending = null;
      if (p) {
        clearTimeout(p.timer);
        p.reject(
          new ReplError(
            "crashed",
            `Lean REPL worker #${this.id} exited (${this.exitInfo}) while a command was pending.\n${this.stderrTail}`,
          ),
        );
      }
    });
  }

  /** Feed stdout and deliver complete frames (JSON followed by a blank line). */
  private onStdout(chunk: string): void {
    this.stdoutBuf += chunk;
    let nl: number;
    while ((nl = this.stdoutBuf.indexOf("\n")) >= 0) {
      const line = this.stdoutBuf.slice(0, nl).replace(/\r$/, "");
      this.stdoutBuf = this.stdoutBuf.slice(nl + 1);
      if (line.trim() === "") {
        if (this.frameLines.length > 0) {
          const text = this.frameLines.join("\n");
          this.frameLines = [];
          this.deliver(text);
        }
        continue;
      }
      this.frameLines.push(line);
    }
  }

  private deliver(text: string): void {
    const p = this.pending;
    if (!p) return; // stray output (e.g. lake notices) — ignore
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      // Not JSON: a notice printed to stdout (lake/toolchain, or a tactic's
      // `IO.println`) may precede the real response inside the same frame —
      // parse from the first line that starts the JSON object. Otherwise
      // keep waiting unless it looks like a Lean panic.
      const at = text.search(/^\s*\{/m);
      let salvaged: unknown;
      if (at > 0) {
        try {
          salvaged = JSON.parse(text.slice(at));
        } catch {
          salvaged = undefined;
        }
      }
      if (salvaged === undefined) {
        if (/PANIC|error:|uncaught exception/i.test(text)) {
          this.pending = null;
          clearTimeout(p.timer);
          p.reject(new ReplError("protocol", `Lean REPL returned non-JSON output: ${text.slice(0, 500)}`));
        }
        return;
      }
      json = salvaged;
    }
    this.pending = null;
    clearTimeout(p.timer);
    const obj = json as Record<string, unknown>;
    const messages = Array.isArray(obj.messages) ? (obj.messages as ReplMessage[]) : [];
    if (p.kind === "tactic") {
      if (typeof obj.message === "string" && obj.proofState === undefined) {
        // In tactic mode `{"message": "Lean error: …"}` is how a failing
        // tactic is reported. "Unknown proof state." means the id is stale
        // (worker recycled) — the caller replays from the root.
        if (/unknown proof state/i.test(obj.message)) {
          p.reject(new ReplError("protocol", `Lean REPL: ${obj.message}`));
          return;
        }
        const error = obj.message.replace(/^Lean error:\s*/, "");
        p.resolve({ ok: false, error, messages } satisfies ReplTacticResponse);
        return;
      }
      const goals = Array.isArray(obj.goals) ? (obj.goals as string[]) : [];
      const proofStatus = typeof obj.proofStatus === "string" ? obj.proofStatus : goals.length ? "Incomplete: open goals remain" : "Completed";
      p.resolve({
        ok: true,
        proofState: typeof obj.proofState === "number" ? obj.proofState : -1,
        goals,
        proofStatus,
        solved: goals.length === 0 && /^Completed/i.test(proofStatus) && !/sorry/i.test(proofStatus),
        messages,
      } satisfies ReplTacticResponse);
      return;
    }
    if (typeof obj.message === "string" && obj.env === undefined) {
      // `{"message": ...}` is the REPL's own error (unparsable command,
      // unknown environment, ...) — an infrastructure problem, never a
      // verdict about the Lean source. Retire this worker.
      this.kill();
      p.reject(new ReplError("protocol", `Lean REPL error: ${obj.message}`));
      return;
    }
    p.resolve({
      env: typeof obj.env === "number" ? obj.env : -1,
      messages,
      sorries: Array.isArray(obj.sorries) ? (obj.sorries as ReplSorry[]) : [],
    } satisfies ReplCommandResponse);
  }

  /** Send one JSON command; commands on a worker are strictly serialised. */
  command(cmd: Record<string, unknown>, timeoutMs: number): Promise<ReplCommandResponse> {
    return this.enqueue(cmd, timeoutMs, "cmd") as Promise<ReplCommandResponse>;
  }

  /**
   * Tactic mode: run `tactic` on proof state `proofState` (an id from a
   * `cmd` response's `sorries`, or from an earlier tactic response) and get
   * the resulting state. Elaboration failures come back as `ok: false`.
   */
  tactic(tactic: string, proofState: number, timeoutMs: number): Promise<ReplTacticResponse> {
    return this.enqueue({ tactic, proofState }, timeoutMs, "tactic") as Promise<ReplTacticResponse>;
  }

  private enqueue(cmd: Record<string, unknown>, timeoutMs: number, kind: Pending["kind"]): Promise<unknown> {
    const run = () => this.sendNow(cmd, timeoutMs, kind);
    const next = this.chain.then(run, run);
    this.chain = next.catch(() => undefined);
    return next;
  }

  private sendNow(cmd: Record<string, unknown>, timeoutMs: number, kind: Pending["kind"]): Promise<unknown> {
    return new Promise<unknown>((resolve, reject) => {
      if (!this.proc || this.dead || !this.proc.stdin?.writable) {
        reject(new ReplError("crashed", `Lean REPL worker #${this.id} is not running (${this.exitInfo})`));
        return;
      }
      const timer = setTimeout(() => {
        this.pending = null;
        this.kill();
        reject(
          new ReplError(
            "timeout",
            `Lean REPL command timed out after ${timeoutMs}ms; worker #${this.id} was killed`,
          ),
        );
      }, timeoutMs);
      const started = Date.now();
      const header = this.uses === 0;
      const timed = <T,>(f: (v: T) => void) => (v: T) => {
        if (!header) this.longestMs = Math.max(this.longestMs, Date.now() - started);
        f(v);
      };
      this.pending = { resolve: timed(resolve), reject: timed(reject), timer, kind };
      this.uses += 1;
      const line = JSON.stringify(cmd) + "\n\n";
      this.proc.stdin.write(line, (err) => {
        if (err && this.pending) {
          clearTimeout(timer);
          this.pending = null;
          reject(new ReplError("crashed", `Failed to write to Lean REPL stdin: ${err.message}`));
        }
      });
    });
  }

  /**
   * Environment id for a set of imports, importing them on first use.
   * The key is the import list joined with newlines.
   */
  async headerEnv(imports: string[]): Promise<number> {
    const key = imports.join("\n");
    const cached = this.headerEnvs.get(key);
    if (cached !== undefined) return cached;
    const cmd = imports.length > 0 ? imports.map((m) => `import ${m}`).join("\n") : "-- base environment";
    const resp = await this.command({ cmd }, this.config.headerTimeoutMs);
    const errors = resp.messages.filter((m) => m.severity === "error");
    if (errors.length > 0) {
      // Missing/unbuilt Mathlib etc. — infrastructure, not the caller's source.
      throw new ReplError(
        "unavailable",
        `Importing [${imports.join(", ")}] failed: ${errors.map((e) => e.data).join("; ").slice(0, 500)}`,
      );
    }
    this.headerEnvs.set(key, resp.env);
    return resp.env;
  }

  kill(): void {
    if (this.proc && !this.dead) {
      this.dead = true;
      try {
        this.proc.stdin?.end();
      } catch {
        /* ignore */
      }
      const pid = this.proc.pid;
      try {
        if (this.grouped && pid) process.kill(-pid, "SIGKILL");
        else this.proc.kill("SIGKILL");
      } catch {
        this.proc.kill("SIGKILL");
      }
    }
  }

  /** The import lists this worker has loaded (a replacement loads the same before it is handed out). */
  get importLists(): string[][] {
    return [...this.headerEnvs.keys()].map((k) => (k ? k.split("\n") : []));
  }

  /** The id of the worker's process group, when it has one. */
  get groupId(): number | undefined {
    return this.grouped && !this.dead ? this.proc?.pid : undefined;
  }
}

// ── Pool ──────────────────────────────────────────────────────────────

/** A worker none of whose commands ran this long cannot have grown much: not measured. */
const MEMORY_CHECK_AFTER_MS = 3000;

export class ReplPool {
  private workers: ReplWorker[] = [];
  private busy = new Set<ReplWorker>();
  private waiters: Array<() => void> = [];
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private nextId = 1;

  constructor(readonly config: ReplConfig) {}

  /** Run `fn` with an exclusive worker; recycles crashed/overused workers. */
  async withWorker<T>(fn: (worker: ReplWorker) => Promise<T>): Promise<T> {
    const worker = await this.acquire();
    try {
      return await fn(worker);
    } finally {
      this.release(worker);
    }
  }

  /**
   * Hold a worker across several commands (proof states are worker-local,
   * so a tactic-mode session must stay on one process). Always `release()`.
   */
  async lease(): Promise<{ worker: ReplWorker; release: () => void }> {
    const worker = await this.acquire();
    let released = false;
    return {
      worker,
      release: () => {
        if (released) return;
        released = true;
        this.release(worker);
      },
    };
  }

  private async acquire(): Promise<ReplWorker> {
    this.clearIdleTimer();
    for (;;) {
      // Drop dead / exhausted workers.
      this.workers = this.workers.filter((w) => {
        if (w.dead) return false;
        if (!this.busy.has(w) && w.uses >= this.config.maxUsesPerWorker) {
          w.kill();
          return false;
        }
        return true;
      });
      const free = this.workers.find((w) => !this.busy.has(w));
      if (free) {
        this.busy.add(free);
        return free;
      }
      if (this.workers.length < this.config.workers) {
        const w = new ReplWorker(this.config, this.nextId++);
        this.workers.push(w);
        this.busy.add(w);
        try {
          await w.start();
        } catch (e) {
          this.busy.delete(w);
          this.workers = this.workers.filter((x) => x !== w);
          throw e;
        }
        return w;
      }
      await this.waitForWorker();
    }
  }

  /**
   * Wait until a worker is released. Bounded (LEAN_REPL_LEASE_TIMEOUT_MS, default 10 min) and
   * cancellable: a caller that already holds the only worker and asks for another one (a proof
   * session that verifies through verifyLeanSource) would otherwise wait forever, and the solve
   * with it — sketch-and-fill once did exactly that with LEAN_REPL_WORKERS=1.
   */
  private waitForWorker(): Promise<void> {
    const signal = currentSignal();
    if (signal?.aborted) return Promise.reject(new CancelledError());
    const ms = envInt("LEAN_REPL_LEASE_TIMEOUT_MS", 600_000);
    return new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        const i = this.waiters.indexOf(wake);
        if (i >= 0) this.waiters.splice(i, 1);
      };
      const wake = () => {
        cleanup();
        resolve();
      };
      const onAbort = () => {
        cleanup();
        reject(new CancelledError());
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(
          new ReplError(
            "timeout",
            `no Lean worker became free within ${Math.round(ms / 1000)}s (all ${this.config.workers} busy; LEAN_REPL_WORKERS raises the number)`,
          ),
        );
      }, ms);
      signal?.addEventListener("abort", onAbort, { once: true });
      this.waiters.push(wake);
    });
  }

  private release(worker: ReplWorker): void {
    // A worker that ran something long may now hold GB it will never give back: looked at before it is handed on.
    if (!worker.dead && worker.longestMs >= MEMORY_CHECK_AFTER_MS && (this.config.maxPrivateMb ?? 0) > 0) {
      void this.checkMemory(worker).finally(() => this.free(worker));
      return;
    }
    this.free(worker);
  }

  /** Replace the worker when its own memory has grown past the limit. */
  private async checkMemory(worker: ReplWorker): Promise<void> {
    const limit = this.config.maxPrivateMb ?? 0;
    const longest = worker.longestMs;
    worker.longestMs = 0;
    const pgid = worker.groupId;
    const mb = pgid === undefined ? undefined : await (this.config.memoryProbe ?? groupPrivateMb)(pgid).catch(() => undefined);
    const heavy = mb === undefined ? longest >= (this.config.heavyCommandMs ?? 30_000) : mb > limit;
    if (!heavy || worker.dead) return;
    if (process.env.NODE_ENV !== "test") {
      console.info(mb === undefined ? `[lean] worker replaced after a command of ${Math.round(longest / 1000)} s (its memory could not be measured)` : `[lean] worker replaced: ${Math.round(mb)} MB of its own memory (limit ${limit} MB, LEAN_REPL_MAX_MB)`);
    }
    const imports = worker.importLists;
    worker.kill();
    this.workers = this.workers.filter((w) => w !== worker);
    // Its replacement imports now, while nobody may be waiting, rather than at the next request.
    const fresh = new ReplWorker(this.config, this.nextId++);
    this.workers.push(fresh);
    this.busy.add(fresh);
    void (async () => {
      try {
        await fresh.start();
        for (const list of imports) await fresh.headerEnv(list);
      } catch {
        fresh.kill();
      }
      // (the pool was shut down meanwhile: nobody will use it)
      if (!this.workers.includes(fresh)) fresh.kill();
      this.free(fresh);
    })();
  }

  private free(worker: ReplWorker): void {
    this.busy.delete(worker);
    if (worker.dead) this.workers = this.workers.filter((w) => w !== worker);
    const next = this.waiters.shift();
    if (next) next();
    else if (this.busy.size === 0) this.resetIdleTimer();
  }

  private resetIdleTimer(): void {
    this.clearIdleTimer();
    if (this.config.idleTimeoutMs <= 0) return;
    this.idleTimer = setTimeout(() => this.shutdown(), this.config.idleTimeoutMs);
    // Do not keep the Node process alive just for this timer.
    this.idleTimer.unref?.();
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  get size(): number {
    return this.workers.length;
  }

  shutdown(): void {
    this.clearIdleTimer();
    for (const w of this.workers) w.kill();
    this.workers = [];
    this.busy.clear();
    for (const wake of this.waiters.splice(0)) wake();
  }
}

// ── Singleton ─────────────────────────────────────────────────────────

let _pool: ReplPool | null = null;
let _exitHook = false;

export function getReplPool(sandboxRoot: string): ReplPool {
  if (!_pool) {
    _pool = new ReplPool(loadReplConfig(sandboxRoot));
    // The workers have process groups of their own: they do not get the terminal's Ctrl-C with Node.
    if (!_exitHook) {
      _exitHook = true;
      process.once("exit", () => _pool?.shutdown());
    }
  }
  return _pool;
}

export function shutdownReplPool(): void {
  if (_pool) {
    _pool.shutdown();
    _pool = null;
  }
}
