/**
 * Card facts about many finite sets, counted point by point (a session: five subsets of a 60-element
 * set with Σ|Aᵢ| = 150, Σ|Aᵢ ∩ Aⱼ| = 140, Σ|Aᵢ ∩ Aⱼ ∩ Aₖ| = 60, no point in all five — how many
 * points lie in an odd number of them? 30. The region route (venn.ts) stops at four sets — five
 * make 32 regions and 26 unions of them —, and the decomposition was left with the four counting
 * equations n₁ + n₂ + n₃ + n₄ = 60 …).
 *
 * Every card here is a sum over the universe U of an indicator: |E| = Σ_{x ∈ U} [x ∈ E] for E ⊆ U,
 * and the asked card is Σ_{x ∈ U} [P x]. So it is enough to find numbers λ with
 *     [P x] = Σ_h λ_h · (the indicator sum of hypothesis h at x)        for every x ∈ U,
 * which is a condition on the 2ᵏ membership patterns only — the program solves it exactly (the
 * patterns the hypotheses rule out left aside), Lean proves it by cases on the k memberships, the
 * sum over U turns it into a relation between the cards, and omega finishes with the hypotheses.
 * The patterns' values of P and of the pointwise hypotheses are computed by Lean itself.
 */
import type { GoalState } from "../geometry/goal";
import { isInaccessible } from "../geometry/goal";
import { topIndex } from "./lets";
import { evalSet, parseSetExpr, setVars, type SetExpr } from "./sets";
import { cardTerms } from "./venn";

const MAX_SETS = 6;
const MEM = "Finset.mem_union, Finset.mem_inter, Finset.mem_sdiff";

interface LinHyp {
  name: string;
  /** coefficient per card term (by its text) */
  terms: { text: string; expr: SetExpr | "universe"; coef: number }[];
  value: number;
}

export interface PointsPlan {
  elem: string;
  universe: string;
  sets: string[];
  /** `E = U` (or `U = E`): its name and which way round */
  cover: { name: string; flipped: boolean; expr: SetExpr };
  /** `∀ x, …` hypotheses about memberships: name, bound variable, body */
  pointwise: { name: string; v: string; body: string }[];
  linear: LinHyp[];
  /** the asked card: a filter of U (its variable and predicate) or a set */
  goal: { kind: "filter"; v: string; pred: string } | { kind: "set"; text: string; expr: SetExpr } | { kind: "universe" };
  total: number;
}

const one = (s: string) => s.replace(/\s+/g, " ").trim();

/** `2 * (A ∩ B).card + C.card` → terms with coefficients. */
function linearCards(text: string, sets: Set<string>, universe: string): LinHyp["terms"] | undefined {
  const out: LinHyp["terms"] = [];
  let rest = text;
  for (;;) {
    const i = topIndex(rest, "+");
    const part = one(i < 0 ? rest : rest.slice(0, i));
    const m = /^(?:(\d+) \* )?(.+\.card)$/.exec(part);
    if (!m) return undefined;
    const body = m[2];
    if (body === `${universe}.card`) out.push({ text: body, expr: "universe", coef: Number(m[1] ?? 1) });
    else {
      const found = cardTerms(body, sets);
      if (!found || found.length !== 1 || found[0].text !== body) return undefined;
      out.push({ text: body, expr: found[0].expr, coef: Number(m[1] ?? 1) });
    }
    if (i < 0) return out;
    rest = rest.slice(i + 1);
  }
}

export function pointsPlan(st: GoalState): PointsPlan | undefined {
  const finsets = st.hyps.filter((h) => /^Finset\s+\S+$|^Finset\s*\(.*\)$/.test(h.type.trim()) && h.value === undefined);
  if (!finsets.length) return undefined;
  const elem = /^Finset\s+(.+)$/.exec(finsets[0].type.trim())![1];
  const all = finsets.filter((h) => h.type.trim() === finsets[0].type.trim()).flatMap((h) => h.names).filter((n) => !isInaccessible(n));
  const target = one(st.target);
  const eq = topIndex(target, " = ");
  if (eq < 0 || !/^\d+$/.test(target.slice(eq + 3).trim())) return undefined;
  const total = Number(target.slice(eq + 3).trim());
  const lhs = target.slice(0, eq).trim();
  const filt = /^\{(\S+) ∈ (\S+) \| (.+)\}\.card$/.exec(lhs);
  // the universe: the filter's base, else the bare side of a set equation
  let universe = filt?.[2];
  const named = st.hyps.filter((h) => h.names.length === 1 && !isInaccessible(h.names[0]));
  const setEq = (ty: string) => {
    const at = topIndex(ty, " = ");
    return at < 0 ? undefined : ([ty.slice(0, at).trim(), ty.slice(at + 3).trim()] as const);
  };
  if (!universe) {
    for (const h of named) {
      const s = setEq(one(h.type));
      if (!s || /card|[∀∃→]/.test(h.type)) continue;
      const bare = all.includes(s[1]) ? s[1] : all.includes(s[0]) ? s[0] : undefined;
      if (bare) universe = bare;
    }
  }
  if (!universe || !all.includes(universe)) return undefined;
  const sets = all.filter((n) => n !== universe);
  if (!sets.length || sets.length > MAX_SETS) return undefined;
  const setNames = new Set(sets);
  let cover: PointsPlan["cover"] | undefined;
  const pointwise: PointsPlan["pointwise"] = [];
  const linear: LinHyp[] = [];
  for (const h of named) {
    const ty = one(h.type);
    const all1 = new RegExp(String.raw`^∀ \(?(\S+?)(?: : ${elem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})?\)?, (.+)$`).exec(ty);
    if (all1) {
      pointwise.push({ name: h.names[0], v: all1[1], body: all1[2] });
      continue;
    }
    const s = setEq(ty);
    if (!s) continue;
    if (!/card/.test(ty)) {
      const flipped: boolean = s[0] === universe;
      const other = flipped ? s[1] : s[0];
      if ((flipped ? s[0] : s[1]) !== universe) continue;
      const e = parseSetExpr(other);
      if (e && [...setVars(e)].every((v) => setNames.has(v)) && !cover) cover = { name: h.names[0], flipped, expr: e };
      continue;
    }
    if (!/^\d+$/.test(s[1])) continue;
    const terms = linearCards(s[0], setNames, universe);
    if (terms) linear.push({ name: h.names[0], terms, value: Number(s[1]) });
  }
  if (!cover || !linear.length) return undefined;
  // every set lies in the universe: the cover holds wherever a set does
  for (let i = 0; i < sets.length; i++) if (!evalSet(cover.expr, (n) => n === sets[i])) return undefined;
  let goal: PointsPlan["goal"];
  if (filt) goal = { kind: "filter", v: filt[1], pred: filt[3] };
  else if (lhs === `${universe}.card`) goal = { kind: "universe" };
  else {
    const found = cardTerms(lhs, setNames);
    if (!found || found.length !== 1 || found[0].text !== lhs) return undefined;
    goal = { kind: "set", text: lhs.replace(/\.card$/, ""), expr: found[0].expr };
  }
  return { elem, universe, sets, cover, pointwise, linear, goal, total };
}

const inPattern = (sets: string[], p: number) => (name: string) => ((p >> sets.indexOf(name)) & 1) === 1;

/** A proposition about `v`'s memberships with pattern p written in (`v ∈ A` → True / False); undefined when something else of v or of a set is left. */
function atPattern(body: string, v: string, sets: string[], p: number): string | undefined {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  let t = body;
  sets.forEach((s, i) => {
    const on = (p >> i) & 1;
    t = t.replace(new RegExp(String.raw`${esc(v)} ∈ ${esc(s)}(?![\w'₀-₉.∩∪\\])`, "g"), on ? "True" : "False").replace(new RegExp(String.raw`${esc(v)} ∉ ${esc(s)}(?![\w'₀-₉.∩∪\\])`, "g"), on ? "False" : "True");
  });
  if (new RegExp(String.raw`(?<![\w'₀-₉])(?:${[v, ...sets].map(esc).join("|")})(?![\w'₀-₉])`).test(t)) return undefined;
  return t;
}

/**
 * Lean computes, for every membership pattern, the goal's predicate (a filter goal) and each pointwise
 * hypothesis: one `#eval` per value (one list of all of them ran out of heartbeats elaborating — every
 * numeral in it is unified with every other), rows one after the other.
 */
export function pointsEvalCommand(plan: PointsPlan): string | undefined {
  const cells: string[] = [];
  const row = (body: string, v: string) => {
    for (let p = 0; p < 1 << plan.sets.length; p++) {
      const t = atPattern(body, v, plan.sets, p);
      if (t === undefined) return false;
      cells.push(`#eval (decide (${t}) : Bool)`);
    }
    return true;
  };
  if (plan.goal.kind === "filter" && !row(plan.goal.pred, plan.goal.v)) return undefined;
  for (const h of plan.pointwise) if (!row(h.body, h.v)) return undefined;
  return cells.join("\n");
}

/** The values Lean printed, cut into rows of 2ᵏ; undefined when one is missing. */
export function readBoolRows(printed: string[], plan: PointsPlan): boolean[][] | undefined {
  const width = 1 << plan.sets.length;
  const rows = (plan.goal.kind === "filter" ? 1 : 0) + plan.pointwise.length;
  if (printed.length !== rows * width || printed.some((x) => !/^(true|false)$/.test(x.trim()))) return undefined;
  return Array.from({ length: rows }, (_, r) => printed.slice(r * width, (r + 1) * width).map((x) => x.trim() === "true"));
}

// exact fractions
type Q = [bigint, bigint];
const gcd = (a: bigint, b: bigint): bigint => (b === 0n ? (a < 0n ? -a : a) : gcd(b, a % b));
const q = (n: bigint, d = 1n): Q => {
  const g = gcd(n, d) || 1n;
  return d < 0n ? [-n / g, -d / g] : [n / g, d / g];
};
const sub = (a: Q, b: Q) => q(a[0] * b[1] - b[0] * a[1], a[1] * b[1]);
const mul = (a: Q, b: Q) => q(a[0] * b[0], a[1] * b[1]);
const div = (a: Q, b: Q) => q(a[0] * b[1], a[1] * b[0]);

/** λ with Σ λ_h · F_h(p) = g(p) on every row (rows = feasible patterns); undefined when there is none. */
export function solveExact(rows: number[][], rhs: number[]): Q[] | undefined {
  const n = rows[0]?.length ?? 0;
  const M = rows.map((r, i) => [...r.map((x) => q(BigInt(x))), q(BigInt(rhs[i]))]);
  const pivotCol: number[] = [];
  let r = 0;
  for (let c = 0; c < n && r < M.length; c++) {
    const p = M.findIndex((row, i) => i >= r && row[c][0] !== 0n);
    if (p < 0) continue;
    [M[r], M[p]] = [M[p], M[r]];
    const piv = M[r][c];
    M[r] = M[r].map((x) => div(x, piv));
    for (let i = 0; i < M.length; i++) if (i !== r && M[i][c][0] !== 0n) M[i] = M[i].map((x, k) => sub(x, mul(M[i][c], M[r][k])));
    pivotCol.push(c);
    r++;
  }
  if (M.slice(r).some((row) => row[n][0] !== 0n)) return undefined;
  const out: Q[] = Array.from({ length: n }, () => q(0n));
  pivotCol.forEach((c, i) => (out[c] = M[i][n]));
  return out;
}

/** The script (after the statement's intros), or why there is none. `values`: Lean's rows from pointsEvalCommand. */
export function pointsScript(plan: PointsPlan, values: boolean[][]): { tactics: string[] } | { reason: string } {
  const { sets, universe: U } = plan;
  const k = sets.length;
  let vi = 0;
  const goalRow = plan.goal.kind === "filter" ? values[vi++] : undefined;
  const pointRows = plan.pointwise.map(() => values[vi++]);
  if (values.length !== vi || values.some((r) => r.length !== 1 << k)) return { reason: "Lean's pattern values do not fit the statement" };
  const feasible: number[] = [];
  for (let p = 0; p < 1 << k; p++) if (evalSet(plan.cover.expr, inPattern(sets, p)) && pointRows.every((r) => r[p])) feasible.push(p);
  const ind = (e: SetExpr | "universe", p: number) => (e === "universe" ? 1 : evalSet(e, inPattern(sets, p)) ? 1 : 0);
  const goal = plan.goal;
  const g = (p: number) => (goal.kind === "filter" ? (goalRow![p] ? 1 : 0) : goal.kind === "universe" ? 1 : ind(goal.expr, p));
  const rows = feasible.map((p) => plan.linear.map((h) => h.terms.reduce((acc, t) => acc + t.coef * ind(t.expr, p), 0)));
  const lam = solveExact(rows, feasible.map(g));
  if (!lam) return { reason: "the asked card is not a combination of the given ones, point by point" };
  // the value the hypotheses then give
  const value = lam.reduce((acc, l, i) => sub(acc, mul(q(-1n), mul(l, q(BigInt(plan.linear[i].value))))), q(0n));
  if (value[1] !== 1n || value[0] !== BigInt(plan.total)) return { reason: `the given cards make it ${value[0]}${value[1] === 1n ? "" : `/${value[1]}`}, the statement says ${plan.total}` };
  const d = lam.reduce((acc, l) => (acc * l[1]) / gcd(acc, l[1]), 1n);
  // integer coefficient per card term
  const coef = new Map<string, bigint>();
  plan.linear.forEach((h, i) => {
    const mu = (lam[i][0] * d) / lam[i][1];
    if (mu === 0n) return;
    for (const t of h.terms) coef.set(t.text, (coef.get(t.text) ?? 0n) + mu * BigInt(t.coef));
  });
  const x = plan.goal.kind === "filter" ? plan.goal.v : "x";
  if (sets.includes(x) || x === U) return { reason: "a bound name clashes with a set" };
  const setText = (cardText: string) => cardText.replace(/\.card$/, "");
  const indText = (cardText: string) => `(if ${x} ∈ ${setText(cardText)} then 1 else 0)`;
  const gText = goal.kind === "filter" ? `(if ${goal.pred} then 1 else 0)` : goal.kind === "universe" ? "1" : `(if ${x} ∈ ${goal.text} then 1 else 0)`;
  const left: string[] = [`${d} * ${gText}`];
  const right: string[] = [];
  let constant = 0n;
  for (const [text, c] of coef) {
    if (c === 0n) continue;
    if (text === `${U}.card`) constant += c;
    else (c < 0n ? left : right).push(`${c < 0n ? -c : c} * ${indText(text)}`);
  }
  (constant < 0n ? left : right).push(`${constant < 0n ? -constant : constant}`);
  const subset = `(by intro y_ hy_; ${plan.cover.flipped ? `rw [${plan.cover.name}]` : `rw [← ${plan.cover.name}]`}; simp only [${MEM}] at hy_ ⊢; tauto)`;
  const terms = [...coef.keys()].filter((t) => t !== `${U}.card`);
  const hs = sets.map((_, i) => `hm${i}_`);
  const tactics: string[] = [
    `have ind_ : ∀ (E : Finset ${plan.elem}), E ⊆ ${U} → E.card = ∑ ${x} ∈ ${U}, (if ${x} ∈ E then 1 else 0) := by`,
    "  intro E hE",
    "  rw [← Finset.card_filter, Finset.filter_mem_eq_inter, Finset.inter_eq_right.mpr hE]",
    ...terms.map((t, i) => `have et${i}_ := ind_ (${setText(t)}) ${subset}`),
    ...(plan.goal.kind === "set" ? [`have eg_ := ind_ (${plan.goal.text}) ${subset}`] : []),
    `have key_ : ∀ ${x} ∈ ${U}, ${left.join(" + ")} = ${right.join(" + ")} := by`,
    `  intro ${x} hx_`,
    "  have hu_ := hx_",
    `  rw [${plan.cover.flipped ? "" : "← "}${plan.cover.name}] at hu_`,
    `  simp only [${MEM}] at hu_`,
    ...plan.pointwise.map((h, i) => `  have hp${i}_ := ${h.name} ${x}`),
    `  ${sets.map((s, i) => `by_cases ${hs[i]} : ${x} ∈ ${s}`).join(" <;> ")} <;> simp [${[...hs, MEM].join(", ")}] at ${["hu_", ...plan.pointwise.map((_, i) => `hp${i}_`)].join(" ")} ⊢`,
    `have hs_ := Finset.sum_congr (rfl : ${U} = ${U}) key_`,
    "simp only [Finset.sum_add_distrib, ← Finset.mul_sum, Finset.sum_const, smul_eq_mul] at hs_",
    ...(plan.goal.kind === "filter" ? ["rw [Finset.card_filter]"] : []),
    "omega",
  ];
  return { tactics };
}
