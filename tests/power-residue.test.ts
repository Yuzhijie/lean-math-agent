import { describe, expect, it } from "vitest";
import { powerResidueCount, powerResidueScripts, powerResidueShape } from "@/lib/lean/power-residue";
import { programReads } from "@/lib/lean/prover-stages";

const SESSION = "((Finset.Icc 1 1000000).filter (fun n : ℕ => 65537 ∣ 3 ^ n + 1)).card = 15";

/** The count by trying every n (small cases). */
function counted(lo: number, hi: number, ok: (n: number) => boolean): number {
  let k = 0;
  for (let n = lo; n <= hi; n++) if (ok(n)) k++;
  return k;
}
const powmod = (a: number, n: number, p: number) => {
  let x = 1;
  for (let i = 0; i < n; i++) x = (x * a) % p;
  return x;
};

describe("the n of a range with P ∣ a ^ n + c", () => {
  it("reads the session's statement", () => {
    expect(powerResidueShape(SESSION)).toMatchObject({ variable: "n", rangeText: "Finset.Icc 1 1000000", lo: BigInt(1), hi: BigInt(1000000), form: "dvd_plus", modulus: BigInt(65537), base: BigInt(3), c: BigInt(1), value: BigInt(15) });
    expect(powerResidueCount(powerResidueShape(SESSION)!)).toEqual({ order: BigInt(65536), primes: [[BigInt(2), 16]], exponent: BigInt(32768), first: BigInt(32768), count: BigInt(15) });
  });

  it("reads the other ways of writing it", () => {
    expect(powerResidueShape(": ((Finset.range (10^6 + 1)).filter (fun n => (2 ^ n + 5) % 1009 = 0)).card = 1984")).toMatchObject({ form: "mod_plus", lo: BigInt(0), hi: BigInt(1000000), modulus: BigInt(1009), c: BigInt(5) });
    expect(powerResidueShape("Finset.card (Finset.filter (fun k : ℕ => 7 ^ k ≡ 3 [MOD 1000003]) (Finset.Ioc 0 (10 ^ 7))) = 10")).toMatchObject({ form: "modeq_res", variable: "k", lo: BigInt(1), hi: BigInt(10000000), r: BigInt(3) });
    expect(powerResidueShape("((Finset.Ico 1 1000000).filter (fun n => 101 ∣ 2 ^ n - 1)).card = 9999")).toMatchObject({ form: "dvd_minus", hi: BigInt(999999), r: BigInt(1) });
    expect(powerResidueShape("((Finset.Icc (1:ℕ) 5000).filter (fun n : ℕ => (10 : ℕ) ^ n % 91 = 9)).card = 834")).toMatchObject({ form: "mod_res", base: BigInt(10), condition: "10 ^ n % 91 = 9" });
    expect(powerResidueShape("((Finset.Icc 1 (10^6)).filter (fun n : ℕ => 2 ^ n + 1 ≡ 0 [MOD 1025])).card = 50000")).toMatchObject({ form: "modeq_plus", modulus: BigInt(1025) });
  });

  it("does not read other statements", () => {
    for (const t of [
      SESSION.replace("3 ^ n + 1", "3 ^ (2 * n) + 1"),
      SESSION.replace("3 ^ n + 1", "n ^ 3 + 1"),
      SESSION.replace("fun n : ℕ", "fun n : ℤ"),
      SESSION.replace(".card = 15", ".card ≤ 15"),
      SESSION.replace("65537 ∣", "n ∣"),
      "(n : ℕ) : n + 0 = n",
    ]) {
      expect(powerResidueShape(t), t).toBeUndefined();
      expect(powerResidueScripts(t)).toEqual([]);
    }
  });

  it("counts as trying every n does", () => {
    for (const [p, a, c, lo, hi] of [[7, 3, 1, 1, 100], [13, 2, 1, 0, 200], [31, 3, 4, 5, 300], [91, 10, 82, 1, 500], [17, 3, 1, 20, 20], [25, 2, 1, 1, 9]]) {
      const k = powerResidueCount({ modulus: BigInt(p), base: BigInt(a), c: BigInt(c), r: BigInt(0), form: "dvd_plus", lo: BigInt(lo), hi: BigInt(hi) });
      const n = counted(lo, hi, (x) => (powmod(a, x, p) + c) % p === 0);
      if (k) expect(k.count, `${p} ${a} ${c}`).toBe(BigInt(n));
      else expect(n, `${p} ${a} ${c}`).toBe(0);
    }
    const r = powerResidueCount({ modulus: BigInt(360), base: BigInt(7), c: BigInt(0), r: BigInt(49), form: "mod_res", lo: BigInt(1), hi: BigInt(2024) });
    expect(r?.count).toBe(BigInt(counted(1, 2024, (x) => powmod(7, x, 360) === 49)));
  });

  it("has no argument where the base shares a factor with the modulus, no exponent works, or the numbers are too big", () => {
    const base = { c: BigInt(1), r: BigInt(0), form: "dvd_plus" as const, lo: BigInt(1), hi: BigInt(1000) };
    expect(powerResidueCount({ ...base, modulus: BigInt(12), base: BigInt(6) })).toBeUndefined();
    expect(powerResidueCount({ ...base, modulus: BigInt(7), base: BigInt(2) })).toBeUndefined(); // 2 ^ n ≡ −1 (mod 7) never
    expect(powerResidueCount({ ...base, modulus: BigInt(7), base: BigInt(8) })).toBeUndefined(); // order 1
    expect(powerResidueCount({ ...base, modulus: BigInt(1000000007), base: BigInt(5) })).toBeUndefined();
  });

  it("writes one script for the right count and none for a wrong one", () => {
    const [script] = powerResidueScripts(SESSION);
    expect(script).toContain("orderOf ((3:ℕ) : ZMod 65537) = 65536");
    expect(script).toContain("∀ n : ℕ, 65537 ∣ 3 ^ n + 1 ↔ n % 65536 = 32768");
    expect(script).toContain("(Finset.range 15).image (fun k : ℕ => 32768 + 65536 * k)");
    expect(script).not.toContain("sorry");
    expect(powerResidueScripts(SESSION.replace("= 15", "= 16"))).toEqual([]);
    expect(programReads(SESSION)).toBe(true);
    expect(programReads(SESSION.replace("= 15", "= 16"))).toBe(false);
    // every prime of the order gets its own case
    const [three] = powerResidueScripts("((Finset.range (10^6 + 1)).filter (fun n => (2 ^ n + 5) % 1009 = 0)).card = 1984");
    expect(three).toContain("q = 2 ∨ q = 3 ∨ q = 7");
    expect(three).toContain("(504:ℕ) / 7 = 72");
  });
});
