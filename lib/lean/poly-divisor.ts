/**
 * "Find all positive integers n with g(n) ∣ f(n)", g and f polynomials in n (a session:
 * n ^ 2 + n + 1 ∣ n ^ 2025 + 2 n + 3 ⇔ n = 1 — the decomposition got as far as two pieces and
 * left "(n ^ 2025 + 2 n + 3) % (n ^ 2 + n + 1) = (2 n + 4) % (n ^ 2 + n + 1)", the whole of the
 * problem). The argument is always the same, and the program writes it out:
 *
 *   1. f ≡ r (mod g) as polynomials, r of lower degree than g (g monic) — in Lean a chain of
 *      congruences x ^ k ≡ r_k [ZMOD g(x)] along the binary expansion of each exponent, every step
 *      one multiplication with its quotient written down (`ring` checks it), so a power such as
 *      x ^ 2025 is never expanded;
 *   2. so g(n) ∣ r(n), and from some N on 0 < |r(n)| < g(n): with n = N + m the three differences
 *      are polynomials in m without a negative coefficient (`positivity`);
 *   3. the n below N are decided one by one.
 *
 * Pure: a statement in, a tactic script out (the "order" stage verifies it as a whole).
 */
import { splitTop, unwrap } from "./tower-residues";

type Poly = bigint[]; // coefficients, lowest degree first; no trailing zero

const trim = (p: Poly): Poly => {
  const q = [...p];
  while (q.length && q[q.length - 1] === 0n) q.pop();
  return q;
};
const add = (a: Poly, b: Poly): Poly => trim(Array.from({ length: Math.max(a.length, b.length) }, (_, i) => (a[i] ?? 0n) + (b[i] ?? 0n)));
const scale = (a: Poly, c: bigint): Poly => trim(a.map((x) => x * c));
const mul = (a: Poly, b: Poly): Poly => {
  if (!a.length || !b.length) return [];
  const out: bigint[] = new Array(a.length + b.length - 1).fill(0n);
  a.forEach((x, i) => b.forEach((y, j) => (out[i + j] += x * y)));
  return trim(out);
};
/** a = q · g + r for monic g. */
function divmod(a: Poly, g: Poly): { q: Poly; r: Poly } {
  const r = [...a];
  const d = g.length - 1;
  const q: bigint[] = new Array(Math.max(0, a.length - d)).fill(0n);
  for (let i = r.length - 1; i >= d; i--) {
    const c = r[i];
    if (c === 0n) continue;
    q[i - d] = c;
    for (let j = 0; j <= d; j++) r[i - d + j] -= c * g[j];
  }
  return { q: trim(q), r: trim(r.slice(0, d)) };
}
/** p(N + m) as a polynomial in m. */
function shift(p: Poly, N: bigint): Poly {
  let out: Poly = [];
  for (let i = p.length - 1; i >= 0; i--) out = add(mul(out, [N, 1n]), [p[i]]);
  return out;
}
const evalAt = (p: Poly, n: bigint): bigint => p.reduceRight((acc, c) => acc * n + c, 0n);

/** The polynomial in `x` as Lean reads it (an integer expression). */
function show(p: Poly, x: string): string {
  if (!p.length) return "0";
  const parts: string[] = [];
  p.forEach((c, i) => {
    if (c === 0n) return;
    const a = c < 0n ? -c : c;
    const mono = i === 0 ? `${a}` : `${a === 1n ? "" : `${a} * `}${x}${i === 1 ? "" : ` ^ ${i}`}`;
    parts.push(`${c < 0n ? "-" : "+"} ${mono}`);
  });
  const s = parts.join(" ");
  return s.startsWith("+ ") ? s.slice(2) : `-${s.slice(2)}`;
}

/** `3 * n ^ 5 + n + 2` (natural coefficients, `+`, `*`, `^` with a literal exponent) → the sparse terms, in the order written. */
function parseTerms(text: string, v: string): { c: bigint; e: number }[] | undefined {
  const terms: { c: bigint; e: number }[] = [];
  for (const part of splitTop(unwrap(text), "+")) {
    let c = 1n;
    let e = 0;
    for (const f of splitTop(unwrap(part), "*")) {
      const g = unwrap(f);
      const pw = g.match(new RegExp(String.raw`^${v}(?: \^ (\d+))?$`));
      if (/^\d+$/.test(g)) c *= BigInt(g);
      else if (pw) e += pw[1] ? Number(pw[1]) : 1;
      else return undefined;
    }
    if (e > 100_000) return undefined;
    terms.push({ c, e });
  }
  return terms;
}

export interface PolyDivisorShape {
  n: string;
  /** g ∣ f as written, and as terms. */
  gText: string;
  fText: string;
  g: Poly;
  f: { c: bigint; e: number }[];
  /** The least n the statement speaks of, and the values it lists. */
  from: number;
  values: number[];
  intros: string[];
  reversed: boolean;
}

const ID = String.raw`[A-Za-z_][\w']*`;

export function polyDivisorShape(theoremType: string): PolyDivisorShape | undefined {
  const t = theoremType.replace(/\s+/g, " ").trim();
  if (/[∃∑∏√ℝℤℚ!]|Finset|let |Nat\.|%/.test(t) || t.split("∣").length !== 2) return undefined;
  const colonParts = splitTop(t, ":");
  if (colonParts.length < 2) return undefined;
  const head = colonParts[0];
  let body = t.slice(head.length + (t.indexOf(":", head.length) - head.length) + 1).trim();
  const binder = String.raw`\(([^():]+):([^()]*(?:\([^()]*\)[^()]*)*)\)`;
  const vars: string[] = [];
  const hyps: string[] = [];
  for (const m of head.matchAll(new RegExp(binder, "g"))) {
    const names = m[1].trim().split(/\s+/);
    if (m[2].trim() === "ℕ") vars.push(...names);
    else if (names.length === 1) hyps.push(m[2].trim());
    else return undefined;
  }
  if (head.replace(new RegExp(binder, "g"), "").trim()) return undefined;
  const intros: string[] = [];
  const all = body.match(new RegExp(String.raw`^∀ \(?(${ID})(?: : ℕ)?\)?, (.*)$`));
  if (all) {
    vars.push(all[1]);
    intros.push(all[1]);
    body = all[2];
  }
  if (vars.length !== 1) return undefined;
  const n = vars[0];
  const arrows = splitTop(body, "→");
  body = arrows.pop()!;
  arrows.forEach((text, i) => {
    hyps.push(unwrap(text));
    intros.push(`hpd${i + 1}_`);
  });
  let from = 0;
  for (const h of hyps) {
    const lo = h.match(new RegExp(String.raw`^(\d+) (<|≤) ${n}$`));
    if (!lo) return undefined;
    from = Math.max(from, Number(lo[1]) + (lo[2] === "<" ? 1 : 0));
  }
  const sides = splitTop(unwrap(body), "↔");
  if (sides.length !== 2) return undefined;
  const reversed = sides[1].includes("∣");
  const dvd = splitTop(unwrap(sides[reversed ? 1 : 0]), "∣");
  if (dvd.length !== 2) return undefined;
  const listed = unwrap(sides[reversed ? 0 : 1]);
  const values: number[] = [];
  if (listed !== "False") {
    for (const part of splitTop(listed, "∨")) {
      const m = unwrap(part).match(new RegExp(String.raw`^${n} = (\d+)$`));
      if (!m) return undefined;
      values.push(Number(m[1]));
    }
  }
  const gt = parseTerms(dvd[0], n);
  const f = parseTerms(dvd[1], n);
  if (!gt || !f) return undefined;
  let g: Poly = [];
  for (const { c, e } of gt) {
    if (e > 12) return undefined;
    const mono: bigint[] = new Array(e + 1).fill(0n);
    mono[e] = c;
    g = add(g, mono);
  }
  // monic and of positive degree: the division stays in the integers; the variable must occur
  if (g.length < 2 || g[g.length - 1] !== 1n || !f.some((x) => x.e > 0)) return undefined;
  return { n, gText: unwrap(dvd[0]), fText: unwrap(dvd[1]), g, f, from, values: [...new Set(values)].sort((a, b) => a - b), intros, reversed };
}

/** Past this many small cases, or digits in a coefficient, no script is written. */
const MAX_START = 300;
const MAX_DIGITS = 400;

export const POLY_DIVISOR_HEARTBEATS = 2_000_000;

export function polyDivisorScripts(theoremType: string): string[] {
  const s = polyDivisorShape(theoremType);
  if (!s) return [];
  const { g, n } = s;
  const d = g.length - 1;
  const gx = show(g, "x");
  const big = (p: Poly) => p.some((c) => c.toString().length > MAX_DIGITS);

  // 1. x ^ k ≡ r_k (mod g) along the binary expansion of every exponent ≥ d
  const rem = new Map<number, Poly>();
  const steps: string[] = [];
  const low = (k: number): Poly => {
    const p: bigint[] = new Array(k + 1).fill(0n);
    p[k] = 1n;
    return p;
  };
  const need = (k: number): boolean => {
    if (rem.has(k)) return true;
    if (k < d) {
      rem.set(k, low(k));
      steps.push(`have pw_${k} : x ^ ${k} ≡ ${show(low(k), "x")} [ZMOD ${gx}] := by`, `  have e : x ^ ${k} = ${show(low(k), "x")} := by ring`, `  exact congrArg (fun t : ℤ => t % (${gx})) e`);
      return true;
    }
    const a = Math.floor(k / 2);
    const b = k - a;
    if (!need(a) || !need(b)) return false;
    const prod = mul(rem.get(a)!, rem.get(b)!);
    const { q, r } = divmod(prod, g);
    if (big(r) || big(q)) return false;
    rem.set(k, r);
    steps.push(
      `have pw_${k} : x ^ ${k} ≡ ${show(r, "x")} [ZMOD ${gx}] := by`,
      `  have e : x ^ ${k} = x ^ ${a} * x ^ ${b} := by ring`,
      `  have h := pw_${a}.mul pw_${b}`,
      `  have h2 : (${show(rem.get(a)!, "x")}) * (${show(rem.get(b)!, "x")}) ≡ ${show(r, "x")} [ZMOD ${gx}] :=`,
      `    Int.modEq_iff_dvd.mpr ⟨${show(scale(q, -1n), "x")}, by ring⟩`,
      // (no `rw [e]`: it would rewrite the power inside the modulus too)
      `  exact (congrArg (fun t : ℤ => t % (${gx})) e).trans (h.trans h2)`,
    );
    return true;
  };
  let r: Poly = [];
  for (const { c, e } of s.f) {
    if (!need(e)) return [];
    r = add(r, scale(rem.get(e)!, c));
  }
  if (!r.length || big(r)) return []; // g divides f for every n: another statement

  // 2. from N on, 0 < |r| < g: the three differences without a negative coefficient
  const positive = r[r.length - 1] > 0n;
  const signed = positive ? r : scale(r, -1n);
  const nonneg = (p: Poly) => p.every((c) => c >= 0n);
  let N = -1;
  let diffs: Poly[] = [];
  for (let k = s.from; k <= MAX_START; k++) {
    const K = BigInt(k);
    const gs = shift(g, K);
    const rs = shift(r, K);
    const cand = [add(add(gs, scale(rs, -1n)), [-1n]), add(add(gs, rs), [-1n]), add(shift(signed, K), [-1n])];
    if (cand.every(nonneg)) {
      N = k;
      diffs = cand;
      break;
    }
  }
  if (N < 0) return [];
  // 3. the n below N
  const solutions: number[] = [];
  for (let k = s.from; k < N; k++) {
    const gv = evalAt(g, BigInt(k));
    const fv = s.f.reduce((acc, { c, e }) => acc + c * BigInt(k) ** BigInt(e), 0n);
    if (gv !== 0n && fv % gv === 0n) solutions.push(k);
  }
  if (solutions.length !== s.values.length || solutions.some((v, i) => v !== s.values[i])) return [];

  const nz = `(${n} : ℤ)`;
  const sum = (x: string) => s.f.map(({ c, e }) => `${c} * ${x} ^ ${e}`).join(" + ");
  const combo = s.f.map(({ c, e }) => `(Int.ModEq.mul_left ${c} pw_${e})`).reduce((acc, t) => `(${acc}.add ${t})`);
  const comboRhs = s.f.map(({ c, e }) => `${c} * (${show(rem.get(e)!, "x")})`).join(" + ");
  const at = `((${N} + m : ℕ) : ℤ)`;
  const gN = `(${show(g, at)})`;
  const rN = `(${show(r, at)})`;
  const mz = "(m : ℤ)";
  const lines: string[] = [];
  if (s.intros.length) lines.push(`intro ${s.intros.join(" ")}`);
  lines.push(
    `have red_ : ∀ x : ℤ, ${sum("x")} ≡ ${show(r, "x")} [ZMOD ${gx}] := by`,
    "  intro x",
    ...steps.map((l) => `  ${l}`),
    `  have h := ${combo}`,
    `  have e : ${comboRhs} = ${show(r, "x")} := by ring`,
    "  rw [e] at h",
    "  exact h",
    `have key_ : ∀ ${n} : ℕ, ${s.gText} ∣ ${s.fText} → ${n} < ${N} := by`,
    `  intro ${n} hD_`,
    "  by_contra hge_",
    `  have hZ_ : (${show(g, nz)}) ∣ ${sum(nz)} := by`,
    "    have h := Int.natCast_dvd_natCast.mpr hD_",
    `    have e1 : ((${s.fText} : ℕ) : ℤ) = ${sum(nz)} := by push_cast; ring`,
    `    have e2 : ((${s.gText} : ℕ) : ℤ) = ${show(g, nz)} := by push_cast; ring`,
    "    rw [e1, e2] at h",
    "    exact h",
    `  have hr_ : (${show(g, nz)}) ∣ ${show(r, nz)} :=`,
    `    Int.modEq_zero_iff_dvd.mp ((red_ ${nz}).symm.trans (Int.modEq_zero_iff_dvd.mpr hZ_))`,
    `  obtain ⟨m, rfl⟩ : ∃ m, ${n} = ${N} + m := ⟨${n} - ${N}, by omega⟩`,
    `  have e1 : ${gN} - ${rN} - 1 = ${show(diffs[0], mz)} := by push_cast; ring`,
    `  have p1 : (0 : ℤ) ≤ ${show(diffs[0], mz)} := by positivity`,
    `  have e2 : ${gN} + ${rN} - 1 = ${show(diffs[1], mz)} := by push_cast; ring`,
    `  have p2 : (0 : ℤ) ≤ ${show(diffs[1], mz)} := by positivity`,
    `  have e3 : ${positive ? rN : `-${rN}`} - 1 = ${show(diffs[2], mz)} := by push_cast; ring`,
    `  have p3 : (0 : ℤ) ≤ ${show(diffs[2], mz)} := by positivity`,
    "  have h0 := Int.eq_zero_of_abs_lt_dvd hr_ (abs_lt.mpr ⟨by linarith, by linarith⟩)",
    "  linarith",
  );
  if (s.reversed) lines.push("apply Iff.symm");
  const sols = new Set(solutions);
  const below: string[] = [];
  for (let k = s.from; k < N; k++) below.push(sols.has(k) ? "  · decide" : "  · exact absurd hD_ (by decide +kernel)");
  lines.push("constructor", "· intro hD_", `  have hlt_ := key_ ${n} hD_`, ...(below.length ? [`  interval_cases ${n}`, ...below] : ["  omega"]));
  lines.push(
    "· intro hR_",
    ...(solutions.length === 0
      ? ["  exfalso", "  omega"]
      : solutions.length === 1
        ? [`  obtain rfl : ${n} = ${solutions[0]} := by omega`, "  decide +kernel"]
        : [`  have hval_ : ${solutions.map((k) => `${n} = ${k}`).join(" ∨ ")} := by omega`, `  rcases hval_ with ${solutions.map(() => "rfl").join(" | ")}`, ...solutions.map(() => "  · decide +kernel")]),
  );
  return [lines.join("\n")];
}
