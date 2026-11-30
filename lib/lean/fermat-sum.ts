/**
 * "Find the primes p with p ∣ a₁ ^ p + a₂ ^ p + … + c" (a session: the only prime dividing
 * 2 ^ p + 3 ^ p + 7 ^ p + 11 ^ p is 23 — the decomposition left "(2 ^ p + 3 ^ p + 7 ^ p + 11 ^ p) % p
 * = 23 % p" and "p = 23": Fermat's little theorem itself, which no tactic finds, and no induction on
 * a prime). The argument the program writes:
 *
 *   in ZMod p every x has x ^ p = x (ZMod.pow_card), so the sum is the fixed number S = Σ cᵢ aᵢ + c
 *   there, and p ∣ S; p is then one of the prime factors of S, each checked by computing.
 *
 * Pure: a statement in, a tactic script out (the "order" stage verifies it as a whole).
 */
import { splitTop, unwrap } from "./tower-residues";

export interface FermatSumShape {
  p: string;
  /** The sum as written; its terms as coefficient × base ^ p (base absent: a number; `self`: a multiple of p). */
  expr: string;
  terms: { c: bigint; base?: bigint; self?: boolean }[];
  /** The values the statement gives. */
  values: number[];
  /** How the statement is put: both facts on one side of a ↔, the prime as hypothesis and the divisibility in the ↔, or both as hypotheses. */
  form: "iff_conj" | "iff_dvd" | "implies";
  /** iff_conj: the prime stands first in the conjunction; the ↔ is written values-first. */
  primeFirst: boolean;
  reversed: boolean;
  /** Names to intro, and the names of the prime / divisibility hypotheses when they are hypotheses. */
  intros: string[];
  hPrime?: string;
  hDvd?: string;
}

const ID = String.raw`[A-Za-z_][\w']*`;

function parseSum(text: string, p: string): FermatSumShape["terms"] | undefined {
  const terms: FermatSumShape["terms"] = [];
  for (const part of splitTop(unwrap(text), "+")) {
    let c = 1n;
    let base: bigint | undefined;
    let self = false;
    for (const f of splitTop(unwrap(part), "*")) {
      const g = unwrap(f);
      const pw = g.match(new RegExp(String.raw`^\(?(\d+)\)? \^ ${p}$`));
      if (/^\d+$/.test(g)) c *= BigInt(g);
      else if (pw && base === undefined) base = BigInt(pw[1]);
      else if (g === p) self = true;
      else return undefined;
    }
    terms.push({ c, base, self });
  }
  return terms;
}

export function fermatSumShape(theoremType: string): FermatSumShape | undefined {
  const t = theoremType.replace(/\s+/g, " ").trim();
  if (/[∃∑∏√ℝℤℚ!%]|Finset|let |IsLeast|IsGreatest/.test(t) || t.split("∣").length !== 2) return undefined;
  const head = splitTop(t, ":")[0];
  let body = t.slice(t.indexOf(":", head.length) + 1).trim();
  const binder = String.raw`\(([^():]+):([^()]*(?:\([^()]*\)[^()]*)*)\)`;
  let p: string | undefined;
  const hyps: { name: string; text: string }[] = [];
  for (const m of head.matchAll(new RegExp(binder, "g"))) {
    const names = m[1].trim().split(/\s+/);
    if (m[2].trim() === "ℕ") {
      if (p || names.length !== 1) return undefined;
      p = names[0];
    } else if (names.length === 1) hyps.push({ name: names[0], text: m[2].trim() });
    else return undefined;
  }
  if (head.replace(new RegExp(binder, "g"), "").trim()) return undefined;
  const intros: string[] = [];
  const all = body.match(new RegExp(String.raw`^∀ \(?(${ID})(?: : ℕ)?\)?, (.*)$`));
  if (all) {
    if (p) return undefined;
    p = all[1];
    intros.push(p);
    body = all[2];
  }
  if (!p) return undefined;
  const arrows = splitTop(body, "→");
  body = unwrap(arrows.pop()!);
  arrows.forEach((text, i) => {
    hyps.push({ name: `hfs${i + 1}_`, text: unwrap(text) });
    intros.push(`hfs${i + 1}_`);
  });
  const isPrime = (x: string) => new RegExp(String.raw`^(?:Nat\.Prime ${p}|${p}\.Prime)$`).test(unwrap(x));
  const isDvd = (x: string) => unwrap(x).startsWith(`${p} ∣ `);
  const valuesOf = (x: string): number[] | undefined => {
    const out: number[] = [];
    for (const part of splitTop(unwrap(x), "∨")) {
      const m = unwrap(part).match(new RegExp(String.raw`^${p} = (\d+)$`));
      if (!m) return undefined;
      out.push(Number(m[1]));
    }
    return [...new Set(out)].sort((a, b) => a - b);
  };
  const hPrime = hyps.find((h) => isPrime(h.text))?.name;
  const hDvd = hyps.find((h) => isDvd(h.text))?.name;
  if (hyps.length !== (hPrime ? 1 : 0) + (hDvd ? 1 : 0)) return undefined;
  const sides = splitTop(body, "↔");
  let form: FermatSumShape["form"];
  let dvdText: string;
  let values: number[] | undefined;
  let primeFirst = true;
  let reversed = false;
  if (sides.length === 2) {
    reversed = sides[1].includes("∣");
    const fact = unwrap(sides[reversed ? 1 : 0]);
    values = valuesOf(sides[reversed ? 0 : 1]);
    const conj = splitTop(fact, "∧");
    if (conj.length === 2 && !hPrime && !hDvd) {
      primeFirst = isPrime(conj[0]);
      const [a, b] = primeFirst ? conj : [conj[1], conj[0]];
      if (!isPrime(a) || !isDvd(b)) return undefined;
      form = "iff_conj";
      dvdText = unwrap(b);
    } else if (conj.length === 1 && hPrime && !hDvd && isDvd(fact)) {
      form = "iff_dvd";
      dvdText = fact;
    } else return undefined;
  } else if (sides.length === 1 && hPrime && hDvd) {
    form = "implies";
    values = valuesOf(body);
    dvdText = hyps.find((h) => h.name === hDvd)!.text;
  } else return undefined;
  if (!values) return undefined;
  const expr = unwrap(dvdText.slice(`${p} ∣ `.length));
  const terms = parseSum(expr, p);
  if (!terms || !terms.some((x) => x.base !== undefined)) return undefined;
  return { p, expr, terms, values, form, primeFirst, reversed, intros, hPrime, hDvd };
}

function primeFactors(n: bigint): bigint[] | undefined {
  const out: bigint[] = [];
  let x = n;
  for (let q = 2n; q * q <= x; q++) {
    if (q > 3_000_000n) return undefined;
    while (x % q === 0n) {
      out.push(q);
      x /= q;
    }
  }
  if (x > 1n) out.push(x);
  return out;
}

/** A prime factor past this is not checked by building the powers. */
const MAX_PRIME = 5000n;

export function fermatSumScripts(theoremType: string): string[] {
  const s = fermatSumShape(theoremType);
  if (!s) return [];
  // the sum in ZMod p: every a ^ p is a, every multiple of p is 0
  const S = s.terms.reduce((acc, t) => acc + (t.self ? 0n : t.c * (t.base ?? 1n)), 0n);
  if (S < 2n) return [];
  const factors = primeFactors(S);
  if (!factors || factors.some((q) => q > MAX_PRIME)) return [];
  const primes = [...new Set(factors)];
  const at = (q: bigint) => s.terms.reduce((acc, t) => acc + t.c * (t.base !== undefined ? t.base ** q : 1n) * (t.self ? q : 1n), 0n);
  const solutions = primes.filter((q) => at(q) % q === 0n).map(Number);
  if (solutions.length !== s.values.length || solutions.some((v, i) => v !== s.values[i])) return [];

  const { p } = s;
  const product = (qs: bigint[]): string => (qs.length === 1 ? `${qs[0]}` : `${qs[0]} * (${product(qs.slice(1))})`);
  const split = (qs: bigint[], h: string, pad: string): string[] => {
    const leaf = (hq: string, q: bigint, ind: string) => [`${ind}have hq_ := (Nat.prime_dvd_prime_iff_eq hp (by norm_num : Nat.Prime ${q})).mp ${hq}`, `${ind}omega`];
    if (qs.length === 1) return leaf(h, qs[0], pad);
    return [`${pad}rcases (Nat.Prime.dvd_mul hp).mp ${h} with hl_ | hr_`, ...leaf("hl_", qs[0], `${pad}  `).map((l, i) => (i ? l : l.replace(/^(\s*) {2}/, "$1· "))), ...split(qs.slice(1), "hr_", `${pad}  `).map((l, i) => (i ? l : l.replace(/^(\s*) {2}/, "$1· ")))];
  };
  const lines: string[] = [];
  if (s.intros.length) lines.push(`intro ${s.intros.join(" ")}`);
  lines.push(
    `have key_ : ∀ ${p} : ℕ, Nat.Prime ${p} → ${p} ∣ ${s.expr} → ${primes.map((q) => `${p} = ${q}`).join(" ∨ ")} := by`,
    `  intro ${p} hp hD`,
    `  have hfact_ : Fact (Nat.Prime ${p}) := ⟨hp⟩`,
    `  have h1 : ((${s.expr} : ℕ) : ZMod ${p}) = 0 := (ZMod.natCast_eq_zero_iff _ _).mpr hD`,
    `  have h2 : ((${S} : ℕ) : ZMod ${p}) = 0 := by`,
    "    rw [← h1]",
    "    push_cast",
    `    simp only [ZMod.pow_card${s.terms.some((x) => x.self) ? ", ZMod.natCast_self" : ""}]`,
    "    norm_num",
    `  have h3 : ${p} ∣ ${S} := (ZMod.natCast_eq_zero_iff _ _).mp h2`,
    ...(factors.length > 1 ? [`  have e3 : (${S} : ℕ) = ${product(factors)} := by norm_num`, "  rw [e3] at h3"] : []),
    ...split(factors, "h3", "  "),
  );
  // from the prime and the divisibility to the values: one case per prime factor of S
  const forward = (hp: string, hD: string, pad: string): string[] => [
    `${pad}have hk_ := key_ ${p} ${hp} ${hD}`,
    ...(primes.length > 1 ? [`${pad}rcases hk_ with ${primes.map(() => "rfl").join(" | ")}`] : [`${pad}obtain rfl := hk_`]),
    ...primes.map((q) => `${pad}${primes.length > 1 ? "· " : ""}${solutions.includes(Number(q)) ? "norm_num" : `exact absurd ${hD} (by decide +kernel)`}`),
  ];
  const each = (pad: string, proof: string): string[] =>
    solutions.length === 0
      ? [`${pad}intro hR_`, `${pad}exact absurd hR_ (by simp)`]
      : solutions.length === 1
        ? [`${pad}rintro rfl`, `${pad}${proof}`]
        : [`${pad}rintro (${solutions.map(() => "rfl").join(" | ")})`, ...solutions.map(() => `${pad}· ${proof}`)];
  if (s.form === "implies") lines.push(...forward(s.hPrime!, s.hDvd!, ""));
  else {
    if (s.reversed) lines.push("apply Iff.symm");
    lines.push("constructor");
    if (s.form === "iff_conj") {
      lines.push(`· rintro ⟨${s.primeFirst ? "hp_, hD_" : "hD_, hp_"}⟩`, ...forward("hp_", "hD_", "  "));
      const pair = s.primeFirst ? "⟨by norm_num, by decide +kernel⟩" : "⟨by decide +kernel, by norm_num⟩";
      const back = each("  ", `exact ${pair}`);
      lines.push(`· ${back[0].trim()}`, ...back.slice(1));
    } else {
      lines.push("· intro hD_", ...forward(s.hPrime!, "hD_", "  "));
      const back = each("  ", "decide +kernel");
      lines.push(`· ${back[0].trim()}`, ...back.slice(1));
    }
  }
  return [lines.join("\n")];
}
