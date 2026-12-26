/**
 * The prover from the command line — a Lean statement in, a checked proof or what was tried out:
 *
 *   npx tsx lib/lean/cli.ts "theorem t (n : ℕ) : n + 0 = n := by sorry"
 *   npx tsx lib/lean/cli.ts --file statements.txt        one statement per line (# and -- lines are comments)
 *   echo ": 2 + 2 = 4" | npx tsx lib/lean/cli.ts -
 *
 * A problem in words (needs a formalizer, see below; the formalizer calls a model — a paid call):
 *
 *   npx tsx lib/lean/cli.ts --problem "证明：对任意自然数 n，n + 0 = n。"
 *   npx tsx lib/lean/cli.ts --problem "Find the last number …" --answer 6874655287
 *
 *   --answer text       the problem's answer, for a problem that asks for one (nothing solves it here)
 *   --statement-only    print the Lean statement and stop
 *   --force             prove the statement even when the formalizer's checks did not all pass
 *   --formalizer path   the module that plugs a formalizer in (default: $PROVER_FORMALIZER, else
 *                       lib/lean-formalizer.ts of the working directory — the app's)
 *
 *   --budget-sec n   time for one statement (default: the stage table's)
 *   --json           one JSON object per statement instead of text
 *   --en             messages in English
 *
 * Needs the Lean sandbox the app uses (LEAN_SANDBOX_PATH / LEAN_REPL_COMMAND; .env.local and .env
 * of the working directory are read). Proving calls no model. Exit code: 0 every statement proved
 * (with --statement-only: a statement was written and its checks passed), 1 some not, 2 Lean is not
 * available, the input is unusable or there is no formalizer.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { formalizer, setProverHost } from "./host";
import { parseStatement, prove, proveProblem, type ProveResult } from "./prove";
import { shutdownReplPool } from "./repl";
import { checkLeanAvailable } from "./sandbox";

const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(`--${name}`);
const value = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};

const VALUE_FLAGS = ["--budget-sec", "--file", "--problem", "--answer", "--formalizer"];

/** Load the module that plugs a formalizer in (it registers itself with setProverHost). */
async function plugFormalizer(): Promise<string | undefined> {
  if (formalizer()) return undefined;
  const named = value("formalizer") ?? process.env.PROVER_FORMALIZER;
  const file = path.resolve(named ?? "lib/lean-formalizer.ts");
  if (!existsSync(file)) return named ? `no such file: ${file}` : "no formalizer: pass --formalizer PATH or set PROVER_FORMALIZER";
  try {
    // a path found at run time: the prover itself imports no formalizer
    const href = pathToFileURL(file).href;
    await import(href);
  } catch (e) {
    return `could not load ${file}: ${e instanceof Error ? e.message : String(e)}`;
  }
  return formalizer() ? undefined : `${file} did not plug a formalizer in (setProverHost({ formalize }))`;
}

function statements(): string[] {
  const file = value("file");
  const lines = (text: string) =>
    text
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#") && !l.startsWith("--"));
  if (file) return lines(readFileSync(file, "utf8"));
  if (argv.includes("-")) return lines(readFileSync(0, "utf8"));
  const skip = new Set<number>();
  argv.forEach((a, i) => {
    if (a.startsWith("--")) {
      skip.add(i);
      if (VALUE_FLAGS.includes(a)) skip.add(i + 1);
    }
  });
  return argv.filter((_, i) => !skip.has(i));
}

function text(r: ProveResult, en: boolean): string {
  const secs = `${(r.ms / 1000).toFixed(1)}s`;
  if (r.proved) return `${en ? "PROVED" : "已证"} ${r.name} (${r.strategy}, ${secs})\n${r.source?.trim()}\n`;
  const head = `${en ? "NOT PROVED" : "未证出"} ${r.name} (${secs})`;
  const cx = r.counterexample ? `\n  ${en ? "counterexample" : "反例"}: ${r.counterexample}` : "";
  return `${head}${cx}\n${r.tried.map((t) => `  - ${t}`).join("\n")}\n`;
}

async function main(): Promise<number> {
  for (const f of [".env.local", ".env"]) {
    if (existsSync(f)) {
      try {
        process.loadEnvFile(path.resolve(f));
      } catch {
        // an unreadable env file: the variables already set stand
      }
    }
  }
  const en = flag("en");
  setProverHost({ english: () => en });
  const sec = Number(value("budget-sec"));
  const budget = Number.isFinite(sec) && sec > 0 ? { budgetMs: sec * 1000 } : {};
  const problem = value("problem");
  if (problem !== undefined) return fromProblem(problem, en, budget);
  const items = statements();
  if (!items.length || flag("help")) {
    console.error('usage: npx tsx lib/lean/cli.ts "theorem NAME … : goal := by sorry" | --file FILE | - | --problem "…" [--answer "…"] [--statement-only] [--force]   [--budget-sec n] [--json] [--en]');
    return 2;
  }
  const bad = items.filter((s) => !parseStatement(s));
  if (bad.length) {
    console.error(`${en ? "not a Lean statement" : "不是 Lean 陈述"}: ${bad[0]}`);
    return 2;
  }
  const lean = await checkLeanAvailable();
  if (!lean.ok) {
    console.error(`${en ? "Lean is not available" : "Lean 不可用"}: ${lean.message}`);
    return 2;
  }
  let failed = 0;
  for (const s of items) {
    const r = await prove(s, budget);
    if (!r.proved) failed++;
    console.log(flag("json") ? JSON.stringify(r) : text(r, en));
  }
  return failed ? 1 : 0;
}

/** A problem in words: the statement, its checks, then the proof. */
async function fromProblem(problem: string, en: boolean, budget: { budgetMs?: number }): Promise<number> {
  if (!problem.trim()) {
    console.error(en ? "the problem is empty" : "题目是空的");
    return 2;
  }
  const missing = await plugFormalizer();
  if (missing) {
    console.error(`${en ? "No formalizer" : "没有形式化插件"}: ${missing}`);
    return 2;
  }
  const statementOnly = flag("statement-only");
  if (!statementOnly) {
    const lean = await checkLeanAvailable();
    if (!lean.ok) {
      console.error(`${en ? "Lean is not available" : "Lean 不可用"}: ${lean.message}`);
      return 2;
    }
  }
  const r = await proveProblem({ problem, answer: value("answer") }, { ...budget, statementOnly, force: flag("force") });
  if (flag("json")) {
    console.log(JSON.stringify(r));
  } else if (!r.formalized?.ok) {
    console.log(`${en ? "NO STATEMENT" : "没有写出陈述"}: ${r.formalized?.reason ?? ""}`);
  } else {
    const f = r.formalized;
    console.log(`${en ? "Lean statement" : "Lean 陈述"} (${f.accepted ? (en ? "passed the checks" : "已通过检查") : en ? "did NOT pass the checks" : "未通过检查"}):\n${r.statement}\n`);
    for (const c of f.checks.filter((x) => !x.pass || x.skipped)) console.log(`  ${c.label} ${c.skipped ? (en ? "skipped" : "未能运行") : en ? "failed" : "未通过"}: ${c.detail}`);
    if (r.result) console.log(text(r.result, en));
    else if (!statementOnly) console.log(en ? "Not proved: the statement did not pass its checks (--force proves it anyway)." : "没有去证：陈述未通过检查（--force 可以照样去证）。");
  }
  if (!r.formalized?.ok) return 1;
  if (statementOnly) return r.formalized.accepted ? 0 : 1;
  return r.result?.proved ? 0 : 1;
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : String(e));
    return 2;
  })
  .then(async (code) => {
    await shutdownReplPool();
    process.exit(code);
  });
