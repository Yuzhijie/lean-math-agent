import { describe, expect, it } from "vitest";
import { evalNat, memberOf, subsetResidueCount, subsetResidueScripts, subsetResidueShape } from "@/lib/lean/subset-residue";
import { planStages, programReads, scriptCountsFaster } from "@/lib/lean/prover-stages";

const pair = (ground: string, pred: string, v: string) => `: let S : Finset ℕ := ${ground}; ((S.powerset ×ˢ S.powerset).filter (fun p : Finset ℕ × Finset ℕ => ${pred})).card = ${v}`;
const SESSION = pair("Finset.Icc 1 2024", "p.1 ∪ p.2 = S ∧ 3 ∣ (p.1 ∩ p.2).card", "3 ^ 2023 - 3 ^ 1011");
const B = (n: number) => BigInt(n);

/** The count by trying every pair of subsets of {0, …, n − 1}. */
function brute(n: number, ok: (x: boolean, y: boolean) => boolean, sized: (x: boolean, y: boolean) => boolean, m: number, r: number, sets: 1 | 2 = 2): number {
  let count = 0;
  for (let a = 0; a < 1 << n; a++) {
    for (let b = 0; b < (sets === 2 ? 1 << n : 1); b++) {
      let size = 0;
      let fine = true;
      for (let i = 0; i < n; i++) {
        const x = !!(a & (1 << i));
        const y = !!(b & (1 << i));
        if (!ok(x, y)) fine = false;
        if (sized(x, y)) size++;
      }
      if (fine && size % m === r) count++;
    }
  }
  return count;
}

describe("pairs of subsets counted by a size modulo m", () => {
  it("evaluates the stated number, with ℕ's subtraction and division", () => {
    expect(evalNat("3 ^ 4 - 3 ^ 2")).toBe(B(72));
    expect(evalNat("(2 ^ 10 + 2) / 3")).toBe(B(342));
    expect(evalNat("2 - 5")).toBe(B(0));
    expect(evalNat("3 ^ 2023 - 3 ^ 1011")! % B(1000)).toBe((B(3) ** B(2023) - B(3) ** B(1011)) % B(1000));
    expect(evalNat("x + 1")).toBeUndefined();
    expect(evalNat("2 ^ 2 ^ 30")).toBeUndefined();
  });

  it("reads the statement", () => {
    expect(subsetResidueShape(SESSION)).toMatchObject({ sets: 2, ground: "S", n: 2024, variable: "p", conditions: [{ kind: "all", set: "X∪Y" }], sized: "X∩Y", modulus: 3, residue: 0 });
    expect(subsetResidueShape(pair("Finset.range 10", "p.1 ⊆ p.2 ∧ p.1 ∩ p.2 = ∅ ∧ (p.2 \\ p.1).card % 4 = 3", "5"))).toMatchObject({ n: 10, conditions: [{ kind: "subset", left: "X", right: "Y" }, { kind: "empty", set: "X∩Y" }], sized: "Y\\X", modulus: 4, residue: 3 });
    expect(subsetResidueShape(": (Finset.filter (fun q : Finset ℕ × Finset ℕ => 2 ∣ q.1.card) ((Finset.range 6).powerset ×ˢ (Finset.range 6).powerset)).card = 2048")).toMatchObject({ sets: 2, ground: "(Finset.range 6)", n: 6, variable: "q", conditions: [], sized: "X" });
    expect(subsetResidueShape(": let S : Finset ℕ := Finset.range 100; (S.powerset.filter (fun A : Finset ℕ => 3 ∣ A.card)).card = 7")).toMatchObject({ sets: 1, n: 100, sized: "X", modulus: 3 });
  });

  it("does not read what it cannot prove", () => {
    // two different ground sets, a size compared with a number, no size taken modulo anything, two of them
    expect(subsetResidueShape(": (((Finset.range 5).powerset ×ˢ (Finset.range 6).powerset).filter (fun p : Finset ℕ × Finset ℕ => 3 ∣ p.1.card)).card = 1")).toBeUndefined();
    expect(subsetResidueShape(pair("Finset.range 10", "p.1.card = 3", "5"))).toBeUndefined();
    expect(subsetResidueShape(pair("Finset.range 10", "p.1 ∪ p.2 = S", "59049"))).toBeUndefined();
    expect(subsetResidueShape(pair("Finset.range 10", "3 ∣ p.1.card ∧ 2 ∣ p.2.card", "5"))).toBeUndefined();
    expect(subsetResidueShape(pair("Finset.range 10", "Disjoint p.1 p.2 ∧ 3 ∣ p.1.card", "5"))).toBeUndefined();
    expect(subsetResidueShape(pair("Finset.range 100000", "3 ∣ p.1.card", "5"))).toBeUndefined();
    expect(subsetResidueShape(pair("Finset.univ", "3 ∣ p.1.card", "5"))).toBeUndefined();
  });

  it("counts as trying every pair does", () => {
    const U = (x: boolean, y: boolean) => x || y;
    const I = (x: boolean, y: boolean) => x && y;
    const cases: Array<[string, (x: boolean, y: boolean) => boolean, (x: boolean, y: boolean) => boolean, number, number]> = [
      ["p.1 ∪ p.2 = S ∧ 3 ∣ (p.1 ∩ p.2).card", U, I, 3, 0],
      ["p.1 ∩ p.2 = ∅ ∧ (p.1 ∪ p.2).card % 5 = 2", (x, y) => !I(x, y), U, 5, 2],
      ["p.1 ⊆ p.2 ∧ 4 ∣ (p.2 \\ p.1).card", (x, y) => !x || y, (x, y) => y && !x, 4, 0],
      ["(p.1 \\ p.2).card % 2 = 1", () => true, (x, y) => x && !y, 2, 1],
      ["p.2 \\ p.1 = ∅ ∧ p.1 ∪ p.2 = S ∧ p.2.card % 3 = 1", (x, y) => !(y && !x) && U(x, y), (_, y) => y, 3, 1],
    ];
    for (const [pred, ok, sized, m, r] of cases) {
      for (const n of [1, 4, 6]) {
        const s = subsetResidueShape(pair(`Finset.range ${n}`, pred, "0"))!;
        expect(subsetResidueCount(s).vector[s.residue], `${pred} n=${n}`).toBe(B(brute(n, ok, sized, m, r)));
      }
    }
    const one = subsetResidueShape(": let S : Finset ℕ := Finset.range 9; (S.powerset.filter (fun A : Finset ℕ => A.card % 3 = 2)).card = 0")!;
    expect(subsetResidueCount(one).vector[2]).toBe(B(brute(9, () => true, (x) => x, 3, 2, 1)));
    expect(memberOf("Y\\X", false, true)).toBe(true);
  });

  it("the session's statement: 3 ^ 2023 − 3 ^ 1011, and a script", () => {
    const s = subsetResidueShape(SESSION)!;
    const k = subsetResidueCount(s);
    expect(k).toMatchObject({ c: 2, d: 1 });
    expect(k.vector[0]).toBe(B(3) ** B(2023) - B(3) ** B(1011));
    const [script] = subsetResidueScripts(SESSION);
    expect(script).toContain("intro S");
    expect(script).toContain("F (insert a s) r = 2 * F s r + 1 * F s ((r + 2) % 3)");
    expect(script).toContain("have hV : (G 2024).getD 0 0 = 3 ^ 2023 - 3 ^ 1011 := by decide +kernel");
    expect(script).toContain("rw [e S, hmain S 0 (by norm_num), hc]");
  });

  it("a wrong number gets no script", () => {
    expect(subsetResidueScripts(SESSION.replace("3 ^ 1011", "3 ^ 1012"))).toEqual([]);
    expect(subsetResidueScripts(pair("Finset.range 4", "p.1 ∪ p.2 = S ∧ 3 ∣ (p.1 ∩ p.2).card", "24"))).toHaveLength(1);
    expect(subsetResidueScripts(pair("Finset.range 4", "p.1 ∪ p.2 = S ∧ 3 ∣ (p.1 ∩ p.2).card", "25"))).toEqual([]);
  });

  it("the order stage takes it first, and the automation stays away", () => {
    expect(programReads(SESSION)).toBe(true);
    expect(scriptCountsFaster(SESSION)).toBe(true);
    const ids = planStages({ sessionId: "t", theoremName: "t", theoremType: SESSION, useMathlib: true }).map((x) => x.stage.id);
    expect(ids[0]).toBe("order");
    expect(ids).not.toContain("hammer");
    expect(programReads(SESSION.replace("3 ^ 1011", "3 ^ 1012"))).toBe(false);
  });
});
