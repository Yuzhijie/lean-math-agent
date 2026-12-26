# The prover (lib/lean)

Proves Lean 4 statements **by program, without a model**: a statement in, a proof Lean has checked —
or what was tried — out. It is kept apart from the app so that it can become a project of its own.

## The boundary

1. Nothing under `lib/lean` imports anything outside it except Node's own modules (`node:*`).
   No model client, no database, no Next.js.
2. The app imports the prover only through its public files:
   - `index.ts` — the entry (`prove`) and the parts the app's pipelines build on;
   - `host.ts` — what the prover asks whoever runs it (see below), and `CancelledError`;
   - `types.ts` — the prover's types (`lib/types.ts` re-exports them);
   - `nat-expr.ts`, `bm25.ts` — two pure helpers the app also uses.

`tests/prover-boundary.test.ts` fails when either rule is broken. Tests may import any file.

Writing a problem as a Lean statement (natural language → Lean) needs a model, and the prover has
none: it is done by a **formalizer plugged in** through `host.ts` (`formalize`). In this app the plug
is `lib/lean-formalizer.ts` (the app's `lib/llm/autoformalize.ts` with all its checks); when the
prover moves out, that file and what it imports are an optional companion, not part of the prover.
Without a plug the prover takes Lean statements only. Model-written proofs (`lib/prover`) stay in
the app.

## Use

```ts
import { prove } from "@/lib/lean";
const r = await prove("theorem t (n : ℕ) : n + 0 = n := by sorry", { budgetMs: 60_000 });
// r.proved, r.source (the file Lean accepted), r.strategy, r.tried, r.stages
```

```
npx tsx lib/lean/cli.ts "theorem t (n : ℕ) : n + 0 = n := by sorry"
npx tsx lib/lean/cli.ts --file statements.txt --budget-sec 120 --json
```

Exit code 0: every statement proved; 1: some not; 2: Lean is not available or the input is unusable.

A problem in words (the formalizer calls the configured model — **a paid call**; proving calls none):

```
npx tsx lib/lean/cli.ts --problem "证明：对任意自然数 n，n + 0 = n。"
npx tsx lib/lean/cli.ts --problem "…求最后剩下的数。" --answer 6874655287
npx tsx lib/lean/cli.ts --problem "…" --statement-only      # the Lean statement and its checks, no proof
```

`--answer` gives the answer of a problem that asks for one (nothing here solves the problem);
`--force` proves a statement whose checks did not all pass; `--formalizer PATH` (or
`PROVER_FORMALIZER`) names another plug — a module that calls `setProverHost({ formalize })`.
In code: `proveProblem({ problem, answer }, { statementOnly, force, budgetMs })`.

## The host

`host.ts` holds the five things the prover needs from its surroundings, each with a default that is
right for a command-line run:

| asks | default | in the app, provided by |
| --- | --- | --- |
| `signal()` — the cancel signal of the work in progress | none | `lib/jobs.ts` |
| `english()` — language of messages for people | Chinese | `lib/llm/output-locale.ts` |
| `recordVerification()` — time of each Lean check | dropped | `lib/llm/usage-tracker.ts` |
| `evalMode()` — an evaluation run must not write the proof memory | false | `lib/eval-mode.ts` |
| `formalize()` — a problem in words → a Lean statement | none (statements only) | `lib/lean-formalizer.ts`, loaded by the command line for `--problem` |

Each of those app modules registers itself with `setProverHost` when it loads.

## What goes with the prover when it moves out

Not under `lib/lean` today, but part of it:

- `lean-sandbox/` — the Lake project (toolchain, Mathlib version) statements are checked in;
- `scripts/poly_certificate.py`, `real_extremum.py`, `squares_inequality.py`, `sym_inequality.py` —
  SymPy helpers the geometry, optimisation and inequality provers start (looked for in
  `scripts/` of the working directory);
- `bench/provers.json`, `bench/school.json` and their reports — the regression statements;
  `scripts/provers-regress.ts`, `scripts/provers-variants.ts` with `lib/pipeline/prover-regression.ts`
  and `prover-variants.ts` (these still call the app's `normalizeTheoremType`);
- the tests that import only `@/lib/lean/…` (70 files on 2026-12-25); 35 more test the prover
  together with the app and stay;
- data it writes under `.data/` of the working directory (proof memory, learned rules, rule
  statistics; each path has its own environment variable).

`bench/heldout.json` does not go: its `test` rows must not be published or read.
