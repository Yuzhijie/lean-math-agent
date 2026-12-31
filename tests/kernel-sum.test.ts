import { describe, expect, it } from "vitest";
import { KERNEL_SUM_MAX_RANGE, kernelSumFits, kernelSumScripts, kernelSumShape } from "@/lib/lean/kernel-sum";
import { planStages, programReads, scriptCountsFaster } from "@/lib/lean/prover-stages";
import { quadraticCountShape } from "@/lib/lean/quadratic-count";
import { orderSumShape } from "@/lib/lean/order-sum";

const SQUARES = ": ∑ i ∈ Finset.range 5001, i ^ 2 = 41679167500";
const CARD = ": ((Finset.Icc 1 3000).filter (fun n : ℕ => Nat.gcd n 3000 = 1)).card = 800";
const NAMED = "(S : ℕ) (hS : S = ∑ k ∈ Finset.Icc 1 2500, k ^ k % 7) : S % 10 = 3";
const BUILDER = ": (∑ n ∈ {n ∈ Finset.range 4000 | n % 3 = 1 ∧ Even n}, (n * n + 1)) % 1000 = 222";
const DVD = ": 8 ∣ ∑ x ∈ Finset.Ico 10 2010, (x ^ 3 + 6 * x)";
const PREFIX = ": ∑ n ∈ Finset.filter (fun n => Odd n ∨ 5 ∣ n) (Finset.Ioc 5 1200), (min n 700 - min n 300) + 1 = 168201";

describe("a sum or count over a range, added up by the kernel", () => {
  it("reads the sum, its set and what is said about it", () => {
    expect(kernelSumShape(SQUARES)).toMatchObject({ named: undefined, card: false, kind: "range", lo: 0, hi: 5000, filter: undefined, variable: "i", term: "i ^ 2" });
    expect(kernelSumShape(SQUARES)!.conclusion("c")).toBe("c = 41679167500");
    expect(kernelSumShape(CARD)).toMatchObject({ card: true, kind: "Icc", lo: 1, hi: 3000, filter: { variable: "n", cond: "Nat.gcd n 3000 = 1" }, term: "1" });
    expect(kernelSumShape(NAMED)).toMatchObject({ named: { s: "S", h: "hS" }, kind: "Icc", lo: 1, hi: 2500, variable: "k", term: "k ^ k % 7" });
    expect(kernelSumShape(NAMED)!.conclusion("c")).toBe("c % 10 = 3");
    expect(kernelSumShape(BUILDER)).toMatchObject({ kind: "range", hi: 3999, filter: { variable: "n", cond: "n % 3 = 1 ∧ Even n" }, term: "(n * n + 1)" });
    expect(kernelSumShape(BUILDER)!.conclusion("c")).toBe("(c ) % 1000 = 222");
    expect(kernelSumShape(DVD)).toMatchObject({ kind: "Ico", lo: 10, hi: 2009, term: "(x ^ 3 + 6 * x)" });
    expect(kernelSumShape(DVD)!.conclusion("c")).toBe("8 ∣ c");
    // the sum ends where Lean ends it: `+ 1` binds weaker than ∑
    expect(kernelSumShape(PREFIX)).toMatchObject({ kind: "Ioc", lo: 6, hi: 1200, filter: { variable: "n", cond: "Odd n ∨ 5 ∣ n" }, term: "(min n 700 - min n 300)" });
    expect(kernelSumShape(PREFIX)!.conclusion("c")).toBe("c + 1 = 168201");
    expect(kernelSumShape(": ∑ i ∈ Finset.Ioo 3 900, i * i % 7 = 5")).toMatchObject({ kind: "Ioo", lo: 4, hi: 899, term: "i * i % 7" });
  });

  it("leaves what the kernel does not compute, and what it cannot read, to the others", () => {
    for (const t of [
      // another type, a name outside the list, a free variable, a set that is not a range of numbers, two sums
      ": ∑ i ∈ Finset.range 5001, (i : ℤ) ^ 2 = 41679167500",
      ": ((Finset.range 3000).filter (fun n : ℕ => Nat.Prime n)).card = 430",
      ": ∑ i ∈ Finset.range 5001, Nat.choose i 2 = 5",
      "(m : ℕ) : ∑ i ∈ Finset.range 5001, i * m = 12502500 * m",
      ": ∑ i ∈ Finset.range (2 ^ 12), i = 8386560",
      ": ∑ i ∈ Finset.range 500, i + ∑ j ∈ Finset.range 500, j = 249500",
      ": ((Finset.range 300 ×ˢ Finset.range 300).filter (fun q : ℕ × ℕ => q.1 * q.2 % 7 = 1)).card = 11000",
      // the sum alone, nothing said about it; a hypothesis whose sum is followed by more
      "(S : ℕ) (hS : S = ∑ k ∈ Finset.range 900, k + 1) : S = 404551",
      // an empty set, a range past the limit, a power with a long exponent, a variable exponent over a long range
      ": ∑ i ∈ Finset.Icc 9 3, i = 0",
      `: ∑ i ∈ Finset.range ${KERNEL_SUM_MAX_RANGE + 1}, i % 7 = 0`,
      ": ∑ i ∈ Finset.range 900, i ^ 20000 % 7 = 0",
      ": ∑ k ∈ Finset.range 9000, 2 ^ k % 7 = 0",
    ]) {
      expect(kernelSumShape(t), t).toBeUndefined();
    }
    // this week's own readers keep their statements
    expect(kernelSumShape("(S : ℕ) (hS : S = ∑ a ∈ (Finset.Icc 1 2026).filter (fun a : ℕ => orderOf (a : ZMod 2027) = 2026), a ^ 2) : S % 2027 = 2026")).toBeUndefined();
    expect(orderSumShape(CARD)).toBeUndefined();
    expect(quadraticCountShape(CARD)).toBeUndefined();
  });

  it("writes the same few lines whatever the range", () => {
    const [script] = kernelSumScripts(SQUARES);
    // 5001 = 10 pieces of 500 and a rest of 1
    expect(script).toContain("(fun j acc => acc + Nat.rec (motive := fun _ => ℕ) 0 (fun x acc => acc + G (500 * j + x)) 500) 10 + Nat.rec (motive := fun _ => ℕ) 0 (fun x acc => acc + G (500 * 10 + x)) 1 = c ∧ (c = 41679167500)");
    expect(script).toContain("⟨fun a => (a ^ 2), _, fun _ => rfl, rfl, by decide +kernel⟩");
    expect(script).toContain("have hsum : ∑ a ∈ Finset.range 5001, G a = c :=");
    expect(script).not.toContain("hI");
    expect(script.endsWith("rw [hval]\nexact hfin")).toBe(true);
    const long = kernelSumScripts(": ∑ i ∈ Finset.range 100000, i % 7 = 299995")[0];
    expect(long.split("\n").length).toBe(script.split("\n").length);
    expect(long.length).toBeLessThan(script.length + 40);
    // a range shorter than a piece, and a whole number of pieces
    expect(kernelSumScripts(": ∑ i ∈ Finset.range 300, (i + 1) = 45150")[0]).toContain("500) 0 + Nat.rec (motive := fun _ => ℕ) 0 (fun x acc => acc + G (500 * 0 + x)) 300 = c");
    expect(kernelSumScripts(": ∑ i ∈ Finset.range 1000, (i + 1) = 500500")[0]).toContain("500) 2 + Nat.rec (motive := fun _ => ℕ) 0 (fun x acc => acc + G (500 * 2 + x)) 0 = c");
  });

  it("the summand carries the set and the condition; the statement's own sum is turned into it", () => {
    const card = kernelSumScripts(CARD)[0];
    expect(card).toContain("have hI : ∀ g : ℕ → ℕ, ∑ a ∈ Finset.Icc 1 3000, g a = ∑ a ∈ Finset.range 3001, (if 1 ≤ a ∧ a ≤ 3000 then g a else 0) := by");
    expect(card).toContain("simp only [Finset.mem_Icc, Finset.mem_filter, Finset.mem_range]");
    expect(card).toContain("G a = (if 1 ≤ a ∧ a ≤ 3000 then (if Nat.gcd a 3000 = 1 then 1 else 0) else 0)");
    expect(card).toContain("rw [Finset.card_eq_sum_ones, Finset.sum_filter, hI]");
    const named = kernelSumScripts(NAMED)[0];
    expect(named).toContain("G a = (if 1 ≤ a ∧ a ≤ 2500 then (a ^ a % 7) else 0)");
    expect(named.endsWith("have hSv := hS.trans hval\nsubst hSv\nexact hfin")).toBe(true);
    expect(kernelSumScripts(BUILDER)[0]).toContain("G a = (if a % 3 = 1 ∧ Even a then ((a * a + 1)) else 0)");
    expect(kernelSumScripts(PREFIX)[0]).toContain("(if 5 < a ∧ a ≤ 1200 then (if Odd a ∨ 5 ∣ a then ((min a 700 - min a 300)) else 0) else 0)");
    expect(kernelSumScripts(DVD)[0]).toContain("(if 10 ≤ a ∧ a < 2010 then ((a ^ 3 + 6 * a)) else 0)");
    for (const t of [SQUARES, CARD, NAMED, BUILDER, DVD, PREFIX]) expect(kernelSumScripts(t)[0]).not.toContain("sorry");
  });

  it("is the order stage's from 400 numbers on; below that the automation keeps the statement", () => {
    expect(kernelSumFits(SQUARES)).toBe(true);
    expect(programReads(SQUARES)).toBe(true);
    expect(scriptCountsFaster(SQUARES)).toBe(true);
    const ids = planStages({ sessionId: "t", theoremName: "t", theoremType: SQUARES, useMathlib: true }).map((x) => x.stage.id);
    expect(ids[0]).toBe("order");
    const small = ": ∑ i ∈ Finset.range 101, i ^ 2 = 338350";
    expect(kernelSumShape(small)).toBeDefined();
    expect(kernelSumFits(small)).toBe(false);
    expect(scriptCountsFaster(small)).toBe(false);
  });
});
