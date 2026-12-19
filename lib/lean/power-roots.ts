/**
 * "How many x below N have x ^ K ≡ 1 (mod N)?" (a session, 2026-12-19: K = 2⁸·3⁴·5², N =
 * 2⁸·3⁶·5³·7²·13·19 ≈ 2.8·10¹¹, the answer 2 687 385 600 — far too many x to go through; the local
 * model answered `native_decide` round after round). The program writes the argument:
 *
 *   by the Chinese remainder theorem x ↦ (x mod m, x mod n) is a bijection between the solutions
 *   modulo m·n and the pairs of solutions modulo m and modulo n (m, n coprime), so the count is the
 *   product of the counts modulo the prime powers of N — and each of those is small enough to count.
 *
 * In Lean: `crt`, proved once with variables (Finset.card_bij, Nat.chineseRemainder,
 * Nat.modEq_and_modEq_iff_modEq_mul), applied to N's factors from the right; modulo a prime power q
 * the count is decided by the kernel (`decide +kernel` over Finset.range q) — not on x ^ K, a number
 * of millions of bits, but on a tower ((x ^ f₁ % q) ^ f₂ % q) … with K = f₁·f₂·…, each fᵢ ≤ 256,
 * equal to x ^ K % q by pow_mul and Nat.pow_mod (`tower`, also proved with variables).
 *
 * Read: `(Finset.filter (fun x [: ℕ] => C) (Finset.range N)).card = V` or
 * `((Finset.range N).filter (fun x => C)).card = V`, C one of `x ^ K % N = 1 % N`, `x ^ K % N = 1`,
 * `x ^ K ≡ 1 [MOD N]`; N a product of powers of distinct primes as written (`2 ^ 8 * 3 ^ 6 * 13`) or
 * one number; K a number or a product of powers. No script unless every prime power of N is at most
 * 20 000, K's prime factors are at most 256 and V is the count (a wrong value gets none). Not read:
 * another residue than 1, `N ∣ x ^ K - 1` (true at x = 0 in ℕ), a range that is not 0 … N − 1.
 * Pure: a statement in, a script out.
 */

export interface PowerRootsShape {
  variable: string;
  /** The exponent as written and its value. */
  exponentText: string;
  exponent: bigint;
  /** The modulus as written, its value and its factors as the proof uses them (text and value). */
  modulusText: string;
  modulus: bigint;
  factors: { text: string; value: bigint }[];
  /** The modulus is written as one number: the proof first rewrites it as the product. */
  literalModulus: boolean;
  form: "mod_mod" | "mod_one" | "modeq";
  value: bigint;
}

const ID = String.raw`[A-Za-z_][\w']*`;
export const POWER_ROOTS_MAX_PRIME_POWER = 20_000;
/** Lean does not evaluate a power with an exponent above 256 while elaborating; the tower stays below. */
export const POWER_ROOTS_MAX_CHUNK = 256;
export const POWER_ROOTS_HEARTBEATS = 4_000_000;

const ZERO = BigInt(0);
const ONE = BigInt(1);

/** `2 ^ 8 * 3 ^ 4 * 25` → its factors' values (each a number or a power of numbers). */
function productFactors(text: string): { text: string; value: bigint }[] | undefined {
  const parts = text.split("*").map((p) => p.trim());
  const out: { text: string; value: bigint }[] = [];
  for (const p of parts) {
    const m = /^(\d+)(?: ?\^ ?(\d+))?$/.exec(p);
    if (!m) return undefined;
    if (m[1].length > 15 || (m[2] !== undefined && Number(m[2]) > 200)) return undefined;
    const value = BigInt(m[1]) ** BigInt(m[2] ?? "1");
    if (value.toString().length > 30) return undefined;
    out.push({ text: m[2] !== undefined ? `${m[1]} ^ ${m[2]}` : m[1], value });
  }
  return out.length ? out : undefined;
}

function factorize(n: bigint, limit = 2_000_000): [bigint, number][] | undefined {
  const out: [bigint, number][] = [];
  let m = n;
  for (let p = BigInt(2); p * p <= m; p += ONE) {
    if (p > BigInt(limit)) return undefined;
    let k = 0;
    while (m % p === ZERO) {
      m /= p;
      k++;
    }
    if (k) out.push([p, k]);
  }
  if (m > ONE) out.push([m, 1]);
  return out;
}

const unparen = (s: string) => {
  let t = s.trim();
  while (/^\([^()]*\)$/.test(t)) t = t.slice(1, -1).trim();
  return t;
};

export function powerRootsShape(theoremType: string): PowerRootsShape | undefined {
  const t = theoremType
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^: ?/, "")
    .replace(/\((\d+) ?: ?ℕ\)/g, "$1");
  const NUMS = String.raw`[\d ^*]+`;
  const ARG = String.raw`(?:\((${NUMS})\)|(\d+))`;
  const m =
    new RegExp(String.raw`^\(?Finset\.filter \(fun (${ID})(?: : ℕ)? => (.+)\) \(Finset\.range ${ARG}\)\)?\.card = (\d+)$`).exec(t) ??
    (() => {
      const d = new RegExp(String.raw`^\(\(Finset\.range ${ARG}\)\.filter \(?fun (${ID})(?: : ℕ)? => (.+?)\)?\)\.card = (\d+)$`).exec(t);
      return d ? ([d[0], d[3], d[4], d[1], d[2], d[5]] as unknown as RegExpExecArray) : null;
    })();
  if (!m) return undefined;
  const variable = m[1];
  const condition = m[2].trim();
  const modulusText = (m[3] ?? m[4]).trim();
  const value = BigInt(m[5]);
  const X = String.raw`${variable} ?\^ ?${ARG}`;
  let c: RegExpExecArray | null;
  let form: PowerRootsShape["form"];
  let kText: string;
  let nInCondition: string[];
  if ((c = new RegExp(String.raw`^\(?${X}\)? % ${ARG} = 1 % ${ARG}$`).exec(condition))) {
    form = "mod_mod";
    kText = c[1] ?? c[2];
    nInCondition = [c[3] ?? c[4], c[5] ?? c[6]];
  } else if ((c = new RegExp(String.raw`^\(?${X}\)? % ${ARG} = 1$`).exec(condition))) {
    form = "mod_one";
    kText = c[1] ?? c[2];
    nInCondition = [c[3] ?? c[4]];
  } else if ((c = new RegExp(String.raw`^${X} ≡ 1 \[MOD (${NUMS})\]$`).exec(condition))) {
    form = "modeq";
    kText = c[1] ?? c[2];
    nInCondition = [c[3]];
  } else return undefined;
  const same = (a: string, b: string) => unparen(a).replace(/\s+/g, "") === unparen(b).replace(/\s+/g, "");
  if (!nInCondition.every((n) => same(n, modulusText))) return undefined;

  const kFactors = productFactors(unparen(kText));
  const nWritten = productFactors(unparen(modulusText));
  if (!kFactors || !nWritten) return undefined;
  const exponent = kFactors.reduce((a, f) => a * f.value, ONE);
  const modulus = nWritten.reduce((a, f) => a * f.value, ONE);
  if (exponent < ONE || modulus < BigInt(2)) return undefined;

  // the factors the proof splits along: as written when they are powers of distinct primes, else N's own
  const primePower = (v: bigint): bigint | undefined => {
    const f = factorize(v);
    return f && f.length === 1 ? f[0][0] : undefined;
  };
  const primes = nWritten.map((f) => primePower(f.value));
  const literalModulus = nWritten.length === 1 && primes[0] === undefined;
  let factors = nWritten;
  if (literalModulus) {
    const f = factorize(modulus);
    if (!f) return undefined;
    factors = f.map(([p, e]) => ({ text: e > 1 ? `${p} ^ ${e}` : `${p}`, value: p ** BigInt(e) }));
  } else if (primes.some((p) => p === undefined) || new Set(primes.map(String)).size !== primes.length) return undefined;
  // a number rewritten as a product must not also be the exponent's text (the rewrite would reach it)
  if (literalModulus && new RegExp(String.raw`\b${unparen(modulusText)}\b`).test(unparen(kText))) return undefined;
  return { variable, exponentText: unparen(kText), exponent, modulusText: unparen(modulusText), modulus, factors, literalModulus, form, value };
}

function powmod(a: bigint, e: bigint, m: bigint): bigint {
  let r = ONE % m;
  let b = a % m;
  let k = e;
  while (k > ZERO) {
    if (k & ONE) r = (r * b) % m;
    b = (b * b) % m;
    k >>= ONE;
  }
  return r;
}

export interface PowerRootsCount {
  /** The count modulo each factor, in the factors' order. */
  local: bigint[];
  count: bigint;
  /** K as a product of numbers of at most POWER_ROOTS_MAX_CHUNK. */
  chunks: bigint[];
}

/** K = f₁ · f₂ · …, each factor as large as the limit allows. */
export function exponentChunks(k: bigint, limit = POWER_ROOTS_MAX_CHUNK): bigint[] | undefined {
  const f = factorize(k);
  if (!f) return undefined;
  const primes = f.flatMap(([p, e]) => Array.from({ length: e }, () => p));
  if (primes.some((p) => p > BigInt(limit))) return undefined;
  const chunks: bigint[] = [];
  let cur = ONE;
  for (const p of primes) {
    if (cur * p > BigInt(limit)) {
      chunks.push(cur);
      cur = p;
    } else cur *= p;
  }
  chunks.push(cur);
  return chunks;
}

export function powerRootsCount(s: Pick<PowerRootsShape, "exponent" | "factors">): PowerRootsCount | undefined {
  if (s.factors.length > 12 || s.factors.some((f) => f.value > BigInt(POWER_ROOTS_MAX_PRIME_POWER))) return undefined;
  const chunks = exponentChunks(s.exponent);
  if (!chunks || chunks.length > 12) return undefined;
  const local = s.factors.map((f) => {
    let n = ZERO;
    for (let x = ZERO; x < f.value; x += ONE) if (powmod(x, s.exponent, f.value) === ONE % f.value) n += ONE;
    return n;
  });
  return { local, count: local.reduce((a, b) => a * b, ONE), chunks };
}

export function powerRootsScripts(theoremType: string): string[] {
  const s = powerRootsShape(theoremType);
  if (!s) return [];
  const k = powerRootsCount(s);
  if (!k || k.count !== s.value) return [];
  const x = s.variable;
  const K = `(${s.exponentText})`;
  const F = s.factors.map((f) => f.text);
  const NF = F.join(" * ");
  const par = (t: string) => (/[ ^*]/.test(t) ? `(${t})` : t);

  // x ^ K % q as a tower of small powers
  const inner: string[] = [];
  let term = `${x} ^ ${k.chunks[0]}`;
  for (let i = 1; i < k.chunks.length; i++) {
    inner.push(term);
    term = `(${term}) ^ ${k.chunks[i]}`;
  }
  let tower = `${x} ^ ${k.chunks[0]} % q`;
  for (let i = 1; i < k.chunks.length; i++) tower = `(${tower}) ^ ${k.chunks[i]} % q`;
  const product = k.chunks.join(" * ");
  const plain = /^\d+$/.test(s.exponentText) && k.chunks.length === 1;
  const towerProof = plain
    ? [`    intro q ${x}`, `    rfl`]
    : [
        `    intro q ${x}`,
        `    have e : (${s.exponentText} : ℕ) = ${product} := by norm_num`,
        `    rw [${["e", ...Array.from({ length: k.chunks.length - 1 }, () => "pow_mul"), ...inner.map((p, i) => `Nat.pow_mod (${p}) ${k.chunks[i + 1]} q`).reverse()].join(", ")}]`,
      ];

  const canonical = (n: string) => `(Finset.filter (fun ${x} : ℕ => ${x} ^ ${K} % ${par(n)} = 1 % ${par(n)}) (Finset.range ${par(n)}))`;
  const steps: string[] = [];
  for (let i = F.length - 1; i >= 1; i--) steps.push(`crt _ ${par(F.slice(0, i).join(" * "))} ${par(F[i])} (by norm_num) (by norm_num) (by norm_num)`);
  const L: string[] = [];
  if (s.literalModulus) L.push(`rw [show (${s.modulusText} : ℕ) = ${NF} from by norm_num]`);
  if (s.form === "mod_one") {
    L.push(`have one : 1 % ${par(NF)} = 1 := by norm_num`);
    L.push(`rw [show (Finset.filter (fun ${x} : ℕ => ${x} ^ ${K} % ${par(NF)} = 1) (Finset.range ${par(NF)})) = ${canonical(NF)} from Finset.filter_congr (fun ${x} _ => by rw [one])]`);
  } else if (s.form === "modeq") {
    L.push(`rw [show (Finset.filter (fun ${x} : ℕ => ${x} ^ ${K} ≡ 1 [MOD ${par(NF)}]) (Finset.range ${par(NF)})) = ${canonical(NF)} from Finset.filter_congr (fun ${x} _ => Iff.rfl)]`);
  }
  L.push(
    [
      `have crt : ∀ (K m n : ℕ), Nat.Coprime m n → 0 < m → 0 < n →`,
      `    ((Finset.range (m * n)).filter (fun x : ℕ => x ^ K % (m * n) = 1 % (m * n))).card`,
      `      = ((Finset.range m).filter (fun x : ℕ => x ^ K % m = 1 % m)).card * ((Finset.range n).filter (fun x : ℕ => x ^ K % n = 1 % n)).card := by`,
      `  intro K m n co hm hn`,
      `  rw [← Finset.card_product]`,
      `  apply Finset.card_bij (fun x _ => (x % m, x % n))`,
      `  · intro x hx`,
      `    rw [Finset.mem_filter, Finset.mem_range] at hx`,
      `    have h : x ^ K ≡ 1 [MOD m * n] := hx.2`,
      `    rw [Finset.mem_product, Finset.mem_filter, Finset.mem_filter, Finset.mem_range, Finset.mem_range]`,
      `    refine ⟨⟨Nat.mod_lt _ hm, ?_⟩, ⟨Nat.mod_lt _ hn, ?_⟩⟩`,
      `    · exact (((Nat.mod_modEq x m).pow K).trans (h.of_mul_right n) : (x % m) ^ K ≡ 1 [MOD m])`,
      `    · exact (((Nat.mod_modEq x n).pow K).trans (h.of_mul_left m) : (x % n) ^ K ≡ 1 [MOD n])`,
      `  · intro x hx y hy hxy`,
      `    rw [Finset.mem_filter, Finset.mem_range] at hx hy`,
      `    have e1 : x ≡ y [MOD m] := (Prod.mk.inj hxy).1`,
      `    have e2 : x ≡ y [MOD n] := (Prod.mk.inj hxy).2`,
      `    exact Nat.ModEq.eq_of_lt_of_lt ((Nat.modEq_and_modEq_iff_modEq_mul co).1 ⟨e1, e2⟩) hx.1 hy.1`,
      `  · rintro ⟨a, b⟩ hab`,
      `    rw [Finset.mem_product, Finset.mem_filter, Finset.mem_filter, Finset.mem_range, Finset.mem_range] at hab`,
      `    obtain ⟨⟨ha, hPa⟩, ⟨hb, hPb⟩⟩ := hab`,
      `    have hk1 : (Nat.chineseRemainder co a b : ℕ) ≡ a [MOD m] := (Nat.chineseRemainder co a b).2.1`,
      `    have hk2 : (Nat.chineseRemainder co a b : ℕ) ≡ b [MOD n] := (Nat.chineseRemainder co a b).2.2`,
      `    have hklt : (Nat.chineseRemainder co a b : ℕ) < m * n := Nat.chineseRemainder_lt_mul co a b hm.ne' hn.ne'`,
      `    refine ⟨(Nat.chineseRemainder co a b : ℕ), ?_, ?_⟩`,
      `    · rw [Finset.mem_filter, Finset.mem_range]`,
      `      refine ⟨hklt, ?_⟩`,
      `      have p1 : (Nat.chineseRemainder co a b : ℕ) ^ K ≡ 1 [MOD m] := (hk1.pow K).trans hPa`,
      `      have p2 : (Nat.chineseRemainder co a b : ℕ) ^ K ≡ 1 [MOD n] := (hk2.pow K).trans hPb`,
      `      exact (Nat.modEq_and_modEq_iff_modEq_mul co).1 ⟨p1, p2⟩`,
      `    · exact Prod.ext ((show (Nat.chineseRemainder co a b : ℕ) % m = a % m from hk1).trans (Nat.mod_eq_of_lt ha)) ((show (Nat.chineseRemainder co a b : ℕ) % n = b % n from hk2).trans (Nat.mod_eq_of_lt hb))`,
    ].join("\n"),
  );
  L.push([`have tower : ∀ (q ${x} : ℕ), ${x} ^ ${K} % q = ${tower} := by`, ...towerProof.map((l) => l.slice(2))].join("\n"));
  L.push(
    [
      `have loc : ∀ (q c : ℕ), ((Finset.range q).filter (fun ${x} : ℕ => ${tower} = 1 % q)).card = c →`,
      `    ((Finset.range q).filter (fun ${x} : ℕ => ${x} ^ ${K} % q = 1 % q)).card = c := by`,
      `  intro q c h`,
      ...(plain
        ? [`  exact h`]
        : [
            `  have e : (Finset.range q).filter (fun ${x} : ℕ => ${x} ^ ${K} % q = 1 % q) = (Finset.range q).filter (fun ${x} : ℕ => ${tower} = 1 % q) :=`,
            `    Finset.filter_congr (fun ${x} _ => by rw [tower q ${x}])`,
            `  rw [e]`,
            `  exact h`,
          ]),
    ].join("\n"),
  );
  F.forEach((f, i) => L.push(`have c${i} : ((Finset.range ${par(f)}).filter (fun ${x} : ℕ => ${x} ^ ${K} % ${par(f)} = 1 % ${par(f)})).card = ${k.local[i]} := loc _ _ (by decide +kernel)`));
  if (F.length === 1) L.push(`exact c0`);
  else L.push(`rw [${[...steps, ...F.map((_, i) => `c${i}`)].join(", ")}]`);
  return [L.join("\n")];
}
