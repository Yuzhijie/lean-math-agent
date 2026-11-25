import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ReplPool, type ReplConfig } from "@/lib/lean/repl";
import { groupPids, groupPrivateMb, procAnonMb, topFootprintMb } from "@/lib/lean/worker-memory";

// A Lean worker keeps the memory a long kernel check allocated; the pool replaces it instead of carrying
// those GB through every later proof. And a worker that is stopped is stopped whole.

const FAKE = path.resolve(__dirname, "fixtures/fake-repl.mjs");

function config(overrides: Partial<ReplConfig> = {}): ReplConfig {
  return {
    cwd: process.cwd(),
    binPath: FAKE,
    launcher: { command: process.execPath, args: [FAKE] },
    workers: 1,
    maxUsesPerWorker: 100,
    headerTimeoutMs: 5_000,
    commandTimeoutMs: 2_000,
    idleTimeoutMs: 0,
    maxPrivateMb: 1500,
    heavyCommandMs: 30_000,
    ...overrides,
  };
}

let pools: ReplPool[] = [];
const makePool = (overrides?: Partial<ReplConfig>) => {
  const p = new ReplPool(config(overrides));
  pools.push(p);
  return p;
};
afterEach(() => {
  for (const p of pools) p.shutdown();
  pools = [];
});

/** One command on the pool's worker; `longMs` = how long the worker's longest command is said to have run. */
const once = (pool: ReplPool, name: string, longMs = 0) =>
  pool.withWorker(async (w) => {
    const r = await w.command({ cmd: `theorem ${name} : True := trivial` }, 2_000);
    if (longMs) w.longestMs = longMs;
    return r.env;
  });

describe("reading the measurements", () => {
  it("finds the processes of a group", () => {
    expect(groupPids("  101   101\n  102   101\n  200   200\n", 101)).toEqual([101, 102]);
  });

  it("reads a process's own memory from /proc (Linux)", () => {
    expect(procAnonMb("Name:\trepl\nVmRSS:\t 4300000 kB\nRssAnon:\t  112640 kB\nRssFile:\t 4187360 kB\n")).toBe(110);
    expect(procAnonMb("Name:\trepl\n")).toBeUndefined();
  });

  it("reads the memory footprint from top (macOS), over several processes and units", () => {
    const out = "Processes: 512 total\nPhysMem: 15G used\n\nPID    MEM\n4060   4321M+\n4056   2048K\n";
    expect(topFootprintMb(out)).toBeCloseTo(4323, 0);
    expect(topFootprintMb("PID  MEM\n77  1.5G\n")).toBe(1536);
    expect(topFootprintMb("something else")).toBeUndefined();
  });

  it.runIf(process.platform === "linux" || process.platform === "darwin")("measures a real process group", async () => {
    const pool = makePool();
    const mb = await pool.withWorker(async (w) => {
      await w.command({ cmd: "theorem t : True := trivial" }, 2_000);
      return groupPrivateMb(w.groupId!);
    });
    // a Node process: some tens of MB of its own
    if (mb !== undefined) {
      expect(mb).toBeGreaterThan(1);
      expect(mb).toBeLessThan(1500);
    }
  });
});

describe("a worker that has grown", () => {
  it("is replaced when its own memory is past the limit", async () => {
    const pool = makePool({ memoryProbe: async () => 4200 });
    expect(await once(pool, "a", 40_000)).toBe(0);
    // a new process: its environment counter starts again
    expect(await once(pool, "b")).toBe(0);
  });

  it("is kept when it is under the limit, however long its command ran", async () => {
    const pool = makePool({ memoryProbe: async () => 300 });
    expect(await once(pool, "a", 90_000)).toBe(0);
    expect(await once(pool, "b")).toBe(1);
  });

  it("is not measured after short commands", async () => {
    let probes = 0;
    const pool = makePool({ memoryProbe: async () => (probes++, 9999) });
    await once(pool, "a");
    expect(await once(pool, "b")).toBe(1);
    expect(probes).toBe(0);
  });

  it("is judged by how long its commands ran when the memory cannot be measured", async () => {
    const pool = makePool({ memoryProbe: async () => undefined });
    expect(await once(pool, "a", 5_000)).toBe(0);
    expect(await once(pool, "b", 45_000)).toBe(1);
    expect(await once(pool, "c")).toBe(0);
  });

  it("is never replaced with the limit at 0", async () => {
    let probes = 0;
    const pool = makePool({ maxPrivateMb: 0, memoryProbe: async () => (probes++, 9999) });
    await once(pool, "a", 90_000);
    expect(await once(pool, "b")).toBe(1);
    expect(probes).toBe(0);
  });

  it("is not handed on while it is being measured", async () => {
    let release!: (mb: number) => void;
    const pool = makePool({ memoryProbe: () => new Promise<number>((r) => (release = r)) });
    await once(pool, "a", 40_000);
    const next = once(pool, "b");
    await new Promise((r) => setTimeout(r, 50));
    release(4200);
    // the waiting caller gets the fresh worker, not the one being replaced
    expect(await next).toBe(0);
  });
});

describe.runIf(process.platform !== "win32")("stopping a worker", () => {
  it("stops the process behind the launcher too (a worker started through `lake env`)", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "repl-group-"));
    const pidFile = path.join(dir, "child.pid");
    // a launcher that, like `lake env`, starts the REPL as a child and waits for it
    const wrapper = path.join(dir, "launch.mjs");
    fs.writeFileSync(
      wrapper,
      `import { spawn } from "node:child_process"; import fs from "node:fs";
const c = spawn(process.execPath, [${JSON.stringify(FAKE)}], { stdio: "inherit" });
fs.writeFileSync(${JSON.stringify(pidFile)}, String(c.pid));
c.on("exit", (code) => process.exit(code ?? 0));`,
    );
    const pool = makePool({ launcher: { command: process.execPath, args: [wrapper] } });
    await once(pool, "a");
    const child = Number(fs.readFileSync(pidFile, "utf8"));
    const alive = () => {
      try {
        process.kill(child, 0);
        return true;
      } catch {
        return false;
      }
    };
    expect(alive()).toBe(true);
    pool.shutdown();
    for (let i = 0; i < 40 && alive(); i++) await new Promise((r) => setTimeout(r, 50));
    expect(alive()).toBe(false);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
