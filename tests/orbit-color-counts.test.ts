import { describe, expect, it } from "vitest";
import { colorOrbitShape, equalCounts, COLOR_ORBIT_MAX } from "@/lib/lean/combinatorics/orbit-color";
import { colorOrbitCountScript, orbitNumbers } from "@/lib/lean/combinatorics/orbit-color-counts";
import { combinatorialFit } from "@/lib/lean/combinatorics";

const beads = (n: number, k: number, total: number, opts: { ref?: boolean; valid?: string } = {}) => {
  const ref = opts.ref ?? true;
  const valid = opts.valid ?? `fun c => ∀ col : Fin ${k}, (Finset.univ.filter (fun i => c i = col)).card = ${n / k}`;
  return `: let Valid : (Fin ${n} → Fin ${k}) → Prop := ${valid}; let Rot : Fin ${n} → (Fin ${n} → Fin ${k}) → (Fin ${n} → Fin ${k}) := fun j c => fun i => c (i + j); ${ref ? `let Ref : Fin ${n} → (Fin ${n} → Fin ${k}) → (Fin ${n} → Fin ${k}) := fun j c => fun i => c (j - i); ` : ""}let Orbit : (Fin ${n} → Fin ${k}) → Set (Fin ${n} → Fin ${k}) := fun c => {d | Valid d ∧ ∃ j : Fin ${n}, d = Rot j c${ref ? " ∨ d = Ref j c" : ""}}; Set.ncard {O : Set (Fin ${n} → Fin ${k}) | ∃ c : Fin ${n} → Fin ${k}, Valid c ∧ O = Orbit c} = ${total}`;
};

/** A colouring's images by the maps of the statement, as codes (place 0 the most significant digit). */
function images(x: number, n: number, k: number, ref: boolean): number[] {
  const c = Array.from({ length: n }, (_, i) => Math.floor(x / k ** (n - 1 - i)) % k);
  const code = (f: (i: number) => number) => Array.from({ length: n }, (_, i) => f(i)).reduce((a, d) => a * k + d, 0);
  const out: number[] = [];
  for (let j = 0; j < n; j++) out.push(code((i) => c[(i + j) % n]));
  if (ref) for (let j = 0; j < n; j++) out.push(code((i) => c[(((j - i) % n) + n) % n]));
  return out;
}

function reps(n: number, k: number, ref: boolean): number[] {
  const out: number[] = [];
  for (let x = 0; x < k ** n; x++) {
    const cnt = Array(k).fill(0);
    for (let i = 0; i < n; i++) cnt[Math.floor(x / k ** i) % k]++;
    if (cnt.every((c) => c === n / k) && Math.min(...orbitNumbers(x, n, k, ref)) === x) out.push(x);
  }
  return out;
}

describe("colour orbits with every colour used equally often", () => {
  it("recognises the condition, in the three ways of writing the count", () => {
    const s = colorOrbitShape(beads(12, 3, 1493))!;
    expect(equalCounts(s)).toBe(4);
    expect(equalCounts(colorOrbitShape(beads(6, 3, 11, { valid: "fun c => ∀ col : Fin 3, (Finset.filter (fun i => c i = col) Finset.univ).card = 2" }))!)).toBe(2);
    expect(equalCounts(colorOrbitShape(beads(6, 3, 11, { valid: "fun c => ∀ col : Fin 3, Finset.card (Finset.filter (fun i => c i = col) Finset.univ) = 2" }))!)).toBe(2);
    // not the same number for every colour times K = N; another condition
    expect(equalCounts(colorOrbitShape(beads(6, 3, 11, { valid: "fun c => ∀ col : Fin 3, (Finset.univ.filter (fun i => c i = col)).card = 3" }))!)).toBeUndefined();
    expect(equalCounts(colorOrbitShape(beads(6, 3, 92, { valid: "fun c => ∀ i : Fin 6, c i ≠ c (i + 1)" }))!)).toBeUndefined();
  });

  it("the size limit: 3 ^ 12 with equal counts is read; without them, or at 3 ^ 15, not", () => {
    expect(3 ** 12).toBeGreaterThan(COLOR_ORBIT_MAX);
    expect(colorOrbitShape(beads(12, 3, 1493))).toMatchObject({ n: 12, k: 3, total: 1493 });
    expect(combinatorialFit(beads(12, 3, 1493))).toBeGreaterThan(0);
    expect(colorOrbitShape(beads(12, 3, 1493, { valid: "fun c => ∀ i : Fin 12, c i ≠ c (i + 1)" }))).toBeUndefined();
    expect(colorOrbitShape(beads(15, 3, 1))).toBeUndefined();
  });

  it("the maps on numbers are the maps of the statement", () => {
    for (const [n, k] of [
      [6, 3],
      [8, 2],
      [5, 4],
    ]) {
      for (const x of [0, 1, 7, k ** n - 1, Math.floor(k ** n / 3), 123 % k ** n]) {
        expect(orbitNumbers(x, n, k, true), `${n} ${k} ${x}`).toEqual(images(x, n, k, true));
        expect(orbitNumbers(x, n, k, false)).toEqual(images(x, n, k, false));
      }
    }
  });

  it("counts 1493 bracelets of twelve beads, four of each of three colours", () => {
    expect(reps(12, 3, true)).toHaveLength(1493);
    expect(reps(6, 3, true)).toHaveLength(11);
    expect(reps(6, 2, false)).toHaveLength(4);
  });

  it("writes the proof: number work first, the walk in pieces, a table and a mask", () => {
    const s = colorOrbitShape(beads(6, 3, 11))!;
    const r = reps(6, 3, true);
    const script = colorOrbitCountScript(s, r, 81)!;
    const lines = script.split("\n");
    // the arithmetic and the kernel's work come before the statement's names are introduced
    const intro = lines.findIndex((l) => l.startsWith("intro Valid Rot Ref Orbit"));
    expect(intro).toBeGreaterThan(lines.findIndex((l) => l.startsWith("have hcov")));
    expect(lines.findIndex((l) => l.startsWith("have aR0"))).toBe(0);
    expect(script).toContain(`let RL : List ℕ := [${r.join(", ")}]`);
    expect(script).toContain("clear_value B BL RL");
    // 3 ^ 6 leaves in pieces of 81: nine pieces, each its own kernel check with its own table
    expect(script.match(/obtain ⟨tb\d+, hg\d+⟩ : ∃ tb, go tb 4 \d+ \d+ = true := ⟨0x[0-9a-f]+, by decide \+kernel⟩/g)).toHaveLength(9);
    // the weight of colour j is 7 ^ j (W = N + 1), two of each: 2 · (1 + 7 + 49)
    expect(script).toContain("wtR 6 y = 114");
    expect(script).toContain("have hV : ∀ c : Fin 6 → Fin 3, Valid c ↔ wtR 6 (code c) = 114");
    expect(script.trimEnd().endsWith("exact hlen")).toBe(true);
    // one piece when the board is small; no reflection, no ref0
    expect(colorOrbitCountScript(s, r)!.match(/obtain ⟨tb/g)).toHaveLength(1);
    const noRef = colorOrbitCountScript(colorOrbitShape(beads(6, 2, 4, { ref: false }))!, reps(6, 2, false))!;
    expect(noRef).not.toContain("ref0");
    expect(noRef).toContain("∃ e, e < 6 ∧");
  });

  it("no script for another condition, or when the statement uses one of the proof's names", () => {
    expect(colorOrbitCountScript(colorOrbitShape(beads(6, 3, 92, { valid: "fun c => ∀ i : Fin 6, c i ≠ c (i + 1)" }))!, [1])).toBeUndefined();
    expect(colorOrbitCountScript(colorOrbitShape(beads(6, 3, 11).replaceAll("Orbit", "hcov"))!, reps(6, 3, true))).toBeUndefined();
  });
});

describe("time for the long proof", () => {
  it("the stage's limit rises, the cascade stays away, and the budget asks for as much", async () => {
    const { longWrittenProofMs, planStages } = await import("@/lib/lean/prover-stages");
    const big = beads(12, 3, 1493);
    expect(longWrittenProofMs(big)).toBe(420_000);
    expect(longWrittenProofMs(beads(6, 3, 11))).toBeUndefined();
    const plan = planStages({ sessionId: "t", theoremName: "t", theoremType: big, useMathlib: true });
    expect(plan[0].stage.id).toBe("combinatorics");
    expect(plan.map((x) => x.stage.id)).not.toContain("hammer");
    expect(plan[0].stage.limitMs({ sessionId: "t", theoremName: "t", theoremType: big, useMathlib: true })).toBe(420_000);
    expect(plan[0].stage.limitMs()).toBe(180_000);
    const small = planStages({ sessionId: "t", theoremName: "t", theoremType: beads(6, 3, 11), useMathlib: true });
    expect(small.map((x) => x.stage.id)).toContain("hammer");
  });
});

describe("the formalizer's preference", () => {
  it("a colour-orbit statement counts as one the program reads; the image-of-filters form does not", async () => {
    const { programReads } = await import("@/lib/lean/prover-stages");
    expect(programReads(beads(12, 3, 1493))).toBe(true);
    expect(programReads(beads(6, 3, 11))).toBe(true);
    expect(programReads(": ((Finset.univ.filter (fun c : Fin 12 → Fin 3 => ∀ col : Fin 3, (Finset.univ.filter (fun i : Fin 12 => c i = col)).card = 4)).image (fun c : Fin 12 → Fin 3 => Finset.univ.filter (fun d : Fin 12 → Fin 3 => (∀ col : Fin 3, (Finset.univ.filter (fun i : Fin 12 => d i = col)).card = 4) ∧ ∃ j : Fin 12, d = (fun i => c (i + j)) ∨ d = (fun i => c (j - i))))).card = 1493")).toBe(false);
  });
});

describe("a proof that carries its tables", () => {
  it("is longer than the usual source limit at twelve beads, and the caller may ask for more", async () => {
    const { sanitizeLeanSource } = await import("@/lib/lean/sanitize");
    const script = colorOrbitCountScript(colorOrbitShape(beads(12, 3, 1493))!, reps(12, 3, true))!;
    expect(script.length).toBeGreaterThan(200_000);
    expect(script.length).toBeLessThan(2_000_000);
    const source = `import Mathlib\n\ntheorem t ${beads(12, 3, 1493)} := by\n${script
      .split("\n")
      .map((l) => `  ${l}`)
      .join("\n")}\n`;
    expect(sanitizeLeanSource(source).ok).toBe(false);
    expect(sanitizeLeanSource(source, 2_000_000).ok).toBe(true);
  });

  it("is not kept in the proof memory", async () => {
    const { PROOF_MEMORY_MAX_CHARS } = await import("@/lib/lean/proof-memory");
    expect(PROOF_MEMORY_MAX_CHARS).toBeLessThan(200_000);
  });
});
