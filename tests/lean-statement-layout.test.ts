import { describe, expect, it } from "vitest";
import { layoutLeanStatement } from "@/lib/lean-statement-layout";

const squeeze = (s: string) => s.replace(/\s+/g, "");

describe("a Lean statement laid out for reading", () => {
  it("puts each hypothesis on its own line", () => {
    const s = "theorem t (a b : ℝ) (h : 0 < a) (hb : a < b) : a ^ 2 < b ^ 2 := by sorry";
    expect(layoutLeanStatement(s)).toBe("theorem t\n    (a b : ℝ)\n    (h : 0 < a)\n    (hb : a < b) :\n    a ^ 2 < b ^ 2 := by sorry");
  });

  it("puts each let on its own line", () => {
    const s = "theorem board : let initial : Multiset ℤ := (Multiset.range 10).map (fun n : ℕ => (n : ℤ) + 1); let step : Multiset ℤ → Multiset ℤ → Prop := fun s t => ∃ a b : ℤ, a ∈ s; let reach := Relation.ReflTransGen step; {z : ℤ | reach initial ({z} : Multiset ℤ)} = {6874655287} := by sorry";
    const out = layoutLeanStatement(s);
    expect(out.split("\n")).toHaveLength(5);
    expect(out.split("\n")[0]).toBe("theorem board :");
    expect(out.split("\n")[2]).toMatch(/^ {4}let step /);
    expect(squeeze(out)).toBe(squeeze(s));
  });

  it("leaves a short statement on one line", () => {
    expect(layoutLeanStatement("theorem t (n : ℕ) : n + 0 = n := by sorry")).toBe("theorem t (n : ℕ) : n + 0 = n := by sorry");
    expect(layoutLeanStatement("theorem t : 2 + 2 = 4 := by sorry")).toBe("theorem t : 2 + 2 = 4 := by sorry");
  });

  it("changes white space only, whatever the text", () => {
    for (const s of [
      "theorem t {α : Type} [Fintype α] (f : α → α) (h : ∀ x, f (f x) = x) : Function.Bijective f := by sorry",
      "theorem acute (O H : ℝ × ℝ) (hO1 : (O.1 - 0)^2 + (O.2 - 0)^2 = (O.1 - 5)^2 + (O.2 - 0)^2) (hH1 : (H.1 - 0) * (7/2 - 5) = 0) : Real.sqrt ((O.1 - H.1)^2 + (O.2 - H.2)^2) = 2 := by sorry",
      "theorem broken (a : ℕ",
      "theorem noproof (a : ℕ) (b : ℕ) := by sorry",
      ": ∀ n : ℕ, 0 ≤ n",
      "example (a b c : ℝ) (h : a < b) (h2 : b < c) : a < c := by sorry",
    ]) {
      expect(squeeze(layoutLeanStatement(s))).toBe(squeeze(s));
    }
    expect(layoutLeanStatement("example (a b c : ℝ) (h : a < b) (h2 : b < c) : a < c := by sorry").split("\n")[0]).toBe("example");
  });
});
