import { describe, expect, it } from "vitest";
import { quadraticCountScripts, quadraticCountShape, quadraticCountTables } from "@/lib/lean/quadratic-count";
import { planStages, programReads, scriptCountsFaster } from "@/lib/lean/prover-stages";

const st = (p: number, e: string, r: string, v: string) => `: ((Finset.range ${p} ×ˢ Finset.range ${p}).filter (fun q : ℕ × ℕ => (${e}) % ${p} = ${r})).card = ${v}`;
const FORM = "q.1^2 + q.1 * q.2 + q.2^2";
const SESSION_MOD_P = st(2027, FORM, "1 % 2027", "2027 + 1");

/** The count by trying every pair. */
function brute(p: number, f: (a: number, b: number) => number, r: number): number {
  let n = 0;
  for (let a = 0; a < p; a++) for (let b = 0; b < p; b++) if (f(a, b) % p === r) n++;
  return n;
}

describe("pairs below a prime with a quadratic in a residue class", () => {
  it("reads the statement", () => {
    expect(quadraticCountShape(SESSION_MOD_P)).toMatchObject({ p: 2027, variable: "q", coef: { A: 1, B: 1, C: 1, D: 0, E: 0, F: 0 }, r: 1, value: BigInt(2028) });
    expect(quadraticCountShape(st(13, "3 * q.1^2 + 2 * q.1 * q.2 + 5 * q.2^2 + 4 * q.1 + q.2 + 7", "0", "12"))).toMatchObject({ coef: { A: 3, B: 2, C: 5, D: 4, E: 1, F: 7 }, r: 0 });
    expect(quadraticCountShape(": (Finset.filter (fun p => (p.1 * p.1 + 2 * p.2 * p.2) % 101 = 3) (Finset.range 101 ×ˢ Finset.range 101)).card = 102")).toMatchObject({ p: 101, variable: "p", coef: { A: 1, B: 0, C: 2 }, r: 3 });
  });

  it("does not read what it cannot prove", () => {
    // a composite modulus (the session's own 2027²), two ranges, a cubic, a subtraction, nothing quadratic in the second part,
    // a coefficient or a residue not below the prime
    expect(quadraticCountShape(st(2027 * 2027, FORM, "1", "0").replace(/4108729/g, "(2027^2)"))).toBeUndefined();
    expect(quadraticCountShape(st(15, FORM, "1", "0"))).toBeUndefined();
    expect(quadraticCountShape(st(7, FORM, "1", "6").replace("Finset.range 7 ×ˢ Finset.range 7", "Finset.range 7 ×ˢ Finset.range 11"))).toBeUndefined();
    expect(quadraticCountShape(st(7, "q.1^3 + q.2^2", "1", "0"))).toBeUndefined();
    expect(quadraticCountShape(st(7, "q.1^2 - q.2^2", "1", "0"))).toBeUndefined();
    expect(quadraticCountShape(st(7, "q.1^2 + q.2", "1", "0"))).toBeUndefined();
    expect(quadraticCountShape(st(7, "9 * q.1^2 + q.2^2", "1", "0"))).toBeUndefined();
    expect(quadraticCountShape(st(7, FORM, "8", "0"))).toBeUndefined();
    expect(quadraticCountShape(st(5003, FORM, "1", "0"))).toBeUndefined();
  });

  it("counts as trying every pair does, and its tables hold what Lean is asked to check", () => {
    const cases: Array<[number, string, (a: number, b: number) => number, number]> = [
      [7, FORM, (a, b) => a * a + a * b + b * b, 1],
      [11, FORM, (a, b) => a * a + a * b + b * b, 1],
      [11, FORM, (a, b) => a * a + a * b + b * b, 0],
      [13, "3 * q.1^2 + 2 * q.1 * q.2 + 5 * q.2^2 + 4 * q.1 + q.2 + 7", (a, b) => 3 * a * a + 2 * a * b + 5 * b * b + 4 * a + b + 7, 0],
      [101, "q.1 * q.1 + 2 * q.2 * q.2", (a, b) => a * a + 2 * b * b, 3],
      [3, "q.1 * q.2 + q.2^2 + 2", (a, b) => a * b + b * b + 2, 1],
      [257, "5 * q.2^2 + q.1 + 9", (a, b) => 5 * b * b + a + 9, 200],
    ];
    for (const [p, e, f, r] of cases) {
      const s = quadraticCountShape(st(p, e, String(r), "0"))!;
      const t = quadraticCountTables(s);
      expect(t.count, `${e} mod ${p}`).toBe(brute(p, f, r));
      const { A, B, C, D, E, F } = s.coef;
      for (let x = 0; x < p; x++) expect((x * x) % p).not.toBe(t.g);
      for (let a = 0; a < p; a++) {
        const [w1, w2] = [t.w1[a], t.w2[a]];
        if (w2 === p) {
          expect(w1 % p).not.toBe(0);
          expect(((B * a + E) ** 2 + 4 * C * r) % p).toBe((4 * C * (A * a * a + D * a + F) + t.g * w1 * w1) % p);
        } else {
          expect((C * (w1 + w2) + B * a + E) % p).toBe(0);
          expect((C * w1 * w2 + r) % p).toBe((A * a * a + D * a + F) % p);
        }
      }
    }
    expect(quadraticCountTables(quadraticCountShape(SESSION_MOD_P)!).count).toBe(2028);
  });

  it("writes one script when the stated number is the count, none when it is not", () => {
    const [script] = quadraticCountScripts(SESSION_MOD_P);
    expect(script).toContain("have hp : Nat.Prime 2027 := by norm_num");
    // five pieces of at most 500: each checked by the kernel
    expect(script.match(/hsplit \(fun a =>/g)).toHaveLength(5);
    expect(script).toContain("hs5).trans hfin");
    expect(script).not.toContain("sorry");
    expect(script.length).toBeLessThan(60_000);
    expect(quadraticCountScripts(st(2027, FORM, "1 % 2027", "2027"))).toEqual([]);
    expect(quadraticCountScripts(st(7, FORM, "1", "6"))).toHaveLength(1);
    expect(quadraticCountScripts(st(7, FORM, "1", "8"))).toEqual([]);
  });

  it("is an order-stage script, tried before anything walks through the pairs", () => {
    expect(scriptCountsFaster(SESSION_MOD_P)).toBe(true);
    expect(programReads(SESSION_MOD_P)).toBe(true);
    const ids = planStages({ sessionId: "t", theoremName: "t", theoremType: SESSION_MOD_P, useMathlib: true }).map((x) => x.stage.id);
    expect(ids[0]).toBe("order");
    expect(ids).not.toContain("hammer");
    expect(programReads(st(2027, FORM, "1 % 2027", "2027"))).toBe(false);
  });
});
