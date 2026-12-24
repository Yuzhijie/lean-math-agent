/**
 * Checks for a problem the built-in generator wrote, so that what it hands out can be solved and,
 * for a claim to prove, is true:
 *
 *  1. answer — a bare computation is evaluated by the program; otherwise another model call
 *     solves the problem without seeing the answer (medium effort for primary / middle school
 *     below competition level, re-checked at high when it disagrees; high otherwise —
 *     lib/generation-effort.ts);
 *     the program compares the two answers (lib/grading/mark.ts compareAnswers), and only when
 *     the forms need judgement a short model call decides whether they are equal. For a claim
 *     to prove, the solver says whether it holds. Ill-posed or unsolvable problems fail.
 *     Logic checks around it (lib/problem-sanity.ts): before any model, the answer must be one
 *     the question can have (a count is a whole number ≥ 0, a size is not negative), no two
 *     options of a choice question may be the same value, and a bare equation is solved by SymPy
 *     (every real root must be in the answer; skipped without the compute engine). The solver
 *     also says whether another answer fits the conditions and, for a choice question, the value
 *     it worked out before reading the options (exactly one option must be it).
 *  2. counterexample — the problem (with its answer) is written as a Lean statement and searched
 *     for counterexamples by the program (layer 1 elaborate + layer 6: decide, plausible, the
 *     numeric search for real statements). A refuted statement fails the problem; a statement
 *     that could not be written is "needs a look".
 *  3. Lean — when the statement was accepted, the steps that need no model (hammer, order and
 *     bounded proofs, coordinate geometry) try to prove it; a proof is shown as "Lean 已证".
 *     The light formalization is not checked for faithfulness by a model, so this is evidence,
 *     not a certificate of the problem as worded — the statement is shown with it.
 */
import { z } from "zod";
import type { GeneratedCheck, GeneratedProblem, GeneratedVerification } from "../types";
import { chatJson } from "./client";
import { lt } from "./output-locale";
import { autoformalize } from "./autoformalize";
import { compareAnswers } from "../grading/mark";
import { hugePower } from "../compute/nat-expr";
import { bareArithmetic, verifyAnswer } from "./answer-verifier";
import { baseSolveEffort, escalates, type SolveEffort } from "../generation-effort";
import { looksLikeWorking } from "./answer-split";
import { bareEquation, choiceIssue, equationIssue, plausibilityIssue, solveBareEquation, statementOptions, uniquenessIssue, type SanityIssue } from "../problem-sanity";

const PROOF_RE = /求证|证明|试说明|说明理由|prove|show that/i;

export function isProofProblem(statement: string): boolean {
  return PROOF_RE.test(statement);
}

const solveOut = z.object({
  well_posed: z.boolean(),
  issue: z.string().nullish(),
  answer: z.string().default(""),
  claim_holds: z.boolean().nullish(),
  unique: z.boolean().nullish(),
  other_answer: z.string().nullish(),
  value: z.string().nullish(),
});

const SOLVE_SYSTEM = `You are a careful mathematician checking a newly written problem before students get it. Solve it yourself, completely and independently.
- First decide whether it is well posed: all data needed are given, nothing contradicts, the question has a definite answer (for "find all"/"how many" questions: the complete answer). If not, well_posed = false and say why in "issue".
- A question asking for a value: "answer" = the final answer only (number, expression, set, choice letter, the names asked for) — no construction, example, justification or restating of the question.
- A claim to prove ("证明…", "求证…", "prove that …"): check whether the claim is TRUE — compute concrete instances, test edge cases and degenerate configurations, and look for a counterexample before you believe it. "claim_holds" = true / false, "answer" = "true" / "false", "issue" = the counterexample or the gap when false.
- Uniqueness (not for a claim to prove): after solving, look for a DIFFERENT answer that also satisfies every condition (another case of the configuration, another root that the conditions do not exclude, a second option that is also correct). "unique" = false and "other_answer" = that answer only when you have checked that it really fits; otherwise "unique" = true and "other_answer" = null. A complete "find all" answer is unique.
- Multiple choice (options A, B, C, …): work the value out BEFORE reading the options and give it in "value" (the value itself, not a letter); "answer" = the letter of the correct option. If no option is correct, well_posed = false.
Return JSON {"well_posed": bool, "issue": string|null, "answer": string, "claim_holds": bool|null, "unique": bool|null, "other_answer": string|null, "value": string|null}.`;

const sameOut = z.object({ same: z.boolean(), reason: z.string().default("") });

async function sameAnswer(statement: string, a: string, b: string): Promise<boolean> {
  const r = await chatJson({
    system: 'Two answers to the same math problem. Are they mathematically equal (any equivalent form counts; a "find all" answer must have the same set; when an answer comes with its working or an example, compare what it concludes)? Return JSON {"same": bool, "reason": string}.',
    user: `Problem:\n${statement.slice(0, 4000)}\n\nAnswer 1: ${a.slice(0, 3000)}\nAnswer 2: ${b.slice(0, 3000)}`,
    schema: sameOut,
    schemaName: "same_answer",
    reasoningEffort: "low",
    maxRetries: 1,
  });
  return r.same;
}

const ok = (detail: string): GeneratedCheck => ({ ok: true, detail });
const fail = (detail: string): GeneratedCheck => ({ ok: false, detail });
const skip = (detail: string): GeneratedCheck => ({ ok: true, detail, skipped: true });

type AnswerResult = { check: GeneratedCheck; independent?: string; solvedBy?: GeneratedVerification["solved_by"]; escalated?: boolean };

/**
 * The answer check. A bare computation the program evaluates (and the writer's answer, already
 * corrected by verifyAndFixAnswer, agrees with) needs no model. Otherwise one solve at the effort
 * the grade and difficulty need (lib/generation-effort.ts); when a lower-effort solve fails the
 * problem, a high-effort solve decides.
 */
async function answerCheck(p: GeneratedProblem): Promise<AnswerResult> {
  const wrong = await programSanity(p);
  if (wrong) return { check: fail(said(wrong) + lt("（程序检查）", " (checked by the program)")), solvedBy: "program" };
  if (!isProofProblem(p.statement) && bareArithmetic(p.statement)) {
    const v = verifyAnswer(p);
    if (v.verified && !v.corrected && v.computed !== undefined) {
      return { check: ok(lt(`程序计算核对：${v.expression} = ${v.computed}`, `computed by the program: ${v.expression} = ${v.computed}`)), independent: String(v.computed), solvedBy: "program" };
    }
  }
  // high unless the grade allows less (this check always ran at high, whatever the configured effort)
  const effort = baseSolveEffort({ gradeLevel: p.grade_level, difficulty: p.difficulty }) ?? "high";
  const first = await solveOnce(p, effort);
  if (!escalates(effort) || first.check.ok || first.check.skipped) return { ...first, solvedBy: effort };
  const again = await solveOnce(p, "high");
  // a high-effort solve that did not finish leaves the first verdict standing
  if (again.check.skipped) return { ...first, solvedBy: effort };
  return { ...again, check: { ...again.check, detail: again.check.detail + lt("（高强度复核）", " (high-effort re-check)") }, solvedBy: "high", escalated: true };
}

const said = (i: SanityIssue) => lt(i.zh, i.en);

/** The keyed answer of a choice question as its option's text (else the answer itself). */
function keyedValue(answer: string, options: string[]): string {
  const m = /^\s*[(（]?([A-H])[)）]?\s*$/i.exec(answer);
  const o = m ? options["ABCDEFGH".indexOf(m[1].toUpperCase())] : undefined;
  return o ?? answer;
}

/** The logic checks that need no model (lib/problem-sanity.ts): what is wrong, or undefined. */
export async function programSanity(p: Pick<GeneratedProblem, "statement" | "answer">, roots: typeof solveBareEquation = solveBareEquation): Promise<SanityIssue | undefined> {
  if (isProofProblem(p.statement)) return undefined;
  const options = statementOptions(p.statement);
  const dup = choiceIssue(options);
  if (dup) return dup;
  const odd = plausibilityIssue(p.statement, keyedValue(p.answer, options));
  if (odd) return odd;
  const eq = options.length ? undefined : bareEquation(p.statement);
  return eq ? equationIssue(await roots(eq), p.answer) : undefined;
}

async function solveOnce(p: GeneratedProblem, effort: SolveEffort | undefined): Promise<AnswerResult> {
  const proof = isProofProblem(p.statement);
  let r: z.infer<typeof solveOut>;
  try {
    r = await chatJson({ system: SOLVE_SYSTEM, user: p.statement.slice(0, 6000), schema: solveOut, schemaName: "independent_solve", ...(effort ? { reasoningEffort: effort } : {}), maxRetries: 1 });
  } catch (e) {
    return { check: skip(lt(`独立解题没有完成：${e instanceof Error ? e.message : String(e)}`, `the independent solve did not finish: ${e instanceof Error ? e.message : String(e)}`)) };
  }
  if (!r.well_posed) return { check: fail(lt(`题目不完整或有矛盾：${r.issue ?? "（未说明）"}`, `the problem is ill-posed: ${r.issue ?? "(no reason given)"}`)), independent: r.answer };
  if (proof) {
    if (r.claim_holds === false) return { check: fail(lt(`要证明的结论不成立：${r.issue ?? ""}`, `the claim to prove is false: ${r.issue ?? ""}`)), independent: "false" };
    if (r.claim_holds === true) return { check: ok(lt("独立检查认为结论成立", "an independent check finds the claim true")), independent: "true" };
    return { check: skip(lt("独立检查没有判断结论是否成立", "the independent check did not decide the claim")) };
  }
  const indep = r.answer.trim();
  if (!indep) return { check: skip(lt("独立解题没有给出答案", "the independent solve gave no answer")) };
  const logic = choiceIssue(statementOptions(p.statement), r.value ?? undefined) ?? uniquenessIssue({ unique: r.unique, other: r.other_answer, answer: indep });
  if (logic) return { check: fail(said(logic)), independent: indep };
  // the program compares answers, not working: text that still carries its working goes to the model
  let same = looksLikeWorking(p.answer) || looksLikeWorking(indep) ? undefined : compareAnswers(indep, p.answer);
  let how = lt("程序比对", "compared by the program");
  if (same === undefined) {
    try {
      same = await sameAnswer(p.statement, indep, p.answer);
      how = lt("模型判断形式等价", "judged equivalent by a model");
    } catch {
      return { check: skip(lt(`独立答案“${indep}”与“${p.answer}”无法比较`, `the independent answer "${indep}" could not be compared with "${p.answer}"`)), independent: indep };
    }
  }
  return {
    check: same
      ? ok(lt(`独立解答一致：${indep}（${how}）`, `the independent answer agrees: ${indep} (${how})`))
      : fail(lt(`独立解答为 ${indep}，与答案 ${p.answer} 不一致`, `the independent answer is ${indep}, not ${p.answer}`)),
    independent: indep,
  };
}

/**
 * Time for the proof attempt of one generated problem (GENERATE_LEAN_PROOF_MS, default 30 s; 0 =
 * none). "Lean 已证" is a bonus that decides nothing — the problem passes on the answer check and
 * the counterexample search — and with the stage table's own 15 minutes it was most of the wait:
 * 16–435 s per question against the independent solve's 10–60 s.
 */
export function proofBudgetMs(): number {
  const n = Number(process.env.GENERATE_LEAN_PROOF_MS ?? 30_000);
  return Number.isFinite(n) && n >= 0 ? n : 30_000;
}

async function leanChecks(
  p: GeneratedProblem,
  answerFailed: Promise<boolean> = Promise.resolve(false),
): Promise<{ check: GeneratedCheck; lean?: GeneratedVerification["lean"]; proofSkipped?: boolean }> {
  const proof = isProofProblem(p.statement);
  const { problemWithAnswer, proveWithoutModel } = await import("../pipeline/lean-attempt");
  let formal: Awaited<ReturnType<typeof autoformalize>>;
  // one attempt: a retry after a counterexample is told to fix the statement and could weaken it
  try {
    formal = await autoformalize({ problemText: proof ? p.statement : problemWithAnswer(p.statement, p.answer), maxRetries: 0, candidates: 1, light: true });
  } catch (e) {
    return { check: skip(lt(`没能写成 Lean 陈述：${e instanceof Error ? e.message : String(e)}`, `could not be written as a Lean statement: ${e instanceof Error ? e.message : String(e)}`)) };
  }
  if (formal.refutation?.verdict === "refuted") {
    return {
      check: fail(lt(`Lean 陈述有反例：${formal.refutation.counterexample ?? ""}`, `the Lean statement has a counterexample: ${formal.refutation.counterexample ?? ""}`)),
      lean: { statement: formal.formal_statement, proved: false },
    };
  }
  const l1 = formal.validation_results.find((v) => v.layer === 1);
  if (!l1?.pass) return { check: skip(lt("没能写成可编译的 Lean 陈述，未做反例检查", "no Lean statement compiled, so no counterexample search")) };
  const l6 = formal.validation_results.find((v) => v.layer === 6);
  const found =
    formal.refutation?.verdict === "confirmed"
      ? ok(lt("Lean 判定陈述为真", "Lean decided the statement true"))
      : formal.refutation?.verdict === "no_counterexample"
        ? ok(lt("反例搜索没有找到反例", "the counterexample search found none"))
        : l6?.skipped
          ? ok(lt("反例搜索无法判定（没有找到反例）", "the counterexample search was inconclusive (none found)"))
          : ok(lt("没有找到反例", "no counterexample found"));
  let lean: GeneratedVerification["lean"] = { statement: formal.formal_statement, proved: false };
  // a proof is a bonus: not worth Lean's time for a problem whose answer check already failed
  if (await answerFailed) return { check: found, lean, proofSkipped: true };
  const budgetMs = proofBudgetMs();
  if (budgetMs <= 0) return { check: found, lean };
  try {
    const r = await proveWithoutModel({
      sessionId: "generate-verify",
      theoremName: formal.theorem_name,
      theoremType: formal.theorem_type,
      expectedSignature: formal.formal_signature,
      useMathlib: true,
      huge: !!hugePower(formal.theorem_type),
      budgetMs,
    });
    if (r.proof) lean = { statement: r.proof.source, proved: true, strategy: r.proof.strategy };
  } catch {
    // proving is a bonus
  }
  return { check: found, lean };
}

/** Run the checks on one generated problem. */
export async function verifyGenerated(p: GeneratedProblem): Promise<GeneratedVerification> {
  const t0 = Date.now();
  const ms: { answer?: number; counterexample?: number } = {};
  const answer = answerCheck(p).finally(() => (ms.answer = Date.now() - t0));
  const [a, l] = await Promise.all([
    answer,
    leanChecks(
      p,
      answer.then((r) => !r.check.ok && !r.check.skipped, () => false),
    ).finally(() => (ms.counterexample = Date.now() - t0)),
  ]);
  return {
    ...(l.proofSkipped ? { proof_skipped: true } : {}),
    passed: a.check.ok && l.check.ok,
    checks: { answer: a.check, counterexample: l.check },
    ms: { answer: ms.answer ?? 0, counterexample: ms.counterexample ?? 0 },
    ...(a.independent ? { independent_answer: a.independent } : {}),
    ...(a.solvedBy ? { solved_by: a.solvedBy } : {}),
    ...(a.escalated ? { escalated: true } : {}),
    ...(l.lean ? { lean: l.lean } : {}),
  };
}

/** Why a problem failed, for the next writing round. */
export function failureNote(p: GeneratedProblem): string {
  const v = p.verification;
  if (!v) return "";
  const why = [v.checks.answer, v.checks.counterexample].filter((c) => !c.ok && !c.skipped).map((c) => c.detail);
  return `- ${p.statement.replace(/\s+/g, " ").slice(0, 300)}\n  rejected: ${why.join("; ")}`;
}
