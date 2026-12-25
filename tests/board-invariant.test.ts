import { describe, expect, it } from "vitest";
import { boardInvariant, boardInvariantScripts, boardNumbers, boardShape, evalInt } from "@/lib/lean/board-invariant";
import { planStages, programReads } from "@/lib/lean/prover-stages";

const st = (init: string, T: string, move: string, v: string) =>
  `: let initial : Multiset ${T} := ${init}; let step : Multiset ${T} → Multiset ${T} → Prop := fun s t => ∃ a b : ${T}, a ∈ s ∧ b ∈ s.erase a ∧ t = (s.erase a).erase b + ({${move}} : Multiset ${T}); let reach : Multiset ${T} → Multiset ${T} → Prop := Relation.ReflTransGen step; {z : ${T} | reach initial ({z} : Multiset ${T})} = {${v}}`;
const ANA = st("(Multiset.range 10).map (fun n : ℕ => (n : ℤ) + 1)", "ℤ", "a + b + 2 * a * b", "6874655287");
const B = (n: number) => BigInt(n);

describe("numbers on a board: the invariant of the move", () => {
  it("evaluates integer expressions with variables and casts", () => {
    expect(evalInt("a + b + 2 * a * b", { a: B(2), b: B(3) })).toBe(B(17));
    expect(evalInt("(n : ℤ) + 1", { n: B(4) })).toBe(B(5));
    expect(evalInt("-(2 ^ 3) + ↑n", { n: B(1) })).toBe(B(-7));
    expect(evalInt("a / b", { a: B(1), b: B(1) })).toBeUndefined();
    expect(evalInt("x + 1")).toBeUndefined();
  });

  it("reads the first board", () => {
    expect(boardNumbers("(Multiset.range 4).map (fun n : ℕ => (n : ℤ) + 1)")).toEqual([1, 2, 3, 4].map(B));
    expect(boardNumbers("({3, 3, 5} : Multiset ℤ)")).toEqual([3, 3, 5].map(B));
    expect(boardNumbers("Multiset.Icc 2 5")).toEqual([2, 3, 4, 5].map(B));
    expect(boardNumbers("(Finset.Icc 2 5).val")).toEqual([2, 3, 4, 5].map(B));
    expect(boardNumbers("Multiset.range 3")).toEqual([0, 1, 2].map(B));
    expect(boardNumbers("(Multiset.range 100000).map (fun n => n + 1)")).toBeUndefined();
    expect(boardNumbers("someBoard")).toBeUndefined();
  });

  it("reads the statement and finds the invariant", () => {
    const s = boardShape(ANA)!;
    expect(s).toMatchObject({ type: "ℤ", a: "a", b: "b", move: "a + b + 2 * a * b", value: BigInt("6874655287") });
    expect(s.board).toHaveLength(10);
    expect(boardInvariant(s)).toMatchObject({ kind: "product", k: B(2), m: B(1), total: BigInt("13749310575"), last: BigInt("6874655287") });
    expect(boardInvariant(boardShape(st("({1, 2, 3} : Multiset ℤ)", "ℤ", "a + b - 1", "4"))!)).toMatchObject({ kind: "sum", m: B(-1), last: B(4) });
    expect(boardInvariant(boardShape(st("Multiset.Icc 2 6", "ℤ", "a * b - a - b + 2", "121"))!)).toMatchObject({ kind: "product", k: B(1), m: B(-1), last: B(121) });
    expect(boardInvariant(boardShape(st("({2, 3} : Multiset ℕ)", "ℕ", "a * b", "6"))!)).toMatchObject({ kind: "product", k: B(1), m: B(0), last: B(6) });
  });

  it("no invariant, no script", () => {
    // not of the form k·a·b + m·(a + b) + c
    expect(boardInvariantScripts(st("({1, 2, 3} : Multiset ℤ)", "ℤ", "a * a + b", "5"))).toEqual([]);
    // of the form, but φ(a ∘ b) ≠ φ(a) φ(b): a·b + a + b + 1
    expect(boardInvariantScripts(st("({1, 2, 3} : Multiset ℤ)", "ℤ", "a * b + a + b + 1", "5"))).toEqual([]);
    // 2(a + b): the last number depends on the order of the moves
    expect(boardInvariantScripts(st("({1, 2, 3} : Multiset ℤ)", "ℤ", "2 * (a + b)", "18"))).toEqual([]);
    // subtraction over ℕ is not the integers' subtraction
    expect(boardInvariantScripts(st("({2, 3, 4} : Multiset ℕ)", "ℕ", "a + b - 1", "7"))).toEqual([]);
    // the last number is not a whole number: 1 + 2z = 3·5·… has a solution, 3z + 1 = 4·7 does
    expect(boardInvariantScripts(st("({1, 2} : Multiset ℤ)", "ℤ", "a + b + 3 * a * b", "9"))).toHaveLength(1);
  });

  it("a wrong last number gets no script", () => {
    expect(boardInvariantScripts(st("({1, 2, 3, 4, 5} : Multiset ℕ)", "ℕ", "a + b + a * b", "719"))).toHaveLength(1);
    expect(boardInvariantScripts(st("({1, 2, 3, 4, 5} : Multiset ℕ)", "ℕ", "a + b + a * b", "720"))).toEqual([]);
    expect(boardInvariantScripts(ANA.replace("6874655287", "6874655288"))).toEqual([]);
  });

  it("writes the proof with the statement's own names and move", () => {
    const [script] = boardInvariantScripts(ANA);
    expect(script).toContain("let φ : ℤ → ℤ := fun x => 1 + 2 * x");
    expect(script).toContain("have hφ : ∀ a b : ℤ, φ (a + b + 2 * a * b) = φ a * φ b");
    expect(script).toContain("have hP : (initial.map φ).prod = 13749310575 := by decide +kernel");
    expect(script).toContain("hex 9 initial hC");
    const renamed = ANA.replace(/\binitial\b/g, "board").replace(/\bstep\b/g, "move").replace(/\breach\b/g, "R").replace(/fun s t =>/, "fun u v =>").replace(/\bs\.erase/g, "u.erase").replace(/a ∈ s/, "a ∈ u").replace(/t = /, "v = ");
    const [other] = boardInvariantScripts(renamed);
    expect(other).toContain("intro board move R");
    const sum = boardInvariantScripts(st("(Multiset.range 20).map (fun n : ℕ => (n : ℤ) + 1)", "ℤ", "a + b - 1", "191"))[0];
    expect(sum).toContain("fun x => (-1) + 1 * x");
    expect(sum).toContain("(initial.map φ).sum = 190");
  });

  it("the order stage takes it, first", () => {
    expect(programReads(ANA)).toBe(true);
    const plan = planStages({ sessionId: "t", theoremName: "t", theoremType: ANA, useMathlib: true });
    expect(plan.find((x) => x.stage.id === "order")?.fit).toBe(2);
    expect(programReads(ANA.replace("6874655287", "1"))).toBe(false);
  });
});
