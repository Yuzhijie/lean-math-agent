/**
 * "Find all (a, p) with p ∣ b ^ (c ^ a) + d", p below a bound (usually: a prime below 100), a any
 * positive integer. Nothing here is decided by a tactic: a is unbounded, so `decide` has no range,
 * induction on a proves nothing about one fixed residue, and the search has no lemma (a session:
 * cascade, induction, 155 tactics and four decompositions — "⊢ a ≤ 5, ⊢ p = 5, ⊢ p = 41, ⊢ p = 17",
 * none proved). The argument is the same for every such statement, and the program writes it out:
 *
 *   modulo a fixed p the residues x_a = b ^ (c ^ a) mod p follow x_{a+1} = x_a ^ c mod p, so they
 *   run into a cycle; from the place k₀ where the cycle starts they stay in the set S of its
 *   residues (induction on a, the step decided on S), and when −d is not in S no a ≥ k₀ is a
 *   solution; the a below k₀ are checked one by one.
 *
 * The program computes k₀, S and the solutions for every p below the bound; a p whose solutions
 * are not the ones the statement lists (p = 10 for 3 ^ (2 ^ a) + 1) must be excluded by one of the
 * statement's hypotheses about p (prime, odd, …) — Lean decides that, not the program.
 *
 * Pure: a statement in, a tactic script out (the "order" stage verifies it as a whole).
 */

export interface TowerShape {
  /** The exponent variable and the modulus variable. */
  a: string;
  p: string;
  base: number;
  tower: number;
  add: number;
  /** low ≤ p < bound (the bounds `interval_cases` reads off the hypotheses: its cases start at `low`). */
  bound: number;
  low: number;
  /** The least a the statement speaks of. */
  from: number;
  /** The pairs (a, p) the statement lists. */
  pairs: [number, number][];
  /** Names to intro (a statement whose binders come after the colon), then the hypotheses about p alone. */
  intros: string[];
  pHyps: string[];
  /** The divisibility stands on the right of the ↔. */
  reversed: boolean;
}

const ID = String.raw`[A-Za-z_][\w']*`;
const MAX_BOUND = 400;
/** The script's heartbeat budget: one case per modulus under one declaration (300 moduli: past Lean's default). */
export const TOWER_HEARTBEATS = 4_000_000;
/** The largest power the kernel is asked to build when the a below k₀ are checked (bits). */
const MAX_BITS = 1 << 20;

/** Top-level split of `text` at `sep` (brackets respected). */
export function splitTop(text: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let last = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if ("([{⟨".includes(ch)) depth++;
    else if (")]}⟩".includes(ch)) depth--;
    else if (depth === 0 && text.startsWith(sep, i)) {
      out.push(text.slice(last, i));
      last = i + sep.length;
      i += sep.length - 1;
    }
  }
  out.push(text.slice(last));
  return out.map((s) => s.trim());
}

export function unwrap(text: string): string {
  let t = text.trim();
  for (;;) {
    if (!t.startsWith("(") || !t.endsWith(")")) return t;
    let depth = 0;
    let whole = true;
    for (let i = 0; i < t.length - 1; i++) {
      if (t[i] === "(") depth++;
      else if (t[i] === ")") depth--;
      if (depth === 0) {
        whole = false;
        break;
      }
    }
    if (!whole) return t;
    t = t.slice(1, -1).trim();
  }
}

export function towerShape(theoremType: string): TowerShape | undefined {
  const t = theoremType.replace(/\s+/g, " ").trim();
  if (/[∃∑∏√ℝℤℚ]|Finset|let /.test(t)) return undefined;
  const dv = t.match(new RegExp(String.raw`(${ID}) ∣ \(?(\d+) \^ \((\d+) \^ (${ID})\) \+ (\d+)\)?`));
  if (!dv || t.split("∣").length !== 2) return undefined;
  const [, p, bs, cs, a, ds] = dv;
  const base = Number(bs);
  const tower = Number(cs);
  const add = Number(ds);
  if (p === a || base < 2 || tower < 2 || add < 1 || base > 1000 || tower > 16 || add > 1000) return undefined;

  // binders before the colon, then (after it) `∀ …,` and hypotheses as arrows
  const colon = splitTop(t, ":").length > 1 ? t.length - splitTop(t, ":").slice(1).join(" : ").length - 2 : -1;
  if (colon < 0) return undefined;
  const head = t.slice(0, colon).trim();
  let body = t.slice(colon + 1).trim();
  const hyps: { name: string; text: string }[] = [];
  const vars = new Set<string>();
  for (const m of head.matchAll(/\(([^():]+):([^()]*(?:\([^()]*\)[^()]*)*)\)/g)) {
    const names = m[1].trim().split(/\s+/);
    const type = m[2].trim();
    if (type === "ℕ") names.forEach((n) => vars.add(n));
    else if (names.length === 1) hyps.push({ name: names[0], text: type });
    else return undefined;
  }
  if (head.replace(/\(([^():]+):([^()]*(?:\([^()]*\)[^()]*)*)\)/g, "").trim()) return undefined;
  const intros: string[] = [];
  const all = body.match(new RegExp(String.raw`^∀ \(?((?:${ID} ?)+)(?:: ℕ)?\)?, (.*)$`));
  if (all) {
    all[1].trim().split(/\s+/).forEach((n) => {
      vars.add(n);
      intros.push(n);
    });
    body = all[2];
  }
  const arrows = splitTop(body, "→");
  body = arrows.pop()!;
  arrows.forEach((text, i) => {
    const name = `htw${i + 1}_`;
    hyps.push({ name, text: unwrap(text) });
    intros.push(name);
  });
  if (!vars.has(a) || !vars.has(p)) return undefined;

  const sides = splitTop(unwrap(body), "↔");
  if (sides.length !== 2) return undefined;
  const reversed = sides[1].includes("∣");
  const listed = unwrap(sides[reversed ? 0 : 1]);
  if (!unwrap(sides[reversed ? 1 : 0]).startsWith(`${p} ∣`)) return undefined;
  const pairs: [number, number][] = [];
  if (listed !== "False") {
    for (const part of splitTop(listed, "∨")) {
      const x = unwrap(part);
      const m =
        x.match(new RegExp(String.raw`^${a} = (\d+) ∧ ${p} = (\d+)$`)) ??
        x.match(new RegExp(String.raw`^\(${a}, ${p}\) = \((\d+), (\d+)\)$`));
      const r = m ? null : x.match(new RegExp(String.raw`^${p} = (\d+) ∧ ${a} = (\d+)$`));
      if (m) pairs.push([Number(m[1]), Number(m[2])]);
      else if (r) pairs.push([Number(r[2]), Number(r[1])]);
      else return undefined;
    }
  }

  let bound: number | undefined;
  let from = 0;
  let low = 0;
  const pHyps: string[] = [];
  const word = (v: string) => new RegExp(String.raw`(?<![\w'.])${v}(?![\w'])`);
  for (const h of hyps) {
    const hasA = word(a).test(h.text);
    const hasP = word(p).test(h.text);
    const lt = h.text.match(new RegExp(String.raw`^${p} (<|≤) (\d+)$`));
    const lo = h.text.match(new RegExp(String.raw`^(\d+) (<|≤) ${a}$`));
    const gt = h.text.match(new RegExp(String.raw`^(\d+) (<|≤) ${p}$`));
    if (lt) bound = Math.min(bound ?? Infinity, Number(lt[2]) + (lt[1] === "≤" ? 1 : 0));
    else if (gt) low = Math.max(low, Number(gt[1]) + (gt[2] === "<" ? 1 : 0));
    else if (lo) from = Math.max(from, Number(lo[1]) + (lo[2] === "<" ? 1 : 0));
    else if (hasA) return undefined; // another condition on the exponent: not this argument
    else if (hasP) pHyps.push(h.name);
  }
  if (bound === undefined || bound > MAX_BOUND || bound < 1) return undefined;
  return { a, p, base, tower, add, bound, low, from, pairs, intros, pHyps, reversed };
}

function powMod(b: bigint, e: bigint, m: bigint): bigint {
  let r = 1n % m;
  let x = b % m;
  for (let k = e; k > 0n; k >>= 1n) {
    if (k & 1n) r = (r * x) % m;
    x = (x * x) % m;
  }
  return r;
}

export interface TowerOrbit {
  /** The first a from which the residues stay in the cycle. */
  start: number;
  /** The cycle's residues, in order from `start`. */
  cycle: number[];
  /** The a in [from, start) with p ∣ b ^ (c ^ a) + d. */
  solutions: number[];
  /** −d is in the cycle: infinitely many a. */
  endless: boolean;
}

/** The residues of b ^ (c ^ a) modulo p (p ≥ 2), a = from, from + 1, …: where the cycle starts, its residues, the solutions before it. */
export function towerOrbit(s: Pick<TowerShape, "base" | "tower" | "add" | "from">, p: number): TowerOrbit {
  const m = BigInt(p);
  const target = Number((((-BigInt(s.add)) % m) + m) % m);
  const seen = new Map<number, number>();
  const xs: number[] = [];
  let x = Number(powMod(BigInt(s.base), BigInt(s.tower) ** BigInt(s.from), m));
  let k = s.from;
  while (!seen.has(x)) {
    seen.set(x, k);
    xs.push(x);
    x = Number(powMod(BigInt(x), BigInt(s.tower), m));
    k++;
  }
  const start = seen.get(x)!;
  const cycle = xs.slice(start - s.from);
  const solutions = xs.slice(0, start - s.from).flatMap((r, i) => (r === target ? [s.from + i] : []));
  return { start, cycle, solutions, endless: cycle.includes(target) };
}

const LEMMA = (s: TowerShape) => `have tw_step_ : ∀ (m k : ℕ), ${s.base} ^ (${s.tower} ^ (k + 1)) % m = (${s.base} ^ (${s.tower} ^ k) % m) ^ ${s.tower} % m := by
  intro m k
  rw [pow_succ, pow_mul, Nat.pow_mod]
have tw_inv_ : ∀ (m k0 : ℕ) (S : List ℕ), ${s.base} ^ (${s.tower} ^ k0) % m ∈ S → (∀ r ∈ S, r ^ ${s.tower} % m ∈ S) →
    ∀ k, k0 ≤ k → ${s.base} ^ (${s.tower} ^ k) % m ∈ S := by
  intro m k0 S h0 hS k hk
  induction k, hk using Nat.le_induction with
  | base => exact h0
  | succ n _ ih =>
    rw [tw_step_]
    exact hS _ ih`;

/** The proof of the ↔ for one value of the modulus whose solutions are the ones listed. */
function caseScript(s: TowerShape, p: number): string[] | undefined {
  const power = `${s.base} ^ (${s.tower} ^ ${s.a})`;
  const listed = s.pairs.filter(([, q]) => q === p).map(([k]) => k).sort((x, y) => x - y);
  const back = (sols: number[]): string[] =>
    sols.length === 0
      ? ["  · intro hR_", "    exfalso", "    omega"]
      : sols.length === 1
        ? ["  · intro hR_", `    obtain rfl : ${s.a} = ${sols[0]} := by omega`, "    decide +kernel"]
        : ["  · intro hR_", `    have hval_ : ${sols.map((k) => `${s.a} = ${k}`).join(" ∨ ")} := by omega`, `    rcases hval_ with ${sols.map(() => "rfl").join(" | ")}`, ...sols.map(() => "    · decide +kernel")];
  if (p === 0) {
    // 0 divides only 0, and the number is positive
    if (listed.length) return undefined;
    return ["· constructor", "  · intro hD_", "    have hz_ := Nat.eq_zero_of_zero_dvd hD_", `    generalize ${power} = X_ at hz_`, "    omega", ...back([])];
  }
  if (p === 1) return undefined; // 1 divides everything: every a
  const o = towerOrbit(s, p);
  if (o.endless) return undefined;
  if (o.solutions.length !== listed.length || o.solutions.some((k, i) => k !== listed[i])) return undefined;
  // the a below the cycle are checked by building the power
  if (o.start > s.from && Math.log2(s.base) * s.tower ** (o.start - 1) > MAX_BITS) return undefined;
  const sols = new Set(o.solutions);
  const below: string[] = [];
  for (let k = s.from; k < o.start; k++) below.push(sols.has(k) ? "    · decide" : "    · exact absurd hD_ (by decide +kernel)");
  return [
    "· constructor",
    "  · intro hD_",
    `    have hlt_ : ${s.a} < ${o.start} := by`,
    "      by_contra hge_",
    // (a cycle can be long — 130 residues modulo 263: every fact about it is one kernel evaluation, never a case split)
    `      have hmem_ := tw_inv_ ${p} ${o.start} [${o.cycle.join(", ")}] (by decide +kernel) (by decide +kernel) ${s.a} (by omega)`,
    `      have hne_ : ∀ r ∈ [${o.cycle.join(", ")}], (r + ${s.add}) % ${p} ≠ 0 := by decide +kernel`,
    "      have hno_ := hne_ _ hmem_",
    `      have hz_ : (${power} + ${s.add}) % ${p} = 0 := Nat.mod_eq_zero_of_dvd hD_`,
    `      generalize ${power} = X_ at hno_ hz_`,
    "      omega",
    ...(below.length ? [`    interval_cases ${s.a}`, ...below] : ["    omega"]),
    ...back(o.solutions),
  ];
}

/** The script, or nothing when the statement is not of this kind or a modulus has solutions the statement neither lists nor can exclude. */
export function towerScripts(theoremType: string): string[] {
  const s = towerShape(theoremType);
  if (!s) return [];
  if (s.low >= s.bound || s.pairs.some(([k, q]) => q >= s.bound || q < s.low || k < s.from)) return [];
  const lines: string[] = [];
  if (s.intros.length) lines.push(`intro ${s.intros.join(" ")}`);
  lines.push(LEMMA(s));
  if (s.reversed) lines.push("apply Iff.symm");
  lines.push(`interval_cases ${s.p}`);
  // (a `by` inside `exact` is elaborated late, past `first`: the alternatives are tactics of their own)
  const out = s.pHyps.flatMap((h) => [`(revert ${h}; decide)`, `(norm_num at ${h}; done)`]);
  for (let p = s.low; p < s.bound; p++) {
    const c = caseScript(s, p);
    if (c) lines.push(...c);
    else if (!out.length) return [];
    // the listed solutions are not this modulus's: one of the statement's conditions on it must rule it out
    else lines.push("· exfalso", `  first | ${[...out, "(omega)"].join(" | ")}`);
  }
  return [lines.join("\n")];
}
