/**
 * "How many boards can be reached?" — a board of cells that are on or off, every move switches a
 * fixed set of cells (a session: a 5 × 5 board, a move flips a 2 × 2 block; 65536 boards — the
 * finite route could not decide it over 2²⁵ boards, and the decomposition's three pieces, "every
 * choice of moves is reached", "two choices give two boards", "every reached board is a choice",
 * were each the whole of an argument).
 *
 * The argument, written once for every such statement (TOGGLE_LEMMA): the boards are the vectors
 * of (ZMod 2)^cells, a move adds its vector, so the reached boards are exactly the span of the
 * moves' vectors (one direction by induction along the moves, the other by Submodule.span_induction
 * and the fact that a move can be made from every board), and a span of n independent vectors over
 * a field of two elements has 2ⁿ members (Module.card_eq_pow_finrank, finrank_span_eq_card).
 * Independence is shown by a dual family: for each move a set of cells that meets its own move in
 * an odd number of cells and every other move in an even number — found by the program (Gaussian
 * elimination over GF(2) on the moves Lean lists), checked by the kernel.
 *
 * Read: `let Board := Fin R → Fin C → Bool; let initial : Board := fun _ _ => false; [helper lets;]
 * let Step : Board → Board → Prop := fun s t => ∃ i j : Fin A, t = fun x y => if COND then !s x y
 * else s x y; let Reach := Relation.ReflTransGen Step; [letI …;] COUNT = N`, the count as the card
 * of a filter over the boards, `Set.ncard {b | Reach initial b}` or `Nat.card {b // Reach initial b}`.
 */
import { splitLets, squash, stripParens, topIndex, type LetDef } from "./lets";

export interface ToggleShape {
  board: string;
  initial: string;
  step: string;
  reach: string;
  /** every let's name in the statement's order (the proof introduces them), and the helpers' names */
  names: string[];
  helpers: LetDef[];
  rows: number;
  cols: number;
  /** the moves' index ranges: `∃ i j : Fin A` (both A) or one range each */
  a: number;
  b: number;
  /** the names bound in Step: the two boards, the move's indices, the cell */
  s: string;
  i: string;
  j: string;
  x: string;
  y: string;
  cond: string;
  /** how the statement writes the switched cell (`Bool.not (s x y)`, `!s x y`) */
  neg: string;
  count: "filter" | "ncard" | "natcard";
  total: bigint;
  /** the number as the statement writes it (65536, 2 ^ 16) */
  totalText: string;
}

const ID = String.raw`[A-Za-z_][\w']*`;
/** Names the proof binds itself. */
const OWN = new Set(["tg_", "τ_", "v_", "D_", "h0_", "hcell_", "hfwd_", "hbwd_", "hdual_", "hc_", "h11_", "hk_", "e_"]);

function wordReplace(text: string, from: string, to: string): string {
  return text.replace(new RegExp(String.raw`(?<![\w'.])${from}(?![\w'])`, "g"), to);
}

export function toggleShape(theoremType: string): ToggleShape | undefined {
  const parts = splitLets(theoremType);
  if (!parts) return undefined;
  const { lets } = parts;
  let body = parts.body;
  // an instance for the count (`letI : DecidablePred … := …;`) is no binder of the goal
  const inst = /^(letI|haveI) /.exec(body);
  if (inst) {
    const semi = topIndex(body, ";");
    if (semi < 0) return undefined;
    body = body.slice(semi + 1).trim();
  }
  body = stripParens(body);
  const boardLet = lets.find((l) => /^Fin \d+ → Fin \d+ → Bool$/.test(l.value));
  if (!boardLet) return undefined;
  const [rows, cols] = boardLet.value.match(/\d+/g)!.map(Number);
  const board = boardLet.name;
  const initialLet = lets.find((l) => l.type === board && /^fun _ _ => false$/.test(l.value));
  const stepLet = lets.find((l) => l.type === `${board} → ${board} → Prop`);
  if (!initialLet || !stepLet) return undefined;
  const reachLet = lets.find((l) => l.value === `Relation.ReflTransGen ${stepLet.name}`);
  if (!reachLet) return undefined;
  const m =
    new RegExp(String.raw`^fun (${ID}) (${ID}) => ∃ (${ID}) (${ID}) : Fin (\d+), \2 = fun (${ID}) (${ID}) => if (.+) then (.+) else \1 \6 \7$`).exec(stepLet.value) ??
    undefined;
  let s: string, i: string, j: string, x: string, y: string, cond: string, neg: string, a: number, b: number;
  if (m) {
    [, s, , i, j] = m;
    a = b = Number(m[5]);
    [x, y, cond, neg] = [m[6], m[7], m[8], m[9]];
  } else {
    const two = new RegExp(
      String.raw`^fun (${ID}) (${ID}) => ∃ \(?(${ID}) : Fin (\d+)\)?,? ?∃? ?\(?(${ID}) : Fin (\d+)\)?, \2 = fun (${ID}) (${ID}) => if (.+) then (.+) else \1 \7 \8$`,
    ).exec(stepLet.value);
    if (!two) return undefined;
    [, s, , i] = two;
    a = Number(two[4]);
    j = two[5];
    b = Number(two[6]);
    [x, y, cond, neg] = [two[7], two[8], two[9], two[10]];
  }
  if (![`Bool.not (${s} ${x} ${y})`, `!${s} ${x} ${y}`, `!(${s} ${x} ${y})`, `not (${s} ${x} ${y})`, `(${s} ${x} ${y}).not`].includes(neg)) return undefined;
  const R = reachLet.name;
  const I = initialLet.name;
  const reached = String.raw`${R} ${I} (${ID})`;
  let count: ToggleShape["count"];
  let totalText: string | undefined;
  let mm: RegExpExecArray | null;
  if ((mm = new RegExp(String.raw`^\((?:Finset\.univ\.filter \(fun (${ID})(?: : ${board})? => ${reached}\)|Finset\.filter \(fun (${ID})(?: : ${board})? => ${reached}\) Finset\.univ)\)\.card = (.+)$`).exec(body))) {
    count = "filter";
    totalText = mm[mm.length - 1];
  } else if ((mm = new RegExp(String.raw`^(?:Set\.ncard \{(${ID})(?: : ${board})? \| ${reached}\}|\{(${ID})(?: : ${board})? \| ${reached}\}\.ncard) = (.+)$`).exec(body))) {
    count = "ncard";
    totalText = mm[mm.length - 1];
  } else if ((mm = new RegExp(String.raw`^Nat\.card \{(${ID})(?: : ${board})? // ${reached}\} = (.+)$`).exec(body))) {
    count = "natcard";
    totalText = mm[mm.length - 1];
  } else return undefined;
  const t = stripParens(totalText!).replace(/ : ℕ$/, "");
  const pw = /^(\d+) \^ (\d+)$/.exec(t);
  const total = /^\d+$/.test(t) ? BigInt(t) : pw && Number(pw[2]) < 200 ? BigInt(pw[1]) ** BigInt(pw[2]) : undefined;
  if (total === undefined) return undefined;
  const names = lets.map((l) => l.name);
  if (names.some((n) => OWN.has(n)) || [s, i, j, x, y].some((n) => ["m", "c"].includes(n))) return undefined;
  const helpers = lets.filter((l) => ![boardLet, initialLet, stepLet, reachLet].includes(l));
  if (rows * cols > 64 || a * b > 64 || rows < 1 || cols < 1 || a < 1 || b < 1) return undefined;
  return { board, initial: I, step: stepLet.name, reach: R, names, helpers, rows, cols, a, b, s, i, j, x, y, cond, neg, count, total, totalText: t };
}

/** Lean lists, for every move (in the order i, then j), the cells it switches (as x · C + y). */
export function toggleEvalCommand(sh: ToggleShape): string {
  const helpers = sh.helpers.map((l) => `let ${l.name}${l.type ? ` : ${l.type}` : ""} := ${l.value}; `).join("");
  return `#eval (${helpers}(List.finRange ${sh.a}).flatMap fun ${sh.i} => (List.finRange ${sh.b}).map fun ${sh.j} => (List.finRange ${sh.rows}).flatMap fun ${sh.x} => (List.finRange ${sh.cols}).filterMap fun ${sh.y} => if ${sh.cond} then some (${sh.x}.val * ${sh.cols} + ${sh.y}.val) else none : List (List ℕ))`;
}

/**
 * For moves given by the cells they switch: a dual family — per move a set of cells meeting that
 * move in an odd number of cells and every other move in an even number — or the rank when the
 * moves are dependent (no such family then).
 */
export function dualFamily(moves: number[][], cells: number): { dual: number[][] } | { rank: number } {
  const n = moves.length;
  // rows: the move's cells, then (above bit `cells`) which original moves were added into the row
  const rowsBits = moves.map((mv, k) => mv.reduce((acc, c) => acc | (1n << BigInt(c)), 0n) | (1n << BigInt(cells + k)));
  const pivots: number[] = [];
  let r = 0;
  for (let col = 0; col < cells && r < n; col++) {
    const bit = 1n << BigInt(col);
    const p = rowsBits.findIndex((row, k) => k >= r && row & bit);
    if (p < 0) continue;
    [rowsBits[r], rowsBits[p]] = [rowsBits[p], rowsBits[r]];
    for (let k = 0; k < n; k++) if (k !== r && rowsBits[k] & bit) rowsBits[k] ^= rowsBits[r];
    pivots.push(col);
    r++;
  }
  if (r < n) return { rank: r };
  // E[s][i] = bit (cells + i) of row s; the set for move i: the pivot cells p_s with E[s][i] = 1
  const dual = moves.map((_, i) => pivots.filter((_, s2) => rowsBits[s2] & (1n << BigInt(cells + i))));
  return { dual };
}

/** The general fact, for any cells κ, moves ι and boards B ≃ (κ → ZMod 2). */
export const TOGGLE_LEMMA = `have tg_ : ∀ (κ ι B : Type) [Fintype κ] [DecidableEq κ] [Fintype ι] [DecidableEq ι] (τ : B ≃ (κ → ZMod 2)) (v : ι → κ → ZMod 2)
    (D : ι → Finset κ) (R : B → B → Prop) (b0 : B), τ b0 = 0 →
    (∀ s t, R s t → ∃ m, τ t = τ s + v m) →
    (∀ s m, ∃ t, R s t ∧ τ t = τ s + v m) →
    (∀ m m', ∑ c ∈ D m, v m' c = if m' = m then 1 else 0) →
    Nat.card {b // Relation.ReflTransGen R b0 b} = 2 ^ Fintype.card ι := by
  intro κ ι B _ _ _ _ τ v D R b0 h0 hfwd hbwd hdual
  classical
  have hli : LinearIndependent (ZMod 2) v := by
    rw [Fintype.linearIndependent_iff]
    intro g hg i
    have h1 : ∑ c ∈ D i, (∑ j, g j • v j) c = 0 := by rw [hg]; simp
    have h2 : ∑ c ∈ D i, (∑ j, g j • v j) c = ∑ j, g j * ∑ c ∈ D i, v j c := by
      simp only [Finset.sum_apply, Pi.smul_apply, smul_eq_mul]
      rw [Finset.sum_comm]
      simp only [Finset.mul_sum]
    rw [h2] at h1
    simp only [hdual, mul_ite, mul_one, mul_zero, Finset.sum_ite_eq', Finset.mem_univ, if_true] at h1
    exact h1
  have hreach : ∀ b, Relation.ReflTransGen R b0 b ↔ τ b ∈ Submodule.span (ZMod 2) (Set.range v) := by
    intro b
    constructor
    · intro h
      induction h with
      | refl => rw [h0]; exact Submodule.zero_mem _
      | tail _ hst ih =>
        obtain ⟨m, hm⟩ := hfwd _ _ hst
        rw [hm]
        exact Submodule.add_mem _ ih (Submodule.subset_span ⟨m, rfl⟩)
    · intro h
      have htr : ∀ x ∈ Submodule.span (ZMod 2) (Set.range v), ∀ s, Relation.ReflTransGen R s (τ.symm (τ s + x)) := by
        intro x hx
        induction hx using Submodule.span_induction with
        | mem x hx =>
          obtain ⟨m, rfl⟩ := hx
          intro s
          obtain ⟨t, hst, ht⟩ := hbwd s m
          have : τ.symm (τ s + v m) = t := by rw [← ht]; simp
          rw [this]
          exact Relation.ReflTransGen.single hst
        | zero => intro s; simp; exact Relation.ReflTransGen.refl
        | add x y _ _ ihx ihy =>
          intro s
          have := (ihx s).trans (ihy (τ.symm (τ s + x)))
          simpa [add_assoc] using this
        | smul a x _ ih =>
          intro s
          have ha : a = 0 ∨ a = 1 := by revert a; decide
          rcases ha with rfl | rfl
          · simp; exact Relation.ReflTransGen.refl
          · simpa using ih s
      have := htr _ h b0
      simpa [h0] using this
  have e : {b // Relation.ReflTransGen R b0 b} ≃ ↥(Submodule.span (ZMod 2) (Set.range v)) :=
    Equiv.subtypeEquiv τ hreach
  rw [Nat.card_congr e, Nat.card_eq_fintype_card, Module.card_eq_pow_finrank (K := ZMod 2), finrank_span_eq_card hli]
  simp`;

/** The proof, given the dual family (cells as x · C + y, one list per move in Lean's order). */
export function toggleScript(sh: ToggleShape, dual: number[][]): string {
  const { rows, cols, a, b } = sh;
  const K = `Fin ${rows} × Fin ${cols}`;
  const M = `Fin ${a} × Fin ${b}`;
  const at = (text: string, cell: [string, string]) => wordReplace(wordReplace(wordReplace(wordReplace(text, sh.i, "m.1"), sh.j, "m.2"), sh.x, cell[0]), sh.y, cell[1]);
  const condCell = at(sh.cond, ["c.1", "c.2"]);
  const condFn = wordReplace(wordReplace(sh.cond, sh.i, "m.1"), sh.j, "m.2");
  const DL = `[${dual.map((d) => `[${d.map((c) => `(${Math.floor(c / cols)}, ${c % cols})`).join(", ")}]`).join(", ")}]`;
  const helperNames = sh.helpers.map((h) => h.name);
  const end =
    sh.count === "filter"
      ? ["rw [Nat.card_eq_fintype_card, Fintype.card_subtype] at hc_", "convert hc_ using 2"]
      : sh.count === "ncard"
        ? ["rw [← hc_, ← Nat.card_coe_set_eq]", "rfl"]
        : ["exact hc_"];
  return [
    `intro ${sh.names.join(" ")}`,
    TOGGLE_LEMMA,
    `let τ_ : ${sh.board} ≃ (${K} → ZMod 2) :=`,
    "  { toFun := fun b c => if b c.1 c.2 then 1 else 0",
    "    invFun := fun w x y => decide (w (x, y) = 1)",
    "    left_inv := by",
    "      intro b",
    "      funext x y",
    "      cases h : b x y <;> simp [h]",
    "    right_inv := by",
    "      intro w",
    "      funext c",
    "      have hz : ∀ z : ZMod 2, z = 0 ∨ z = 1 := by decide",
    "      rcases hz (w c) with h | h <;> simp [h] }",
    `let v_ : ${M} → ${K} → ZMod 2 := fun m c => if ${condCell} then 1 else 0`,
    `let D_ : ${M} → Finset (${K}) := fun m => ((${DL} : List (List (${K}))).getD (m.1.val * ${b} + m.2.val) []).toFinset`,
    `have h0_ : τ_ ${sh.initial} = 0 := by`,
    "  funext c",
    `  simp [τ_, ${sh.initial}]`,
    `have hcell_ : ∀ (${sh.s} : ${sh.board}) (m : ${M}) (c : ${K}),`,
    `    τ_ (fun ${sh.x} ${sh.y} => if ${condFn} then ${sh.neg} else ${sh.s} ${sh.x} ${sh.y}) c = τ_ ${sh.s} c + v_ m c := by`,
    `  intro ${sh.s} m c`,
    // through a fact about any condition: `simp` with the condition itself as a hypothesis rewrites by its
    // equations (x = i ∧ … turned c.1 into m.1 everywhere)
    "  have hk_ : ∀ (p : Prop) [Decidable p] (b : Bool), (if (if p then !b else b) = true then (1 : ZMod 2) else 0) = (if b = true then 1 else 0) + (if p then 1 else 0) := by",
    "    intro p _ b",
    "    have h11_ : (1 : ZMod 2) + 1 = 0 := by decide",
    "    by_cases hp : p <;> cases b <;> simp [hp, h11_]",
    `  exact hk_ (${condCell}) (${sh.s} c.1 c.2)`,
    `have hfwd_ : ∀ s t, ${sh.step} s t → ∃ m, τ_ t = τ_ s + v_ m := by`,
    "  rintro s t ⟨i, j, rfl⟩",
    "  exact ⟨(i, j), funext fun c => hcell_ s (i, j) c⟩",
    `have hbwd_ : ∀ s m, ∃ t, ${sh.step} s t ∧ τ_ t = τ_ s + v_ m := fun s m => ⟨_, ⟨m.1, m.2, rfl⟩, funext fun c => hcell_ s m c⟩`,
    "have hdual_ : ∀ m m', ∑ c ∈ D_ m, v_ m' c = if m' = m then 1 else 0 := by",
    `  simp only [${["v_", "D_", ...helperNames].join(", ")}]`,
    "  decide +kernel",
    `have hc_ := tg_ (${K}) (${M}) ${sh.board} τ_ v_ D_ ${sh.step} ${sh.initial} h0_ hfwd_ hbwd_ hdual_`,
    "simp only [Fintype.card_prod, Fintype.card_fin] at hc_",
    // the statement's number as the power the lemma gives
    `have e_ : (${sh.totalText} : ℕ) = 2 ^ (${a} * ${b}) := by norm_num`,
    "rw [e_]",
    "classical",
    ...end,
  ].join("\n");
}

/** `squash` re-exported for the callers that compare statements. */
export { squash };
