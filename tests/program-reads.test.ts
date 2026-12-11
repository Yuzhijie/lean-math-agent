import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { programReads } from "@/lib/lean/prover-stages";
import { formalizeCandidates } from "@/lib/pipeline/lean-attempt";

describe("a statement the program has a proof written for", () => {
  it("is recognized from its text", () => {
    // a script family
    expect(programReads(": IsLeast {S : ℕ | ∃ ℓ : Fin 4 → List ℕ, List.Perm (List.flatten (List.ofFn ℓ)) (List.range 10) ∧ (∀ i, ∃ d : ℕ, ∃ t : List ℕ, ℓ i = d :: t ∧ d ≠ 0) ∧ S = ∑ i, Nat.ofDigits 10 (ℓ i).reverse} 450")).toBe(true);
    expect(programReads(": ((Finset.Icc (0:ℤ) (2027^2 - 1) ×ˢ Finset.Icc (0:ℤ) (2027^2 - 1)).filter (fun q : ℤ × ℤ => Int.ModEq (2027^2) (q.2^2) (q.1^2 + q.1 + 1))).card = 2027 * 2026")).toBe(true);
    // the same problems written another way: no script reads these (the optimization prover's gate passes the first — that does not count)
    expect(programReads(": IsLeast {S : ℕ | ∃ a b c d : ℕ, Nat.digits 10 a ++ Nat.digits 10 b ++ Nat.digits 10 c ++ Nat.digits 10 d ~ List.range 10 ∧ S = a + b + c + d} 450")).toBe(false);
    expect(programReads(": Nat.card {q : ZMod (2027 ^ 2) × ZMod (2027 ^ 2) // q.2 ^ 2 = q.1 ^ 2 + q.1 + 1} = 2027 * 2026")).toBe(false);
    expect(programReads("(n : ℕ) : n + 0 = n")).toBe(false);
  });

  it("holds for every listed statement a script proves", () => {
    const cases = JSON.parse(readFileSync("bench/provers.json", "utf8")).cases as { id: string; type: string; expect?: string }[];
    const missed = cases.filter((c) => (c.expect === "order" || c.expect === "bounded") && !programReads(c.type)).map((c) => c.id);
    expect(missed).toEqual([]);
  });

  it("three formalizations are asked for unless set otherwise", () => {
    delete process.env.LEAN_FORMALIZE_CANDIDATES;
    expect(formalizeCandidates()).toBe(3);
    process.env.LEAN_FORMALIZE_CANDIDATES = "1";
    expect(formalizeCandidates()).toBe(1);
    process.env.LEAN_FORMALIZE_CANDIDATES = "40";
    expect(formalizeCandidates()).toBe(6);
    process.env.LEAN_FORMALIZE_CANDIDATES = "x";
    expect(formalizeCandidates()).toBe(3);
    delete process.env.LEAN_FORMALIZE_CANDIDATES;
  });
});
