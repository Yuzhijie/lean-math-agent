import { describe, expect, it } from "vitest";
import { quadraticCountScripts, quadraticCountShape, quadraticCountTables, quadraticLiftScripts, quadraticLiftShape, quadraticLiftSingular } from "@/lib/lean/quadratic-count";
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

const lift = (m: string, e: string, r: string, v: string) => `: ((Finset.range ${m} ×ˢ Finset.range ${m}).filter (fun q : ℕ × ℕ => (${e}) % ${m} = ${r})).card = ${v}`;
const SESSION = lift("(2027^2)", FORM, "1 % (2027^2)", "2027 * (2027 + 1)");

describe("the same count modulo P²", () => {
  it("reads the statement", () => {
    expect(quadraticLiftShape(SESSION)).toMatchObject({ p: 2027, m: 4108729, exprText: FORM, coef: { A: 1, B: 1, C: 1 }, r: 1, value: BigInt(2027 * 2028) });
    expect(quadraticLiftShape(": ((Finset.range 169 ×ˢ Finset.range 169).filter (fun p : ℕ × ℕ => (3 * p.1^2 + 2 * p.1 * p.2 + 5 * p.2^2 + 4 * p.1 + p.2 + 7) % 169 = 100)).card = 156")).toMatchObject({ p: 13, r: 100, exprText: "3 * q.1^2 + 2 * q.1 * q.2 + 5 * q.2^2 + 4 * q.1 + q.2 + 7" });
    // a prime modulus is the other reader's; a cube, two moduli, a residue not below the modulus
    expect(quadraticLiftShape(SESSION_MOD_P)).toBeUndefined();
    expect(quadraticLiftShape(lift("(7^3)", FORM, "1", "0"))).toBeUndefined();
    expect(quadraticLiftShape(lift("49", FORM, "1 % 7", "0"))).toBeUndefined();
    expect(quadraticLiftShape(lift("49", FORM, "50", "0"))).toBeUndefined();
    expect(quadraticLiftShape(lift("(15^2)", FORM, "1", "0"))).toBeUndefined();
  });

  it("the number that rules out a solution with both partial derivatives 0 is the identity's", () => {
    // 2K = (δ a + c1) f_a + (δ b + c2) f_b − 2 δ (f − r), for every a, b
    const coef = { A: 3, B: 2, C: 5, D: 4, E: 1, F: 7 };
    const { delta, c1, c2, twoK } = quadraticLiftSingular({ p: 13, coef, r: 100 });
    const r = 100 % 13;
    for (const [a, b] of [[0, 0], [1, 2], [5, 3], [12, 7], [4, 11]]) {
      const f = 3 * a * a + 2 * a * b + 5 * b * b + 4 * a + b + 7;
      const fa = 6 * a + 2 * b + 4;
      const fb = 2 * a + 10 * b + 1;
      expect((delta * a + c1) * fa + (delta * b + c2) * fb - 2 * delta * (f - r)).toBe(twoK);
    }
  });

  it("counts as trying every pair does: P times the count modulo P", () => {
    const cases: Array<[number, string, (a: number, b: number) => number, number]> = [
      [7, FORM, (a, b) => a * a + a * b + b * b, 1],
      [7, FORM, (a, b) => a * a + a * b + b * b, 30],
      [13, "3 * q.1^2 + 2 * q.1 * q.2 + 5 * q.2^2 + 4 * q.1 + q.2 + 7", (a, b) => 3 * a * a + 2 * a * b + 5 * b * b + 4 * a + b + 7, 100],
      [11, "q.1 * q.1 + 2 * q.2 * q.2 + 3", (a, b) => a * a + 2 * b * b + 3, 0],
      [5, "q.1 * q.2 + q.2^2 + 2 * q.1", (a, b) => a * b + b * b + 2 * a, 17],
    ];
    for (const [p, e, f, r] of cases) {
      const n = brute(p * p, f, r);
      expect(quadraticLiftScripts(lift(String(p * p), e, String(r), String(n))), `${e} mod ${p}²`).toHaveLength(1);
      expect(quadraticLiftScripts(lift(String(p * p), e, String(r), String(n + 1)))).toEqual([]);
    }
  });

  it("gives no script where a solution modulo P has both partial derivatives 0", () => {
    // a² + b² ≡ 0: (0, 0) is singular, and the count modulo 49 is not 7 times the count modulo 7
    const n7 = brute(7, (a, b) => a * a + b * b, 0);
    const n49 = brute(49, (a, b) => a * a + b * b, 0);
    expect(n49).not.toBe(7 * n7);
    expect(quadraticLiftScripts(lift("49", "q.1^2 + q.2^2", "0", String(n49)))).toEqual([]);
    expect(quadraticLiftScripts(lift("49", "q.1^2 + q.2^2", "0", String(7 * n7)))).toEqual([]);
  });

  it("writes the session's proof around the count modulo P, and the order stage takes it first", () => {
    const [script] = quadraticLiftScripts(SESSION);
    expect(script).toContain("show ((Finset.range 4108729 ×ˢ Finset.range 4108729).filter");
    expect(script).toContain("have hNp : ((Finset.range 2027 ×ˢ Finset.range 2027).filter");
    // the solutions modulo P go by a name: 2027 * (a closed sum) is something Lean starts computing
    expect(script).toContain("obtain ⟨J, hJ⟩");
    expect(script).not.toContain("sorry");
    expect(quadraticLiftScripts(SESSION.replace("2027 * (2027 + 1)", "2027 * 2027"))).toEqual([]);
    expect(programReads(SESSION)).toBe(true);
    expect(scriptCountsFaster(SESSION)).toBe(true);
    const ids = planStages({ sessionId: "t", theoremName: "t", theoremType: SESSION, useMathlib: true }).map((x) => x.stage.id);
    expect(ids[0]).toBe("order");
    expect(ids).not.toContain("hammer");
  });
});
