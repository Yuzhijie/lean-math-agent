import { describe, expect, it } from "vitest";
import { flipCycleCount, flipCycleScripts, flipCycleShape } from "@/lib/lean/flip-cycle";

const st = (n: number, value: string, cond = "x = i - 1 ∨ x = i ∨ x = i + 1") =>
  `: let Board := Fin ${n} → Bool; let initial : Board := fun _ => false; let Step : Board → Board → Prop := fun s t => ∃ i : Fin ${n}, t = fun x => if ${cond} then !s x else s x; let Reach : Board → Board → Prop := Relation.ReflTransGen Step; Set.ncard {b : Board | Reach initial b} = ${value}`;
const SESSION = st(2025, "2 ^ 2023");
const THREE_LETS =
  "let B := Fin 7 → Bool\n  let z : B := fun _ => false\n  let St : B → B → Prop := fun u v => ∃ j : Fin 7, v = fun k => if k = j + 1 ∨ k = j ∨ k = j - 1 then !u k else u k\n  {c | Relation.ReflTransGen St z c}.ncard = 2 ^ 7";

describe("three neighbouring cells flipped on a circle", () => {
  it("counts the boards reached", () => {
    expect(flipCycleCount(3)).toBe(BigInt(2));
    expect(flipCycleCount(6)).toBe(BigInt(16));
    expect(flipCycleCount(7)).toBe(BigInt(128));
    expect(flipCycleCount(2025)).toBe(BigInt(2) ** BigInt(2023));
  });

  it("reads the statement however its names and lets are written", () => {
    expect(flipCycleShape(SESSION)).toEqual({ n: 2025, value: BigInt(2) ** BigInt(2023), order: [-1, 0, 1], namedReach: true });
    expect(flipCycleShape(THREE_LETS)).toEqual({ n: 7, value: BigInt(128), order: [1, 0, -1], namedReach: false });
    expect(flipCycleShape(st(6, "16"))?.value).toBe(BigInt(16));
  });

  it("does not read other processes", () => {
    for (const t of [
      st(2025, "2 ^ 2023", "x = i ∨ x = i + 1"), // two cells
      st(2025, "2 ^ 2023", "x = i - 1 ∨ x = i ∨ x = i + 2"),
      st(2025, "2 ^ 2023", "x = i ∨ x = i ∨ x = i + 1"),
      st(2, "4"),
      SESSION.replace("fun _ => false", "fun _ => true"),
      SESSION.replace("Fin 2025, t", "Fin 2024, t"),
      SESSION.replace("= 2 ^ 2023", "≤ 2 ^ 2023"),
      "(n : ℕ) : n + 0 = n",
    ]) {
      expect(flipCycleShape(t)).toBeUndefined();
      expect(flipCycleScripts(t)).toEqual([]);
    }
  });

  it("writes no script for a wrong count", () => {
    expect(flipCycleShape(st(2025, "2 ^ 2024"))).toBeDefined();
    expect(flipCycleScripts(st(2025, "2 ^ 2024"))).toEqual([]);
    expect(flipCycleScripts(st(6, "64"))).toEqual([]);
    expect(flipCycleScripts(st(7, "2 ^ 5"))).toEqual([]);
  });

  it("writes the kernel argument when 3 divides n and the injectivity argument otherwise", () => {
    const [d] = flipCycleScripts(SESSION);
    expect(d.startsWith("intro Board initial Step Reach\n")).toBe(true);
    expect(d).toContain("Nat.card L.ker = 4");
    expect(d).toContain("(x.val + 2024) % 2025");
    expect(d).toContain("2 ^ 2023");
    expect(d).not.toMatch(/«|sorry/);
    const [e] = flipCycleScripts(THREE_LETS);
    expect(e.startsWith("intro Board initial Step\nlet Reach : Board → Board → Prop := Relation.ReflTransGen Step\n")).toBe(true);
    expect(e).toContain("Function.Injective L");
    expect(e).toContain("if x = i + 1 ∨ x = i ∨ x = i - 1 then");
    expect(e).toContain("c ⟨6, by norm_num⟩ = a :=");
    expect(e).toContain("c ⟨5, by norm_num⟩ = a + b :=");
    expect(e).not.toMatch(/«|sorry/);
  });
});
