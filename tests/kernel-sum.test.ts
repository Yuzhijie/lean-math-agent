import { describe, expect, it } from "vitest";
import { KERNEL_SUM_MAX_RANGE, KERNEL_SUM_PRIME_BOUND, kernelSumFits, kernelSumScripts, kernelSumShape, kernelSumSize } from "@/lib/lean/kernel-sum";
import { planStages, programReads, scriptCountsFaster } from "@/lib/lean/prover-stages";
import { quadraticCountShape } from "@/lib/lean/quadratic-count";
import { orderSumShape } from "@/lib/lean/order-sum";

const SQUARES = ": ∑ i ∈ Finset.range 5001, i ^ 2 = 41679167500";
const CARD = ": ((Finset.Icc 1 3000).filter (fun n : ℕ => Nat.gcd n 3000 = 1)).card = 800";
const NAMED = "(S : ℕ) (hS : S = ∑ k ∈ Finset.Icc 1 2500, k ^ k % 7) : S % 10 = 3";
const BUILDER = ": (∑ n ∈ {n ∈ Finset.range 4000 | n % 3 = 1 ∧ Even n}, (n * n + 1)) % 1000 = 222";
const DVD = ": 8 ∣ ∑ x ∈ Finset.Ico 10 2010, (x ^ 3 + 6 * x)";
const PAIRS = ": ((Finset.range 300 ×ˢ Finset.range 300).filter (fun q : ℕ × ℕ => q.1 * q.2 % 7 = 1)).card = 11009";
const PATTERN = ": ((Finset.Icc 1 200 ×ˢ Finset.Icc 1 200).filter (fun (a, b) => Nat.gcd a b = 1 ∧ a < b)).card = 12231";
const DOUBLE = ": ∑ i ∈ Finset.range 150, ∑ j ∈ Finset.Icc 1 120, (i * j % 11) = 82280";
const PAIR_SUM = ": (∑ p ∈ {p ∈ Finset.range 100 ×ˢ Finset.Ico 5 90 | (p.1 + p.2) % 3 = 0}, p.1 * p.2) % 1000 = 737";
const PAIR_NAMED = "(S : ℕ) (hS : S = ∑ ⟨a, b⟩ ∈ Finset.Icc 1 60 ×ˢ Finset.range 70, (a * a + b)) : S % 7 = 0";
const PRIMES = ": ((Finset.range 10000).filter (fun n => Nat.Prime n)).card = 1229";
const TWINS = ": ((Finset.Icc 1 5000).filter (fun p : ℕ => p.Prime ∧ (p + 2).Prime)).card = 126";
const PRIME_SUM = "(S : ℕ) (hS : S = ∑ p ∈ (Finset.range 2000).filter Nat.Prime, p) : S = 277050";
const PRIME_PAIRS = ": ((Finset.Icc 1 100 ×ˢ Finset.Icc 1 100).filter (fun q : ℕ × ℕ => Nat.Prime (q.1 + q.2))).card = 2089";
const PREFIX = ": ∑ n ∈ Finset.filter (fun n => Odd n ∨ 5 ∣ n) (Finset.Ioc 5 1200), (min n 700 - min n 300) + 1 = 168201";

describe("a sum or count over a range, added up by the kernel", () => {
  it("reads the sum, its set and what is said about it", () => {
    const dom = (t: string) => kernelSumShape(t)!.doms.map((d) => `${d.kind} ${d.lo}..${d.hi}`).join(" × ");
    const at = (t: string) => { const s = kernelSumShape(t)!; return [s.form, s.cond?.(["A", "B"]), s.term(["A", "B"]), s.conclusion("c")]; };
    expect(kernelSumShape(SQUARES)).toMatchObject({ named: undefined, card: false, form: "single", condText: undefined, termText: "i ^ 2" });
    expect(dom(SQUARES)).toBe("range 0..5000");
    expect(at(SQUARES)).toEqual(["single", undefined, "A ^ 2", "c = 41679167500"]);
    expect(dom(CARD)).toBe("Icc 1..3000");
    expect(at(CARD)).toEqual(["single", "Nat.gcd A 3000 = 1", "1", "c  = 800"]);
    expect(kernelSumShape(NAMED)).toMatchObject({ named: { s: "S", h: "hS" } });
    expect(at(NAMED)).toEqual(["single", undefined, "A ^ A % 7", "c % 10 = 3"]);
    expect(at(BUILDER)).toEqual(["single", "A % 3 = 1 ∧ Even A", "(A * A + 1)", "(c ) % 1000 = 222"]);
    expect(dom(DVD)).toBe("Ico 10..2009");
    expect(at(DVD)).toEqual(["single", undefined, "(A ^ 3 + 6 * A)", "8 ∣ c"]);
    // the sum ends where Lean ends it: `+ 1` binds weaker than ∑
    expect(dom(PREFIX)).toBe("Ioc 6..1200");
    expect(at(PREFIX)).toEqual(["single", "Odd A ∨ 5 ∣ A", "(min A 700 - min A 300)", "c + 1 = 168201"]);
    expect(dom(": ∑ i ∈ Finset.Ioo 3 900, i * i % 7 = 5")).toBe("Ioo 4..899");
  });

  it("reads pairs: a product of two sets, or a sum of sums", () => {
    const at = (t: string) => { const s = kernelSumShape(t)!; return [s.form, s.doms.map((d) => `${d.kind} ${d.lo}..${d.hi}`).join(" × "), s.cond?.(["A", "B"]), s.term(["A", "B"])]; };
    expect(at(PAIRS)).toEqual(["product", "range 0..299 × range 0..299", "A * B % 7 = 1", "1"]);
    expect(at(PATTERN)).toEqual(["product", "Icc 1..200 × Icc 1..200", "Nat.gcd A B = 1 ∧ A < B", "1"]);
    expect(at(DOUBLE)).toEqual(["double", "range 0..149 × Icc 1..120", undefined, "(A * B % 11)"]);
    expect(at(PAIR_SUM)).toEqual(["product", "range 0..99 × Ico 5..89", "(A + B) % 3 = 0", "A * B"]);
    expect(at(PAIR_NAMED)).toEqual(["product", "Icc 1..60 × range 0..69", undefined, "(A * A + B)"]);
    expect(kernelSumSize(kernelSumShape(PAIRS)!)).toBe(90_000);
    // `.fst` / `.snd`, and a variable whose name is part of the other's
    expect(kernelSumShape(": ((Finset.range 30 ×ˢ Finset.range 40).filter (fun ab => ab.fst + ab.snd = 7)).card = 8")!.cond!(["A", "B"])).toBe("A + B = 7");
    expect(kernelSumShape(": ∑ a ∈ Finset.range 30, ∑ ab ∈ Finset.range 40, (a * ab + ab) = 5")!.term(["X", "Y"])).toBe("(X * Y + Y)");
    for (const t of [
      // more pairs than the limit; three sets; a pair read as one number; the two sums with one name; a filter inside a sum of sums
      `: ((Finset.range 2027 ×ˢ Finset.range 2027).filter (fun q : ℕ × ℕ => q.1 * q.2 % 7 = 1)).card = 5`,
      `: ((Finset.range 9 ×ˢ Finset.range 9 ×ˢ Finset.range 9).filter (fun q => q.1 = 1)).card = 81`,
      `: ((Finset.range 30 ×ˢ Finset.range 40).filter (fun q : ℕ × ℕ => q = (1, 2))).card = 1`,
      `: ∑ a ∈ Finset.range 30, ∑ a ∈ Finset.range 40, a = 5`,
      `: ∑ a ∈ Finset.range 30, ∑ b ∈ (Finset.range 40).filter (fun b => a < b), b = 5`,
    ]) {
      expect(kernelSumShape(t), t).toBeUndefined();
    }
  });

  it("reads Nat.Prime of the variable or of something linear in the variables", () => {
    const cond = (t: string) => kernelSumShape(t)?.cond?.(["A", "B"]);
    expect(cond(PRIMES)).toBe("Nat.Prime A");
    expect(cond(TWINS)).toBe("A.Prime ∧ (A + 2).Prime");
    expect(cond(PRIME_SUM)).toBe("Nat.Prime A");
    expect(cond(PRIME_PAIRS)).toBe("Nat.Prime (A + B)");
    for (const t of [
      // a square, a product of the variables, a subtraction; past the largest number tested; too long a range
      ": ((Finset.range 100).filter (fun n => Nat.Prime (n ^ 2 + 1))).card = 19",
      ": ((Finset.range 50 ×ˢ Finset.range 50).filter (fun q : ℕ × ℕ => Nat.Prime (q.1 * q.2 + 1))).card = 5",
      ": ((Finset.range 100).filter (fun n => Nat.Prime (n - 1))).card = 25",
      `: ((Finset.range ${KERNEL_SUM_PRIME_BOUND + 2}).filter (fun n => Nat.Prime n)).card = 5`,
      ": ((Finset.range 3000).filter (fun n => Nat.Prime (7 * n + 3))).card = 5",
    ]) {
      expect(kernelSumShape(t), t).toBeUndefined();
    }
    expect(cond(": ((Finset.range 2000).filter (fun n => Nat.Prime (7 * n + 3))).card = 5")).toBe("Nat.Prime (7 * A + 3)");
  });

  it("leaves what the kernel does not compute, and what it cannot read, to the others", () => {
    for (const t of [
      // another type, a name outside the list, a free variable, a set that is not a range of numbers, two sums side by side
      ": ∑ i ∈ Finset.range 5001, (i : ℤ) ^ 2 = 41679167500",
      ": ((Finset.range 3000).filter (fun n : ℕ => Squarefree n)).card = 430",
      ": ∑ i ∈ Finset.range 5001, Nat.choose i 2 = 5",
      "(m : ℕ) : ∑ i ∈ Finset.range 5001, i * m = 12502500 * m",
      ": ∑ i ∈ Finset.range (2 ^ 12), i = 8386560",
      ": ∑ i ∈ Finset.range 500, i + ∑ j ∈ Finset.range 500, j = 249500",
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

  it("a pair is one number of a longer range: a = t / B₂, b = t % B₂", () => {
    const pairs = kernelSumScripts(PAIRS)[0];
    expect(pairs).toContain("have hF : ∀ (F : ℕ → ℕ → ℕ) (n : ℕ), ∑ a ∈ Finset.range n, ∑ b ∈ Finset.range 300, F a b = ∑ t ∈ Finset.range (n * 300), F (t / 300) (t % 300) := by");
    expect(pairs).toContain("G a = (if (a / 300) * (a % 300) % 7 = 1 then 1 else 0)");
    expect(pairs).toContain("have hsum : ∑ a ∈ Finset.range 90000, G a = c :=");
    expect(pairs).toContain("rw [Finset.card_eq_sum_ones, Finset.sum_filter, Finset.sum_product]");
    expect(pairs).toContain("exact (hF (fun a b => (if a * b % 7 = 1 then 1 else 0)) 300).trans (");
    // two ranges: no membership lemma
    expect(pairs).not.toContain("have hI");
    const pattern = kernelSumScripts(PATTERN)[0];
    expect(pattern).toContain("have hI : ∀ g : ℕ → ℕ → ℕ, ∑ a ∈ Finset.Icc 1 200, ∑ b ∈ Finset.Icc 1 200, g a b = ∑ a ∈ Finset.range 201, ∑ b ∈ Finset.range 201, (if 1 ≤ a ∧ a ≤ 200 ∧ 1 ≤ b ∧ b ≤ 200 then g a b else 0) := by");
    expect(pattern).toContain("exact (hI (fun a b => (if Nat.gcd a b = 1 ∧ a < b then 1 else 0))).trans ((hF (fun a b => (if 1 ≤ a ∧ a ≤ 200 ∧ 1 ≤ b ∧ b ≤ 200 then (if Nat.gcd a b = 1 ∧ a < b then 1 else 0) else 0)) 201).trans (");
    // a sum of sums is already the two sums: nothing to rewrite
    const double = kernelSumScripts(DOUBLE)[0];
    expect(double).toContain("have hval : ∑ i ∈ Finset.range 150, ∑ j ∈ Finset.Icc 1 120, (i * j % 11) = c := by\n  exact (hI (fun a b => ((a * b % 11)))).trans (");
    expect(double).toContain("(if 1 ≤ (a % 121) ∧ (a % 121) ≤ 120 then (((a / 121) * (a % 121) % 11)) else 0)");
    expect(kernelSumScripts(PAIR_NAMED)[0].endsWith("have hSv := hS.trans hval\nsubst hSv\nexact hfin")).toBe(true);
    // the same length as a sum over one range, plus the two lemmas about pairs
    expect(pairs.split("\n").length).toBeLessThan(40);
  });

  it("Nat.Prime is trial division on Booleans for the kernel, and one lemma says they agree", () => {
    const primes = kernelSumScripts(PRIMES)[0];
    // 10 000 numbers: divisors below 100
    expect(primes).toContain("have hpr : ∀ x : ℕ, x < 10000 → (Nat.Prime x ↔ (2 ≤ x ∧ Nat.rec (motive := fun _ => Bool) true (fun i acc => (Nat.blt (99 - i) 2 || Nat.blt x ((99 - i) * (99 - i)) || Nat.blt 0 (x % (99 - i))) && acc) 100 = true)) := by");
    expect(primes).toContain("rw [Nat.prime_def_le_sqrt, hrec]");
    expect(primes).toContain("have hbody : ∀ a : ℕ, a < 10000 → (if Nat.Prime a then 1 else 0) = G a := by");
    expect(primes).toContain("simp only [hpr a (by omega)]");
    expect(primes).toContain("exact (Finset.sum_congr rfl (fun a ha => hbody a (Finset.mem_range.1 ha))).trans hsum");
    // the kernel is never given Nat.Prime
    expect(primes.split("\n").find((l) => l.includes("⟨fun a =>"))).not.toContain("Prime");
    // two arguments: the bound is above the larger, each gets its line of the lemma
    const twins = kernelSumScripts(TWINS)[0];
    expect(twins).toContain("have hpr : ∀ x : ℕ, x < 5003 →");
    expect(twins).toContain("simp only [hpr a (by omega), hpr (a + 2) (by omega)]");
    expect(kernelSumScripts(PRIME_SUM)[0]).toContain("have hbody : ∀ a : ℕ, a < 2000 → (if Nat.Prime a then (a) else 0) = G a := by");
    const pairs = kernelSumScripts(PRIME_PAIRS)[0];
    expect(pairs).toContain("have hpr : ∀ x : ℕ, x < 201 →");
    expect(pairs).toContain("simp only [hpr ((a / 101) + (a % 101)) (by omega)]");
    for (const t of [PAIRS, PATTERN, DOUBLE, PAIR_SUM, PAIR_NAMED, PRIMES, TWINS, PRIME_SUM, PRIME_PAIRS]) expect(kernelSumScripts(t)[0]).not.toContain("sorry");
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
