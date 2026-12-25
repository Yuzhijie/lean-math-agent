import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseStatement } from "@/lib/lean/prove";
import { CancelledError, currentSignal, evalMode, lt, setProverHost, throwIfCancelled } from "@/lib/lean/host";
import { CancelledError as JobsCancelled, currentSignal as jobSignal, runJob } from "@/lib/jobs";
import { withOutputLocale } from "@/lib/llm/output-locale";
import { withEvalMode } from "@/lib/eval-mode";

/**
 * The prover (lib/lean) is kept apart from the app so that it can become a project of its own
 * (the owner, 2026-12-25): it imports nothing outside its folder, and the app reaches it only
 * through its public files. A failure here is a boundary crossed — move the code or pass the
 * thing in through lib/lean/host.ts; do not add to the lists below without the owner's word.
 */
const ROOT = path.resolve(__dirname, "..");
const PROVER = "lib/lean";
/** What the app may import. */
const PUBLIC = ["index.ts", "host.ts", "types.ts", "nat-expr.ts", "bm25.ts"].map((f) => `${PROVER}/${f}`);

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(path.join(ROOT, dir))) {
    if (name === "node_modules" || name === "generated" || name.startsWith(".")) continue;
    const rel = `${dir}/${name}`;
    if (statSync(path.join(ROOT, rel)).isDirectory()) walk(rel, out);
    else if (/\.tsx?$/.test(name)) out.push(rel);
  }
  return out;
}

/** The module specifiers a file imports, re-exports or loads. */
function specifiers(file: string): string[] {
  const src = readFileSync(path.join(ROOT, file), "utf8");
  return [...src.matchAll(/(?:^|\n)\s*(?:import|export)\s[^;]*?from\s+"([^"]+)"|import\(\s*"([^"]+)"\s*\)|(?:^|\n)\s*import\s+"([^"]+)"/g)].map((m) => m[1] ?? m[2] ?? m[3]);
}

/** A specifier as a path from the repository root (undefined: a package or a Node built-in). */
function resolve(file: string, spec: string): string | undefined {
  const base = spec.startsWith("@/") ? spec.slice(2) : spec.startsWith(".") ? path.posix.normalize(path.posix.join(path.posix.dirname(file), spec)) : undefined;
  if (base === undefined) return undefined;
  for (const c of [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`]) if (existsSync(path.join(ROOT, c))) return c;
  return base;
}

describe("the prover's boundary", () => {
  it("nothing under lib/lean imports anything outside it but Node's own modules", () => {
    const crossed: string[] = [];
    for (const f of walk(PROVER)) {
      for (const spec of specifiers(f)) {
        const to = resolve(f, spec);
        if (to === undefined ? !spec.startsWith("node:") : !to.startsWith(`${PROVER}/`)) crossed.push(`${f} → ${spec}`);
      }
    }
    expect(crossed).toEqual([]);
  });

  it("the app imports the prover only through its public files", () => {
    const crossed: string[] = [];
    for (const dir of ["lib", "app", "components", "scripts"]) {
      if (!existsSync(path.join(ROOT, dir))) continue;
      for (const f of walk(dir)) {
        if (f.startsWith(`${PROVER}/`)) continue;
        for (const spec of specifiers(f)) {
          const to = resolve(f, spec);
          if (to?.startsWith(`${PROVER}/`) && !PUBLIC.includes(to)) crossed.push(`${f} → ${spec}`);
        }
      }
    }
    expect(crossed).toEqual([]);
  });

  it("the public files exist", () => {
    for (const f of PUBLIC) expect(existsSync(path.join(ROOT, f)), f).toBe(true);
  });
});

describe("what the prover asks its host", () => {
  it("the app's job, language and evaluation scopes reach the prover", async () => {
    expect(JobsCancelled).toBe(CancelledError);
    expect(currentSignal()).toBeUndefined();
    expect(() => throwIfCancelled()).not.toThrow();
    const signal = await runJob({ owner: "boundary-test", kind: "test" }, async () => currentSignal());
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(lt("中", "en")).toBe("中");
    expect(withOutputLocale("en-US", () => lt("中", "en"))).toBe("en");
    expect(evalMode()).toBe(false);
    expect(withEvalMode(() => evalMode())).toBe(true);
  });

  it("a cancelled signal stops the prover with its own error", () => {
    const c = new AbortController();
    setProverHost({ signal: () => c.signal });
    try {
      expect(() => throwIfCancelled()).not.toThrow();
      c.abort();
      expect(() => throwIfCancelled()).toThrow(CancelledError);
    } finally {
      // lib/jobs.ts registered its own; put it back
      setProverHost({ signal: jobSignal });
    }
  });
});

describe("a statement for the prover", () => {
  it("reads a theorem with its `sorry`, a lemma, an example and a bare type", () => {
    expect(parseStatement("theorem t (n : ℕ) : n + 0 = n := by sorry")).toEqual({ name: "t", type: "(n : ℕ) : n + 0 = n" });
    expect(parseStatement("lemma foo : 2 + 2 = 4 := sorry")).toEqual({ name: "foo", type: ": 2 + 2 = 4" });
    expect(parseStatement("theorem t\n    (a b : ℝ)\n    (h : a < b) : -- the claim\n    a ≤ b := by\n  sorry")).toEqual({ name: "t", type: "(a b : ℝ) (h : a < b) : a ≤ b" });
    expect(parseStatement("example : 1 < 2 := by sorry")).toEqual({ name: "statement", type: ": 1 < 2" });
    expect(parseStatement(": ∀ n : ℕ, 0 ≤ n")).toEqual({ name: "statement", type: ": ∀ n : ℕ, 0 ≤ n" });
    expect(parseStatement("∀ n : ℕ, 0 ≤ n")).toEqual({ name: "statement", type: ": ∀ n : ℕ, 0 ≤ n" });
    expect(parseStatement("(n : ℕ) : 0 ≤ n")).toEqual({ name: "statement", type: "(n : ℕ) : 0 ≤ n" });
    expect(parseStatement("   ")).toBeUndefined();
    expect(parseStatement("theorem t")).toBeUndefined();
  });
});
