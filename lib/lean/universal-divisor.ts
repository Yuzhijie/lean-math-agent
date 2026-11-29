/**
 * "M divides P(n) for every n" and "the greatest D dividing P(n) for every n is M", P a polynomial
 * (a session: the greatest D with D ∣ n ^ 25 − n for every positive n is 2730 — the optimization
 * prover found "no bound for n", and the decomposition's pieces were "2 ∣ ↑n ^ 25 − ↑n", "3 ∣ …",
 * "5 ∣ …", "7 ∣ …", none proved: a statement about every n is not decided, and induction has no step).
 * The argument the program writes:
 *
 *   for each prime power q of M: the q residues are checked by the kernel, and P(x) ≡ P(x mod q)
 *   (mod q) is a congruence built along the expression — so q ∣ P(x) for every integer x; coprime
 *   prime powers multiply up to M. For "greatest": a D that divides every value divides P(a) for
 *   a few a the program picks so that their gcd is M.
 *
 * Pure: a statement in, a tactic script out (the "order" stage verifies it as a whole).
 */
import { splitTop, unwrap } from "./tower-residues";

type Ast = { k: "num"; v: bigint } | { k: "var" } | { k: "neg"; a: Ast } | { k: "add" | "sub" | "mul"; a: Ast; b: Ast } | { k: "pow"; a: Ast; e: number };

/** A polynomial expression in `x` with the precedences Lean reads it by. */
function parseExpr(text: string): Ast | undefined {
  const toks = text.match(/\d+|x|[-+*^()]/g) ?? [];
  if (toks.join("") !== text.replace(/\s+/g, "")) return undefined;
  let i = 0;
  const atom = (): Ast | undefined => {
    const t = toks[i++];
    if (t === undefined) return undefined;
    if (t === "(") {
      const e = sum();
      return toks[i++] === ")" ? e : undefined;
    }
    if (t === "x") return { k: "var" };
    return /^\d+$/.test(t) ? { k: "num", v: BigInt(t) } : undefined;
  };
  const power = (): Ast | undefined => {
    const a = atom();
    if (!a || toks[i] !== "^") return a;
    i++;
    const e = toks[i++];
    return e !== undefined && /^\d+$/.test(e) && Number(e) <= 5000 ? { k: "pow", a, e: Number(e) } : undefined;
  };
  const unary = (): Ast | undefined => {
    if (toks[i] !== "-") return power();
    i++;
    const a = unary();
    return a && { k: "neg", a };
  };
  const product = (): Ast | undefined => {
    let a = unary();
    while (a && toks[i] === "*") {
      i++;
      const b = unary();
      a = b && { k: "mul", a, b };
    }
    return a;
  };
  function sum(): Ast | undefined {
    let a = product();
    while (a && (toks[i] === "+" || toks[i] === "-")) {
      const k = toks[i++] === "+" ? "add" : "sub";
      const b = product();
      a = b && { k, a, b };
    }
    return a;
  }
  const e = sum();
  return i === toks.length ? e : undefined;
}

function evalAst(a: Ast, x: bigint): bigint {
  switch (a.k) {
    case "num":
      return a.v;
    case "var":
      return x;
    case "neg":
      return -evalAst(a.a, x);
    case "add":
      return evalAst(a.a, x) + evalAst(a.b, x);
    case "sub":
      return evalAst(a.a, x) - evalAst(a.b, x);
    case "mul":
      return evalAst(a.a, x) * evalAst(a.b, x);
    case "pow":
      return evalAst(a.a, x) ** BigInt(a.e);
  }
}

/** The proof of P(x) ≡ P(y) [ZMOD q] from `h : x ≡ y`, along the expression. */
function congr(a: Ast, h: string): string {
  switch (a.k) {
    case "num":
      return "(Int.ModEq.refl _)";
    case "var":
      return h;
    case "neg":
      return `(${congr(a.a, h)}.neg)`;
    case "pow":
      return `(${congr(a.a, h)}.pow ${a.e})`;
    default:
      return `(${congr(a.a, h)}.${a.k} ${congr(a.b, h)})`;
  }
}

export interface UniversalDivisorShape {
  kind: "greatest" | "all";
  n: string;
  /** The variable's type, and whether the divisibility is one of integers. */
  natVar: boolean;
  intDvd: boolean;
  /** P as the statement writes it, and with the variable (casts included) as `x`. */
  expr: string;
  exprX: string;
  ast: Ast;
  modulus: number;
  /** The least n the statement speaks of (undefined: no condition). */
  from?: number;
  /** A hypothesis on n stands before the divisibility. */
  guarded: boolean;
  intros: string[];
  /** The set's variable (greatest). */
  d?: string;
}

const ID = String.raw`[A-Za-z_][\w']*`;

/** `(n : ℤ)`, `((n : ℕ) : ℤ)`, `↑n` and n itself → x. */
function withX(expr: string, n: string): string {
  return expr
    .replace(new RegExp(String.raw`\(\(${n} : ℕ\) : ℤ\)|\(↑${n} : ℤ\)|\(${n} : ℤ\)|↑${n}(?![\w'])`, "g"), "x")
    .replace(new RegExp(String.raw`(?<![\w'.])${n}(?![\w'])`, "g"), "x");
}

function readBody(n: string, type: string, body: string, d?: string): Omit<UniversalDivisorShape, "kind" | "intros" | "modulus"> & { left: string } | undefined {
  const parts = splitTop(body, "→");
  const dvdText = unwrap(parts.pop()!);
  if (parts.length > 1) return undefined;
  let from: number | undefined;
  if (parts.length) {
    const lo = unwrap(parts[0]).match(new RegExp(String.raw`^(\d+) (<|≤) ${n}$`));
    if (!lo) return undefined;
    from = Number(lo[1]) + (lo[2] === "<" ? 1 : 0);
  }
  const sides = splitTop(dvdText, "∣");
  if (sides.length !== 2) return undefined;
  const expr = /ℤ/.test(dvdText) || type !== "ℕ" ? unwrap(sides[1]) : unwrap(sides[1]).replace(/↑/g, "");
  const natVar = type === "ℕ";
  // (a bare `↑n` with no ℤ anywhere is elaborated among the naturals: the arrow is then nothing)
  const intDvd = !natVar || /ℤ/.test(dvdText);
  const exprX = withX(expr, n);
  if (/[ℤℕ↑:]/.test(exprX)) return undefined;
  const ast = parseExpr(exprX);
  if (!ast) return undefined;
  return { n, natVar, intDvd, expr, exprX, ast, from, guarded: parts.length > 0, d, left: sides[0].trim() };
}

export function universalDivisorShape(theoremType: string): UniversalDivisorShape | undefined {
  const t = theoremType.replace(/\s+/g, " ").trim();
  if (/[∃∑∏√ℝℚ!%]|Finset|let |Nat\.|Int\./.test(t) || t.split("∣").length !== 2) return undefined;
  const g = t.match(new RegExp(String.raw`^: IsGreatest \{(${ID}) : ℕ \| 0 < \1 ∧ ∀ \(?(${ID}) : (ℕ|ℤ)\)?, (.*)\} (\d+)$`));
  if (g) {
    const [, d, n, type, body, m] = g;
    const r = readBody(n, type, body, d);
    if (!r || !new RegExp(String.raw`^(?:\(${d} : ℤ\)|↑${d}|\(↑${d} : ℤ\)|${d})$`).test(r.left)) return undefined;
    if (r.intDvd !== /ℤ/.test(r.left) && r.natVar) return undefined;
    const { left: _l, ...rest } = r;
    return { kind: "greatest", ...rest, modulus: Number(m), intros: [] };
  }
  // M ∣ P(n) for every n: binders before the colon, or ∀ after it
  const head = splitTop(t, ":")[0];
  let body = t.slice(t.indexOf(":", head.length) + 1).trim();
  const intros: string[] = [];
  let n: string | undefined;
  let type = "";
  const hyps: string[] = [];
  const binder = String.raw`\(([^():]+):([^()]*(?:\([^()]*\)[^()]*)*)\)`;
  for (const m of head.matchAll(new RegExp(binder, "g"))) {
    const names = m[1].trim().split(/\s+/);
    const ty = m[2].trim();
    if (ty === "ℕ" || ty === "ℤ") {
      if (n || names.length !== 1) return undefined;
      n = names[0];
      type = ty;
    } else hyps.push(ty);
  }
  if (head.replace(new RegExp(binder, "g"), "").trim()) return undefined;
  const all = body.match(new RegExp(String.raw`^∀ \(?(${ID}) : (ℕ|ℤ)\)?, (.*)$`));
  if (all) {
    if (n) return undefined;
    n = all[1];
    type = all[2];
    intros.push(n);
    body = all[3];
  }
  if (!n || hyps.length > 1) return undefined;
  const r = readBody(n, type, hyps.length ? `${hyps[0]} → ${body}` : body);
  if (!r) return undefined;
  if (!hyps.length && r.guarded) intros.push("hud_");
  const lit = r.left.match(/^(?:\((\d+) : ℤ\)|(\d+))$/);
  if (!lit) return undefined;
  const { left: _l, ...rest } = r;
  return { kind: "all", ...rest, modulus: Number(lit[1] ?? lit[2]), intros };
}

function primePowers(m: number): number[] {
  const out: number[] = [];
  let x = m;
  for (let p = 2; p * p <= x; p++) {
    if (x % p) continue;
    let q = 1;
    while (x % p === 0) {
      q *= p;
      x /= p;
    }
    out.push(q);
  }
  if (x > 1) out.push(x);
  return out;
}

const gcd = (a: bigint, b: bigint): bigint => (b === 0n ? (a < 0n ? -a : a) : gcd(b, a % b));

/** The largest prime power whose residues the kernel goes through in one `decide`. */
const MAX_PRIME_POWER = 2000;

export function universalDivisorScripts(theoremType: string): string[] {
  const s = universalDivisorShape(theoremType);
  if (!s || s.modulus < 2 || s.modulus > 10_000_000) return [];
  const M = s.modulus;
  const qs = primePowers(M);
  if (qs.some((q) => q > MAX_PRIME_POWER)) return [];
  // the program's own check: every residue of every prime power
  for (const q of qs) for (let r = 0; r < q; r++) if (evalAst(s.ast, BigInt(r)) % BigInt(q) !== 0n) return [];
  // a divisibility of naturals: the expression must be one a cast goes through
  const natSub = s.exprX.match(/^x \^ (\d+) - x$/);
  if (!s.intDvd && /-/.test(s.exprX) && !natSub) return [];

  const at = (v: string) => s.exprX.replace(/x/g, v);
  const lines: string[] = [];
  for (const q of qs) {
    lines.push(
      `have key_${q} : ∀ r : ℕ, r < ${q} → (${q} : ℤ) ∣ ${at("(r : ℤ)")} := by decide +kernel`,
      `have all_${q} : ∀ x : ℤ, (${q} : ℤ) ∣ ${s.exprX} := by`,
      "  intro x",
      `  have hr := key_${q} (x % ${q}).toNat (by omega)`,
      `  have hc : ((x % ${q}).toNat : ℤ) = x % ${q} := Int.toNat_of_nonneg (Int.emod_nonneg x (by norm_num))`,
      "  rw [hc] at hr",
      `  have h0 : x ≡ x % ${q} [ZMOD ${q}] := (Int.mod_modEq x ${q}).symm`,
      `  have hm : ${s.exprX} ≡ ${at(`(x % ${q})`)} [ZMOD ${q}] := ${congr(s.ast, "h0")}`,
      "  exact Int.modEq_zero_iff_dvd.mp (hm.trans (Int.modEq_zero_iff_dvd.mpr hr))",
    );
  }
  lines.push(`have all_ : ∀ x : ℤ, (${M} : ℤ) ∣ ${s.exprX} := by`, "  intro x");
  let acc = qs[0];
  let name = `(all_${qs[0]} x)`;
  qs.slice(1).forEach((q, i) => {
    const next = acc * q;
    lines.push(
      `  have e${i} : (${acc} : ℤ) * ${q} = ${next} := by norm_num`,
      `  have c${i} : (${next} : ℤ) ∣ ${s.exprX} := e${i} ▸ IsCoprime.mul_dvd (Int.isCoprime_iff_gcd_eq_one.mpr (by decide)) ${name} (all_${q} x)`,
    );
    acc = next;
    name = `c${i}`;
  });
  lines.push(`  exact ${name}`);

  // from the integers back to the statement's own divisibility, at the variable `v` (a natural or an integer)
  const back = (v: string): string[] => {
    if (!s.natVar) return [`exact all_ ${v}`];
    if (s.intDvd) return [`exact_mod_cast all_ (${v} : ℤ)`];
    const cast = natSub
      ? `by rw [Nat.cast_sub (Nat.le_self_pow (by norm_num) ${v})]; push_cast; ring`
      : "by push_cast; ring";
    return [
      `have hz_ := all_ (${v} : ℤ)`,
      `have ec_ : ((${s.expr.replace(new RegExp(String.raw`(?<![\w'.])${s.n}(?![\w'])`, "g"), v)} : ℕ) : ℤ) = ${at(`(${v} : ℤ)`)} := ${cast}`,
      "rw [← ec_] at hz_",
      "exact_mod_cast hz_",
    ];
  };

  if (s.kind === "all") {
    if (s.intros.length) lines.push(`intro ${s.intros.join(" ")}`);
    lines.push(...back(s.n));
    return [lines.join("\n")];
  }

  // greatest: a few values whose gcd is M
  const start = s.from ?? (s.natVar ? 0 : 0);
  const points: number[] = [];
  let g = 0n;
  for (let a = Math.max(start, 0); a <= start + 40 && g !== BigInt(M); a++) {
    const v = evalAst(s.ast, BigInt(a));
    if (v <= 0n || v.toString().length > 2000) continue;
    const next = gcd(g, v);
    if (next !== g) {
      points.push(a);
      g = next;
    }
  }
  if (g !== BigInt(M)) return [];
  // only the points that matter: drop one when the others still give M
  for (let i = 0; i < points.length && points.length > 1; ) {
    const rest = points.filter((_, j) => j !== i);
    if (rest.reduce((x, a) => gcd(x, evalAst(s.ast, BigInt(a))), 0n) === BigInt(M)) points.splice(i, 1);
    else i++;
  }
  const values = points.map((a) => evalAst(s.ast, BigInt(a)));
  const nest = (i: number): string => (i === points.length - 1 ? `d${i}` : `(Nat.dvd_gcd d${i} ${nest(i + 1)})`);
  const gcdText = (i: number): string => (i === points.length - 1 ? `${values[i]}` : `Nat.gcd ${values[i]} (${gcdText(i + 1)})`);
  lines.push(
    "constructor",
    "· refine ⟨by norm_num, ?_⟩",
    `  intro ${s.n}${s.guarded ? " hn_" : ""}`,
    ...back(s.n).map((l) => `  ${l}`),
    `· rintro ${s.d} ⟨hpos_, hD_⟩`,
    ...points.flatMap((a, i) => [
      `  have h${i} := hD_ ${a}${s.guarded ? " (by norm_num)" : ""}`,
      `  norm_num at h${i}`,
      `  have d${i} : ${s.d} ∣ ${values[i]} := by exact_mod_cast h${i}`,
    ]),
    ...(points.length > 1
      ? [`  have hg_ : ${s.d} ∣ ${gcdText(0)} := ${nest(0).replace(/^\((.*)\)$/, "$1")}`, `  have eg_ : ${gcdText(0)} = ${M} := by norm_num`, "  rw [eg_] at hg_"]
      : ["  have hg_ := d0"]),
    "  exact Nat.le_of_dvd (by norm_num) hg_",
  );
  return [lines.join("\n")];
}
