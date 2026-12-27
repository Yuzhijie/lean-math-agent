/**
 * Inequalities between polynomials or fractions in a few positive reals, proved by ordering the
 * variables — and the best constant of such an inequality (2026-12-27: the least λ with
 * (a² + b² + c²)/(ab + bc + ca) + λ·abc/((a + b)(b + c)(c + a)) ≥ 2 for all positive a, b, c — 8.
 * The numerator of the difference is Σ (a − b)²·ab·(a + b − c): not a sum of squares with positive
 * coefficients, nor of Schur terms, so the squares route has nothing; and nothing read a set of
 * admissible constants at all).
 *
 * The certificate: write the difference as N / D with D positive. For every order of the variables,
 * say a ≤ b ≤ c, put b = a + t₁, c = a + t₁ + t₂ with t₁, t₂ ≥ 0 and expand N: when every
 * coefficient is ≥ 0 the inequality holds on that order, and the orders cover everything. It is a
 * finite check the program makes exactly (lib/lean/geometry/poly.ts), and each order is two lines of
 * Lean: `ring` for the expansion, `positivity` for the sign. No SymPy, no search in Lean.
 *
 * Statements read (text only — the script does not depend on the goal Lean shows):
 *   (a b c : ℝ) (ha : 0 < a) (hb : 0 < b) (hc : 0 < c) : L ≥ R        (also ≤; `0 ≤ a` without fractions)
 *   : ∀ a b c : ℝ, 0 < a → 0 < b → 0 < c → L ≥ R
 *   : IsLeast {l : ℝ | ∀ a b c : ℝ, 0 < a → 0 < b → 0 < c → L(l) ≥ R} C     (IsGreatest too)
 * For the last, l must occur to the first power; C is in the set by the certificate at l = C, and
 * every admissible l is ≥ C because of one point the program finds where equality holds at l = C
 * (the point (1, 1, 1) above). No script when a coefficient is negative on some order, when no such
 * point is found among small rational ones, or when there are other hypotheses.
 */
import { parseTerm, slice, unwrap, type Node } from "../geometry/expr";
import { Frac, monoParts, NotPolynomial, Poly, toPoly, VarTable, hasNonConstDivision } from "../geometry/poly";

const ID = "[A-Za-z_][A-Za-z0-9_']*";
const MAX_VARS = 4;
const MAX_TERMS = 600;

/** Heartbeats for the scripts (`ring` on the expansions, one per order of the variables). */
export const ORDERED_HEARTBEATS = 400_000;

interface Rat {
  num: Poly;
  den: Poly;
  /** The denominators as written, with multiplicity: their product is `den`. */
  dens: string[];
}

const ONE = Poly.const(new Frac(1n));

function toRat(src: string, n: Node, vars: VarTable): Rat {
  if (!hasNonConstDivision(n)) return { num: toPoly(src, n, vars), den: ONE, dens: [] };
  switch (n.k) {
    case "paren":
    case "asc":
      return toRat(src, n.a, vars);
    case "neg": {
      const a = toRat(src, n.a, vars);
      return { ...a, num: a.num.neg() };
    }
    case "bin": {
      if (n.op === "^") {
        const e = unwrap(n.b);
        if (e.k !== "num" || !/^\d+$/.test(e.text) || Number(e.text) > 6) throw new NotPolynomial("exponent");
        const a = toRat(src, n.a, vars);
        const k = Number(e.text);
        return { num: a.num.pow(k), den: a.den.pow(k), dens: Array.from({ length: k }, () => a.dens).flat() };
      }
      const a = toRat(src, n.a, vars);
      const b = toRat(src, n.b, vars);
      if (n.op === "+" || n.op === "-") {
        const bn = n.op === "+" ? b.num : b.num.neg();
        return { num: a.num.mul(b.den).add(bn.mul(a.den)), den: a.den.mul(b.den), dens: [...a.dens, ...b.dens] };
      }
      if (n.op === "*") return { num: a.num.mul(b.num), den: a.den.mul(b.den), dens: [...a.dens, ...b.dens] };
      if (n.op === "/") {
        // a fraction under a fraction bar is not read
        if (b.dens.length) throw new NotPolynomial("nested fraction");
        return { num: a.num, den: a.den.mul(b.num), dens: [...a.dens, slice(src, unwrap(n.b))] };
      }
      throw new NotPolynomial(`operator ${n.op}`);
    }
    default:
      throw new NotPolynomial(n.k);
  }
}

/** p with some variables replaced by polynomials. */
function substitute(p: Poly, map: Map<number, Poly>): Poly {
  let out = new Poly();
  for (const [m, c] of p.terms) {
    let term = Poly.const(c);
    for (const [v, e] of monoParts(m)) term = term.mul((map.get(v) ?? Poly.variable(v)).pow(e));
    out = out.add(term);
    if (out.terms.size > 20 * MAX_TERMS) throw new NotPolynomial("too large");
  }
  return out;
}

const nonneg = (p: Poly) => [...p.terms.values()].every((c) => c.n >= 0n);

function permutations<T>(xs: T[]): T[][] {
  if (xs.length <= 1) return [xs];
  return xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((r) => [x, ...r]));
}

/** Split at the top-level arrows of an implication chain. */
function splitArrows(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let last = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if ("({[".includes(ch)) depth++;
    else if (")}]".includes(ch)) depth--;
    else if (depth === 0 && text.startsWith(" → ", i)) {
      out.push(text.slice(last, i));
      last = i + 3;
      i += 2;
    }
  }
  out.push(text.slice(last));
  return out.map((x) => x.trim());
}

export interface OrderedShape {
  kind: "plain" | "forall" | "constant";
  /** The variables, in the statement's order. */
  vars: string[];
  /** Every variable is stated > 0 (else ≥ 0). */
  strict: boolean;
  /** The inequality as written. */
  inequality: string;
  /** constant: the parameter, IsLeast or IsGreatest, and the stated constant. */
  parameter?: string;
  extremum?: "IsLeast" | "IsGreatest";
  constant?: string;
}

/** The sign condition of a variable: `0 < v`, `v > 0`, `0 ≤ v`, `v ≥ 0`. */
function signOf(h: string): { v: string; strict: boolean } | undefined {
  const t = h.replace(/^\(|\)$/g, "").trim();
  const m = new RegExp(`^(?:0 (<|≤) (${ID})|(${ID}) (>|≥) 0)$`).exec(t);
  if (!m) return undefined;
  return m[2] ? { v: m[2], strict: m[1] === "<" } : { v: m[3], strict: m[4] === ">" };
}

function forallBody(text: string): { vars: string[]; strict: boolean; inequality: string } | undefined {
  const m = new RegExp(`^∀ ((?:${ID} )+): ℝ, (.+)$`).exec(text) ?? new RegExp(`^∀ \\(((?:${ID} ?)+) : ℝ\\), (.+)$`).exec(text);
  if (!m) return undefined;
  const vars = m[1].trim().split(/\s+/);
  const parts = splitArrows(m[2]);
  const inequality = parts.pop()!;
  const signs = parts.map(signOf);
  if (signs.some((s) => !s)) return undefined;
  if (!vars.every((v) => signs.some((s) => s!.v === v)) || signs.some((s) => !vars.includes(s!.v))) return undefined;
  return { vars, strict: signs.every((s) => s!.strict), inequality };
}

export function orderedShape(theoremType: string): OrderedShape | undefined {
  const t = theoremType.replace(/\s+/g, " ").trim();
  const constant = new RegExp(`^: (IsLeast|IsGreatest) \\{(${ID}) : ℝ \\| (.+)\\} (\\(?-?[0-9]+(?: ?/ ?[0-9]+)?\\)?)$`).exec(t);
  if (constant) {
    const body = forallBody(constant[3]);
    if (!body || body.vars.includes(constant[2])) return undefined;
    return { kind: "constant", ...body, parameter: constant[2], extremum: constant[1] as "IsLeast" | "IsGreatest", constant: constant[4].replace(/^\(|\)$/g, "") };
  }
  if (t.startsWith(": ")) {
    const body = forallBody(t.slice(2));
    return body ? { kind: "forall", ...body } : undefined;
  }
  // binder groups, then the inequality
  const vars: string[] = [];
  const signs: { v: string; strict: boolean }[] = [];
  let rest = t;
  for (;;) {
    const group = new RegExp(`^\\(((?:${ID} ?)+) : ([^()]+)\\) ?`).exec(rest);
    if (!group) break;
    const names = group[1].trim().split(/\s+/);
    if (group[2].trim() === "ℝ") vars.push(...names);
    else {
      const s = names.length === 1 ? signOf(group[2]) : undefined;
      if (!s) return undefined;
      signs.push(s);
    }
    rest = rest.slice(group[0].length);
  }
  if (!rest.startsWith(": ") || !vars.length) return undefined;
  if (!vars.every((v) => signs.some((s) => s.v === v)) || signs.some((s) => !vars.includes(s.v))) return undefined;
  return { kind: "plain", vars, strict: signs.every((s) => s.strict), inequality: rest.slice(2) };
}

interface Certificate {
  table: VarTable;
  /** larger − smaller = N / D. */
  difference: string;
  N: Poly;
  /** D as Lean text (undefined: no denominators) and the distinct denominators. */
  D?: string;
  dens: string[];
  /** For each order of the variables (smallest first): the expansion with nonnegative coefficients. */
  orders: Map<string, Poly>;
  /** The fresh names of the steps between consecutive variables. */
  steps: string[];
}

/** The certificate of `inequality` (with the parameter, if any, replaced by a number), or undefined. */
function certificate(vars: string[], strict: boolean, inequality: string): Certificate | undefined {
  let node: Node;
  try {
    node = parseTerm(inequality);
  } catch {
    return undefined;
  }
  const u = unwrap(node);
  if (u.k !== "bin" || (u.op !== "≥" && u.op !== "≤")) return undefined;
  const [big, small] = u.op === "≥" ? [u.a, u.b] : [u.b, u.a];
  const table = new VarTable(new Set(vars));
  vars.forEach((v) => table.variable(v));
  try {
    const l = toRat(inequality, big, table);
    const r = toRat(inequality, small, table);
    if (table.atoms.length) return undefined;
    const N = l.num.mul(r.den).sub(r.num.mul(l.den));
    const dens = [...l.dens, ...r.dens];
    if (N.terms.size > MAX_TERMS) return undefined;
    // fractions need every variable positive, and denominators `positivity` can sign
    if (dens.length) {
      if (!strict) return undefined;
      for (const d of new Set(dens)) {
        const p = toPoly(d, parseTerm(d), table);
        if (p.isZero() || !nonneg(p)) return undefined;
      }
    }
    const steps: string[] = [];
    for (let i = 1; i < vars.length; i++) {
      let name = `t${i}`;
      while (vars.includes(name)) name += "'";
      steps.push(name);
    }
    const stepIndex = steps.map((s) => table.variable(s));
    const orders = new Map<string, Poly>();
    for (const order of permutations(vars)) {
      const map = new Map<number, Poly>();
      let acc = Poly.variable(table.variable(order[0]));
      for (let i = 1; i < order.length; i++) {
        acc = acc.add(Poly.variable(stepIndex[i - 1]));
        map.set(table.variable(order[i]), acc);
      }
      const q = substitute(N, map);
      if (!nonneg(q)) return undefined;
      orders.set(order.join(" "), q);
    }
    const text = (n: Node) => slice(inequality, n);
    return {
      table,
      difference: `(${text(big)}) - (${text(small)})`,
      N,
      D: dens.length ? dens.map((d) => `(${d})`).join(" * ") : undefined,
      dens: [...new Set(dens)],
      orders,
      steps,
    };
  } catch (e) {
    if (e instanceof NotPolynomial) return undefined;
    throw e;
  }
}

/** `0 ≤ N` for all nonnegative values of the variables, by cases on their order. */
function numeratorLemma(vars: string[], c: Certificate): string[] {
  const names = c.table.names;
  const N = c.N.toLean(names);
  const head = `have hN : ∀ ${vars.join(" ")} : ℝ, ${vars.map((v) => `0 ≤ ${v}`).join(" → ")} → 0 ≤ ${N} := by`;
  const intro = `  intro ${vars.join(" ")} ${vars.map((_, i) => `hv${i}`).join(" ")}`;
  if (nonneg(c.N)) return [head, intro, `  positivity`];
  let fresh = 0;
  const bullet = (lines: string[]) => lines.map((line, k) => (k === 0 ? `· ${line}` : `  ${line}`));
  const leaf = (order: string[]): string[] => {
    const out: string[] = [];
    let prev = order[0];
    for (let i = 1; i < order.length; i++) {
      const s = c.steps[i - 1];
      out.push(`obtain ⟨${s}, h${s}, rfl⟩ : ∃ ${s} : ℝ, 0 ≤ ${s} ∧ ${order[i]} = ${prev} + ${s} := ⟨${order[i]} - (${prev}), by linarith, by ring⟩`);
      prev = `${prev} + ${s}`;
    }
    out.push(`exact le_of_le_of_eq (by positivity : (0:ℝ) ≤ ${c.orders.get(order.join(" "))!.toLean(names)}) (by ring)`);
    return out;
  };
  // insertion: place each variable into the chain of those already ordered (smallest first)
  const place = (chain: string[], rest: string[]): string[] => {
    if (!rest.length) return leaf(chain);
    const [v, ...more] = rest;
    const at = (i: number): string[] => {
      if (i === chain.length) return place([...chain, v], more);
      const h = `ho${fresh++}`;
      return [`rcases le_total ${v} ${chain[i]} with ${h} | ${h}`, ...bullet(place([...chain.slice(0, i), v, ...chain.slice(i)], more)), ...bullet(at(i + 1))];
    };
    return at(0);
  };
  return [head, intro, ...place([vars[0]], vars.slice(1)).map((line) => `  ${line}`)];
}

/** From the variables in context (each with its sign among the hypotheses) to the inequality. */
function fromLemma(vars: string[], c: Certificate, pad: string): string[] {
  const args = vars.map(() => "(by linarith)").join(" ");
  const N = c.N.toLean(c.table.names);
  if (!c.D) return [`${pad}have e : ${c.difference} = ${N} := by ring`, `${pad}have h := hN ${vars.join(" ")} ${args}`, `${pad}rw [← e] at h`, `${pad}linarith`];
  return [
    ...c.dens.map((d, i) => `${pad}have hd${i} : ${d} ≠ 0 := by positivity`),
    `${pad}have hD : (0:ℝ) < ${c.D} := by positivity`,
    `${pad}have e : ${c.difference} = (${N}) / (${c.D}) := by first | (field_simp; ring) | field_simp | (field_simp; ring_nf)`,
    `${pad}have h := div_nonneg (hN ${vars.join(" ")} ${args}) hD.le`,
    `${pad}rw [← e] at h`,
    `${pad}linarith`,
  ];
}

const POINTS = ["1", "2", "3", "1 / 2", "4", "1 / 3"];

/** A point where the inequality with the parameter is an equality at the constant, and binds the parameter from the right side. */
function bindingPoint(s: OrderedShape): string[] | undefined {
  const p = s.parameter!;
  const all = [...s.vars, p];
  let node: Node;
  try {
    node = parseTerm(s.inequality);
  } catch {
    return undefined;
  }
  const u = unwrap(node);
  if (u.k !== "bin" || (u.op !== "≥" && u.op !== "≤")) return undefined;
  const [big, small] = u.op === "≥" ? [u.a, u.b] : [u.b, u.a];
  const table = new VarTable(new Set(all));
  all.forEach((v) => table.variable(v));
  try {
    const l = toRat(s.inequality, big, table);
    const r = toRat(s.inequality, small, table);
    const N = l.num.mul(r.den).sub(r.num.mul(l.den));
    const D = l.den.mul(r.den);
    const pi = table.variable(p);
    // the parameter to the first power, and not under a fraction bar
    if (D.vars().has(pi)) return undefined;
    for (const [m] of N.terms) if (monoParts(m).some(([v, e]) => v === pi && e > 1)) return undefined;
    const C = Frac.parse(s.constant!.replace(/\s+/g, ""));
    const at = (point: string[], param: Frac) => {
      const map = new Map<number, Poly>(point.map((x, i) => [table.variable(s.vars[i]), Poly.const(Frac.parse(x.replace(/\s+/g, "")))]));
      map.set(pi, Poly.const(param));
      return substitute(N, map).constValue() ?? new Frac(0n);
    };
    const tuples = (k: number): string[][] => (k === 0 ? [[]] : tuples(k - 1).flatMap((t) => POINTS.map((x) => [...t, x])));
    const candidates = tuples(s.vars.length).sort((x, y) => x.reduce((a, v) => a + POINTS.indexOf(v), 0) - y.reduce((a, v) => a + POINTS.indexOf(v), 0));
    for (const point of candidates) {
      if (!at(point, C).isZero()) continue;
      // N = N0 + l · N1 at the point: the slope's sign says which side the point binds
      const slope = at(point, C.add(new Frac(1n)));
      if (s.extremum === "IsLeast" ? slope.n > 0n : slope.n < 0n) return point;
    }
    return undefined;
  } catch (e) {
    if (e instanceof NotPolynomial) return undefined;
    throw e;
  }
}

const lean = (x: string) => (/^-|\//.test(x) ? `(${x})` : x);

const memo = new Map<string, string[]>();

/** The proof by ordering the variables (tactic text), or none. */
export function orderedInequalityScripts(theoremType: string): string[] {
  const known = memo.get(theoremType);
  if (known) return known;
  const scripts = writeScripts(theoremType);
  if (memo.size > 200) memo.clear();
  memo.set(theoremType, scripts);
  return scripts;
}

function writeScripts(theoremType: string): string[] {
  const s = orderedShape(theoremType);
  if (!s || s.vars.length > MAX_VARS || new Set(s.vars).size !== s.vars.length) return [];
  // the script's own names
  if (s.vars.some((v) => /^(hN|hD|e|h|hl|hd\d+|hv\d+|ho\d+|hp\d+)$/.test(v))) return [];
  if (s.kind !== "constant") {
    const c = certificate(s.vars, s.strict, s.inequality);
    if (!c) return [];
    const intro = s.kind === "forall" ? [`intro ${s.vars.join(" ")} ${s.vars.map((_, i) => `hp${i}`).join(" ")}`] : [];
    return [[...numeratorLemma(s.vars, c), ...intro, ...fromLemma(s.vars, c, "")].join("\n")];
  }
  const p = s.parameter!;
  const C = s.constant!;
  const atC = s.inequality.replace(new RegExp(`(?<![A-Za-z0-9_'.])${p}(?![A-Za-z0-9_'])`, "g"), lean(C));
  const c = certificate(s.vars, s.strict, atC);
  if (!c) return [];
  const point = bindingPoint(s);
  if (!point) return [];
  return [
    [
      ...numeratorLemma(s.vars, c),
      `refine ⟨?_, ?_⟩`,
      `· intro ${s.vars.join(" ")} ${s.vars.map((_, i) => `hp${i}`).join(" ")}`,
      ...fromLemma(s.vars, c, "  "),
      `· intro ${p} hl`,
      `  have h := hl ${point.map(lean).join(" ")} ${point.map(() => "(by norm_num)").join(" ")}`,
      `  norm_num at h`,
      `  linarith`,
    ].join("\n"),
  ];
}
