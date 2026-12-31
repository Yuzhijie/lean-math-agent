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

/** Names the kernel computes on natural numbers (each checked in the VM). */
const KERNEL_NAMES = new Set(["Nat.gcd", "Nat.lcm", "Nat.Coprime", "Even", "Odd", "min", "max", "if", "then", "else"]);

export interface KernelSumShape {
  /** `S` and `hS` when a hypothesis names the sum. */
  named?: { s: string; h: string };
  /** The sum or count as the statement writes it. */
  aggText: string;
  card: boolean;
  /** The domain as written, its kind and the numbers lo ≤ a ≤ hi it holds. */
  domainText: string;
  kind: "range" | "Icc" | "Ico" | "Ioc" | "Ioo";
  lo: number;
  hi: number;
  /** The filter's condition with its variable, when there is one. */
  filter?: { variable: string; cond: string };
  /** The sum's variable and term ("1" for a count). */
  variable: string;
  term: string;
  /** The conclusion with the sum replaced by a text. */
  conclusion: (x: string) => string;
}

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
    if ("({[".includes(text[i])) depth++;
    else if (")}]".includes(text[i]) && --depth === 0) return i;
  }
  return -1;
}

/** The bracket opening the group that closes at `close`. */
function opening(text: string, close: number): number {
  let depth = 0;
  for (let i = close; i >= 0; i--) {
    if (")}]".includes(text[i])) depth++;
    else if ("({[".includes(text[i]) && --depth === 0) return i;
  }
  return -1;
}

const withVar = (text: string, v: string, to: string) => text.replace(new RegExp(`(?<![A-Za-z0-9_'.])${v}(?![A-Za-z0-9_'])`, "g"), to);

/** Only numbers, the variables and what the kernel computes. */
function kernelText(text: string, variables: string[]): boolean {
  let t = text;
  for (const v of variables) t = withVar(t, v, " ");
  t = t.replace(/[A-Za-z_][A-Za-z0-9_'.]*/g, (name) => (KERNEL_NAMES.has(name) ? " " : name));
  return /^[\d\s+\-*/%^()=≠<≤>≥∣∧∨¬↔→,]*$/.test(t);
}

type Domain = Pick<KernelSumShape, "domainText" | "kind" | "lo" | "hi">;

function readDomain(text: string): Domain | undefined {
  const t = stripParens(text);
  const r = /^Finset\.range\s+(\d+)$/.exec(t);
  if (r) return { domainText: t, kind: "range", lo: 0, hi: Number(r[1]) - 1 };
  const i = /^Finset\.(Icc|Ico|Ioc|Ioo)\s+(\d+)\s+(\d+)$/.exec(t);
  if (!i) return undefined;
  const kind = i[1] as Domain["kind"];
  const [a, b] = [Number(i[2]), Number(i[3])];
  return { domainText: t, kind, lo: kind === "Ioc" || kind === "Ioo" ? a + 1 : a, hi: kind === "Ico" || kind === "Ioo" ? b - 1 : b };
}

function readSet(text: string): (Domain & { filter?: KernelSumShape["filter"] }) | undefined {
  const t = stripParens(text);
  const plain = readDomain(t);
  if (plain) return plain;
  const FUN = String.raw`\(\s*fun\s+(${ID})\s*(?::\s*ℕ\s*)?=>\s*(.+)\)`;
  const post = new RegExp(String.raw`^(.+?)\.filter\s*${FUN}$`).exec(t);
  const pre = new RegExp(String.raw`^Finset\.filter\s*${FUN}\s*(\(.+\))$`).exec(t);
  const builder = new RegExp(String.raw`^\{\s*(${ID})\s*∈\s*(.+?)\s*\|\s*(.+)\}$`).exec(t);
  // the three ways of writing a filter; the first that reads (a function written before its set also ends in a bracket)
  for (const [d, variable, cond] of [pre && [pre[3], pre[1], pre[2]], post && [post[1], post[2], post[3]], builder && [builder[2], builder[1], builder[3]]].filter(Boolean) as string[][]) {
    const domain = readDomain(d);
    if (domain && kernelText(cond, [variable])) return { ...domain, filter: { variable, cond: cond.trim() } };
  }
  return undefined;
}

/** The sum or count in a text: where it starts and ends. */
function findAggregate(text: string): { start: number; end: number; card: boolean } | undefined {
  const sum = text.indexOf("∑");
  if (sum >= 0) {
    if (text.indexOf("∑", sum + 1) >= 0) return undefined;
    // the term runs to the end of its bracket, or to the first operator that binds weaker than the sum (precedence 67)
    let depth = 0;
    let end = text.length;
    for (let i = sum; i < text.length; i++) {
      const c = text[i];
      if ("({[".includes(c)) depth++;
      else if (")}]".includes(c)) {
        if (--depth < 0) {
          end = i;
          break;
        }
      } else if (depth === 0 && i > text.indexOf(",", sum) && text.indexOf(",", sum) >= 0 && "+-=≠<≤>≥∣∧∨↔→".includes(c)) {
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
    if (!kernelText(goal, [s]) || !new RegExp(`(?<![A-Za-z0-9_'.])${s}(?![A-Za-z0-9_'])`).test(goal)) return undefined;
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
    if (!kernelText(before + " 0 " + after, []) || !(before + after).trim()) return undefined;
    aggText = goal.slice(found.start, found.end).trim();
    card = found.card;
    conclusion = (x) => `${before}${x} ${after}`.trim();
  }

  let set: ReturnType<typeof readSet>;
  let variable = "a";
  let term = "1";
  if (card) {
    const inner = /^Finset\.card\s*(\(.+\))$/.exec(aggText) ?? /^(\(.+\))\s*\.card$/.exec(aggText);
    if (!inner) return undefined;
    set = readSet(inner[1]);
    if (!set?.filter) return undefined;
  } else {
    const head = new RegExp(String.raw`^∑\s+(${ID})\s+∈\s+(.+)$`).exec(aggText);
    if (!head) return undefined;
    let depth = 0;
    let comma = -1;
    for (let i = 0; i < head[2].length && comma < 0; i++) {
      if ("({[".includes(head[2][i])) depth++;
      else if (")}]".includes(head[2][i])) depth--;
      else if (depth === 0 && head[2][i] === ",") comma = i;
    }
    if (comma < 0) return undefined;
    variable = head[1];
    set = readSet(head[2].slice(0, comma));
    term = head[2].slice(comma + 1).trim();
    if (!term || !kernelText(term, [variable])) return undefined;
  }
  if (!set || set.hi < set.lo || set.hi >= KERNEL_SUM_MAX_RANGE) return undefined;
  // powers: a written exponent up to 10 000; an exponent that is not a number (the variable) only over a short range
  for (const m of `${term} ${set.filter?.cond ?? ""}`.matchAll(/\^\s*(\d+)?/g)) {
    if (m[1] === undefined ? set.hi >= KERNEL_SUM_POWER_RANGE : Number(m[1]) > 10_000) return undefined;
  }
  return { named, aggText, card, domainText: set.domainText, kind: set.kind, lo: set.lo, hi: set.hi, filter: set.filter, variable, term, conclusion };
}

export function kernelSumScripts(theoremType: string): string[] {
  const s = kernelSumShape(theoremType);
  if (!s) return [];
  const B = s.hi + 1;
  const mem = (a: string) =>
    ({ range: "", Icc: `${s.lo} ≤ ${a} ∧ ${a} ≤ ${s.hi}`, Ico: `${s.lo} ≤ ${a} ∧ ${a} < ${s.hi + 1}`, Ioc: `${s.lo - 1} < ${a} ∧ ${a} ≤ ${s.hi}`, Ioo: `${s.lo - 1} < ${a} ∧ ${a} < ${s.hi + 1}` })[s.kind];
  const termAt = (a: string) => (s.card ? "1" : `(${withVar(s.term, s.variable, a)})`);
  const filtered = (a: string) => (s.filter ? `(if ${withVar(s.filter.cond, s.filter.variable, a)} then ${termAt(a)} else 0)` : termAt(a));
  const body = (a: string) => (s.kind === "range" ? filtered(a) : `(if ${mem(a)} then ${filtered(a)} else 0)`);
  // the range as K pieces of PIECE and a rest: a recursion over the pieces of a recursion over one piece — the kernel refuses
  // a recursion a few thousand deep, and a line of the proof per piece made its length grow with the square of the range
  const K = Math.floor(B / PIECE);
  const rest = B - K * PIECE;
  const REC = "Nat.rec (motive := fun _ => ℕ) 0";
  const inner = (o: string) => `${REC} (fun x acc => acc + G (${o} + x))`;
  const outer = `${REC} (fun j acc => acc + ${inner(`${PIECE} * j`)} ${PIECE})`;
  const rewrites = [...(s.card ? ["Finset.card_eq_sum_ones"] : []), ...(s.filter ? ["Finset.sum_filter"] : []), ...(s.kind === "range" ? [] : ["hI"])];

  const lines = [
    ...(s.kind === "range"
      ? []
      : [
          `have hI : ∀ g : ℕ → ℕ, ∑ a ∈ ${s.domainText}, g a = ∑ a ∈ Finset.range ${B}, (if ${mem("a")} then g a else 0) := by`,
          `  intro g`,
          `  rw [← Finset.sum_filter]`,
          `  refine Finset.sum_congr ?_ (fun _ _ => rfl)`,
          `  ext a`,
          `  simp only [Finset.mem_${s.kind}, Finset.mem_filter, Finset.mem_range]`,
          `  omega`,
        ]),
    `obtain ⟨G, c, hG, hc, hfin⟩ : ∃ (G : ℕ → ℕ) (c : ℕ), (∀ a : ℕ, G a = ${body("a")}) ∧ ${outer} ${K} + ${inner(`${PIECE} * ${K}`)} ${rest} = c ∧ (${s.conclusion("c")}) :=`,
    `  ⟨fun a => ${body("a")}, _, fun _ => rfl, rfl, by decide +kernel⟩`,
    `have hS' : ∀ o m : ℕ, ∑ x ∈ Finset.range m, G (o + x) = ${inner("o")} m := by`,
    `  intro o m`,
    `  induction m with`,
    `  | zero => exact Finset.sum_range_zero _`,
    `  | succ k ih => rw [Finset.sum_range_succ, ih]`,
    `have hS2 : ∀ k : ℕ, ∑ a ∈ Finset.range (${PIECE} * k), G a = ${outer} k := by`,
    `  intro k`,
    `  induction k with`,
    `  | zero => exact Finset.sum_range_zero _`,
    `  | succ k ih => rw [Nat.mul_succ, Finset.sum_range_add, ih, hS' (${PIECE} * k) ${PIECE}]`,
    `have hsum : ∑ a ∈ Finset.range ${B}, G a = c := (Finset.sum_range_add G (${PIECE} * ${K}) ${rest}).trans (by rw [hS2 ${K}, hS' (${PIECE} * ${K}) ${rest}]; exact hc)`,
    `have hval : ${s.aggText} = c := by`,
    ...(rewrites.length ? [`  rw [${rewrites.join(", ")}]`] : []),
    `  exact (Finset.sum_congr rfl (fun a _ => (hG a).symm)).trans hsum`,
    ...(s.named ? [`have hSv := ${s.named.h}.trans hval`, `subst hSv`, `exact hfin`] : [`rw [hval]`, `exact hfin`]),
  ];
  return [lines.join("\n")];
}

/** A sum this route is the first to try: long enough that the automation's tactics do not add it up. */
export function kernelSumFits(theoremType: string): boolean {
  const s = kernelSumShape(theoremType);
  return !!s && s.hi + 1 >= KERNEL_SUM_MIN_RANGE;
}
