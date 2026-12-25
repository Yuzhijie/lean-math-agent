/**
 * The prover from the command line — a Lean statement in, a checked proof or what was tried out:
 *
 *   npx tsx lib/lean/cli.ts "theorem t (n : ℕ) : n + 0 = n := by sorry"
 *   npx tsx lib/lean/cli.ts --file statements.txt        one statement per line (# and -- lines are comments)
 *   echo ": 2 + 2 = 4" | npx tsx lib/lean/cli.ts -
 *
 *   --budget-sec n   time for one statement (default: the stage table's)
 *   --json           one JSON object per statement instead of text
 *   --en             messages in English
 *
 * Needs the Lean sandbox the app uses (LEAN_SANDBOX_PATH / LEAN_REPL_COMMAND; .env.local and .env
 * of the working directory are read). No model is called. Exit code: 0 every statement proved,
 * 1 some not, 2 Lean is not available or the input is unusable.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { setProverHost } from "./host";
import { parseStatement, prove, type ProveResult } from "./prove";
import { shutdownReplPool } from "./repl";
import { checkLeanAvailable } from "./sandbox";

const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(`--${name}`);
const value = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};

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
      if (a === "--budget-sec" || a === "--file") skip.add(i + 1);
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
  const items = statements();
  if (!items.length || flag("help")) {
    console.error('usage: npx tsx lib/lean/cli.ts "theorem NAME … : goal := by sorry" | --file FILE | -   [--budget-sec n] [--json] [--en]');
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
  const sec = Number(value("budget-sec"));
  let failed = 0;
  for (const s of items) {
    const r = await prove(s, Number.isFinite(sec) && sec > 0 ? { budgetMs: sec * 1000 } : {});
    if (!r.proved) failed++;
    console.log(flag("json") ? JSON.stringify(r) : text(r, en));
  }
  return failed ? 1 : 0;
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
