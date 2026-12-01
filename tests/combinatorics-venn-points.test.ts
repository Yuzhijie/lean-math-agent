import { describe, expect, it } from "vitest";
import { pointsEvalCommand, pointsPlan, pointsScript, readBoolRows, solveExact } from "@/lib/lean/combinatorics/venn-points";
import type { GoalState } from "@/lib/lean/geometry/goal";

const S = ["A_1", "A_2", "A_3", "A_4", "A_5"];
const pairs = S.flatMap((a, i) => S.slice(i + 1).map((b) => `(${a} ∩ ${b}).card`));
const triples = S.flatMap((a, i) => S.slice(i + 1).flatMap((b, j) => S.slice(i + j + 2).map((c) => `(${a} ∩ ${b} ∩ ${c}).card`)));
const odd = `(${"(".repeat(4)}if x ∈ A_1 then 1 else 0) + if x ∈ A_2 then 1 else 0) + if x ∈ A_3 then 1 else 0) + if x ∈ A_4 then 1 else 0) + if x ∈ A_5 then 1 else 0) % 2 = 1`;

function five(total: number): GoalState {
  return {
    hyps: [
      { names: ["α"], type: "Type u_1" },
      { names: ["inst"], type: "DecidableEq α" },
      { names: ["U", ...S], type: "Finset α" },
      { names: ["h1"], type: "U.card = 60" },
      { names: ["h2"], type: `${S.join(" ∪ ")} = U` },
      { names: ["h3"], type: `∀ (x : α), ¬(${S.map((s) => `x ∈ ${s}`).join(" ∧ ")})` },
      { names: ["h4"], type: `${S.map((s) => `${s}.card`).join(" + ")} = 150` },
      { names: ["h5"], type: `${pairs.join(" + ")} = 140` },
      { names: ["h6"], type: `${triples.join(" + ")} = 60` },
    ],
    target: `{x ∈ U | ${odd}}.card = ${total}`,
  } as GoalState;
}

/** what Lean would print for the plan's command: the parity row, then "not all five" */
function leanValues(): string[] {
  const out: string[] = [];
  for (let p = 0; p < 32; p++) out.push(String([0, 1, 2, 3, 4].filter((i) => (p >> i) & 1).length % 2 === 1));
  for (let p = 0; p < 32; p++) out.push(String(p !== 31));
  return out;
}

describe("sets counted point by point", () => {
  it("reads the five-set statement", () => {
    const plan = pointsPlan(five(30))!;
    expect(plan.universe).toBe("U");
    expect(plan.sets).toEqual(S);
    expect(plan.cover.name).toBe("h2");
    expect(plan.pointwise.map((h) => h.name)).toEqual(["h3"]);
    expect(plan.linear.map((h) => [h.name, h.terms.length, h.value])).toEqual([["h1", 1, 60], ["h4", 5, 150], ["h5", 10, 140], ["h6", 10, 60]]);
    expect(plan.goal.kind).toBe("filter");
  });

  it("asks Lean one value per pattern, memberships written in", () => {
    const cmd = pointsEvalCommand(pointsPlan(five(30))!)!.split("\n");
    expect(cmd).toHaveLength(64);
    expect(cmd[1]).toBe("#eval (decide ((((((if True then 1 else 0) + if False then 1 else 0) + if False then 1 else 0) + if False then 1 else 0) + if False then 1 else 0) % 2 = 1) : Bool)");
    expect(cmd[63]).toBe("#eval (decide (¬(True ∧ True ∧ True ∧ True ∧ True)) : Bool)");
  });

  it("finds 8·|U| − 7·Σ|Aᵢ| + 6·Σ|Aᵢ∩Aⱼ| − 4·Σ|Aᵢ∩Aⱼ∩Aₖ| and writes the proof", () => {
    const plan = pointsPlan(five(30))!;
    const r = pointsScript(plan, readBoolRows(leanValues(), plan)!);
    if (!("tactics" in r)) throw new Error(r.reason);
    const key = r.tactics.find((t) => t.startsWith("have key_"))!;
    expect(key).toContain(`1 * (if ${odd} then 1 else 0) + 7 * (if x ∈ A_1 then 1 else 0)`);
    expect(key).toContain("4 * (if x ∈ (A_1 ∩ A_2 ∩ A_3) then 1 else 0)");
    expect(key).toContain("= 6 * (if x ∈ (A_1 ∩ A_2) then 1 else 0)");
    expect(key.endsWith("+ 8 := by")).toBe(true);
    expect(r.tactics).toContain("  have hp0_ := h3 x");
    expect(r.tactics.slice(-2)).toEqual(["rw [Finset.card_filter]", "omega"]);
  });

  it("says what the cards give when the statement's value is another", () => {
    const plan = pointsPlan(five(31))!;
    const r = pointsScript(plan, readBoolRows(leanValues(), plan)!);
    expect(r).toEqual({ reason: "the given cards make it 30, the statement says 31" });
  });

  it("has no proof when the cards do not fix the count", () => {
    const st = five(30);
    st.hyps = st.hyps.filter((h) => h.names[0] !== "h6");
    const plan = pointsPlan(st)!;
    const r = pointsScript(plan, readBoolRows(leanValues(), plan)!);
    expect("reason" in r && r.reason).toMatch(/not a combination/);
  });

  it("takes the universe's own card as the goal, the cover written either way round", () => {
    const st = {
      hyps: [
        { names: ["α"], type: "Type u_1" },
        { names: ["U", "A", "B"], type: "Finset α" },
        { names: ["hU"], type: "U = A ∪ B" },
        { names: ["h1"], type: "A.card + B.card = 50" },
        { names: ["h2"], type: "(A ∩ B).card = 8" },
      ],
      target: "U.card = 42",
    } as GoalState;
    const plan = pointsPlan(st)!;
    expect(plan.cover.flipped).toBe(true);
    expect(pointsEvalCommand(plan)).toBe("");
    const r = pointsScript(plan, []);
    if (!("tactics" in r)) throw new Error(r.reason);
    expect(r.tactics.find((t) => t.startsWith("have key_"))).toBe("have key_ : ∀ x ∈ U, 1 * 1 + 1 * (if x ∈ (A ∩ B) then 1 else 0) = 1 * (if x ∈ A then 1 else 0) + 1 * (if x ∈ B then 1 else 0) + 0 := by");
    expect(r.tactics).toContain("  rw [hU] at hu_");
  });

  it("is not for a goal without a universe, more than six sets, or a condition about something else", () => {
    const st = five(30);
    expect(pointsPlan({ ...st, hyps: st.hyps.filter((h) => h.names[0] !== "h2") } as GoalState)).toBeUndefined();
    const many = { ...st, hyps: st.hyps.map((h) => (h.names[0] === "U" ? { ...h, names: [...h.names, "B", "C"] } : h)) } as GoalState;
    expect(pointsPlan(many)).toBeUndefined();
    const other = { ...st, hyps: [...st.hyps, { names: ["h9"], type: "∀ (x : α), x ∈ A_1 → f x = 0" }] } as GoalState;
    expect(pointsEvalCommand(pointsPlan(other)!)).toBeUndefined();
  });

  it("reads Lean's values only when every one is there", () => {
    const plan = pointsPlan(five(30))!;
    expect(readBoolRows(leanValues().slice(1), plan)).toBeUndefined();
    expect(readBoolRows(leanValues(), plan)).toHaveLength(2);
  });

  it("solves exactly", () => {
    expect(solveExact([[1, 1], [1, 2], [1, 3]], [1, 0, -1])).toEqual([[2n, 1n], [-1n, 1n]]);
    expect(solveExact([[1, 1], [1, 1]], [1, 2])).toBeUndefined();
    expect(solveExact([[2, 0]], [1])![0]).toEqual([1n, 2n]);
  });
});
