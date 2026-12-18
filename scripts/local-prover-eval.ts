/**
 * Does the local prover prove what the program could not? Runs the repair chains
 * (lib/prover/repair-chains.ts) on the stored sessions' statements that passed the checks and were
 * not proved, and writes bench/LOCAL-PROVER.md + bench/results/local-prover-<time>.jsonl.
 *
 *   npx tsx scripts/local-prover-eval.ts [--limit n] [--from n] [--chains 8] [--rounds 4]
 *                                        [--budget-min 45] [--no-references] [--out path]
 *                                        [--no-program-check] [--program-sec 120]
 *
 * Says every minute what it is waiting for; the report is rewritten after every statement, so a run
 * that is stopped (Ctrl-C) keeps what it has.
 *
 * Needs Lean and a FREE prover endpoint (a local server such as mlx_lm.server, LLM_PROVER_BASE_URL on
 * this machine): it refuses to run against a paid one, and calls no other model. Held-out `test`
 * problems are left out by their text. The proof memory is read, never written.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { listSessionsFromDisk } from "../lib/session-store";
import { checkLeanAvailable } from "../lib/lean/sandbox";
import { shutdownReplPool } from "../lib/lean/repl";
import { recheckItems } from "../lib/pipeline/lean-recheck";
import { freeProverModel, proveWithoutModel } from "../lib/pipeline/lean-attempt";
import { hugePower } from "../lib/compute/nat-expr";
import { withFreeModelsOnly } from "../lib/llm/free-models";
import { withEvalMode } from "../lib/eval-mode";
import { parseHeldout } from "../lib/e2e/heldout";
import { loadRepairChainsConfig, proveByRepairChains } from "../lib/prover/repair-chains";
import { tooManyToCount } from "../lib/lean/prover-stages";
import { localEvalItems, localEvalReport, type LocalEvalMeta, type LocalEvalRow } from "../lib/prover/local-eval";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const flag = (name: string) => process.argv.includes(`--${name}`);
const num = (name: string) => {
  const v = Number(arg(name));
  return arg(name) !== undefined && Number.isFinite(v) && v > 0 ? v : undefined;
};

async function main(): Promise<void> {
  for (const f of [".env.local", ".env"]) {
    try {
      process.loadEnvFile(path.resolve(f));
    } catch {
      // optional
    }
  }
  const model = freeProverModel();
  if (!model) {
    console.error("The prover endpoint is not a free one (LLM_PROVER_BASE_URL must be a server on this machine, e.g. http://127.0.0.1:8080/v1 for mlx_lm.server). Nothing was run.");
    process.exit(2);
  }
  const lean = await checkLeanAvailable();
  if (!lean.ok) {
    console.error(`Needs Lean: ${lean.message}`);
    process.exit(2);
  }
  let testTexts: string[] = [];
  try {
    testTexts = parseHeldout(await fs.readFile(path.resolve("bench/heldout.json"), "utf8")).problems.filter((p) => p.split === "test").map((p) => p.text);
  } catch {
    console.error("bench/heldout.json could not be read: held-out problems cannot be left out. Nothing was run.");
    process.exit(2);
  }
  const selected = localEvalItems(recheckItems(await listSessionsFromDisk()), testTexts);
  let items = selected.items;
  const from = num("from");
  if (from && from > 1) items = items.slice(from - 1);
  const limit = num("limit");
  if (limit) items = items.slice(0, limit);

  const cfg = loadRepairChainsConfig({
    ...(num("chains") ? { chains: num("chains") } : {}),
    ...(num("rounds") ? { rounds: num("rounds") } : {}),
    ...(num("budget-min") ? { budgetMs: num("budget-min")! * 60_000 } : {}),
    ...(flag("no-references") ? { references: 0 } : {}),
  });
  console.log(`${items.length} statement(s) the program did not prove; model ${model}; ${cfg.chains} chain(s) × ${cfg.rounds} round(s), at most ${Math.round(cfg.budgetMs / 60_000)} min each — a round is a model reply (minutes) and a Lean check (up to 2 min)`);

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const resultsDir = path.resolve("bench/results");
  await fs.mkdir(resultsDir, { recursive: true });
  const jsonl = path.join(resultsDir, `local-prover-${stamp}.jsonl`);
  const rows: LocalEvalRow[] = [];
  let commit: string | undefined;
  try {
    commit = execSync("git rev-parse --short HEAD", { encoding: "utf8" }).trim();
  } catch {
    // not a checkout
  }
  const out = path.resolve(arg("out") ?? "bench/LOCAL-PROVER.md");
  const meta: LocalEvalMeta = { byProgram: 0, date: new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC", model, commit, chains: cfg.chains, rounds: cfg.rounds, budgetMin: Math.round(cfg.budgetMs / 60_000), references: cfg.references, heldOut: selected.heldOut };
  // the report is rewritten after every statement, so a run that is stopped keeps what it has
  const writeReport = () => fs.writeFile(out, localEvalReport(rows, { ...meta, byProgram }));
  const clock = () => new Date().toTimeString().slice(0, 8);
  let waiting: { what: string; since: number } | undefined;
  let byProgram = 0;
  // a model call or a Lean check takes minutes: say every minute that the run is alive and on what
  const beat = setInterval(() => {
    if (waiting) console.log(`    ${clock()} … ${waiting.what}, ${Math.round((Date.now() - waiting.since) / 60_000)} min so far`);
  }, 60_000);
  process.on("SIGINT", () => {
    console.log(`\nStopped. ${rows.filter((r) => r.ok).length}/${rows.length} proved so far → ${path.relative(process.cwd(), out)}`);
    process.exit(130);
  });
  for (const [k, item] of items.entries()) {
    console.log(`[${k + 1}/${items.length}] ${clock()} ${item.sessionId.slice(0, 8)} ${item.problem.replace(/\s+/g, " ").slice(0, 70)}`);
    console.log(`    theorem ${item.theoremName} ${item.theoremType.replace(/\s+/g, " ").slice(0, 160)}`);
    // A statement the program proves today is not a question for the model (the stored outcome is from
    // the day of the attempt; old test statements such as `n = n` are in the list too): two minutes of
    // the program's own routes first, unless --no-program-check.
    if (!flag("no-program-check")) {
      waiting = { what: "the program's own routes", since: Date.now() };
      const own = await proveWithoutModel({ sessionId: `local-eval-${item.sessionId}`, theoremName: item.theoremName, theoremType: item.theoremType, expectedSignature: item.expectedSignature, useMathlib: true, huge: Boolean(hugePower(item.theoremType)), budgetMs: (num("program-sec") ?? 120) * 1000 }).catch(() => undefined);
      waiting = undefined;
      if (own?.proof) {
        byProgram++;
        console.log(`    → the program proves it now (${own.proof.strategy}): left out`);
        continue;
      }
    }
    const started = Date.now();
    const r = await withEvalMode(() =>
      withFreeModelsOnly(() =>
        proveByRepairChains({
          sessionId: `local-eval-${item.sessionId}`,
          theoremName: item.theoremName,
          theoremType: item.theoremType,
          expectedSignature: item.expectedSignature,
          problemText: item.problem,
          note: tooManyToCount(item.theoremType) ? "Note: the statement ranges over far too many cases to compute. decide, native_decide, rfl, simp or norm_num over the range cannot finish. The proof must derive the result from the structure." : undefined,
          config: cfg,
          onProgress: (p) => {
            const at = `chain ${p.chain + 1}/${cfg.chains} round ${p.round + 1}/${cfg.rounds}`;
            if (p.status === "sampling") {
              waiting = { what: `${at}: waiting for the model`, since: Date.now() };
              console.log(`    ${clock()} ${at}: asking the model`);
            } else if (p.status === "verifying") {
              waiting = { what: `${at}: Lean is checking the proof`, since: Date.now() };
              console.log(`    ${clock()} ${at}: reply received, Lean is checking`);
            } else {
              waiting = undefined;
              console.log(`    ${clock()} ${at}: ${p.status === "ok" ? "PROVED" : p.detail}`);
            }
          },
        }),
      ),
    );
    const last = r.steps[r.steps.length - 1];
    const row: LocalEvalRow = {
      id: item.sessionId.slice(0, 8),
      problem: item.problem,
      statement: `theorem ${item.theoremName} ${item.theoremType}`,
      ok: r.ok,
      stopped: r.stopped,
      chains: r.chains,
      rounds: r.steps.length,
      ...(r.ok && last ? { provedAt: { chain: last.chain + 1, round: last.round + 1 } } : {}),
      references: r.references,
      ms: Date.now() - started,
      ...(r.best?.summary ? { best: r.best.summary } : {}),
      steps: r.steps,
    };
    waiting = undefined;
    rows.push(row);
    await fs.appendFile(jsonl, JSON.stringify(row) + "\n");
    await writeReport();
    console.log(`    → ${r.ok ? "proved" : `not proved (${r.stopped})`} in ${Math.round(row.ms / 1000)} s`);
    if (r.stopped === "no_reply" && rows.filter((x) => x.stopped === "no_reply").length >= 2) {
      console.error("The model's server did not answer twice: stopping. Is it running?");
      break;
    }
  }
  clearInterval(beat);
  await writeReport();
  console.log(`${rows.filter((r) => r.ok).length}/${rows.length} proved → ${path.relative(process.cwd(), out)}, ${path.relative(process.cwd(), jsonl)}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => shutdownReplPool());
