/**
 * A sum or a count over a range of natural numbers that the kernel can add up — the general route
 * behind this week's three provers (quadratic-count, order-sum, the pieces of 500): no kind of
 * problem is recognised here, only the form
 *
 *   ∑ v ∈ SET, TERM        (SET).card        with SET = DOM | DOM.filter (fun w => COND) | {w ∈ DOM | COND}
 *
 * with DOM a `Finset.range n` / `Finset.Icc|Ico|Ioc|Ioo a b` of numbers and TERM, COND written with
 * what the kernel computes on numbers (+ - * / % ^, comparisons, ∣, ∧ ∨ ¬, if, Nat.gcd, Even, …).
 * The statement may name the sum by a hypothesis (`(S : ℕ) (hS : S = ∑ …) : S % 7 = 2`) or say
 * something decidable about it directly (`∑ … = V`, `(∑ …) % 7 = 2`, `7 ∣ ∑ …`, `(….filter …).card = V`).
 *
 * `decide` and `simp` walk such a sum through Finset / Multiset / List and give up around a thousand
 * elements; the kernel alone (`decide +kernel`) refuses a recursion a few thousand deep. The script:
 *   - the summand as one function G a = if a is in DOM then (if COND a then TERM a else 0) else 0,
 *     known to the rest of the proof only by name (Lean's whnf starts computing a closed sum under a
 *     number operation — see quadratic-count.ts);
 *   - the range as K pieces of 500 and a rest: the sum is a `Nat.rec` over the pieces of a `Nat.rec`
 *     over one piece (a recursion a few thousand deep is refused), a number c by `rfl`;
 *   - the statement about c decided by the kernel in one go (`decide +kernel`);
 *   - two inductions (Finset.sum_range_succ, Finset.sum_range_add) show the recursion is the sum over
 *     the range, Finset.sum_filter and a membership lemma (omega) turn the statement's own sum into it.
 * The proof has the same few lines whatever the range.
 * The program computes nothing itself: a false statement fails in the kernel.
 *
 * Pairs (2027-01-01): SET may be a product `DOM₁ ×ˢ DOM₂` (the pair a variable `q` with `q.1`, `q.2`, or
 * a pattern `(a, b)` / `⟨a, b⟩`), and a sum may be a sum of sums `∑ a ∈ DOM₁, ∑ b ∈ DOM₂, TERM`. The pair
 * (a, b) is the number t = a · B₂ + b of one range B₁ · B₂ long, a = t / B₂ and b = t % B₂ (an induction
 * over a, Finset.sum_range_add), and the rest is the proof above.
 *
 * `Nat.Prime X` (2027-01-01) in a condition, X the variable or linear in the variables: Mathlib's Decidable
 * instance tries every m below X; G uses trial division up to R, the square root of the largest X, as a
 * recursion on Booleans, and one lemma (Nat.prime_def_le_sqrt) says the two agree below R².
 */
import { evalNatExpr } from "./nat-expr";

/** The longest range taken. Measured in the VM (2026-12-31): see CLAUDE.md. */
export const KERNEL_SUM_MAX_RANGE = 1_000_000;
/** Below this the automation's own tactics prove the sum; the route is the stage's first only from here on. */
export const KERNEL_SUM_MIN_RANGE = 400;
/** The longest range when a power's exponent is not a written number (k ^ k: the numbers themselves grow with the range). */
export const KERNEL_SUM_POWER_RANGE = 5_000;
export const KERNEL_SUM_HEARTBEATS = 400_000;
const PIECE = 500;
const ID = "[A-Za-z_][A-Za-z0-9_']*";

/** The most pairs taken (a product of two ranges, or a sum of sums): each pair is one number of a range B₁ · B₂ long. */
export const KERNEL_SUM_MAX_PAIRS = 1_000_000;
/** With `Nat.Prime` in the condition: the largest number tested (trial division up to its square root, for every prime met) and the longest range. */
export const KERNEL_SUM_PRIME_BOUND = 20_000;
export const KERNEL_SUM_PRIME_RANGE = 20_000;

/** Names the kernel computes on natural numbers (each checked in the VM). */
const KERNEL_NAMES = new Set(["Nat.gcd", "Nat.lcm", "Nat.Coprime", "Even", "Odd", "min", "max", "if", "then", "else"]);

type Sub = (vars: string[]) => string;

export interface KernelDomain {
  text: string;
  kind: "range" | "Icc" | "Ico" | "Ioc" | "Ioo";
  /** The numbers lo ≤ a ≤ hi it holds. */
  lo: number;
  hi: number;
}

export interface KernelSumShape {
  /** `S` and `hS` when a hypothesis names the sum. */
  named?: { s: string; h: string };
  /** The sum or count as the statement writes it. */
  aggText: string;
  card: boolean;
  /** One domain, or two: a product (`DOM₁ ×ˢ DOM₂`, one bound pair) or a sum of sums. */
  doms: KernelDomain[];
  form: "single" | "product" | "double";
  /** The filter's condition and the term ("1" for a count), as written and with the variables replaced. */
  condText?: string;
  cond?: Sub;
  termText: string;
  term: Sub;
  /** The conclusion with the sum replaced by a text. */
  conclusion: (x: string) => string;
}

const OPEN = "({[⟨";
const CLOSE = ")}]⟩";

function stripParens(text: string): string {
  let t = text.trim();
  for (;;) {
    if (!t.startsWith("(") || !t.endsWith(")")) return t;
    if (closing(t, 0) !== t.length - 1) return t;
    t = t.slice(1, -1).trim();
  }
}

/** The index of the bracket closing the one at `open`. */
function closing(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (OPEN.includes(text[i])) depth++;
    else if (CLOSE.includes(text[i]) && --depth === 0) return i;
  }
  return -1;
}

/** The bracket opening the group that closes at `close`. */
function opening(text: string, close: number): number {
  let depth = 0;
  for (let i = close; i >= 0; i--) {
    if (CLOSE.includes(text[i])) depth++;
    else if (OPEN.includes(text[i]) && --depth === 0) return i;
  }
  return -1;
}

/** The first `sep` outside brackets, from `from` on. */
function topIndex(text: string, sep: string, from = 0): number {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    if (OPEN.includes(text[i])) depth++;
    else if (CLOSE.includes(text[i])) depth--;
    else if (depth === 0 && text.startsWith(sep, i)) return i;
  }
  return -1;
}

/** A variable replaced in a text (not a field of it — `q.1` — but `p.Prime` is the variable). */
const withVar = (text: string, v: string, to: string) => text.replace(new RegExp(`(?<![A-Za-z0-9_'.])${v}(?![A-Za-z0-9_']|\\.(?!Prime))`, "g"), to);

/**
 * The bound variable(s) of a `fun … =>` or a `∑ … ∈`: one name (for a pair: its `.1` / `.2`), or a pattern
 * `(a, b)` / `⟨a, b⟩`. Gives the function replacing them in a text.
 */
function readBinder(text: string, arity: number): ((body: string) => Sub) | undefined {
  const t = text.trim();
  const name = new RegExp(String.raw`^\(?\s*(${ID})\s*(?::\s*ℕ(?:\s*×\s*ℕ)?\s*)?\)?$`).exec(t);
  if (name) {
    const v = name[1];
    if (arity === 1) return (body) => (vars) => withVar(body, v, vars[0]);
    return (body) => (vars) => body.replace(new RegExp(`(?<![A-Za-z0-9_'.])${v}\\.(1|2|fst|snd)(?![A-Za-z0-9_'])`, "g"), (_, k) => (k === "1" || k === "fst" ? vars[0] : vars[1]));
  }
  const pattern = new RegExp(String.raw`^[(⟨]\s*(${ID})\s*,\s*(${ID})\s*[)⟩]$`).exec(t);
  if (pattern && arity === 2 && pattern[1] !== pattern[2]) return (body) => (vars) => withVar(withVar(body, pattern[1], `\u0001`), pattern[2], vars[1]).replaceAll("\u0001", vars[0]);
  return undefined;
}

/** `Nat.Prime X` / `X.Prime` in a text: where, and X. */
function primeUses(text: string): Array<{ start: number; end: number; arg: string }> {
  const out: Array<{ start: number; end: number; arg: string }> = [];
  for (const m of text.matchAll(/Nat\.Prime\s*/g)) {
    const from = m.index! + m[0].length;
    if (text[from] === "(") {
      const close = closing(text, from);
      if (close > 0) out.push({ start: m.index!, end: close + 1, arg: text.slice(from, close + 1) });
    } else {
      const id = /^[A-Za-z_][A-Za-z0-9_']*/.exec(text.slice(from));
      if (id) out.push({ start: m.index!, end: from + id[0].length, arg: id[0] });
    }
  }
  for (const m of text.matchAll(/\.Prime(?![A-Za-z0-9_'])/g)) {
    const end = m.index!;
    if (text.slice(Math.max(0, end - 3), end) === "Nat") continue;
    if (text[end - 1] === ")") {
      const open = opening(text, end - 1);
      if (open >= 0) out.push({ start: open, end: end + m[0].length, arg: text.slice(open, end) });
    } else {
      const id = /[A-Za-z_][A-Za-z0-9_']*$/.exec(text.slice(0, end));
      if (id) out.push({ start: end - id[0].length, end: end + m[0].length, arg: id[0] });
    }
  }
  return out.sort((x, y) => x.start - y.start);
}

/** The text with every `Nat.Prime X` replaced. */
function mapPrimes(text: string, to: (arg: string) => string): string {
  let out = "";
  let at = 0;
  for (const u of primeUses(text)) {
    out += text.slice(at, u.start) + to(u.arg);
    at = u.end;
  }
  return out + text.slice(at);
}

/** The variables' stand-ins when a text is only looked at. */
const VARS = ["va", "vb"];

/** Only numbers, the variables (replaced by `va`, `vb`) and what the kernel computes. */
function kernelText(text: string, primes = false): boolean {
  let t = primes ? mapPrimes(text, (arg) => ` (${arg} = 0) `) : text;
  t = t.replace(/[A-Za-z_][A-Za-z0-9_'.]*/g, (name) => (KERNEL_NAMES.has(name) || VARS.includes(name) ? " " : name));
  return /^[\d\s+\-*/%^()=≠<≤>≥∣∧∨¬↔→,]*$/.test(t);
}

function readDomain(text: string): KernelDomain | undefined {
  const t = stripParens(text);
  const r = /^Finset\.range\s+(\d+)$/.exec(t);
  if (r) return { text: t, kind: "range", lo: 0, hi: Number(r[1]) - 1 };
  const i = /^Finset\.(Icc|Ico|Ioc|Ioo)\s+(\d+)\s+(\d+)$/.exec(t);
  if (!i) return undefined;
  const kind = i[1] as KernelDomain["kind"];
  const [a, b] = [Number(i[2]), Number(i[3])];
  return { text: t, kind, lo: kind === "Ioc" || kind === "Ioo" ? a + 1 : a, hi: kind === "Ico" || kind === "Ioo" ? b - 1 : b };
}

function readDomains(text: string): KernelDomain[] | undefined {
  const t = stripParens(text);
  const x = topIndex(t, "×ˢ");
  if (x < 0) {
    const d = readDomain(t);
    return d && [d];
  }
  const [d1, d2] = [readDomain(t.slice(0, x)), readDomain(t.slice(x + 2))];
  return d1 && d2 ? [d1, d2] : undefined;
}

function readSet(text: string): { doms: KernelDomain[]; condText?: string; cond?: Sub } | undefined {
  const t = stripParens(text);
  const plain = readDomains(t);
  if (plain) return { doms: plain };
  const FUN = String.raw`\(\s*fun\s+(.+?)\s*=>\s*(.+)\)`;
  const post = new RegExp(String.raw`^(.+?)\.filter\s*${FUN}$`).exec(t);
  const pre = new RegExp(String.raw`^Finset\.filter\s*${FUN}\s*(\(.+\))$`).exec(t);
  const builder = /^\{\s*(.+?)\s*∈\s*(.+?)\s*\|\s*(.+)\}$/.exec(t);
  // `.filter Nat.Prime`: the condition without a variable of its own
  const bare = /^(.+?)\.filter\s+Nat\.Prime$/.exec(t) ?? /^Finset\.filter\s+Nat\.Prime\s*(\(.+\))$/.exec(t);
  if (bare) {
    const doms = readDomains(bare[1]);
    return doms?.length === 1 ? { doms, condText: "Nat.Prime", cond: (vars) => `Nat.Prime ${vars[0]}` } : undefined;
  }
  // the three ways of writing a filter; the first that reads (a function written before its set also ends in a bracket)
  for (const [d, binder, condText] of [pre && [pre[3], pre[1], pre[2]], post && [post[1], post[2], post[3]], builder && [builder[2], builder[1], builder[3]]].filter(Boolean) as string[][]) {
    const doms = readDomains(d);
    const sub = doms && readBinder(binder, doms.length);
    if (!doms || !sub) continue;
    const cond = sub(condText.trim());
    if (kernelText(cond(VARS), true)) return { doms, condText: condText.trim(), cond };
  }
  return undefined;
}

/** The sum or count in a text: where it starts and ends. */
function findAggregate(text: string): { start: number; end: number; card: boolean } | undefined {
  const sum = text.indexOf("∑");
  if (sum >= 0) {
    // one sum, or a sum of sums; the term runs to the end of its bracket, or to the first operator that binds weaker than ∑ (precedence 67)
    let comma = topIndex(text, ",", sum);
    if (comma < 0) return undefined;
    const second = text.indexOf("∑", sum + 1);
    if (second >= 0) {
      if (text.slice(comma + 1, second).trim() || text.indexOf("∑", second + 1) >= 0) return undefined;
      comma = topIndex(text, ",", second);
      if (comma < 0) return undefined;
    }
    let depth = 0;
    let end = text.length;
    for (let i = comma + 1; i < text.length; i++) {
      const c = text[i];
      if (OPEN.includes(c)) depth++;
      else if (CLOSE.includes(c)) {
        if (--depth < 0) {
          end = i;
          break;
        }
      } else if (depth === 0 && "+-=≠<≤>≥∣∧∨↔→".includes(c)) {
        end = i;
        break;
      }
    }
    return { start: sum, end, card: false };
  }
  const post = /\)\s*\.card\b/.exec(text);
  if (post) {
    const close = post.index;
    const open = opening(text, close);
    if (open < 0 || /\.card\b/.test(text.slice(close + post[0].length))) return undefined;
    return { start: open, end: close + post[0].length, card: true };
  }
  const pre = /Finset\.card\s*\(/.exec(text);
  if (pre) {
    const close = closing(text, pre.index + pre[0].length - 1);
    return close < 0 ? undefined : { start: pre.index, end: close + 1, card: true };
  }
  return undefined;
}

export function kernelSumShape(theoremType: string): KernelSumShape | undefined {
  const t = theoremType.trim();
  let named: KernelSumShape["named"];
  let aggText: string;
  let conclusion: KernelSumShape["conclusion"];
  let card: boolean;
  const hyp = new RegExp(String.raw`^\(\s*(${ID})\s*:\s*ℕ\s*\)\s*\(\s*(${ID})\s*:\s*\1\s*=\s*(.+)\)\s*:\s*([^:]+)$`).exec(t);
  if (hyp) {
    const [, s, h, agg, goal] = hyp;
    const found = findAggregate(agg);
    if (!found || agg.slice(0, found.start).trim() || agg.slice(found.end).trim()) return undefined;
    if (!kernelText(withVar(goal, s, "va")) || withVar(goal, s, "va") === goal) return undefined;
    named = { s, h };
    aggText = agg.trim();
    card = found.card;
    conclusion = (x) => withVar(goal.trim(), s, x);
  } else {
    if (!t.startsWith(":")) return undefined;
    const goal = t.slice(1).trim();
    const found = findAggregate(goal);
    if (!found) return undefined;
    const [before, after] = [goal.slice(0, found.start), goal.slice(found.end)];
    if (!kernelText(before + " 0 " + after) || !(before + after).trim()) return undefined;
    aggText = goal.slice(found.start, found.end).trim();
    card = found.card;
    conclusion = (x) => `${before}${x} ${after}`.trim();
  }

  let set: ReturnType<typeof readSet>;
  let form: KernelSumShape["form"];
  let termText = "1";
  let term: Sub = () => "1";
  if (card) {
    const inner = /^Finset\.card\s*(\(.+\))$/.exec(aggText) ?? /^(\(.+\))\s*\.card$/.exec(aggText);
    if (!inner) return undefined;
    set = readSet(inner[1]);
    if (!set?.cond) return undefined;
    form = set.doms.length === 2 ? "product" : "single";
  } else {
    const head = /^∑\s+(.+?)\s+∈\s+(.+)$/.exec(aggText);
    if (!head) return undefined;
    const comma = topIndex(head[2], ",");
    if (comma < 0) return undefined;
    set = readSet(head[2].slice(0, comma));
    if (!set) return undefined;
    const rest = head[2].slice(comma + 1).trim();
    const nested = /^∑\s+(.+?)\s+∈\s+(.+)$/.exec(rest);
    if (nested) {
      // a sum of sums over two plain domains
      const comma2 = topIndex(nested[2], ",");
      const second = comma2 < 0 ? undefined : readDomain(nested[2].slice(0, comma2));
      const [v1, v2] = [head[1].trim(), nested[1].trim()];
      const name = new RegExp(`^${ID}$`);
      if (!second || set.doms.length !== 1 || set.cond || !name.test(v1) || !name.test(v2) || v1 === v2) return undefined;
      const text = nested[2].slice(comma2 + 1).trim();
      termText = text;
      // the outer variable first, by a mark the inner replacement cannot touch
      term = (vars) => withVar(withVar(text, v1, "\u0002"), v2, vars[1]).replaceAll("\u0002", vars[0]);
      set = { doms: [set.doms[0], second] };
      form = "double";
    } else {
      const sub = readBinder(head[1], set.doms.length);
      if (!sub) return undefined;
      termText = rest;
      term = sub(rest);
      form = set.doms.length === 2 ? "product" : "single";
    }
    if (!termText || !kernelText(term(VARS))) return undefined;
  }
  const sizes = set.doms.map((d) => d.hi + 1);
  if (set.doms.some((d) => d.hi < d.lo) || sizes[0] > KERNEL_SUM_MAX_RANGE || sizes.reduce((x, y) => x * y, 1) > (sizes.length === 2 ? KERNEL_SUM_MAX_PAIRS : KERNEL_SUM_MAX_RANGE)) return undefined;
  // powers: a written exponent up to 10 000; an exponent that is not a number (a variable) only over short ranges
  for (const m of `${termText} ${set.condText ?? ""}`.matchAll(/\^\s*(\d+)?/g)) {
    if (m[1] === undefined ? Math.max(...sizes) > KERNEL_SUM_POWER_RANGE : Number(m[1]) > 10_000) return undefined;
  }
  const shape: KernelSumShape = { named, aggText, card, doms: set.doms, form, condText: set.condText, cond: set.cond, termText, term, conclusion };
  if (primeBound(shape) === null) return undefined;
  return shape;
}

/** How many numbers the kernel walks through: the range, or the product of the two. */
export function kernelSumSize(s: Pick<KernelSumShape, "doms">): number {
  return s.doms.reduce((n, d) => n * (d.hi + 1), 1);
}

/**
 * With `Nat.Prime X` in the condition: a number above every X (undefined when there is none; null when
 * an X is not the variable or linear in the variables, or the numbers are too many).
 */
function primeBound(s: Pick<KernelSumShape, "doms" | "cond">): number | undefined | null {
  if (!s.cond) return undefined;
  const uses = primeUses(s.cond(VARS));
  if (!uses.length) return undefined;
  let bound = 0;
  for (const u of uses) {
    if (!/^[\d\s+*()]*$/.test(u.arg.replace(/v[ab]/g, ""))) return null;
    // linear: every product has a written number on one side (omega proves X below the bound)
    if ((u.arg.match(/\*/g) ?? []).length !== (u.arg.match(/\d\s*\*|\*\s*\d/g) ?? []).length) return null;
    const top = evalNatExpr(u.arg.replace(/va/g, `(${s.doms[0].hi})`).replace(/vb/g, `(${s.doms[1]?.hi ?? 0})`));
    if (top === undefined || top >= BigInt(KERNEL_SUM_PRIME_BOUND)) return null;
    bound = Math.max(bound, Number(top) + 1);
  }
  return kernelSumSize(s) > KERNEL_SUM_PRIME_RANGE ? null : bound;
}

export function kernelSumScripts(theoremType: string): string[] {
  const s = kernelSumShape(theoremType);
  if (!s) return [];
  const two = s.doms.length === 2;
  const sizes = s.doms.map((d) => d.hi + 1);
  const B = kernelSumSize(s);
  const memOf = (d: KernelDomain, a: string) =>
    ({ range: "", Icc: `${d.lo} ≤ ${a} ∧ ${a} ≤ ${d.hi}`, Ico: `${d.lo} ≤ ${a} ∧ ${a} < ${d.hi + 1}`, Ioc: `${d.lo - 1} < ${a} ∧ ${a} ≤ ${d.hi}`, Ioo: `${d.lo - 1} < ${a} ∧ ${a} < ${d.hi + 1}` })[d.kind];
  const mem = (vars: string[]) => s.doms.map((d, i) => memOf(d, vars[i])).filter(Boolean).join(" ∧ ");
  const plain = s.doms.every((d) => d.kind === "range");
  // Nat.Prime: the statement's own word, or what the kernel is given in its place
  const bound = primeBound(s) ?? 0;
  let R = Math.ceil(Math.sqrt(bound));
  while (R * R < bound) R++;
  // trial division as a recursion on Booleans (Nat.blt, %): a composite number stops at its smallest factor. The same test
  // as a proposition (`∀ dv < R, 2 ≤ dv → dv * dv ≤ x → ¬ dv ∣ x`, its Decidable instance) cost the kernel 0.4 ms a step and
  // ran the VM out of memory at 10 000 numbers.
  const chk = (x: string, dv: string) => `(Nat.blt ${dv} 2 || Nat.blt ${x} (${dv} * ${dv}) || Nat.blt 0 (${x} % ${dv}))`;
  // the divisors in rising order from the outermost step (dv = R - 1 - i), the check before the rest: a factor found ends the recursion
  // (with `acc && check` every number unfolded all R steps: 10 000 numbers took 13 s)
  const trial = (x: string) => `Nat.rec (motive := fun _ => Bool) true (fun i acc => ${chk(x, `(${R - 1} - i)`)} && acc)`;
  const test = (x: string) => `(2 ≤ ${x} ∧ ${trial(x)} ${R} = true)`;
  const condAt = (vars: string[], forKernel: boolean) => (forKernel ? mapPrimes(s.cond!(vars), test) : s.cond!(vars));
  const termAt = (vars: string[]) => (s.card ? "1" : `(${s.term(vars)})`);
  const inner = (vars: string[], forKernel: boolean) => (s.cond ? `(if ${condAt(vars, forKernel)} then ${termAt(vars)} else 0)` : termAt(vars));
  /** The summand at a, or at (a, b): 0 outside the domains. */
  const at = (vars: string[], forKernel: boolean) => (plain ? inner(vars, forKernel) : `(if ${mem(vars)} then ${inner(vars, forKernel)} else 0)`);
  /** The summand at the number t of the one range: the pair (t / B₂, t % B₂). */
  const flat = (t: string, forKernel: boolean) => at(two ? [`(${t} / ${sizes[1]})`, `(${t} % ${sizes[1]})`] : [t], forKernel);
  const primeArgs = bound ? [...new Set(primeUses(s.cond!(two ? [`(a / ${sizes[1]})`, `(a % ${sizes[1]})`] : ["a"])).map((u) => u.arg))] : [];

  // the range as K pieces of PIECE and a rest: a recursion over the pieces of a recursion over one piece — the kernel refuses
  // a recursion a few thousand deep, and a line of the proof per piece made its length grow with the square of the range
  const K = Math.floor(B / PIECE);
  const rest = B - K * PIECE;
  const REC = "Nat.rec (motive := fun _ => ℕ) 0";
  const innerRec = (o: string) => `${REC} (fun x acc => acc + G (${o} + x))`;
  const outerRec = `${REC} (fun j acc => acc + ${innerRec(`${PIECE} * j`)} ${PIECE})`;
  const range = (v: string, n: number | string) => `∑ ${v} ∈ Finset.range ${n}, `;
  const memLemmas = [...new Set(s.doms.map((d) => `Finset.mem_${d.kind}`))];
  const pointwise = bound ? (v: string, h: string) => `hbody ${v} (Finset.mem_range.1 ${h})` : (v: string) => `(hG ${v}).symm`;
  const rewrites = [...(s.card ? ["Finset.card_eq_sum_ones"] : []), ...(s.cond ? ["Finset.sum_filter"] : []), ...(s.form === "product" ? ["Finset.sum_product"] : []), ...(!two && !plain ? ["hI"] : [])];

  const lines = [
    ...(!two && !plain
      ? [
          `have hI : ∀ g : ℕ → ℕ, ∑ a ∈ ${s.doms[0].text}, g a = ${range("a", B)}(if ${mem(["a"])} then g a else 0) := by`,
          `  intro g`,
          `  rw [← Finset.sum_filter]`,
          `  refine Finset.sum_congr ?_ (fun _ _ => rfl)`,
          `  ext a`,
          `  simp only [${memLemmas.join(", ")}, Finset.mem_filter, Finset.mem_range]`,
          `  omega`,
        ]
      : []),
    ...(two && !plain
      ? [
          `have hI : ∀ g : ℕ → ℕ → ℕ, ∑ a ∈ ${s.doms[0].text}, ∑ b ∈ ${s.doms[1].text}, g a b = ${range("a", sizes[0])}${range("b", sizes[1])}(if ${mem(["a", "b"])} then g a b else 0) := by`,
          `  intro g`,
          `  rw [← Finset.sum_product' (Finset.range ${sizes[0]}) (Finset.range ${sizes[1]}) (fun a b => if ${mem(["a", "b"])} then g a b else 0), ← Finset.sum_product' (${s.doms[0].text}) (${s.doms[1].text}) g, ← Finset.sum_filter]`,
          `  refine Finset.sum_congr ?_ (fun _ _ => rfl)`,
          `  ext ⟨a, b⟩`,
          `  simp only [Finset.mem_product, ${[...new Set([...memLemmas, "Finset.mem_range"])].join(", ")}, Finset.mem_filter]`,
          `  omega`,
        ]
      : []),
    ...(two
      ? [
          `have hdm : ∀ n x : ℕ, x < ${sizes[1]} → (n * ${sizes[1]} + x) / ${sizes[1]} = n ∧ (n * ${sizes[1]} + x) % ${sizes[1]} = x := by`,
          `  intro n x h`,
          `  constructor <;> omega`,
          `have hF : ∀ (F : ℕ → ℕ → ℕ) (n : ℕ), ${range("a", "n")}${range("b", sizes[1])}F a b = ${range("t", `(n * ${sizes[1]})`)}F (t / ${sizes[1]}) (t % ${sizes[1]}) := by`,
          `  intro F n`,
          `  induction n with`,
          `  | zero => rw [Nat.zero_mul, Finset.sum_range_zero, Finset.sum_range_zero]`,
          `  | succ k ih =>`,
          `    rw [Finset.sum_range_succ (fun a => ${range("b", sizes[1])}F a b) k, Nat.succ_mul, Finset.sum_range_add (fun t => F (t / ${sizes[1]}) (t % ${sizes[1]})) (k * ${sizes[1]}) ${sizes[1]}, ih]`,
          `    exact congrArg (HAdd.hAdd _) (Finset.sum_congr rfl (fun x hx => by rw [(hdm k x (Finset.mem_range.1 hx)).1, (hdm k x (Finset.mem_range.1 hx)).2]))`,
        ]
      : []),
    ...(bound
      ? [
          `have hchk : ∀ x dv : ℕ, ${chk("x", "dv")} = true ↔ (dv < 2 ∨ x < dv * dv ∨ x % dv ≠ 0) := by`,
          `  intro x dv`,
          `  first | (simp only [Bool.or_eq_true, Nat.blt_eq, Nat.pos_iff_ne_zero, or_assoc]; done) | (simp [Nat.pos_iff_ne_zero, or_assoc]; done) | (simp; omega)`,
          `have hrec : ∀ x n : ℕ, ${trial("x")} n = true ↔ ∀ i : ℕ, i < n → ${chk("x", `(${R - 1} - i)`)} = true := by`,
          `  intro x n`,
          `  induction n with`,
          `  | zero => exact ⟨fun _ i h => absurd h (Nat.not_lt_zero i), fun _ => rfl⟩`,
          `  | succ k ih =>`,
          `    show (${chk("x", `(${R - 1} - k)`)} && ${trial("x")} k) = true ↔ _`,
          `    rw [Bool.and_eq_true, ih]`,
          `    constructor`,
          `    · rintro ⟨h1, h2⟩ i hi`,
          `      rcases Nat.lt_succ_iff_lt_or_eq.1 hi with h | h`,
          `      · exact h2 i h`,
          `      · rw [h]`,
          `        exact h1`,
          `    · intro h`,
          `      exact ⟨h k (Nat.lt_succ_self k), fun i hi => h i (Nat.lt_succ_of_lt hi)⟩`,
          `have hpr : ∀ x : ℕ, x < ${bound} → (Nat.Prime x ↔ ${test("x")}) := by`,
          `  intro x hx`,
          `  rw [Nat.prime_def_le_sqrt, hrec]`,
          `  constructor`,
          `  · rintro ⟨h2, h⟩`,
          `    have hall : ∀ dv : ℕ, dv < 2 ∨ x < dv * dv ∨ x % dv ≠ 0 := by`,
          `      intro dv`,
          `      by_cases h1 : dv < 2`,
          `      · exact Or.inl h1`,
          `      by_cases h3 : x < dv * dv`,
          `      · exact Or.inr (Or.inl h3)`,
          `      exact Or.inr (Or.inr (fun h0 => h dv (by omega) (Nat.le_sqrt.2 (by omega)) (Nat.dvd_of_mod_eq_zero h0)))`,
          `    exact ⟨h2, fun i _ => (hchk x _).2 (hall _)⟩`,
          `  · rintro ⟨h2, h⟩`,
          `    refine ⟨h2, fun dv hd hds hdvd => ?_⟩`,
          `    have h1 := Nat.le_sqrt.1 hds`,
          `    have hlt : dv < ${R} := by`,
          `      by_contra hc`,
          `      have h3 : ${R} * ${R} ≤ dv * dv := Nat.mul_le_mul (Nat.le_of_not_lt hc) (Nat.le_of_not_lt hc)`,
          `      omega`,
          `    have h5 := h (${R - 1} - dv) (by omega)`,
          `    rw [show ${R - 1} - (${R - 1} - dv) = dv from by omega] at h5`,
          `    rcases (hchk x dv).1 h5 with h4 | h4 | h4`,
          `    · omega`,
          `    · omega`,
          `    · exact h4 (Nat.mod_eq_zero_of_dvd hdvd)`,
        ]
      : []),
    `obtain ⟨G, c, hG, hc, hfin⟩ : ∃ (G : ℕ → ℕ) (c : ℕ), (∀ a : ℕ, G a = ${flat("a", true)}) ∧ ${outerRec} ${K} + ${innerRec(`${PIECE} * ${K}`)} ${rest} = c ∧ (${s.conclusion("c")}) :=`,
    `  ⟨fun a => ${flat("a", true)}, _, fun _ => rfl, rfl, by decide +kernel⟩`,
    `have hS' : ∀ o m : ℕ, ∑ x ∈ Finset.range m, G (o + x) = ${innerRec("o")} m := by`,
    `  intro o m`,
    `  induction m with`,
    `  | zero => exact Finset.sum_range_zero _`,
    `  | succ k ih => rw [Finset.sum_range_succ, ih]`,
    `have hS2 : ∀ k : ℕ, ∑ a ∈ Finset.range (${PIECE} * k), G a = ${outerRec} k := by`,
    `  intro k`,
    `  induction k with`,
    `  | zero => exact Finset.sum_range_zero _`,
    `  | succ k ih => rw [Nat.mul_succ, Finset.sum_range_add, ih, hS' (${PIECE} * k) ${PIECE}]`,
    `have hsum : ${range("a", B)}G a = c := (Finset.sum_range_add G (${PIECE} * ${K}) ${rest}).trans (by rw [hS2 ${K}, hS' (${PIECE} * ${K}) ${rest}]; exact hc)`,
    ...(bound
      ? [
          `have hbody : ∀ a : ℕ, a < ${B} → ${flat("a", false)} = G a := by`,
          `  intro a ha`,
          `  rw [hG a]`,
          `  simp only [${primeArgs.map((x) => `hpr ${x} (by omega)`).join(", ")}]`,
        ]
      : []),
    `have hval : ${s.aggText} = c := by`,
    ...(rewrites.length ? [`  rw [${rewrites.join(", ")}]`] : []),
    two
      ? `  exact ${plain ? "" : `(hI (fun a b => ${inner(["a", "b"], false)})).trans (`}(hF (fun a b => ${at(["a", "b"], false)}) ${sizes[0]}).trans ((Finset.sum_congr rfl (fun t ht => ${pointwise("t", "ht")})).trans hsum)${plain ? "" : ")"}`
      : `  exact (Finset.sum_congr rfl (fun a ha => ${pointwise("a", "ha")})).trans hsum`,
    ...(s.named ? [`have hSv := ${s.named.h}.trans hval`, `subst hSv`, `exact hfin`] : [`rw [hval]`, `exact hfin`]),
  ];
  return [lines.join("\n")];
}

/** A sum this route is the first to try: long enough that the automation's tactics do not add it up. */
export function kernelSumFits(theoremType: string): boolean {
  const s = kernelSumShape(theoremType);
  return !!s && kernelSumSize(s) >= KERNEL_SUM_MIN_RANGE;
}
