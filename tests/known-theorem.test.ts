import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ chatJson: vi.fn() }));
vi.mock("@/lib/llm/client", async (orig) => ({ ...(await orig<typeof import("@/lib/llm/client")>()), chatJson: m.chatJson }));

import { knownHardTheorem, regionStatement } from "@/lib/prover/known-theorem";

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
