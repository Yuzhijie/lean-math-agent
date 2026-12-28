/**
 * A sum (or the number) of the residues of a given multiplicative order
 * (2026-12-28: the sum of the squares of the primitive roots modulo 2027, modulo 2027 — 2026. The
 * proof by parts was left with 4 ^ 1013 = 1 in ZMod 2027; `orderOf` is nothing the kernel computes).
 *
 * The statement:
 *
 *   (S : ℕ) (hS : S = ∑ a ∈ (Finset.Icc 1 2026).filter (fun a : ℕ => orderOf (a : ZMod 2027) = 2026), a ^ 2)
 *     : S % 2027 = 2026
 *
 * (also without S: `(∑ …, a ^ 2) % 2027 = 2026`, `(∑ …, a ^ 2) = V`, and `(….filter …).card = V`).
 *
 * In any monoid, orderOf x = D exactly when x ^ D = 1 and x ^ (D / q) ≠ 1 for every prime q dividing D
 * (orderOf_eq_of_pow_and_pow_div_prime one way, pow_ne_one_of_lt_orderOf the other). For x the cast
 * of a natural number these are conditions on a ^ e % P, which the kernel computes; so the filter
 * becomes a decidable one, the sum a sum over a range of `if … then term else 0`, and the kernel adds
 * it up in pieces of 500 (`decide +kernel`). The summand goes by a name G: Lean's whnf starts
 * computing a closed sum under a number operation (see quadratic-count.ts).
 * The program computes the sum first; no script when the stated conclusion is false.
 */
import { evalNatExpr } from "./nat-expr";

export const ORDER_SUM_MAX_RANGE = 6000;
export const ORDER_SUM_HEARTBEATS = 400_000;
const PIECE = 500;
const ID = "[A-Za-z_][A-Za-z0-9_']*";

export interface OrderSumShape {
  /** `S` and `hS` when the sum is given a name by a hypothesis. */
  named?: { s: string; h: string };
  /** The sum (or the `.card`) as the statement writes it. */
  sumText: string;
  /** The filter as the statement writes it. */
  filterText: string;
  /** The domain as the statement writes it, and its bounds lo ≤ a ≤ hi. */
  domainText: string;
  icc: boolean;
  lo: number;
  hi: number;
  /** The filter's variable and its condition, as written. */
  filterVar: string;
  predText: string;
  modulus: number;
  order: number;
  /** The sum's variable and term ("1" for a `.card`). */
  sumVar: string;
  term: string;
  card: boolean;
  /** The conclusion about the sum S: S % mod = value, or S = value. */
  mod?: bigint;
  value: bigint;
  /** The conclusion with the sum replaced by a variable name. */
  conclusion: (s: string) => string;
}

function stripParens(text: string): string {
  let t = text.trim();
  for (;;) {
    if (!t.startsWith("(") || !t.endsWith(")")) return t;
    let depth = 0;
    for (let i = 0; i < t.length - 1; i++) {
      if (t[i] === "(") depth++;
      else if (t[i] === ")" && --depth === 0) return t;
    }
    t = t.slice(1, -1).trim();
  }
}

/** The first `sep` outside parentheses. */
function indexTop(text: string, sep: string): number {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")") depth--;
    else if (depth === 0 && text.startsWith(sep, i)) return i;
  }
  return -1;
}

const withVar = (text: string, v: string, to: string) => text.replace(new RegExp(`(?<![A-Za-z0-9_'.])${v}(?![A-Za-z0-9_'])`, "g"), to);

function primeFactors(n: number): number[] {
  const out: number[] = [];
  for (let d = 2; d * d <= n; d++) while (n % d === 0) (out.push(d), (n /= d));
  if (n > 1) out.push(n);
  return out;
}

type Filter = Pick<OrderSumShape, "filterText" | "domainText" | "icc" | "lo" | "hi" | "filterVar" | "predText" | "modulus" | "order">;

function readFilter(text: string): Filter | undefined {
  const t = stripParens(text);
  const DOM = String.raw`(Finset\.Icc\s+\d+\s+\d+|Finset\.range\s+\d+)`;
  const FUN = String.raw`\(\s*fun\s+(${ID})\s*(?::\s*ℕ\s*)?=>\s*(.+)\)`;
  const post = new RegExp(String.raw`^\(?\s*${DOM}\s*\)?\s*\.filter\s*${FUN}$`).exec(t);
  // written before its set, the function must say its variable is a natural number (else `(a : ZMod P)` makes it a residue)
  const pre = new RegExp(String.raw`^Finset\.filter\s*\(\s*fun\s+(${ID})\s*:\s*ℕ\s*=>\s*(.+)\)\s*\(\s*${DOM}\s*\)$`).exec(t);
  let domainText: string, filterVar: string, predText: string;
  if (post) [, domainText, filterVar, predText] = post;
  else if (pre) [, filterVar, predText, domainText] = pre;
  else return undefined;
  predText = predText.trim();
  const p = new RegExp(String.raw`^orderOf\s*\(\s*(?:${filterVar}|\(\s*${filterVar}\s*:\s*ℕ\s*\))\s*:\s*ZMod\s+(\d+)\s*\)\s*=\s*(\d+)$`).exec(predText);
  if (!p) return undefined;
  const modulus = Number(p[1]);
  const order = Number(p[2]);
  const nums = domainText.match(/\d+/g)!.map(Number);
  const icc = domainText.startsWith("Finset.Icc");
  const [lo, hi] = icc ? nums : [0, nums[0] - 1];
  if (!(modulus >= 2 && modulus <= 1_000_000 && order >= 2 && order <= 1_000_000 && hi >= lo && hi < ORDER_SUM_MAX_RANGE)) return undefined;
  return { filterText: t, domainText, icc, lo, hi, filterVar, predText, modulus, order };
}

export function orderSumShape(theoremType: string): OrderSumShape | undefined {
  let t = theoremType.trim();
  let named: OrderSumShape["named"];
  let sumText: string;
  let conclusionText: string;
  const hyp = new RegExp(String.raw`^\(\s*(${ID})\s*:\s*ℕ\s*\)\s*\(\s*(${ID})\s*:\s*\1\s*=\s*(.+)\)\s*:\s*([^:]+)$`).exec(t);
  if (hyp) {
    named = { s: hyp[1], h: hyp[2] };
    sumText = hyp[3].trim();
    conclusionText = hyp[4].trim();
  } else {
    if (!t.startsWith(":")) return undefined;
    t = t.slice(1).trim();
    // (SUM) % M = r, (SUM) = v, or FILTER.card = v
    const close = t.startsWith("(") ? (() => {
      let depth = 0;
      for (let i = 0; i < t.length; i++) {
        if (t[i] === "(") depth++;
        else if (t[i] === ")" && --depth === 0) return i;
      }
      return -1;
    })() : -1;
    if (close < 0) return undefined;
    const card = /^\s*\.card\b/.exec(t.slice(close + 1));
    const end = close + 1 + (card ? card[0].length : 0);
    sumText = card ? t.slice(0, end) : t.slice(1, close).trim();
    conclusionText = `S0${t.slice(end)}`;
  }
  const name = named ? named.s : "S0";
  const c = new RegExp(String.raw`^${name}\s*(?:%\s*(.+?)\s*)?=\s*(.+)$`).exec(conclusionText);
  if (!c) return undefined;
  const mod = c[1] === undefined ? undefined : evalNatExpr(c[1]);
  const value = evalNatExpr(c[2]);
  if (value === undefined || (c[1] !== undefined && (mod === undefined || mod === BigInt(0)))) return undefined;

  let filter: Filter | undefined;
  let sumVar = "a";
  let term = "1";
  const cardForm = /^(.+)\.card$/.exec(sumText);
  if (cardForm && !sumText.startsWith("∑")) {
    filter = readFilter(cardForm[1]);
  } else {
    const head = new RegExp(String.raw`^∑\s+(${ID})\s+∈\s+(.+)$`).exec(sumText);
    if (!head) return undefined;
    const comma = indexTop(head[2], ",");
    if (comma < 0) return undefined;
    sumVar = head[1];
    filter = readFilter(head[2].slice(0, comma));
    term = head[2].slice(comma + 1).trim();
    // a natural-number expression in the variable
    if (!/^[\d\s+\-*^()]*$/.test(withVar(term, sumVar, "")) || evalNatExpr(withVar(term, sumVar, "(1)")) === undefined) return undefined;
  }
  if (!filter) return undefined;
  return { named, sumText, ...filter, sumVar, term, card: !!cardForm && !sumText.startsWith("∑"), mod, value, conclusion: (s) => withVar(conclusionText, name, s) };
}

function powMod(a: bigint, e: number, m: bigint): bigint {
  let acc = BigInt(1) % m;
  let b = a % m;
  for (let k = e; k > 0; k = Math.floor(k / 2), b = (b * b) % m) if (k % 2) acc = (acc * b) % m;
  return acc;
}

/** Is the order of a modulo `modulus` exactly `order`? (By the criterion the proof uses.) */
export function hasOrder(a: number, modulus: number, order: number): boolean {
  const m = BigInt(modulus);
  const one = BigInt(1) % m;
  if (powMod(BigInt(a), order, m) !== one) return false;
  return [...new Set(primeFactors(order))].every((q) => powMod(BigInt(a), order / q, m) !== one);
}

/** The sum, and the sum of each piece [o, o + len) of the range 0 … hi. */
export function orderSumValue(s: Pick<OrderSumShape, "lo" | "hi" | "modulus" | "order" | "sumVar" | "term">): { total: bigint; pieces: Array<{ o: number; len: number; c: bigint }> } | undefined {
  const pieces: Array<{ o: number; len: number; c: bigint }> = [];
  let total = BigInt(0);
  for (let o = 0; o <= s.hi; o += PIECE) {
    const len = Math.min(PIECE, s.hi + 1 - o);
    let c = BigInt(0);
    for (let a = Math.max(o, s.lo); a < o + len; a++) {
      if (!hasOrder(a, s.modulus, s.order)) continue;
      const v = evalNatExpr(withVar(s.term, s.sumVar, `(${a})`));
      if (v === undefined) return undefined;
      c += v;
    }
    pieces.push({ o, len, c });
    total += c;
  }
  return { total, pieces };
}

export function orderSumScripts(theoremType: string): string[] {
  const s = orderSumShape(theoremType);
  if (!s) return [];
  const sum = orderSumValue(s);
  if (!sum) return [];
  const { total, pieces } = sum;
  if ((s.mod === undefined ? total : total % s.mod) !== s.value) return [];
  const P = s.modulus;
  const D = s.order;
  const Z = `ZMod ${P}`;
  const factors = primeFactors(D);
  const primes = [...new Set(factors)];
  const B = s.hi + 1;
  const natPred = (a: string) => [`${a} ^ ${D} % ${P} = 1 % ${P}`, ...primes.map((q) => `${a} ^ ${D / q} % ${P} ≠ 1 % ${P}`)].join(" ∧ ");
  const inner = (a: string) => `(if ${natPred(a)} then ${withVar(s.term, s.sumVar, a)} else 0)`;
  const body = (a: string) => (s.icc ? `(if ${s.lo} ≤ ${a} ∧ ${a} ≤ ${s.hi} then ${inner(a)} else 0)` : inner(a));
  const rec = (o: number) => `Nat.rec (motive := fun _ => ℕ) 0 (fun x acc => acc + G (${o} + x))`;
  const upTo = (i: number) => pieces.slice(0, i).reduce((n, x) => n + x.c, BigInt(0));
  const w = s.filterVar;
  const hq = (i: number) => `h${i + 1}`;
  // q ∣ D with q prime: q is one of D's prime factors, one case per factor
  const cases = (k: number): string[] => {
    const settle = (hyp: string) => [`have e := (Nat.prime_dvd_prime_iff_eq hq (by norm_num)).1 ${hyp}`, `subst e`, `exact ${hq(primes.indexOf(factors[k]))}`];
    if (k === factors.length - 1) return settle("hqd");
    const bullet = (ls: string[]) => ls.map((l, i) => (i === 0 ? `· ${l}` : `  ${l}`));
    return [`rcases (Nat.Prime.dvd_mul hq).1 hqd with hd | hqd`, ...bullet(settle("hd")), ...bullet(cases(k + 1))];
  };
  const product = factors.reduceRight((acc, q, i) => (i === factors.length - 1 ? String(q) : `${q} * (${acc})`), "");

  const lines = [
    `have hord : ∀ x : ${Z}, orderOf x = ${D} ↔ (x ^ ${D} = 1${primes.map((q) => ` ∧ x ^ ${D / q} ≠ 1`).join("")}) := by`,
    `  intro x`,
    `  constructor`,
    `  · intro h`,
    `    refine ⟨?_${primes.map(() => ", ?_").join("")}⟩`,
    `    · rw [← h]`,
    `      exact pow_orderOf_eq_one x`,
    ...primes.map(() => `    · exact pow_ne_one_of_lt_orderOf (by norm_num) (by rw [h]; norm_num)`),
    `  · rintro ⟨h0${primes.map((_, i) => `, ${hq(i)}`).join("")}⟩`,
    `    refine orderOf_eq_of_pow_and_pow_div_prime (by norm_num) h0 ?_`,
    `    intro q hq hqd`,
    ...(factors.length > 1 ? [`    rw [show (${D} : ℕ) = ${product} from by norm_num] at hqd`] : []),
    ...cases(0).map((l) => `    ${l}`),
    `have hpw : ∀ a e : ℕ, ((a : ${Z}) ^ e = 1 ↔ a ^ e % ${P} = 1 % ${P}) := by`,
    `  intro a e`,
    `  rw [← ZMod.natCast_eq_natCast_iff', Nat.cast_pow, Nat.cast_one]`,
    `have hpn : ∀ a e : ℕ, ((a : ${Z}) ^ e ≠ 1 ↔ a ^ e % ${P} ≠ 1 % ${P}) := fun a e => not_congr (hpw a e)`,
    `have hpred : ∀ ${w} : ℕ, (${s.predText}) ↔ (${natPred(w)}) := by`,
    `  intro ${w}`,
    `  rw [hord, hpw${", hpn".repeat(primes.length)}]`,
    `have hfil : ${s.filterText} = (${s.domainText}).filter (fun a : ℕ => ${natPred("a")}) := Finset.filter_congr (fun ${w} _ => hpred ${w})`,
    ...(s.icc
      ? [
          `have hI : ∀ g : ℕ → ℕ, ∑ a ∈ ${s.domainText}, g a = ∑ a ∈ Finset.range ${B}, (if ${s.lo} ≤ a ∧ a ≤ ${s.hi} then g a else 0) := by`,
          `  intro g`,
          `  rw [← Finset.sum_filter]`,
          `  refine Finset.sum_congr ?_ (fun _ _ => rfl)`,
          `  ext a`,
          `  simp only [Finset.mem_Icc, Finset.mem_filter, Finset.mem_range]`,
          `  omega`,
        ]
      : []),
    `obtain ⟨G, hG${pieces.map((_, i) => `, hc${i}`).join("")}⟩ : ∃ G : ℕ → ℕ, (∀ a : ℕ, G a = ${body("a")})${pieces.map(({ o, len, c }) => ` ∧ ${rec(o)} ${len} = ${c}`).join("")} :=`,
    `  ⟨fun a => ${body("a")}, fun _ => rfl${pieces.map(() => ", by decide +kernel").join("")}⟩`,
    `have hS' : ∀ o m : ℕ, ∑ x ∈ Finset.range m, G (o + x) = Nat.rec (motive := fun _ => ℕ) 0 (fun x acc => acc + G (o + x)) m := by`,
    `  intro o m`,
    `  induction m with`,
    `  | zero => exact Finset.sum_range_zero _`,
    `  | succ k ih => rw [Finset.sum_range_succ, ih]`,
    `have hs0 : ∑ a ∈ Finset.range 0, G a = 0 := Finset.sum_range_zero _`,
    ...pieces.map(({ o, len }, i) => `have hs${i + 1} : ∑ a ∈ Finset.range ${o + len}, G a = ${upTo(i + 1)} := (Finset.sum_range_add G ${o} ${len}).trans (by rw [hs${i}, hS' ${o} ${len}, hc${i}])`),
    `have hval : ${s.sumText} = ${total} := by`,
    `  rw [hfil${s.card ? ", Finset.card_eq_sum_ones" : ""}, Finset.sum_filter${s.icc ? ", hI" : ""}]`,
    `  exact (Finset.sum_congr rfl (fun a _ => (hG a).symm)).trans hs${pieces.length}`,
    `have key : ∀ S0 : ℕ, S0 = ${total} → (${s.conclusion("S0")}) := by`,
    `  intro S0 h`,
    `  subst h`,
    `  decide`,
    s.named ? `exact key ${s.named.s} (${s.named.h}.trans hval)` : `exact key _ hval`,
  ];
  return [lines.join("\n")];
}
