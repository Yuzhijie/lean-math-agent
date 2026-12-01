import { describe, expect, it } from "vitest";
import { combinatorialFit, writtenCount } from "@/lib/lean/combinatorics";
import { dualFamily, toggleEvalCommand, toggleScript, toggleShape } from "@/lib/lean/combinatorics/toggle";

// the statement of the session this route was written for
const SESSION =
  ": let Board := Fin 5 → Fin 5 → Bool; let initial : Board := fun _ _ => false; let row0 : Fin 4 → Fin 5 := fun i => ⟨i.val, by omega⟩; let row1 : Fin 4 → Fin 5 := fun i => ⟨i.val + 1, by omega⟩; let Step : Board → Board → Prop := fun s t => ∃ i j : Fin 4, t = fun x y => if (x = row0 i ∨ x = row1 i) ∧ (y = row0 j ∨ y = row1 j) then Bool.not (s x y) else s x y; let Reach : Board → Board → Prop := Relation.ReflTransGen Step; letI : DecidablePred (fun b : Board => Reach initial b) := fun b => Classical.propDecidable (Reach initial b); (Finset.univ.filter (fun b : Board => Reach initial b)).card = 65536";
const SMALL = (count: string) =>
  `: let Board := Fin 2 → Fin 3 → Bool; let initial : Board := fun _ _ => false; let Step : Board → Board → Prop := fun s t => ∃ (i : Fin 2) (j : Fin 3), t = fun x y => if x = i ∧ j.val ≤ y.val then !(s x y) else s x y; let Reach : Board → Board → Prop := Relation.ReflTransGen Step; ${count}`;

/** the cells of the 2 × 2 blocks of an n × n board, as x · n + y */
const blocks = (n: number) => Array.from({ length: (n - 1) ** 2 }, (_, k) => [0, 1].flatMap((dx) => [0, 1].map((dy) => (Math.floor(k / (n - 1)) + dx) * n + (k % (n - 1)) + dy)));

describe("boards reached by moves that switch fixed cells", () => {
  it("reads the session's statement: the board, the moves, the helper lets, the count", () => {
    const sh = toggleShape(SESSION)!;
    expect(sh).toMatchObject({ board: "Board", initial: "initial", step: "Step", reach: "Reach", rows: 5, cols: 5, a: 4, b: 4, s: "s", i: "i", j: "j", x: "x", y: "y", neg: "Bool.not (s x y)", count: "filter", total: 65536n });
    expect(sh.names).toEqual(["Board", "initial", "row0", "row1", "Step", "Reach"]); // the letI is no binder
    expect(sh.helpers.map((h) => h.name)).toEqual(["row0", "row1"]);
    expect(writtenCount(SESSION)).toBe(true);
    expect(combinatorialFit(SESSION)).toBe(2);
  });

  it("reads the other ways of writing the moves and the count", () => {
    expect(toggleShape(SMALL("Set.ncard {b : Board | Reach initial b} = 64"))).toMatchObject({ rows: 2, cols: 3, a: 2, b: 3, neg: "!(s x y)", count: "ncard", total: 64n });
    expect(toggleShape(SMALL("Nat.card {b : Board // Reach initial b} = 2 ^ 6"))).toMatchObject({ count: "natcard", total: 64n, totalText: "2 ^ 6" });
  });

  it("asks Lean which cells each move switches, with the statement's own helpers", () => {
    const cmd = toggleEvalCommand(toggleShape(SESSION)!);
    expect(cmd).toContain("let row0 : Fin 4 → Fin 5 := fun i => ⟨i.val, by omega⟩; let row1");
    expect(cmd).toContain("(List.finRange 4).flatMap fun i => (List.finRange 4).map fun j =>");
    expect(cmd).toContain("then some (x.val * 5 + y.val) else none : List (List ℕ))");
  });

  it("finds for every move a set of cells that meets it in an odd number and every other move in an even number", () => {
    const moves = blocks(5);
    const d = dualFamily(moves, 25);
    if (!("dual" in d)) throw new Error("dependent");
    const odd = (a: number[], b: number[]) => a.filter((c) => b.includes(c)).length % 2 === 1;
    for (let i = 0; i < 16; i++) for (let j = 0; j < 16; j++) expect(odd(d.dual[i], moves[j])).toBe(i === j);
  });

  it("says the rank when the moves are dependent (a row and a column through a cell of a 3 × 3 board: 5, not 9)", () => {
    const cross = Array.from({ length: 9 }, (_, k) => Array.from({ length: 9 }, (_, c) => c).filter((c) => Math.floor(c / 3) === Math.floor(k / 3) || c % 3 === k % 3));
    expect(dualFamily(cross, 9)).toEqual({ rank: 5 });
  });

  it("writes the proof: the general lemma, the boards as vectors, the statement's own move, the dual family for the kernel", () => {
    const sh = toggleShape(SESSION)!;
    const d = dualFamily(blocks(5), 25) as { dual: number[][] };
    const lines = toggleScript(sh, d.dual).split("\n");
    expect(lines[0]).toBe("intro Board initial row0 row1 Step Reach");
    expect(lines).toContain("let v_ : Fin 4 × Fin 4 → Fin 5 × Fin 5 → ZMod 2 := fun m c => if (c.1 = row0 m.1 ∨ c.1 = row1 m.1) ∧ (c.2 = row0 m.2 ∨ c.2 = row1 m.2) then 1 else 0");
    expect(lines).toContain("    τ_ (fun x y => if (x = row0 m.1 ∨ x = row1 m.1) ∧ (y = row0 m.2 ∨ y = row1 m.2) then Bool.not (s x y) else s x y) c = τ_ s c + v_ m c := by");
    expect(lines).toContain("  simp only [v_, D_, row0, row1]");
    expect(lines).toContain("have hc_ := tg_ (Fin 5 × Fin 5) (Fin 4 × Fin 4) Board τ_ v_ D_ Step initial h0_ hfwd_ hbwd_ hdual_");
    expect(lines).toContain("have e_ : (65536 : ℕ) = 2 ^ (4 * 4) := by norm_num");
    expect(lines.join("\n")).not.toMatch(/sorry|native_decide/);
  });

  it("is not for other statements", () => {
    expect(toggleShape(": (Finset.univ.filter (fun b : Fin 3 → Bool => b 0 = true)).card = 4")).toBeUndefined();
    // a board that does not start all off, a move that sets instead of switching, a let named like the proof's own
    expect(toggleShape(SMALL("Set.ncard {b : Board | Reach initial b} = 64").replace("fun _ _ => false", "fun _ _ => true"))).toBeUndefined();
    expect(toggleShape(SMALL("Set.ncard {b : Board | Reach initial b} = 64").replace("!(s x y)", "true"))).toBeUndefined();
    expect(toggleShape(SESSION.replace(/row0/g, "v_"))).toBeUndefined();
  });
});
