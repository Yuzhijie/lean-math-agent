/**
 * How much memory a Lean worker really holds.
 *
 * A worker's resident size says little: about 4 GB of it is Mathlib's
 * compiled files mapped into the process, which the system shares and takes
 * back whenever it wants. What costs is the worker's own (private) memory:
 * about 110 MB after the import, several GB during a long kernel check — and
 * Lean does not hand it back afterwards, so a worker that proved one heavy
 * statement keeps those GB through every later one until it is replaced.
 *
 * Measured over the worker's process group (the worker is usually started
 * through `lake env`, so the Lean process is a child of the one Node holds):
 * Linux reads RssAnon from /proc, macOS asks `top` for the memory footprint.
 * Anything else, or any failure: undefined, and the pool falls back to how
 * long the worker's commands ran.
 */
import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";

const run = (cmd: string, args: string[], timeoutMs = 5000): Promise<string | undefined> =>
  new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => resolve(err ? undefined : String(stdout)));
  });

/** The pids whose process group is `pgid`, from `ps -axo pid=,pgid=`. */
export function groupPids(psOutput: string, pgid: number): number[] {
  const out: number[] = [];
  for (const line of psOutput.split("\n")) {
    const m = /^\s*(\d+)\s+(\d+)\s*$/.exec(line);
    if (m && Number(m[2]) === pgid) out.push(Number(m[1]));
  }
  return out;
}

/** RssAnon of a /proc/<pid>/status text, in MB. */
export function procAnonMb(status: string): number | undefined {
  const m = /^RssAnon:\s+(\d+)\s+kB/m.exec(status);
  return m ? Number(m[1]) / 1024 : undefined;
}

/** The MEM column of `top -l 1 -stats pid,mem` (macOS: "1234  4321M+"), summed, in MB. */
export function topFootprintMb(output: string): number | undefined {
  const unit: Record<string, number> = { B: 1 / (1024 * 1024), K: 1 / 1024, M: 1, G: 1024, T: 1024 * 1024 };
  let total = 0;
  let rows = 0;
  let table = false;
  for (const line of output.split("\n")) {
    if (/^\s*PID\s+MEM\b/i.test(line)) {
      table = true;
      continue;
    }
    if (!table) continue;
    const m = /^\s*\d+\*?\s+(\d+(?:\.\d+)?)([BKMGT])[+-]?\s*$/.exec(line);
    if (!m) continue;
    total += Number(m[1]) * unit[m[2]];
    rows++;
  }
  return rows ? total : undefined;
}

/** Private memory of the process group led by `pgid`, in MB; undefined when it cannot be measured here. */
export async function groupPrivateMb(pgid: number): Promise<number | undefined> {
  try {
    if (process.platform !== "linux" && process.platform !== "darwin") return undefined;
    const ps = await run("ps", ["-axo", "pid=,pgid="]);
    if (!ps) return undefined;
    const pids = groupPids(ps, pgid);
    if (!pids.length) return undefined;
    if (process.platform === "linux") {
      let total = 0;
      let seen = 0;
      for (const pid of pids) {
        const mb = procAnonMb(await fs.readFile(`/proc/${pid}/status`, "utf8").catch(() => ""));
        if (mb === undefined) continue;
        total += mb;
        seen++;
      }
      return seen ? total : undefined;
    }
    const top = await run("top", ["-l", "1", "-stats", "pid,mem", ...pids.flatMap((p) => ["-pid", String(p)])], 15_000);
    return top ? topFootprintMb(top) : undefined;
  } catch {
    return undefined;
  }
}
