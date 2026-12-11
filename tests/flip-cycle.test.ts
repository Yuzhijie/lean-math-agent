import { describe, expect, it } from "vitest";
import { flipCycleCount, flipCycleGeneralScripts, flipCycleGeneralShape, flipCycleScripts, flipCycleShape } from "@/lib/lean/flip-cycle";

const st = (n: number, value: string, cond = "x = i - 1 ∨ x = i ∨ x = i + 1") =>
  `: let Board := Fin ${n} → Bool; let initial : Board := fun _ => false; let Step : Board → Board → Prop := fun s t => ∃ i : Fin ${n}, t = fun x => if ${cond} then !s x else s x; let Reach : Board → Board → Prop := Relation.ReflTransGen Step; Set.ncard {b : Board | Reach initial b} = ${value}`;
const SESSION = st(2025, "2 ^ 2023");
const THREE_LETS =
  "let B := Fin 7 → Bool\n  let z : B := fun _ => false\n  let St : B → B → Prop := fun u v => ∃ j : Fin 7, v = fun k => if k = j + 1 ∨ k = j ∨ k = j - 1 then !u k else u k; {c | Relation.ReflTransGen St z c}.ncard = 2 ^ 7";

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

const G_SESSION = "(n : ℕ) (hn : 3 ≤ n) : let Step : (Fin n → Bool) → (Fin n → Bool) → Prop := fun s t => ∃ i : Fin n, t = (fun x : Fin n => if (x.val = i.val ∨ x.val = (i.val + 1) % n ∨ x.val = (i.val + n - 1) % n) then !(s x) else s x); let Reach : (Fin n → Bool) → (Fin n → Bool) → Prop := Relation.ReflTransGen Step; let initial : Fin n → Bool := fun _ => false; (3 ∣ n → Set.ncard {b : Fin n → Bool | Reach initial b} = 2 ^ (n - 2)) ∧ (¬ 3 ∣ n → Set.ncard {b : Fin n → Bool | Reach initial b} = 2 ^ n)";
const G_IF = "(m : ℕ) (hm : 3 ≤ m) : let Board := Fin m → Bool; let start : Board := fun _ => false; let Move : Board → Board → Prop := fun u v => ∃ j : Fin m, v = fun k => if k.val = (j.val + m - 1) % m ∨ k.val = j.val ∨ k.val = (j.val + 1) % m then !u k else u k; {c | Relation.ReflTransGen Move start c}.ncard = if 3 ∣ m then 2 ^ (m - 2) else 2 ^ m";
const G_MOD = "(n : ℕ) (hn : 2 < n) : let initial : Fin n → Bool := fun _ => false; let Step : (Fin n → Bool) → (Fin n → Bool) → Prop := fun s t => ∃ i : Fin n, t = fun x => if x.val = (i.val + 1) % n ∨ x.val = (i.val + n - 1) % n ∨ x.val = i.val then !s x else s x; let Reach : (Fin n → Bool) → (Fin n → Bool) → Prop := Relation.ReflTransGen Step; (n % 3 ≠ 0 → Set.ncard {b : Fin n → Bool | Reach initial b} = 2 ^ n) ∧ (n % 3 = 0 → Set.ncard {b : Fin n → Bool | Reach initial b} = 2 ^ (n - 2))";

describe("three neighbouring cells flipped on a circle of any length n", () => {
  it("reads the statement however its lets, cells and conclusion are written", () => {
    expect(flipCycleGeneralShape(G_SESSION)).toEqual({ n: "n", hn: "hn", lets: ["step", "reach", "initial"], order: [0, 1, -1], conclusion: "and", mod: false });
    expect(flipCycleGeneralShape(G_IF)).toEqual({ n: "m", hn: "hm", lets: ["board", "initial", "step"], order: [-1, 0, 1], conclusion: "if", mod: false });
    expect(flipCycleGeneralShape(G_MOD)).toEqual({ n: "n", hn: "hn", lets: ["initial", "step", "reach"], order: [1, -1, 0], conclusion: "and_swapped", mod: true });
  });

  it("does not read another formula, another move or another bound", () => {
    for (const t of [
      G_SESSION.replace("= 2 ^ (n - 2))", "= 2 ^ (n - 1))"),
      G_SESSION.replace("= 2 ^ n)", "= 2 ^ (n - 1))"),
      G_SESSION.replace("(3 ∣ n →", "(2 ∣ n →"),
      G_SESSION.replace("(hn : 3 ≤ n)", "(hn : 1 ≤ n)"),
      G_SESSION.replace(" ∨ x.val = (i.val + n - 1) % n", ""),
      G_SESSION.replace("(i.val + 1) % n", "(i.val + 2) % n"),
      G_SESSION.replace("fun _ => false", "fun _ => true"),
      // the fixed-n statement belongs to the other reader
      ": let Board := Fin 2025 → Bool; let initial : Board := fun _ => false; let Step : Board → Board → Prop := fun s t => ∃ i : Fin 2025, t = fun x => if x = i - 1 ∨ x = i ∨ x = i + 1 then !s x else s x; let Reach : Board → Board → Prop := Relation.ReflTransGen Step; Set.ncard {b : Board | Reach initial b} = 2 ^ 2023",
    ]) {
      expect(flipCycleGeneralShape(t)).toBeUndefined();
      expect(flipCycleGeneralScripts(t)).toEqual([]);
    }
    expect(flipCycleShape(G_SESSION)).toBeUndefined();
  });

  it("writes one script: its own names, the cells in the statement's order, a glue for the conclusion", () => {
    const [a] = flipCycleGeneralScripts(G_SESSION);
    expect(a.startsWith("revert hn\nrevert n\nintro n hn\nintro Step Reach initial\nhave hn : 3 ≤ n := by omega\n")).toBe(true);
    expect(a).toContain("if (x.val = i.val ∨ x.val = (i.val + 1) % n ∨ x.val = (i.val + n - 1) % n) then");
    expect(a).toContain("simp only [if_pos (Or.inl a), if_neg b, if_pos a, if_neg c]");
    expect(a.trimEnd().endsWith("exact ⟨fun h => res.1 h, fun h => res.2 h⟩")).toBe(true);
    expect(a).not.toMatch(/«|sorry/);
    const [b] = flipCycleGeneralScripts(G_IF);
    expect(b.startsWith("revert hm\nrevert m\nintro n hn\nintro Board initial Step\nlet Reach : (Fin n → Bool) → (Fin n → Bool) → Prop := Relation.ReflTransGen Step\n")).toBe(true);
    expect(b).toContain("if (x.val = (i.val + n - 1) % n ∨ x.val = i.val ∨ x.val = (i.val + 1) % n) then");
    expect(b).toContain("simp only [if_pos (Or.inr (Or.inl a)), if_neg b, if_pos a, if_neg c]");
    expect(b).toContain("simp only [if_neg (not_or.2 ⟨c, not_or.2 ⟨a, b⟩⟩), if_neg b, if_neg a, if_neg c]");
    expect(b.trimEnd().endsWith("split_ifs with h\n· exact res.1 h\n· exact res.2 h")).toBe(true);
    const [c] = flipCycleGeneralScripts(G_MOD);
    expect(c.trimEnd().endsWith("exact ⟨fun h => res.2 (fun d => h (Nat.mod_eq_zero_of_dvd d)), fun h => res.1 (Nat.dvd_of_mod_eq_zero h)⟩")).toBe(true);
  });
});
