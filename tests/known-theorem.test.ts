import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ chatJson: vi.fn() }));
vi.mock("@/lib/llm/client", async (orig) => ({ ...(await orig<typeof import("@/lib/llm/client")>()), chatJson: m.chatJson }));

import { countLimitStatement, knownHardTheorem, regionStatement } from "@/lib/prover/known-theorem";

const args = { problemText: "求所有正整数对 (x, n) 使 x² + 7 = 2ⁿ", statement: "theorem t : {p : ℕ × ℕ | p.1 ^ 2 + 7 = 2 ^ p.2} = {(1, 3)}" };

beforeEach(() => {
  m.chatJson.mockReset();
  vi.unstubAllEnvs();
});

describe("is the problem a known deep theorem?", () => {
  it("names it when the model is sure, in one short call", async () => {
    m.chatJson.mockResolvedValue({ known_deep_theorem: true, name: " Ramanujan–Nagell theorem ", reason: "Needs unique factorization in ℚ(√−7).", confidence: 0.95 });
    expect(await knownHardTheorem(args)).toEqual({ name: "Ramanujan–Nagell theorem", reason: "Needs unique factorization in ℚ(√−7)." });
    const call = m.chatJson.mock.calls[0][0];
    expect(call).toMatchObject({ reasoningEffort: "low", timeoutMs: 45_000, temperature: 0 });
    expect(call.user).toContain("x² + 7 = 2ⁿ");
    expect(call.user).toContain("theorem t :");
    expect(call.system).toContain("When in doubt, answer false");
    // both families are named: number theory, and sharp constants of functional inequalities
    expect(call.system).toMatch(/Ramanujan–Nagell[\s\S]*SHARP constant[\s\S]*Wirtinger \/ Poincaré/);
  });

  it("says nothing when the model is not sure, says no, gives no name, or fails", async () => {
    for (const reply of [
      { known_deep_theorem: true, name: "Catalan", reason: "r", confidence: 0.6 },
      { known_deep_theorem: false, name: "", reason: "", confidence: 0.9 },
      { known_deep_theorem: true, name: " ", reason: "r", confidence: 0.9 },
    ]) {
      m.chatJson.mockResolvedValueOnce(reply);
      expect(await knownHardTheorem(args)).toBeUndefined();
    }
    m.chatJson.mockRejectedValueOnce(new Error("timeout"));
    expect(await knownHardTheorem(args)).toBeUndefined();
  });

  it("can be switched off", async () => {
    vi.stubEnv("LEAN_HARD_CHECK", "off");
    expect(await knownHardTheorem(args)).toBeUndefined();
    expect(m.chatJson).not.toHaveBeenCalled();
  });
});

const CARDS = "theorem etienne (s ρ d R : ℝ) (hs : 0 < s) (w h : ℝ) (hw : 0 < w) (hwh : w < h) : let rot : ℝ → ℝ × ℝ → ℝ × ℝ := fun α p => (Real.cos α * p.1 - Real.sin α * p.2, Real.sin α * p.1 + Real.cos α * p.2); let square : Set (ℝ × ℝ) := {p | |p.1| ≤ s ∧ |p.2| ≤ s}; let disc : Set (ℝ × ℝ) := {p | p.1 ^ 2 + p.2 ^ 2 ≤ R ^ 2}; let cards : Fin 2 → Set (ℝ × ℝ) := ![square, disc]; let E : Set (ℝ × ℝ) := {p | |p.1| / w + |p.2| / h ≤ 1}; ¬ ∃ (i j : Fin 2) (α β : ℝ), i ≠ j ∧ {p : ℝ × ℝ | rot α p ∈ cards i ∧ rot β p ∈ cards j} = E";

describe("a statement that compares figures as point sets", () => {
  it("is read off the statement", () => {
    expect(regionStatement(CARDS)).toBe(true);
    expect(regionStatement("theorem t (r : ℝ) (A B : Set (ℝ × ℝ)) (hA : A = {p | p.1 ^ 2 + p.2 ^ 2 ≤ r ^ 2}) (hB : B = {p : ℝ × ℝ | |p.1| ≤ r ∧ |p.2| ≤ r}) : A ⊆ B")).toBe(true);
    expect(regionStatement("theorem t (S : Set (ℝ × ℝ)) (hS : S = {q | q.1 = 0}) : S ∩ {q | q.2 = 0} = {(0, 0)}")).toBe(true);
  });

  it("is not a statement about points, numbers or sets of numbers", () => {
    for (const st of [
      "theorem t (A B C : ℝ × ℝ) (hA : A = (0, 0)) (hB : B = (4, 0)) (hC : C = (0, 3)) : Real.sqrt ((B.1 - C.1) ^ 2 + (B.2 - C.2) ^ 2) = 5",
      "theorem t : {p : ℕ × ℕ | p.1 ^ 2 + 7 = 2 ^ p.2} = {(1, 3)}",
      "theorem t : IsLeast {S : ℕ | ∃ ℓ : Fin 4 → List ℕ, S = ∑ i, Nat.ofDigits 10 (ℓ i).reverse} 450",
      "theorem t : {x : ℝ | x ^ 2 = 4} = {2, -2}",
      // the type alone, with nothing written as a region
      "theorem t (S : Set (ℝ × ℝ)) (h : S.Nonempty) : ∃ p, p ∈ S",
    ])
      expect(regionStatement(st)).toBe(false);
  });

  it("is warned about without asking the model, unless the check is off", async () => {
    expect(await knownHardTheorem({ problemText: "which shape cannot appear?", statement: CARDS })).toEqual({ name: "", reason: "", kind: "regions" });
    expect(m.chatJson).not.toHaveBeenCalled();
    vi.stubEnv("LEAN_HARD_CHECK", "off");
    expect(await knownHardTheorem({ statement: CARDS })).toBeUndefined();
  });
});

const GOOD_PERMS = "theorem good_permutation_ratio_tendsto_exp_neg_two : Filter.Tendsto (fun n : ℕ => ((Finset.univ.filter (fun σ : Equiv.Perm (Fin n) => ∀ i : Fin n, ((σ i).val : ℤ) - (i.val : ℤ) ≠ 0 ∧ ((σ i).val : ℤ) - (i.val : ℤ) ≠ 1)).card : ℝ) / ((Nat.factorial n : ℕ) : ℝ)) Filter.atTop (nhds (Real.exp (-2)))";

describe("the limit of a sequence defined by counting", () => {
  it("is read off the statement", () => {
    expect(countLimitStatement(GOOD_PERMS)).toBe(true);
    expect(countLimitStatement("theorem t : Filter.Tendsto (fun n : ℕ => (Nat.card {s : Finset (Fin n) // s.card % 2 = 0} : ℝ) / 2 ^ n) Filter.atTop (nhds (1 / 2))")).toBe(true);
    expect(countLimitStatement("theorem t : Tendsto (fun n : ℕ => (Set.ncard {k : ℕ | k < n ∧ Nat.Prime k} : ℝ) / n) atTop (𝓝 0)")).toBe(true);
  });

  it("is not a limit of a closed formula, nor a count without a limit", () => {
    for (const st of [
      "theorem t : Filter.Tendsto (fun n : ℕ => (1 + 1 / (n : ℝ)) ^ n) Filter.atTop (nhds (Real.exp 1))",
      "theorem t : Filter.Tendsto (fun n : ℕ => ∑ k ∈ Finset.range n, (1 : ℝ) / 2 ^ k) Filter.atTop (nhds 2)",
      "theorem t : (Finset.univ.filter (fun σ : Equiv.Perm (Fin 5) => ∀ i, σ i ≠ i)).card = 44",
      "theorem t (n : ℕ) : n + 0 = n",
    ])
      expect(countLimitStatement(st)).toBe(false);
  });

  it("is warned about without asking the model", async () => {
    expect(await knownHardTheorem({ problemText: "求极限", statement: GOOD_PERMS })).toEqual({ name: "", reason: "", kind: "count_limit" });
    expect(m.chatJson).not.toHaveBeenCalled();
  });
});
