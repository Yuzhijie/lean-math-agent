/**
 * Logic checks of a generated question that the answer check alone does not make (the owner,
 * 2026-12-24: "如果模型生成的题目在逻辑上有错误如何判断？" → do 1, 2, 3). The independent solve
 * says whether the keyed answer is right; it does not say that the answer is the only one, that
 * the other options of a choice question are wrong, or that the answer can be what was asked for.
 *
 *  1. choice — the options of a multiple-choice question: no two of them are the same value
 *     ("1/2" and "0.5" are one answer keyed twice), and when the solver worked the value out
 *     before looking at the options, exactly one option is that value (choiceIssue).
 *  2. plausible — the answer can be an answer to the question: a count ("多少人", "how many
 *     buses") is a whole number that is not negative; a length, area, time, age or price is not
 *     negative (plausibilityIssue). Conservative: a statement that itself has fractions or decimals may ask for a part of a thing, averages, ratios, rates, temperatures and
 *     coordinates are left alone, and so is every answer that is not one plain number.
 *  3. unique — the answer is the only one: a bare equation to solve is solved completely by
 *     SymPy and every real root must be in the answer (equationIssue: no model; skipped when the
 *     compute engine is not there); for everything else the solver is asked whether another
 *     answer fits the conditions, and names it (uniquenessIssue — the model's judgement, taken
 *     only when the other answer it names is a different value by the program's comparison).
 *
 * Each returns what is wrong in both languages, or undefined. Pure but for equationIssue's solver,
 * which is injectable. Used by lib/llm/verify-generated.ts (built-in questions) and
 * lib/bank/generate.ts (questions written from a bank).
 */
import { compareAnswers } from "./grading/mark";
import { answerItems, evalNumber } from "./e2e/answer-match";

export interface SanityIssue {
  zh: string;
  en: string;
}

const LETTERS = "ABCDEFGH";

/** One plain number out of an answer ("12 个", "$\frac{7}{2}$ cm", "x = 4"), or undefined. */
export function singleNumber(answer: string): number | undefined {
  const items = answerItems(answer);
  if (items.length !== 1) return undefined;
  let t = items[0].trim().replace(/^[A-Za-z]\s*=\s*/, "");
  const direct = evalNumber(t);
  if (direct !== undefined) return direct;
  // a short unit after the number
  const m = /^(.*?[\d}])\s*([^\d\s}=+\-*/^().,，]{1,8})$/u.exec(t);
  if (!m) return undefined;
  t = m[1].trim();
  return /^[-−]?[\d\\]/.test(t) ? evalNumber(t) : undefined;
}

/** The sentence of the statement that asks the question. */
export function questionSentence(statement: string): string {
  const parts = statement
    .split(/(?<=[。？！?!\n])/)
    .map((s) => s.trim())
    .filter(Boolean);
  const asks = /多少|几|求|是\s*[（(]?\s*[）)]?\s*[。.]?$|____|how many|how much|how long|how far|how old|what is|find|calculate|\?|？/i;
  for (let i = parts.length - 1; i >= 0; i--) if (asks.test(parts[i])) return parts[i];
  return parts[parts.length - 1] ?? statement;
}

const COUNT_ZH = /(?:多少|几)\s*(?:个|人|名|位|只|头|匹|辆|架|艘|棵|朵|本|张|支|枝|件|台|间|种|次|户|所|块|颗|粒|盒|箱|袋|瓶|组|排|页|道|步|条|把|双|套|封|列|层)/;
const COUNT_EN = /\bhow many\b(?!\s+(?:times as|more times|hours?|minutes?|seconds?|days?|weeks?|months?|years?|km\b|kilo|met(?:er|re)s?|centi|milli|lit(?:er|re)s?|grams?|kg\b|percent|degrees?|dollars?|cents?|yuan|square|cubic))/i;
const NOT_A_COUNT = /平均|average|\bmean\b|期望|expected|概率|probab|几分之几|百分之|比例|\bratio\b|\bper\b|每.{0,8}(?:多少|几)|至少|至多|最多|最少|at least|at most/i;
const MEASURE = /长|宽|半径|直径|周长|面积|体积|容积|距离|路程|多远|多高|多重|多久|速度|时间|年龄|几岁|多少岁|重量|质量|多少元|多少钱|价格|售价|\b(?:length|width|height|radius|diameter|perimeter|area|volume|distance|speed|weight|price|cost)\b|how far|how long|how tall|how old|how much/i;
const MAY_BE_NEGATIVE = /温度|气温|temperature|海拔|altitude|负数|negative|坐标|coordinate|亏|\bloss\b|变化|\bchange\b|增减|零下|below zero|相对|位移|displacement|收支|余额|balance|盈/i;

const PARTS = /\d\.\d|\\d?frac|\d\s*\/\s*\d|半|分之|\bhalf\b|\bhalves\b|\bquarters?\b|\bthirds?\b/i;

const show = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 1e6) / 1e6));

/** 2. Can the answer be an answer to what is asked? */
export function plausibilityIssue(statement: string, answer: string): SanityIssue | undefined {
  const v = singleNumber(answer);
  if (v === undefined || !Number.isFinite(v)) return undefined;
  // the options are not what the question works with
  statement = statement.replace(/(?:^|\n)\s*[(（]?[A-H][)）]?\s*[.．、:：)）][^\n]*/g, "");
  const q = questionSentence(statement);
  const count = (COUNT_ZH.test(q) || COUNT_EN.test(q)) && !NOT_A_COUNT.test(q);
  if (count) {
    // a statement that itself works in parts of a thing ("半个", "2.5 个披萨") may ask for a part
    if (Math.abs(v - Math.round(v)) > 1e-9 && !PARTS.test(statement)) return { zh: `题目问的是个数，答案 ${show(v)} 不是整数`, en: `the question asks for a count, and the answer ${show(v)} is not a whole number` };
    if (v < 0) return { zh: `题目问的是个数，答案 ${show(v)} 是负数`, en: `the question asks for a count, and the answer ${show(v)} is negative` };
    return undefined;
  }
  if (v < 0 && MEASURE.test(q) && !MAY_BE_NEGATIVE.test(statement)) {
    return { zh: `题目问的是一个量的大小，答案 ${show(v)} 是负数`, en: `the question asks for a size, and the answer ${show(v)} is negative` };
  }
  return undefined;
}

/**
 * 1. The options of a multiple-choice question. `value` = the answer's value as the solver worked it
 * out without the options (optional). Two options the program finds equal, more than one option equal
 * to the value, or — when every option could be compared — no option equal to it.
 */
export function choiceIssue(options: string[], value?: string): SanityIssue | undefined {
  const opts = options.map((o) => o.trim());
  if (opts.length < 2) return undefined;
  for (let i = 0; i < opts.length; i++) {
    for (let j = i + 1; j < opts.length; j++) {
      if (opts[i] && opts[j] && compareAnswers(opts[i], opts[j]) === true) {
        return { zh: `选项 ${LETTERS[i]} 和 ${LETTERS[j]} 是同一个值（${opts[i]} 与 ${opts[j]}），正确选项不唯一`, en: `options ${LETTERS[i]} and ${LETTERS[j]} are the same value (${opts[i]} and ${opts[j]}): no single correct option` };
      }
    }
  }
  const v = value?.trim();
  // a letter is no value
  if (!v || /^[A-H]$/i.test(v)) return undefined;
  const cmp = opts.map((o) => compareAnswers(v, o));
  if (cmp.every((c) => c === false)) return { zh: `独立解出的值是 ${v}，没有一个选项等于它`, en: `the value worked out independently is ${v}, and no option equals it` };
  return undefined;
}

/** `A. …` lines of a statement as its options, in order (a run from A; else none). */
export function statementOptions(statement: string): string[] {
  const out: string[] = [];
  const re = /(?:^|\n)\s*[(（]?([A-H])[)）]?\s*[.．、:：)）]\s*([^\n]+)/g;
  for (const m of statement.matchAll(re)) {
    if (m[1] !== LETTERS[out.length]) break;
    out.push(m[2].trim());
  }
  return out.length >= 2 ? out : [];
}

/**
 * 3 (model). The solver says another answer fits. Taken only when it names one and the program
 * does not find it equal to the solver's own answer.
 */
export function uniquenessIssue(args: { unique?: boolean | null; other?: string | null; answer: string }): SanityIssue | undefined {
  const other = args.other?.trim();
  if (args.unique !== false || !other || /^(none|无|没有|n\/a|null)$/i.test(other)) return undefined;
  if (compareAnswers(other, args.answer) === true) return undefined;
  return { zh: `答案不唯一：独立解题认为 ${other} 也符合条件`, en: `the answer is not unique: the independent solve finds that ${other} also fits` };
}

export interface BareEquation {
  /** In SymPy's syntax, "lhs = rhs". */
  equation: string;
  variable: string;
}

/** A statement that is nothing but an equation in one letter to solve ("解方程：x² − 5x + 6 = 0"). */
export function bareEquation(statement: string): BareEquation | undefined {
  const text = statement.replace(/\s+/g, " ").trim();
  const m = /^(?:解方程|解下列方程|求方程|solve(?: the equation)?(?: for [a-z])?)\s*[:：]?\s*(.+?)\s*(?:的解|的根|的所有解|的实数解)?\s*[。.]?$/i.exec(text);
  if (!m) return undefined;
  let eq = m[1].replace(/\$/g, "").trim();
  eq = eq
    .replace(/\\(?:d|t)?frac\{([^{}]+)\}\{([^{}]+)\}/g, "(($1)/($2))")
    .replace(/\\times|\\cdot|×|·/g, "*")
    .replace(/\\div|÷/g, "/")
    .replace(/−/g, "-")
    .replace(/\\left|\\right/g, "")
    .replace(/²/g, "^2")
    .replace(/³/g, "^3")
    .replace(/\^\{(\d+)\}/g, "^$1");
  if (/[\\{}]/.test(eq) || (eq.match(/=/g) ?? []).length !== 1) return undefined;
  if (!/^[0-9a-z+\-*/^(). =]+$/i.test(eq)) return undefined;
  const letters = [...new Set(eq.match(/[a-z]/gi) ?? [])];
  if (letters.length !== 1) return undefined;
  const v = letters[0];
  eq = eq
    .replace(/\s+/g, "")
    .replace(new RegExp(`(\\d|\\))(?=${v}|\\()`, "g"), "$1*")
    .replace(new RegExp(`(${v}|\\))(?=\\d|\\(|${v})`, "g"), "$1*")
    .replace(/\^/g, "**")
    .replace("=", " = ");
  return { equation: eq, variable: v };
}

/** 3 (program). Every real root of a bare equation is in the answer. `roots` = SymPy's, as text; undefined = no solver. */
export function equationIssue(roots: string[] | undefined, answer: string): SanityIssue | undefined {
  if (!roots) return undefined;
  const distinct = [...new Set(roots.map((r) => r.trim()))];
  if (distinct.length === 0) return { zh: "方程没有实数解", en: "the equation has no real solution" };
  if (distinct.length > 12) return undefined;
  const given = answerItems(answer).map((x) => x.replace(/^[A-Za-z](?:_?\{?\d\}?)?\s*=\s*/, "").trim());
  const missing = distinct.filter((r) => !given.some((g) => compareAnswers(g, r) === true));
  // every answer item must be readable before a root is called missing
  if (!missing.length || given.some((g) => distinct.every((r) => compareAnswers(g, r) === undefined))) return undefined;
  return {
    zh: `方程有 ${distinct.length} 个实数解（${distinct.join("，")}），答案里没有 ${missing.join("，")}`,
    en: `the equation has ${distinct.length} real solution(s) (${distinct.join(", ")}); the answer leaves out ${missing.join(", ")}`,
  };
}

/** The real roots of a bare equation by the compute engine (SymPy); undefined when it is not there or fails. */
export async function solveBareEquation(eq: BareEquation): Promise<string[] | undefined> {
  if (!process.env.COMPUTE_ENGINE_URL) return undefined;
  try {
    const { ComputeEngine } = await import("./compute/engine");
    const r = await new ComputeEngine().solveEquations({ equations: [eq.equation], variables: [eq.variable], domain: "real" });
    if (r.engine !== "sympy" || r.error) return undefined;
    return r.solutions.map((s) => s[eq.variable]).filter((x): x is string => typeof x === "string");
  } catch {
    return undefined;
  }
}
