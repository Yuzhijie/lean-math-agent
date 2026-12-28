import { describe, expect, it } from "vitest";
import { hasOrder, orderSumScripts, orderSumShape, orderSumValue } from "@/lib/lean/order-sum";
import { planStages, programReads, scriptCountsFaster } from "@/lib/lean/prover-stages";

const SESSION = "(S : ℕ) (hS : S = ∑ a ∈ (Finset.Icc 1 2026).filter (fun a : ℕ => orderOf (a : ZMod 2027) = 2026), a ^ 2) : S % 2027 = 2026";
const DIRECT = ": (∑ x ∈ Finset.filter (fun a : ℕ => orderOf (a : ZMod 13) = 12) (Finset.range 13), (x ^ 3 + 2 * x)) = 1950";
const CARD = ": ((Finset.Icc 1 30).filter (fun k : ℕ => orderOf ((k : ℕ) : ZMod 31) = 30)).card = 8";

/** The order of a modulo m by multiplying until 1 comes back (0 when it never does). */
function order(a: number, m: number): number {
  let x = 1 % m;
  for (let k = 1; k <= m; k++) {
    x = (x * a) % m;
    if (x === 1 % m) return k;
  }
  return 0;
}

describe("a sum over the residues of a given order", () => {
  it("reads the statement", () => {
    expect(orderSumShape(SESSION)).toMatchObject({ named: { s: "S", h: "hS" }, icc: true, lo: 1, hi: 2026, modulus: 2027, order: 2026, sumVar: "a", term: "a ^ 2", card: false, mod: BigInt(2027), value: BigInt(2026) });
    expect(orderSumShape(DIRECT)).toMatchObject({ named: undefined, icc: false, lo: 0, hi: 12, modulus: 13, order: 12, sumVar: "x", filterVar: "a", term: "(x ^ 3 + 2 * x)", mod: undefined, value: BigInt(1950) });
    expect(orderSumShape(CARD)).toMatchObject({ card: true, term: "1", filterVar: "k", modulus: 31, order: 30, value: BigInt(8) });
    expect(orderSumShape(SESSION)!.conclusion("T")).toBe("T % 2027 = 2026");
    expect(orderSumShape(": (∑ a ∈ (Finset.range 15).filter (fun a : ℕ => orderOf (a : ZMod 15) = 4), a) % 7 = 2")!.conclusion("T")).toBe("T % 7 = 2");
  });

  it("does not read what it cannot prove", () => {
    // the function before its set without `: ℕ` (its variable would be a residue), another condition, order 1,
    // a term that is not a natural-number expression, a conclusion of another form, an unparenthesised sum
    expect(orderSumShape(DIRECT.replace("fun a : ℕ =>", "fun a =>"))).toBeUndefined();
    expect(orderSumShape(SESSION.replace("orderOf (a : ZMod 2027) = 2026", "IsPrimitiveRoot (a : ZMod 2027) 2026"))).toBeUndefined();
    expect(orderSumShape(CARD.replace("= 30)", "= 1)"))).toBeUndefined();
    expect(orderSumShape(SESSION.replace("a ^ 2)", "a / 2)"))).toBeUndefined();
    expect(orderSumShape(SESSION.replace("S % 2027 = 2026", "S < 5"))).toBeUndefined();
    expect(orderSumShape(": ∑ a ∈ (Finset.range 15).filter (fun a : ℕ => orderOf (a : ZMod 15) = 4), a = 30")).toBeUndefined();
    expect(orderSumShape(SESSION.replace("Finset.Icc 1 2026", "Finset.Icc 1 20260"))).toBeUndefined();
  });

  it("the criterion by powers is the order, and the sum is the sum", () => {
    for (const m of [2, 7, 9, 13, 15, 16, 31, 36]) {
      for (let a = 0; a < m + 3; a++) for (const d of [2, 3, 4, 6, 12, 30]) expect(hasOrder(a, m, d), `${a} mod ${m}, ${d}`).toBe(order(a % m, m) === d);
    }
    let sum = 0;
    for (let a = 0; a < 13; a++) if (order(a, 13) === 12) sum += a ** 3 + 2 * a;
    const v = orderSumValue(orderSumShape(DIRECT)!)!;
    expect(v.total).toBe(BigInt(sum));
    const s = orderSumValue(orderSumShape(SESSION)!)!;
    expect(s.pieces.map((x) => x.len)).toEqual([500, 500, 500, 500, 27]);
    expect(s.pieces.reduce((n, x) => n + x.c, BigInt(0))).toBe(s.total);
    expect(s.total % BigInt(2027)).toBe(BigInt(2026));
    expect(orderSumValue(orderSumShape(CARD)!)!.total).toBe(BigInt(8));
  });

  it("writes one script when the conclusion is true, none when it is not", () => {
    const [script] = orderSumScripts(SESSION);
    expect(script).toContain("have hord : ∀ x : ZMod 2027, orderOf x = 2026 ↔ (x ^ 2026 = 1 ∧ x ^ 1013 ≠ 1 ∧ x ^ 2 ≠ 1) := by");
    expect(script).toContain("rw [show (2026 : ℕ) = 2 * (1013) from by norm_num] at hqd");
    expect(script).toContain("exact key S (hS.trans hval)");
    expect(script).not.toContain("sorry");
    expect(orderSumScripts(SESSION.replace("S % 2027 = 2026", "S % 2027 = 1"))).toEqual([]);
    expect(orderSumScripts(DIRECT)).toHaveLength(1);
    expect(orderSumScripts(DIRECT.replace("1950", "1951"))).toEqual([]);
    expect(orderSumScripts(CARD)).toHaveLength(1);
    expect(orderSumScripts(CARD.replace("= 8", "= 9"))).toEqual([]);
    // an order with one prime factor: no product to split
    expect(orderSumScripts(": ((Finset.range 7).filter (fun a : ℕ => orderOf (a : ZMod 7) = 3)).card = 2")[0]).not.toContain("at hqd");
  });

  it("is an order-stage script, and the automation stays away", () => {
    expect(programReads(SESSION)).toBe(true);
    expect(scriptCountsFaster(SESSION)).toBe(true);
    const ids = planStages({ sessionId: "t", theoremName: "t", theoremType: SESSION, useMathlib: true }).map((x) => x.stage.id);
    expect(ids[0]).toBe("order");
    expect(ids).not.toContain("hammer");
  });
});
