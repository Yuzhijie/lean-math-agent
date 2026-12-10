import { describe, expect, it } from "vitest";
import { conicCount, conicCountScripts, conicCountShape, factorize, totient } from "@/lib/lean/conic-count";
import { tooManyToCount } from "@/lib/lean/prover-stages";

const st = (M: string, rhs: string, V: string, notation = false) =>
  `((Finset.Icc (0:ℤ) (${M} - 1) ×ˢ Finset.Icc (0:ℤ) (${M} - 1)).filter (fun q : ℤ × ℤ => ${notation ? `q.2 ^ 2 ≡ ${rhs} [ZMOD ${M}]` : `Int.ModEq (${M}) (q.2^2) (${rhs})`})).card = ${V}`;
const SESSION = st("2027^2", "q.1^2 + q.1 + 1", "2027 * 2026");

/** The count by trying every pair. */
function counted(n: number, b: number, c: number): number {
  let k = 0;
  for (let x = 0; x < n; x++) for (let y = 0; y < n; y++) if ((y * y - x * x - b * x - c) % n === 0) k++;
  return k;
}

describe("the pairs with y² ≡ x² + b x + c modulo N", () => {
  it("are as many as the units when N is odd and prime to 4c − b²", () => {
    for (const [n, b, c] of [[9, 0, 1], [15, 1, 2], [25, 1, 1], [49, 3, 1], [45, 1, 2], [21, 5, 2], [27, 1, 2], [33, 0, 5]]) {
      const v = conicCount({ n: BigInt(n), b: BigInt(b), c: BigInt(c) });
      expect(v, `${n} ${b} ${c}`).toBe(BigInt(counted(n, b, c)));
    }
    // even, or sharing a factor with 4c − b²: the argument does not apply (and the count differs)
    expect(conicCount({ n: BigInt(8), b: BigInt(1), c: BigInt(1) })).toBeUndefined();
    expect(conicCount({ n: BigInt(9), b: BigInt(1), c: BigInt(1) })).toBeUndefined();
    expect(counted(9, 1, 1)).not.toBe(6);
  });

  it("factorizes and takes the totient", () => {
    expect(factorize(BigInt(4108729))).toEqual([[BigInt(2027), 2]]);
    expect(factorize(BigInt(3 ** 5 * 5 ** 4))).toEqual([[BigInt(3), 5], [BigInt(5), 4]]);
    expect(totient(BigInt(4108729))).toBe(BigInt(2027 * 2026));
    expect(totient(BigInt(45))).toBe(BigInt(24));
  });

  it("reads the statement in the ways it is written", () => {
    expect(conicCountShape(SESSION)).toEqual({ modulusText: "2027^2", n: BigInt(4108729), b: BigInt(1), c: BigInt(1), rhs: "@^2 + @ + 1", value: BigInt(2027 * 2026) });
    expect(conicCountShape(`: ${st("1009", "q.1 ^ 2 + 1", "1008", true)}`)).toMatchObject({ n: BigInt(1009), b: BigInt(0), c: BigInt(1) });
    expect(conicCountShape(st("7^2", "q.1^2 + 3 * q.1 + 1", "7 * (7 - 1)").replace(/q\./g, "p.").replace("fun q", "fun p"))).toMatchObject({ n: BigInt(49), b: BigInt(3), c: BigInt(1), value: BigInt(42), rhs: "@^2 + 3 * @ + 1" });
  });

  it("does not read other statements", () => {
    for (const t of [
      SESSION.replace("q.2^2", "q.2^3"),
      SESSION.replace("q.1^2 + q.1 + 1", "q.1^3 + 1"),
      SESSION.replace("q.1^2 + q.1 + 1", "q.1^2 + q.2 + 1"),
      SESSION.replace("(2027^2 - 1) ×ˢ", "(2027^2 - 2) ×ˢ"),
      SESSION.replace(".card = ", ".card ≤ "),
      "(n : ℕ) : n + 0 = n",
    ]) {
      expect(conicCountShape(t)).toBeUndefined();
      expect(conicCountScripts(t)).toEqual([]);
    }
  });

  it("writes no script for a wrong count, an even modulus or one sharing a factor with 4c − b²", () => {
    expect(conicCountScripts(st("2027^2", "q.1^2 + q.1 + 1", "2027 * 2027"))).toEqual([]);
    expect(conicCountScripts(st("9", "q.1^2 + q.1 + 1", "6"))).toEqual([]);
    expect(conicCountScripts(st("16", "q.1^2 + 1", "8"))).toEqual([]);
  });

  it("writes the bijection with the units from the numbers it computed", () => {
    const [a] = conicCountScripts(SESSION);
    expect(a).toContain("have h4 : (4 : ZMod 4108729) * 3081547 = 1");
    expect(a).toContain("have hdi : (3 : ZMod 4108729) * 2739153 = 1");
    expect(a).toContain("show (4108729:ℕ) = 2027 ^ 2 by norm_num, Nat.totient_prime_pow (by norm_num) (by norm_num)]");
    expect(a).toContain("rw [show (((2027:ℤ)^2)) = ((4108729:ℕ):ℤ) by norm_num]");
    expect(a).toContain("Finset.card_eq_of_equiv_fintype");
    expect(a).not.toMatch(/sorry|undefined|NaN/);
    const [b] = conicCountScripts(st("3^5 * 5^4", "q.1^2 + q.1 + 2", "3^4 * 2 * 5^3 * 4"));
    expect(b).toContain("show (151875:ℕ) = 3 ^ 5 * (5 ^ 4) by norm_num, Nat.totient_mul (by norm_num), Nat.totient_prime_pow (by norm_num) (by norm_num), Nat.totient_prime_pow (by norm_num) (by norm_num)]");
    const [c] = conicCountScripts(st("10007", "q.1^2 + 3 * q.1 + 1", "10006"));
    expect(c).toContain("have hD : (4 : ZMod 10007) * 1 - 3 ^ 2 = 10002 := by linear_combination (-1 : ZMod 10007) * h0");
  });
});

describe("a set too big to count", () => {
  it("is a range of a million, or a product of ranges that makes a million", () => {
    expect(tooManyToCount(SESSION)).toBe(true);
    expect(tooManyToCount(st("1009", "q.1 ^ 2 + 1", "1008"))).toBe(true);
    expect(tooManyToCount("(Finset.filter (fun n => n % 7 = 0) (Finset.range 4108729)).card = 586961")).toBe(true);
    expect(tooManyToCount("(Finset.filter (fun n => n % 7 = 0) (Finset.range (10 ^ 6))).card = 142858")).toBe(true);
    expect(tooManyToCount(st("45", "q.1^2 + q.1 + 2", "24"))).toBe(false);
    expect(tooManyToCount("(Finset.filter (fun n => n % 7 = 0) (Finset.range 1000)).card = 143")).toBe(false);
    expect(tooManyToCount("∑ i ∈ Finset.Icc 1 100, i = 5050")).toBe(false);
    expect(tooManyToCount("(n : ℕ) : n + 0 = n")).toBe(false);
  });
});
