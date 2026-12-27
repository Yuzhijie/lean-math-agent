import { describe, expect, it } from "vitest";
import { codeDigits, colorOrbitEvalCommand, colorOrbitScript, colorOrbitShape, parseCodes } from "@/lib/lean/combinatorics/orbit-color";
import { orbitShape } from "@/lib/lean/combinatorics/orbit";
import { writtenCount } from "@/lib/lean/combinatorics";

const HEX =
  ": let Valid : (Fin 6 → Fin 4) → Prop := fun c => ∀ i : Fin 6, c i ≠ c (i + 1); let Rot : Fin 6 → (Fin 6 → Fin 4) → (Fin 6 → Fin 4) := fun k c => fun i => c (i + k); let Ref : Fin 6 → (Fin 6 → Fin 4) → (Fin 6 → Fin 4) := fun k c => fun i => c (k - i); let Orbit : (Fin 6 → Fin 4) → Set (Fin 6 → Fin 4) := fun c => {d | Valid d ∧ ∃ k : Fin 6, d = Rot k c ∨ d = Ref k c}; Set.ncard {O : Set (Fin 6 → Fin 4) | ∃ c : Fin 6 → Fin 4, Valid c ∧ O = Orbit c} = 92";
const NECK =
  ": let Valid : (Fin 5 → Fin 3) → Prop := fun _ => True; let Rot : Fin 5 → (Fin 5 → Fin 3) → (Fin 5 → Fin 3) := fun k c i => c (i + k); let Orbit : (Fin 5 → Fin 3) → Set (Fin 5 → Fin 3) := fun c => {d | Valid d ∧ ∃ k : Fin 5, d = Rot k c}; Set.ncard {O : Set (Fin 5 → Fin 3) | ∃ c : Fin 5 → Fin 3, Valid c ∧ O = Orbit c} = 51";

/** The representatives as the program expects them from Lean: the smallest valid code of each orbit. */
function reps(n: number, k: number, valid: (c: number[]) => boolean, ref: boolean): number[] {
  const out: number[] = [];
  const seen = new Set<number>();
  const code = (c: number[]) => c.reduce((a, x) => a * k + x, 0);
  for (let m = 0; m < k ** n; m++) {
    const c = codeDigits(m, n, k);
    if (seen.has(m) || !valid(c)) continue;
    out.push(m);
    for (let j = 0; j < n; j++) {
      seen.add(code(c.map((_, i) => c[(i + j) % n])));
      if (ref) seen.add(code(c.map((_, i) => c[(((j - i) % n) + n) % n])));
    }
  }
  return out;
}

describe("colourings up to rotation and reflection", () => {
  it("reads the session's statement and the rotation-only form", () => {
    expect(colorOrbitShape(HEX)).toMatchObject({ valid: "Valid", rot: "Rot", ref: "Ref", orbit: "Orbit", n: 6, k: 4, total: 92 });
    const neck = colorOrbitShape(NECK)!;
    expect(neck).toMatchObject({ n: 5, k: 3, total: 51 });
    expect(neck.ref).toBeUndefined();
    expect(writtenCount(HEX)).toBe(true);
    // the subset form is orbit.ts's, and the other way round
    expect(orbitShape(HEX)).toBeUndefined();
  });

  it("does not read other maps, sizes or shapes", () => {
    for (const t of [
      HEX.replace("fun i => c (i + k)", "fun i => c (i - k)"),
      HEX.replace("fun i => c (k - i)", "fun i => c (k + i)"),
      HEX.replaceAll("Fin 6", "Fin 10"), // 4 ^ 10 colourings: past COLOR_ORBIT_MAX
      HEX.replace("Set.ncard", "Set.encard"),
      ": 2 + 2 = 4",
    ]) expect(colorOrbitShape(t), t).toBeUndefined();
  });

  it("counts 92 hexagons and 51 necklaces the way Burnside does", () => {
    expect(reps(6, 4, (c) => c.every((x, i) => x !== c[(i + 1) % 6]), true)).toHaveLength(92);
    expect(reps(5, 3, () => true, false)).toHaveLength(51);
    expect(codeDigits(273, 6, 4)).toEqual([0, 1, 0, 1, 0, 1]);
  });

  it("asks Lean for the representatives as one string", () => {
    const cmd = colorOrbitEvalCommand(colorOrbitShape(HEX)!);
    expect(cmd).toContain("abbrev Valid : (Fin 6 → Fin 4) → Prop := fun c => ∀ i : Fin 6, c i ≠ c (i + 1)");
    expect(cmd).toContain("toString (");
    expect(cmd).toContain("List.range 4096");
    expect(cmd.split("(").length).toBe(cmd.split(")").length);
    expect(parseCodes('"[273, 274, 275]"')).toEqual([273, 274, 275]);
    expect(parseCodes("[]")).toEqual([]);
    expect(parseCodes("[273, 274, ⋯]")).toBeUndefined();
  });

  it("writes the proof from the representatives", () => {
    const sc = colorOrbitScript(colorOrbitShape(HEX)!, [273, 274])!;
    expect(sc.startsWith("intro Valid Rot Ref Orbit")).toBe(true);
    expect(sc).toContain("let code : (Fin 6 → Fin 4) → ℕ := fun c => (c 0).val * 1024 + (c 1).val * 256 + (c 2).val * 64 + (c 3).val * 16 + (c 4).val * 4 + (c 5).val * 1");
    expect(sc).toContain("let RL : List ℕ := [273, 274]");
    expect(sc).toContain("(List.range 4096).all");
    expect(sc).toContain("oRef");
    expect(sc).not.toContain("sorry");
    const rot = colorOrbitScript(colorOrbitShape(NECK)!, [0, 1])!;
    expect(rot).not.toContain("oRef");
    expect(rot).not.toContain("Or.inl");
    // a let named like one of the proof's own steps: left to the other routes
    expect(colorOrbitScript(colorOrbitShape(NECK.replaceAll("Orbit", "B"))!, [0, 1])).toBeUndefined();
  });
});

describe("larger boards", () => {
  const beads = (n: number, k: number) =>
    `: let Valid : (Fin ${n} → Fin ${k}) → Prop := fun c => ∀ col : Fin ${k}, (Finset.univ.filter (fun i => c i = col)).card = ${n / k}; let Rot : Fin ${n} → (Fin ${n} → Fin ${k}) → (Fin ${n} → Fin ${k}) := fun j c => fun i => c (i + j); let Ref : Fin ${n} → (Fin ${n} → Fin ${k}) → (Fin ${n} → Fin ${k}) := fun j c => fun i => c (j - i); let Orbit : (Fin ${n} → Fin ${k}) → Set (Fin ${n} → Fin ${k}) := fun c => {d | Valid d ∧ ∃ j : Fin ${n}, d = Rot j c ∨ d = Ref j c}; Set.ncard {O : Set (Fin ${n} → Fin ${k}) | ∃ c : Fin ${n} → Fin ${k}, Valid c ∧ O = Orbit c} = 1493`;

  it("twelve beads in three colours are read (3 ^ 12 = 531 441 colourings); fifteen are not", () => {
    expect(colorOrbitShape(beads(12, 3))).toMatchObject({ n: 12, k: 3, total: 1493, valid: "Valid", rot: "Rot", ref: "Ref" });
    expect(colorOrbitEvalCommand(colorOrbitShape(beads(12, 3))!)).toContain("List.range 531441");
    expect(colorOrbitShape(beads(15, 3))).toBeUndefined();
  });
});
