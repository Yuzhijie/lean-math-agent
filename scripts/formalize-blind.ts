/**
 * `npm run formalize:blind [--out .data/formalize-blind] [--labels bench/formalization-labels.json]
 *   [--results bench/results] [--set bench/heldout.json] [--no-sessions]`
 *   → the package for a second reader of the formalization audit: ITEMS.md (problem + Lean
 *     statement, nothing else), labels.csv (to fill in), GUIDE.md. Written under .data by default:
 *     the items are the stored sessions' problems and do not belong in the repository.
 *
 * `npm run formalize:blind -- --compare <filled labels.csv> [--second "<who, when>"]`
 *   → AGREEMENT.md next to the package: the two readings compared (lib/formalize-blind.ts).
 *
 * No model, no Lean. The held-out set's test problems are never among the items.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadHeldout } from "../lib/e2e/heldout";
import type { RunFile } from "../lib/e2e/outcome";
import { heldoutItems, minif2fItems, readLabelFile, sessionItems, type AuditItem, type FormalizeResultRow } from "../lib/formalize-audit";
import { agreement, agreementReport, blindCsv, blindGuide, blindItems, blindMarkdown, parseSecond } from "../lib/formalize-blind";
import { listSessionsFromDisk } from "../lib/session-store";
import { readRuns } from "./e2e-eval";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const flag = (name: string) => process.argv.includes(`--${name}`);
const flat = (t: string) => t.replace(/\s+/g, " ").trim();

async function auditItems(): Promise<AuditItem[]> {
  const results = arg("results") ?? path.join("bench", "results");
  const setFile = arg("set") ?? path.join("bench", "heldout.json");
  const set = existsSync(setFile) ? loadHeldout(setFile) : undefined;
  const heldoutTexts = new Set((set?.problems ?? []).map((p) => flat(p.text)));
  const runs: RunFile[] = readRuns(results).filter((r) => !set || r.meta.set_hash === set.hash);
  // dev rows only: heldoutItems never returns a test row as an item
  const heldout = runs.length ? heldoutItems(runs, new Map((set?.problems ?? []).filter((p) => p.split === "dev").map((p) => [p.id, { text: p.text, answer: p.answer }]))).items : [];
  const sessions = flag("no-sessions") ? [] : sessionItems(await listSessionsFromDisk(), heldoutTexts);
  const formalizeFile = existsSync(results)
    ? readdirSync(results)
        .filter((f) => f.endsWith("-formalize.json"))
        .sort()
        .pop()
    : undefined;
  const formalize = formalizeFile ? (JSON.parse(readFileSync(path.join(results, formalizeFile), "utf8")) as { rows: FormalizeResultRow[] }) : undefined;
  return [...sessions, ...heldout, ...(formalize ? minif2fItems(formalize.rows) : [])];
}

async function main(): Promise<void> {
  for (const f of [".env.local", ".env"]) {
    try {
      process.loadEnvFile(path.resolve(f));
    } catch {
      // optional
    }
  }
  const labelsFile = arg("labels") ?? path.join("bench", "formalization-labels.json");
  if (!existsSync(labelsFile)) throw new Error(`no labels file at ${labelsFile}: the package holds the statements the first reader has judged`);
  const { labels, readBy } = readLabelFile(readFileSync(labelsFile, "utf8"));
  const out = arg("out") ?? path.join(".data", "formalize-blind");
  mkdirSync(out, { recursive: true });
  const items = blindItems(await auditItems(), labels);

  const compare = arg("compare");
  if (compare) {
    const second = parseSecond(readFileSync(compare, "utf8"));
    const a = agreement(items, labels, second.labels);
    const file = path.join(out, "AGREEMENT.md");
    writeFileSync(file, agreementReport(a, { date: new Date().toISOString().slice(0, 10), ...(readBy ? { first: readBy } : {}), ...(arg("second") ? { second: arg("second") } : {}), blank: second.blank, problems: second.problems }));
    const k = (x: number | undefined) => (x === undefined ? "—" : x.toFixed(2));
    console.log(`${a.read} of ${a.items} item(s) read by both; ${a.undecided} left out (N / U)`);
    console.log(`faithful or not: ${a.faithful.agree}/${a.faithful.n} agree, κ ${k(a.faithful.kappa)}; kind: ${a.kind.agree}/${a.kind.n} agree, κ ${k(a.kind.kappa)}`);
    if (second.problems.length) console.log(`${second.problems.length} row(s) of the sheet could not be read`);
    console.log(`Report: ${file}`);
    return;
  }

  writeFileSync(path.join(out, "ITEMS.md"), blindMarkdown(items));
  writeFileSync(path.join(out, "labels.csv"), blindCsv(items));
  writeFileSync(path.join(out, "GUIDE.md"), blindGuide(items.length));
  console.log(`${items.length} item(s) of ${labels.size} label(s) (the others have no statement, or their statement is not in the data any more)`);
  console.log(`Package: ${out}/ITEMS.md, labels.csv, GUIDE.md`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
