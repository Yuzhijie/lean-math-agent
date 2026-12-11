/**
 * "A circle of n cells, all white; a move flips three neighbouring cells. How many colourings can be
 * reached?" (a session: n = 2025, the answer 2 ^ 2023 — the program's routes found nothing to compute,
 * and eight drafts of the model's agent loop left three steps open). Nothing here is enumerated: the
 * boards are 2 ^ n. The program writes the linear-algebra argument over ZMod 2:
 *
 *   a board is a vector in (ZMod 2) ^ n, a move at i adds L(e_i) with (L c) x = c (x − 1) + c x + c (x + 1),
 *   so the boards reached are exactly the image of L (⊆ by induction along the moves, ⊇ by making the
 *   moves of a set one after another). A vector of the kernel satisfies c (k + 2) = c k + c (k + 1), so it
 *   is fixed by c 0, c 1 and has period 3: for 3 ∣ n the kernel is the four patterns (a, b, a + b, …) and
 *   the image has 2 ^ n / 4 elements (AddSubgroup.card_mul_index, index_ker); for 3 ∤ n going round the
 *   circle forces a = b = 0, L is injective and every board is reached.
 *
 * Read: the statement as the formalizer writes a process on a board — `let Board := Fin n → Bool`, the
 * all-false board, `Step s t := ∃ i : Fin n, t = fun x => if x = i - 1 ∨ x = i ∨ x = i + 1 then !s x else s x`
 * (the three cells in any order, any names), `Relation.ReflTransGen Step` under a name of its own or
 * written out, and `Set.ncard {b | Reach initial b} = V` (or `{…}.ncard`), V a number or `2 ^ k`. The
 * program computes the count itself (2 ^ (n − 2) or 2 ^ n) and writes no script for another value.
 * Not read: a row instead of a circle, another number of cells per move, more than two colours, a
 * board written as a Finset of black cells. Pure: a statement in, a tactic script out.
 */

export interface FlipCycleShape {
  /** Cells on the circle. */
  n: number;
  /** The count the statement claims. */
  value: bigint;
  /** The three cells of a move in the statement's order: -1, 0, 1 from the chosen cell. */
  order: number[];
  /** `Relation.ReflTransGen Step` has a let of its own (four lets to introduce) or is written out (three). */
  namedReach: boolean;
}

const ID = String.raw`[A-Za-z_][\w']*`;

export const FLIP_CYCLE_MAX = 10000;

export function flipCycleShape(theoremType: string): FlipCycleShape | undefined {
  const t = theoremType.replace(/\s+/g, " ").trim();
  if (!/Relation\.ReflTransGen/.test(t) || !/ncard/.test(t) || !/Bool/.test(t)) return undefined;
  const m = t.match(
    new RegExp(
      String.raw`^:? ?let (${ID}) :=(?: \()? ?Fin (\d+) → Bool\)? ?;? ?let (${ID}) : \1 := \(?fun _ => false\)? ?;? ?let (${ID}) : \1 → \1 → Prop := \(?fun (${ID}) (${ID}) => ∃ (${ID}) : Fin \2, \6 = fun (${ID}) => if (.+?) then !\(?\5 \8\)? else \5 \8\)? ?;? ?(.*)$`,
    ),
  );
  if (!m) return undefined;
  const [, board, nText, initial, step, , , i, x, cond, rest] = m;
  const n = Number(nText);
  if (!(n >= 3 && n <= FLIP_CYCLE_MAX)) return undefined;
  const kinds = new Map([[`${x} = ${i} - 1`, -1], [`${x} = ${i}`, 0], [`${x} = ${i} + 1`, 1]]);
  const order = cond.split(" ∨ ").map((d) => kinds.get(d.trim().replace(/^\((.*)\)$/, "$1")));
  if (order.length !== 3 || order.some((k) => k === undefined) || new Set(order).size !== 3) return undefined;
  let tail = rest;
  let reach = `Relation.ReflTransGen ${step}`;
  const named = tail.match(new RegExp(String.raw`^let (${ID}) : ${board} → ${board} → Prop := Relation\.ReflTransGen ${step} ?;? ?(.*)$`));
  if (named) {
    reach = named[1];
    tail = named[2];
  }
  const esc = reach.replace(/\./g, "\\.");
  const set = String.raw`\{ ?(${ID})(?: : ${board})? \| ${esc} ${initial} \1 ?\}`;
  const claim = tail.match(new RegExp(`^Set\\.ncard ${set} = (.+)$`)) ?? tail.match(new RegExp(`^\\(?${set}\\)?\\.ncard = (.+)$`));
  if (!claim) return undefined;
  const v = claim[2].trim().replace(/^\((.*)\)$/, "$1");
  const pow = v.match(/^2 \^ (\d+)$/);
  const value = pow ? (Number(pow[1]) <= 2 * FLIP_CYCLE_MAX ? BigInt(2) ** BigInt(pow[1]) : undefined) : /^\d+$/.test(v) ? BigInt(v) : undefined;
  if (value === undefined) return undefined;
  return { n, value, order: order as number[], namedReach: Boolean(named) };
}

/** The boards reached on a circle of n cells: 2 ^ (n − 2) when 3 divides n, else all 2 ^ n. */
export function flipCycleCount(n: number): bigint {
  return BigInt(2) ** BigInt(n % 3 === 0 ? n - 2 : n);
}

/** A move adds L(e_i); the boards reached are the image of L. «N» = n, «NM1» = n − 1, «C» = the move's condition, «D» = the three cells are different. */
const COMMON = String.raw`have hv1 : ∀ x : Fin «N», (x + 1).val = (x.val + 1) % «N» := fun x => by rw [Fin.val_add]; rfl
have hvm : ∀ x : Fin «N», (x - 1).val = (x.val + «NM1») % «N» := fun x => by rw [Fin.val_sub]; simp; omega
have h01 : ∀ a : ZMod 2, a = 0 ∨ a = 1 := by decide
let L : (Fin «N» → ZMod 2) →+ (Fin «N» → ZMod 2) :=
  { toFun := fun c x => c (x - 1) + c x + c (x + 1)
    map_zero' := by ext x; simp
    map_add' := by intro a b; ext x; simp only [Pi.add_apply]; ring }
have hL : ∀ c x, L c x = c (x - 1) + c x + c (x + 1) := fun _ _ => rfl
let φ : Board → (Fin «N» → ZMod 2) := fun b x => if b x then 1 else 0
have hφ : Function.Injective φ := by
  intro a b h
  funext x
  have hx := congrFun h x
  simp only [φ] at hx
  cases ha : a x <;> cases hb : b x <;> simp [ha, hb] at hx ⊢
-- one move adds L (single i 1)
have hstep : ∀ (s : Board) (i : Fin «N»), φ (fun x => if «C» then !s x else s x) = φ s + L (Pi.single i 1) := by
  intro s i
  funext x
  simp only [φ, Pi.add_apply, hL, Pi.single_apply]
  have e1 : (x - 1 = i) ↔ (x = i + 1) := by
    constructor <;> intro h <;> apply Fin.ext
    · have := congrArg Fin.val h; rw [hvm] at this; rw [hv1]; omega
    · have := congrArg Fin.val h; rw [hv1] at this; rw [hvm]; omega
  have e2 : (x + 1 = i) ↔ (x = i - 1) := by
    constructor <;> intro h <;> apply Fin.ext
    · have := congrArg Fin.val h; rw [hv1] at this; rw [hvm]; omega
    · have := congrArg Fin.val h; rw [hvm] at this; rw [hv1]; omega
  have d1 : i ≠ i + 1 := by intro h; have := congrArg Fin.val h; rw [hv1] at this; omega
  have d2 : i - 1 ≠ i := by intro h; have := congrArg Fin.val h; rw [hvm] at this; omega
  have d3 : i - 1 ≠ i + 1 := by intro h; have := congrArg Fin.val h; rw [hvm, hv1] at this; omega
  simp only [e1, e2]
  have z2 : (1:ZMod 2) + 1 = 0 := by decide
  by_cases h1 : x = i - 1
  · subst h1
    by_cases hs : s (i - 1) = true
    · simp [hs, «D», z2]
    · simp [hs, «D»]
  · by_cases h2 : x = i
    · subst h2
      by_cases hs : s x = true
      · simp [hs, «D», z2]
      · simp [hs, «D»]
    · by_cases h3 : x = i + 1
      · subst h3
        by_cases hs : s (i + 1) = true
        · simp [hs, «D», z2]
        · simp [hs, «D»]
      · simp [h1, h2, h3]
have hinit : φ initial = 0 := by funext x; simp [φ, initial]
-- reachable boards are exactly the image of L
have hsub : ∀ b, Reach initial b → φ b ∈ Set.range L := by
  intro b hb
  induction hb with
  | refl => exact ⟨0, by rw [hinit]; exact map_zero L⟩
  | tail _ hst ih =>
    obtain ⟨c, hc⟩ := ih
    obtain ⟨i, rfl⟩ := hst
    exact ⟨c + Pi.single i 1, by rw [map_add, hc, hstep]⟩
have hsup : ∀ (t : Finset (Fin «N»)), ∃ b, Reach initial b ∧ φ b = L (∑ i ∈ t, Pi.single i 1) := by
  intro t
  induction t using Finset.induction_on with
  | empty => exact ⟨initial, Relation.ReflTransGen.refl, by simp [hinit]⟩
  | insert i t hi ih =>
    obtain ⟨b, hb, he⟩ := ih
    refine ⟨fun x => if «C» then !b x else b x, Relation.ReflTransGen.tail hb ⟨i, rfl⟩, ?_⟩
    rw [hstep, he, Finset.sum_insert hi, map_add, add_comm]
have hrange : φ '' {b : Board | Reach initial b} = Set.range L := by
  ext v
  constructor
  · rintro ⟨b, hb, rfl⟩; exact hsub b hb
  · rintro ⟨c, rfl⟩
    obtain ⟨b, hb, he⟩ := hsup (Finset.univ.filter fun i => c i = 1)
    refine ⟨b, hb, ?_⟩
    have hc : (∑ i ∈ Finset.univ.filter (fun i => c i = 1), (Pi.single i 1 : Fin «N» → ZMod 2)) = c := by
      funext x
      rw [Finset.sum_apply]
      simp only [Pi.single_apply, Finset.sum_ite_eq, Finset.mem_filter, Finset.mem_univ, true_and]
      rcases h01 (c x) with h | h <;> simp [h]
    rw [he, hc]`;

/** 3 ∣ n: the kernel is the four period-3 patterns. */
const DIVISIBLE = String.raw`-- the kernel has four elements
have hker : Nat.card L.ker = 4 := by
  have hmem : ∀ c, c ∈ L.ker ↔ ∀ x, c (x - 1) + c x + c (x + 1) = 0 := by
    intro c; rw [AddMonoidHom.mem_ker]; constructor
    · intro h x; have := congrFun h x; simpa [hL] using this
    · intro h; funext x; simpa [hL] using h x
  let ψ : L.ker → ZMod 2 × ZMod 2 := fun c => (c.1 0, c.1 1)
  have hψ : Function.Bijective ψ := by
    constructor
    · intro c d h
      have h0 : c.1 0 = d.1 0 := congrArg Prod.fst h
      have h1 : c.1 1 = d.1 1 := congrArg Prod.snd h
      have hc := (hmem c.1).1 c.2
      have hd := (hmem d.1).1 d.2
      have key : ∀ k : ℕ, ∀ hk : k < «N», c.1 ⟨k, hk⟩ = d.1 ⟨k, hk⟩ ∧ (∀ hk' : k + 1 < «N», c.1 ⟨k + 1, hk'⟩ = d.1 ⟨k + 1, hk'⟩) := by
        intro k
        induction k with
        | zero => intro _; exact ⟨h0, fun _ => h1⟩
        | succ k ih =>
          intro hk
          obtain ⟨a0, a1⟩ := ih (by omega)
          refine ⟨a1 hk, fun hk' => ?_⟩
          have ec := hc ⟨k + 1, hk⟩
          have ed := hd ⟨k + 1, hk⟩
          have p1 : (⟨k + 1, hk⟩ : Fin «N») - 1 = ⟨k, by omega⟩ := by apply Fin.ext; rw [hvm]; simp; omega
          have p2 : (⟨k + 1, hk⟩ : Fin «N») + 1 = ⟨k + 1 + 1, hk'⟩ := by apply Fin.ext; rw [hv1]; simp; omega
          rw [p1, p2] at ec ed
          have a1' := a1 hk
          have : c.1 ⟨k + 1 + 1, hk'⟩ = d.1 ⟨k + 1 + 1, hk'⟩ := by
            have s1 : c.1 ⟨k + 1 + 1, hk'⟩ = -(c.1 ⟨k, by omega⟩ + c.1 ⟨k + 1, hk⟩) := by linear_combination ec
            have s2 : d.1 ⟨k + 1 + 1, hk'⟩ = -(d.1 ⟨k, by omega⟩ + d.1 ⟨k + 1, hk⟩) := by linear_combination ed
            rw [s1, s2, a0, a1']
          exact this
      apply Subtype.ext
      funext x
      exact (key x.val x.isLt).1
    · rintro ⟨a, b⟩
      let c : Fin «N» → ZMod 2 := fun x => if x.val % 3 = 0 then a else if x.val % 3 = 1 then b else a + b
      have hc : c ∈ L.ker := by
        rw [hmem]
        intro x
        have m1 : (x - 1).val % 3 = (x.val + 2) % 3 := by rw [hvm]; omega
        have p1 : (x + 1).val % 3 = (x.val + 1) % 3 := by rw [hv1]; omega
        simp only [c, m1, p1]
        have hx : x.val % 3 = 0 ∨ x.val % 3 = 1 ∨ x.val % 3 = 2 := by omega
        have haa : a + a = 0 := CharTwo.add_self_eq_zero a
        have hbb : b + b = 0 := CharTwo.add_self_eq_zero b
        rcases hx with h | h | h
        · have e1 : (x.val + 2) % 3 = 2 := by omega
          have e2 : (x.val + 1) % 3 = 1 := by omega
          simp [h, e1, e2]; linear_combination haa + hbb
        · have e1 : (x.val + 2) % 3 = 0 := by omega
          have e2 : (x.val + 1) % 3 = 2 := by omega
          simp [h, e1, e2]; linear_combination haa + hbb
        · have e1 : (x.val + 2) % 3 = 1 := by omega
          have e2 : (x.val + 1) % 3 = 0 := by omega
          simp [h, e1, e2]; linear_combination haa + hbb
      refine ⟨⟨c, hc⟩, ?_⟩
      simp [ψ, c]
  rw [Nat.card_congr (Equiv.ofBijective ψ hψ), Nat.card_eq_fintype_card]; rfl
-- count
have hcard : Nat.card (Fin «N» → ZMod 2) = 2 ^ «N» := by
  rw [Nat.card_eq_fintype_card, Fintype.card_fun, ZMod.card, Fintype.card_fin]
have hidx := AddSubgroup.card_mul_index L.ker
rw [hker, hcard, AddSubgroup.index_ker] at hidx
have hpow : (2:ℕ) ^ «N» = 4 * 2 ^ «NM2» := by
  rw [show («N»:ℕ) = 2 + «NM2» by norm_num, pow_add]; norm_num
have hr : Nat.card L.range = 2 ^ «NM2» := by
  rw [hpow] at hidx; exact Nat.eq_of_mul_eq_mul_left (by norm_num) hidx
have hfin : Set.ncard {b : Board | Reach initial b} = 2 ^ «NM2» := by
  rw [← Set.ncard_image_of_injective _ hφ, hrange, ← AddMonoidHom.coe_range, ← Nat.card_coe_set_eq]
  exact hr
exact hfin.trans (by norm_num)`;

/** 3 ∤ n: a kernel vector has period 3 and going round the circle makes it zero. «VL», «VL2» = the pattern at n − 1 and n − 2. */
const NOT_DIVISIBLE = String.raw`-- the map is injective
have h2 : ∀ z : ZMod 2, z + z = 0 := by decide
have hinj : Function.Injective L := by
  rw [injective_iff_map_eq_zero]
  intro c hc0
  have hc : ∀ x, c (x - 1) + c x + c (x + 1) = 0 := by
    intro x; have := congrFun hc0 x; simpa [hL] using this
  obtain ⟨a, ha⟩ : ∃ a, c ⟨0, by norm_num⟩ = a := ⟨_, rfl⟩
  obtain ⟨b, hb⟩ : ∃ b, c ⟨1, by norm_num⟩ = b := ⟨_, rfl⟩
  have key : ∀ k : ℕ, ∀ hk : k < «N», c ⟨k, hk⟩ = (if k % 3 = 0 then a else if k % 3 = 1 then b else a + b) ∧ (∀ hk' : k + 1 < «N», c ⟨k + 1, hk'⟩ = (if (k + 1) % 3 = 0 then a else if (k + 1) % 3 = 1 then b else a + b)) := by
    intro k
    induction k with
    | zero => intro _; exact ⟨by simpa using ha, fun _ => by simpa using hb⟩
    | succ k ih =>
      intro hk
      obtain ⟨a0, a1⟩ := ih (by omega)
      refine ⟨a1 hk, fun hk' => ?_⟩
      have ec := hc ⟨k + 1, hk⟩
      have p1 : (⟨k + 1, hk⟩ : Fin «N») - 1 = ⟨k, by omega⟩ := by apply Fin.ext; rw [hvm]; simp; omega
      have p2 : (⟨k + 1, hk⟩ : Fin «N») + 1 = ⟨k + 1 + 1, hk'⟩ := by apply Fin.ext; rw [hv1]; simp; omega
      rw [p1, p2] at ec
      have s1 : c ⟨k + 1 + 1, hk'⟩ = c ⟨k, by omega⟩ + c ⟨k + 1, hk⟩ := by
        linear_combination ec - h2 (c ⟨k, by omega⟩) - h2 (c ⟨k + 1, hk⟩)
      rw [s1, a0, a1 hk]
      have hx : k % 3 = 0 ∨ k % 3 = 1 ∨ k % 3 = 2 := by omega
      rcases hx with h | h | h
      · have e1 : (k + 1) % 3 = 1 := by omega
        have e2 : (k + 1 + 1) % 3 = 2 := by omega
        rcases h01 a with rfl | rfl <;> rcases h01 b with rfl | rfl <;> simp [h, e1, e2] <;> decide
      · have e1 : (k + 1) % 3 = 2 := by omega
        have e2 : (k + 1 + 1) % 3 = 0 := by omega
        rcases h01 a with rfl | rfl <;> rcases h01 b with rfl | rfl <;> simp [h, e1, e2] <;> decide
      · have e1 : (k + 1) % 3 = 0 := by omega
        have e2 : (k + 1 + 1) % 3 = 1 := by omega
        rcases h01 a with rfl | rfl <;> rcases h01 b with rfl | rfl <;> simp [h, e1, e2] <;> decide
  have k0 : c ⟨0, by norm_num⟩ = a := ha
  have k1 : c ⟨1, by norm_num⟩ = b := hb
  have kl : c ⟨«NM1», by norm_num⟩ = «VL» := (key «NM1» (by norm_num)).1.trans (by norm_num)
  have kl2 : c ⟨«NM2», by norm_num⟩ = «VL2» := (key «NM2» (by norm_num)).1.trans (by norm_num)
  have w0 := hc ⟨0, by norm_num⟩
  have q1 : (⟨0, by norm_num⟩ : Fin «N») - 1 = ⟨«NM1», by norm_num⟩ := by apply Fin.ext; rw [hvm]; rfl
  have q2 : (⟨0, by norm_num⟩ : Fin «N») + 1 = ⟨1, by norm_num⟩ := by apply Fin.ext; rw [hv1]; rfl
  rw [q1, q2, kl, k0, k1] at w0
  have wl := hc ⟨«NM1», by norm_num⟩
  have q3 : (⟨«NM1», by norm_num⟩ : Fin «N») - 1 = ⟨«NM2», by norm_num⟩ := by apply Fin.ext; rw [hvm]; rfl
  have q4 : (⟨«NM1», by norm_num⟩ : Fin «N») + 1 = ⟨0, by norm_num⟩ := by apply Fin.ext; rw [hv1]; rfl
  rw [q3, q4, kl2, kl, k0] at wl
  have hab : a = 0 ∧ b = 0 := by
    revert w0 wl
    rcases h01 a with rfl | rfl <;> rcases h01 b with rfl | rfl <;> decide
  funext x
  have hx := (key x.val x.isLt).1
  rw [hab.1, hab.2] at hx
  simpa using hx
have hcard : Nat.card (Fin «N» → ZMod 2) = 2 ^ «N» := by
  rw [Nat.card_eq_fintype_card, Fintype.card_fun, ZMod.card, Fintype.card_fin]
have hfin : Set.ncard {b : Board | Reach initial b} = 2 ^ «N» := by
  rw [← Set.ncard_image_of_injective _ hφ, hrange, ← Nat.card_coe_set_eq, Nat.card_congr (Equiv.ofInjective L hinj).symm, hcard]
exact hfin.trans (by norm_num)`;

/** One declaration carries the whole argument. */
export const FLIP_CYCLE_HEARTBEATS = 4_000_000;

export function flipCycleScripts(theoremType: string): string[] {
  const s = flipCycleShape(theoremType);
  if (!s || s.value !== flipCycleCount(s.n)) return [];
  const cell = (k: number) => (k < 0 ? "x = i - 1" : k > 0 ? "x = i + 1" : "x = i");
  const pattern = (k: number) => ["a", "b", "a + b"][k % 3];
  const fill: Record<string, string> = {
    N: String(s.n),
    NM1: String(s.n - 1),
    NM2: String(s.n - 2),
    C: s.order.map(cell).join(" ∨ "),
    D: "d1, d2, d3, Ne.symm d1, Ne.symm d2, Ne.symm d3",
    VL: pattern(s.n - 1),
    VL2: pattern(s.n - 2),
  };
  const body = `${COMMON}\n${s.n % 3 === 0 ? DIVISIBLE : NOT_DIVISIBLE}`.replace(/«(\w+)»/g, (_, k: string) => fill[k]);
  const intro = s.namedReach ? "intro Board initial Step Reach" : "intro Board initial Step\nlet Reach : Board → Board → Prop := Relation.ReflTransGen Step";
  return [`${intro}\n${body}`];
}

// ── any number n of cells ─────────────────────────────────────────────────────────────────────

/**
 * The same count for every n ≥ 3 at once (a session: n lamps on a circle, "N(n) = 2 ^ (n − 2) when
 * 3 ∣ n, 2 ^ n otherwise" — the program's routes and a decomposition into six pieces proved nothing;
 * the pieces left were the injectivity of φ, the one-move step, "reached ⇔ in the image of L" and the
 * count, which is the argument below). With n a variable the neighbours are written with remainders,
 * `(i + 1) % n` and `(i + n − 1) % n`; the script first turns them into "i + 1, or 0 at the end" and
 * "i − 1, or n − 1 at the start" (hs, hp), after which every index fact is linear arithmetic. The
 * rest is the argument of the fixed n: the image of L, a kernel vector of period 3 fixed by its
 * first two entries (hpat), four of them when 3 ∣ n, none but 0 otherwise.
 *
 * Read: `(n : ℕ) (hn : 3 ≤ n) : let … ; let … ; conclusion` — the lets in any order and under any
 * names (the board's type may have a let of its own, the reach relation may be written out), one let
 * per line or separated by `;`; the move's three cells as `x.val = i.val`, `x.val = (i.val + 1) % n`,
 * `x.val = (i.val + n - 1) % n` in any order; the conclusion as `(3 ∣ n → … = 2 ^ (n - 2)) ∧ (¬ 3 ∣ n
 * → … = 2 ^ n)`, the two parts in either order, with `n % 3 = 0` / `n % 3 ≠ 0`, or as one equation
 * with `if 3 ∣ n then 2 ^ (n - 2) else 2 ^ n`. Not read: other exponents (no script for a wrong
 * formula), the cells written with Fin arithmetic (`i + 1` needs n ≠ 0 as an instance), a lower bound
 * other than 3, a row instead of a circle.
 */
export interface FlipCycleGeneralShape {
  /** The statement's names for n and its lower bound (reverted and introduced again under the script's own). */
  n: string;
  hn: string;
  /** The lets in the statement's order. */
  lets: ("board" | "initial" | "step" | "reach")[];
  /** The three cells in the statement's order: 0 the chosen one, 1 the next, -1 the one before. */
  order: number[];
  conclusion: "and" | "and_swapped" | "if";
  /** The divisibility written as `n % 3 = 0`. */
  mod: boolean;
}

export function flipCycleGeneralShape(theoremType: string): FlipCycleGeneralShape | undefined {
  const flat = (t: string) => t.replace(/\s+/g, " ").trim();
  const head = flat(theoremType).match(new RegExp(String.raw`^\((${ID}) : ℕ\) \((${ID}) : ([^)]+)\) : `));
  if (!head) return undefined;
  const [, n, hn, bound] = head;
  if (![`3 ≤ ${n}`, `${n} ≥ 3`, `2 < ${n}`, `${n} > 2`].includes(bound.trim())) return undefined;
  const afterColon = theoremType.slice(theoremType.indexOf(":", theoremType.indexOf(bound) + bound.length) + 1);
  const pieces = afterColon.split(/;|\n/).map(flat).filter(Boolean);
  if (pieces.length < 3) return undefined;
  const conclusionText = pieces.pop() as string;
  const fin = `Fin ${n}`;
  let boardName: string | undefined;
  const T = () => String.raw`\(?(?:${fin} → Bool${boardName ? `|${boardName}` : ""})\)?`;
  const lets: FlipCycleGeneralShape["lets"] = [];
  let order: number[] | undefined;
  let step: string | undefined;
  let reach: string | undefined;
  let initial: string | undefined;
  for (const piece of pieces) {
    let m: RegExpMatchArray | null;
    if ((m = piece.match(new RegExp(String.raw`^let (${ID})(?: : Type)? := ${fin} → Bool$`)))) {
      if (boardName || lets.length) return undefined;
      boardName = m[1];
      lets.push("board");
    } else if ((m = piece.match(new RegExp(String.raw`^let (${ID}) : ${T()} := \(?fun _ => false\)?$`)))) {
      if (initial) return undefined;
      initial = m[1];
      lets.push("initial");
    } else if ((m = piece.match(new RegExp(String.raw`^let (${ID}) : ${T()} → ${T()} → Prop := fun (${ID}) (${ID}) => ∃ (${ID}) : ${fin}, \3 = \(?fun (${ID})(?: : ${fin})? => if \(?(.+?)\)? then !\(?\2 \5\)? else \2 \5\)?$`)))) {
      if (step) return undefined;
      step = m[1];
      const [, , , , i, x, cond] = m;
      const kinds = new Map([[`${x}.val = ${i}.val`, 0], [`${x}.val = (${i}.val + 1) % ${n}`, 1], [`${x}.val = (${i}.val + ${n} - 1) % ${n}`, -1]]);
      const found = cond.split(" ∨ ").map((d) => kinds.get(d.trim()));
      if (found.length !== 3 || found.some((k) => k === undefined) || new Set(found).size !== 3) return undefined;
      order = found as number[];
      lets.push("step");
    } else if (step && (m = piece.match(new RegExp(String.raw`^let (${ID}) : ${T()} → ${T()} → Prop := Relation\.ReflTransGen ${step}$`)))) {
      if (reach) return undefined;
      reach = m[1];
      lets.push("reach");
    } else return undefined;
  }
  if (!step || !initial || !order) return undefined;
  const R = (reach ?? `Relation.ReflTransGen ${step}`).replace(/\./g, "\\.");
  const set = String.raw`(?:Set\.ncard \{ ?(${ID})(?: : ${T()})? \| ${R} ${initial} \1 ?\}|\(?\{ ?(${ID})(?: : ${T()})? \| ${R} ${initial} \2 ?\}\)?\.ncard)`;
  const same = set.replace(/\\1/g, "\\3").replace(/\\2/g, "\\4");
  const div = String.raw`(?:3 ∣ ${n}|${n} % 3 = 0)`;
  const ndiv = String.raw`(?:¬ ?\(?3 ∣ ${n}\)?|${n} % 3 ≠ 0|¬ ?\(?${n} % 3 = 0\)?)`;
  const big = String.raw`2 \^ \(${n} - 2\)`;
  const all = String.raw`2 \^ ${n}`;
  const mod = new RegExp(`${n} % 3`).test(conclusionText);
  const forms: [FlipCycleGeneralShape["conclusion"], RegExp][] = [
    ["and", new RegExp(`^\\(${div} → ${set} = ${big}\\) ∧ \\(${ndiv} → ${same} = ${all}\\)$`)],
    ["and_swapped", new RegExp(`^\\(${ndiv} → ${set} = ${all}\\) ∧ \\(${div} → ${same} = ${big}\\)$`)],
    ["if", new RegExp(`^${set} = \\(?if ${div} then ${big} else ${all}\\)?$`)],
  ];
  const conclusion = forms.find(([, re]) => re.test(conclusionText))?.[0];
  if (!conclusion) return undefined;
  return { n, hn, lets, order, conclusion, mod };
}

/** The argument up to "a kernel vector has period 3". «COND» = the move's cells as the statement orders them, «R0» … «R3» = which cell a point is, for each case. */
const GENERAL_COMMON = String.raw`have hs : ∀ a : ℕ, a < n → (a + 1) % n = if a + 1 = n then 0 else a + 1 := by
  intro a ha
  split_ifs with h
  · rw [h, Nat.mod_self]
  · exact Nat.mod_eq_of_lt (by omega)
have hp : ∀ a : ℕ, a < n → (a + n - 1) % n = if a = 0 then n - 1 else a - 1 := by
  intro a ha
  split_ifs with h
  · subst h; rw [Nat.zero_add]; exact Nat.mod_eq_of_lt (by omega)
  · have e : a + n - 1 = (a - 1) + n := by omega
    rw [e, Nat.add_mod_right]; exact Nat.mod_eq_of_lt (by omega)
let S : Fin n → Fin n := fun x => ⟨(x.val + 1) % n, Nat.mod_lt _ (by omega)⟩
let P : Fin n → Fin n := fun x => ⟨(x.val + n - 1) % n, Nat.mod_lt _ (by omega)⟩
have hSv : ∀ x : Fin n, (S x).val = if x.val + 1 = n then 0 else x.val + 1 := fun x => hs x.val x.isLt
have hPv : ∀ x : Fin n, (P x).val = if x.val = 0 then n - 1 else x.val - 1 := fun x => hp x.val x.isLt
have h0n : 0 < n := by omega
have h1n : 1 < n := by omega
have h01 : ∀ a : ZMod 2, a = 0 ∨ a = 1 := by decide
have z2 : (1 : ZMod 2) + 1 = 0 := by decide
let L : (Fin n → ZMod 2) →+ (Fin n → ZMod 2) :=
  { toFun := fun c x => c (P x) + c x + c (S x)
    map_zero' := by ext x; simp
    map_add' := by intro a b; ext x; simp only [Pi.add_apply]; ring }
have hL : ∀ c x, L c x = c (P x) + c x + c (S x) := fun _ _ => rfl
let φ : (Fin n → Bool) → (Fin n → ZMod 2) := fun b x => if b x then 1 else 0
have hφ : Function.Injective φ := by
  intro a b h
  funext x
  have hx := congrFun h x
  simp only [φ] at hx
  cases ha : a x <;> cases hb : b x <;> simp [ha, hb] at hx ⊢
-- one move adds L (single i 1)
have hstep : ∀ (s : Fin n → Bool) (i : Fin n), φ (fun x : Fin n => if («COND») then !(s x) else s x) = φ s + L (Pi.single i 1) := by
  intro s i
  funext x
  have hx := x.isLt
  have hi := i.isLt
  have e1 : (P x = i) ↔ x.val = (i.val + 1) % n := by
    rw [Fin.ext_iff, hPv, hs i.val hi]; split_ifs <;> omega
  have e2 : (S x = i) ↔ x.val = (i.val + n - 1) % n := by
    rw [Fin.ext_iff, hSv, hp i.val hi]; split_ifs <;> omega
  have e0 : (x = i) ↔ x.val = i.val := Fin.ext_iff
  have x1 : ¬ (x.val = i.val ∧ x.val = (i.val + 1) % n) := by
    rw [hs i.val hi]; split_ifs <;> omega
  have x2 : ¬ (x.val = i.val ∧ x.val = (i.val + n - 1) % n) := by
    rw [hp i.val hi]; split_ifs <;> omega
  have x3 : ¬ (x.val = (i.val + 1) % n ∧ x.val = (i.val + n - 1) % n) := by
    rw [hs i.val hi, hp i.val hi]; split_ifs <;> omega
  simp only [φ, Pi.add_apply, hL, Pi.single_apply, e1, e2, e0]
  have hcase : (x.val = i.val ∧ ¬ x.val = (i.val + 1) % n ∧ ¬ x.val = (i.val + n - 1) % n) ∨ (¬ x.val = i.val ∧ x.val = (i.val + 1) % n ∧ ¬ x.val = (i.val + n - 1) % n) ∨ (¬ x.val = i.val ∧ ¬ x.val = (i.val + 1) % n ∧ x.val = (i.val + n - 1) % n) ∨ (¬ x.val = i.val ∧ ¬ x.val = (i.val + 1) % n ∧ ¬ x.val = (i.val + n - 1) % n) := by
    by_cases a : x.val = i.val <;> by_cases b : x.val = (i.val + 1) % n <;> by_cases c : x.val = (i.val + n - 1) % n <;>
      first
        | (exfalso; apply x1; constructor <;> assumption)
        | (exfalso; apply x2; constructor <;> assumption)
        | (exfalso; apply x3; constructor <;> assumption)
        | exact Or.inl ⟨a, b, c⟩
        | exact Or.inr (Or.inl ⟨a, b, c⟩)
        | exact Or.inr (Or.inr (Or.inl ⟨a, b, c⟩))
        | exact Or.inr (Or.inr (Or.inr ⟨a, b, c⟩))
  rcases hcase with ⟨a, b, c⟩ | ⟨a, b, c⟩ | ⟨a, b, c⟩ | ⟨a, b, c⟩
  · simp only [«R0», if_neg b, if_pos a, if_neg c]
    rcases Bool.eq_false_or_eq_true (s x) with h | h <;> rw [h] <;> decide
  · simp only [«R1», if_pos b, if_neg a, if_neg c]
    rcases Bool.eq_false_or_eq_true (s x) with h | h <;> rw [h] <;> decide
  · simp only [«R2», if_neg b, if_neg a, if_pos c]
    rcases Bool.eq_false_or_eq_true (s x) with h | h <;> rw [h] <;> decide
  · simp only [«R3», if_neg b, if_neg a, if_neg c]
    rcases Bool.eq_false_or_eq_true (s x) with h | h <;> rw [h] <;> decide
have hinit : φ initial = 0 := by funext x; simp [φ, initial]
have hsub : ∀ b, Reach initial b → φ b ∈ Set.range L := by
  intro b hb
  induction hb with
  | refl => exact ⟨0, by rw [hinit]; exact map_zero L⟩
  | tail _ hst ih =>
    obtain ⟨c, hc⟩ := ih
    obtain ⟨i, rfl⟩ := hst
    exact ⟨c + Pi.single i 1, by rw [map_add, hc, hstep]⟩
have hsup : ∀ (t : Finset (Fin n)), ∃ b, Reach initial b ∧ φ b = L (∑ i ∈ t, Pi.single i 1) := by
  intro t
  induction t using Finset.induction_on with
  | empty => exact ⟨initial, Relation.ReflTransGen.refl, by simp [hinit]⟩
  | insert i t hi ih =>
    obtain ⟨b, hb, he⟩ := ih
    refine ⟨fun x : Fin n => if («COND») then !(b x) else b x, Relation.ReflTransGen.tail hb ⟨i, rfl⟩, ?_⟩
    rw [hstep, he, Finset.sum_insert hi, map_add, add_comm]
have hrange : φ '' {b : Fin n → Bool | Reach initial b} = Set.range L := by
  ext v
  constructor
  · rintro ⟨b, hb, rfl⟩; exact hsub b hb
  · rintro ⟨c, rfl⟩
    obtain ⟨b, hb, he⟩ := hsup (Finset.univ.filter fun i => c i = 1)
    refine ⟨b, hb, ?_⟩
    have hc : (∑ i ∈ Finset.univ.filter (fun i => c i = 1), (Pi.single i 1 : Fin n → ZMod 2)) = c := by
      funext x
      rw [Finset.sum_apply]
      simp only [Pi.single_apply, Finset.sum_ite_eq, Finset.mem_filter, Finset.mem_univ, true_and]
      rcases h01 (c x) with h | h <;> simp [h]
    rw [he, hc]
have hcount : Set.ncard {b : Fin n → Bool | Reach initial b} = (Set.range L).ncard := by
  rw [← Set.ncard_image_of_injective _ hφ, hrange]
have hcard : Nat.card (Fin n → ZMod 2) = 2 ^ n := by
  rw [Nat.card_eq_fintype_card, Fintype.card_fun, ZMod.card, Fintype.card_fin]
-- a vector of the kernel has period 3 and is fixed by its first two entries
let pat : ZMod 2 → ZMod 2 → ℕ → ZMod 2 := fun a b k => if k % 3 = 0 then a else if k % 3 = 1 then b else a + b
have hpat : ∀ c : Fin n → ZMod 2, (∀ x, c (P x) + c x + c (S x) = 0) → ∀ a b : ZMod 2, c ⟨0, h0n⟩ = a → c ⟨1, h1n⟩ = b → ∀ (k : ℕ) (hk : k < n), c ⟨k, hk⟩ = pat a b k := by
  intro c hc a b ha hb
  have key : ∀ k : ℕ, ∀ hk : k < n, c ⟨k, hk⟩ = pat a b k ∧ (∀ hk' : k + 1 < n, c ⟨k + 1, hk'⟩ = pat a b (k + 1)) := by
    intro k
    induction k with
    | zero => intro _; exact ⟨by simpa [pat] using ha, fun _ => by simpa [pat] using hb⟩
    | succ k ih =>
      intro hk
      obtain ⟨a0, a1⟩ := ih (by omega)
      refine ⟨a1 hk, fun hk' => ?_⟩
      have ec := hc ⟨k + 1, hk⟩
      have p1 : P ⟨k + 1, hk⟩ = ⟨k, by omega⟩ := by apply Fin.ext; rw [hPv]; simp
      have p2 : S ⟨k + 1, hk⟩ = ⟨k + 1 + 1, hk'⟩ := by
        apply Fin.ext; rw [hSv]; show (if k + 1 + 1 = n then 0 else k + 1 + 1) = k + 1 + 1
        rw [if_neg (by omega)]
      rw [p1, p2, a0, a1 hk] at ec
      have hx : k % 3 = 0 ∨ k % 3 = 1 ∨ k % 3 = 2 := by omega
      have s1 : c ⟨k + 1 + 1, hk'⟩ = -(pat a b k + pat a b (k + 1)) := by linear_combination ec
      rw [s1]
      rcases hx with h | h | h
      · have e1 : (k + 1) % 3 = 1 := by omega
        have e2 : (k + 1 + 1) % 3 = 2 := by omega
        rcases h01 a with rfl | rfl <;> rcases h01 b with rfl | rfl <;> simp [pat, h, e1, e2] <;> decide
      · have e1 : (k + 1) % 3 = 2 := by omega
        have e2 : (k + 1 + 1) % 3 = 0 := by omega
        rcases h01 a with rfl | rfl <;> rcases h01 b with rfl | rfl <;> simp [pat, h, e1, e2] <;> decide
      · have e1 : (k + 1) % 3 = 0 := by omega
        have e2 : (k + 1 + 1) % 3 = 1 := by omega
        rcases h01 a with rfl | rfl <;> rcases h01 b with rfl | rfl <;> simp [pat, h, e1, e2] <;> decide
  intro k hk
  exact (key k hk).1
have hmem : ∀ c, c ∈ L.ker ↔ ∀ x, c (P x) + c x + c (S x) = 0 := by
  intro c; rw [AddMonoidHom.mem_ker]; constructor
  · intro h x; have := congrFun h x; simpa [hL] using this
  · intro h; funext x; simpa [hL] using h x
`;

/** Both counts, under the script's own names. */
const GENERAL_RESULT = String.raw`have res : (3 ∣ n → Set.ncard {b : Fin n → Bool | Reach initial b} = 2 ^ (n - 2)) ∧ (¬ 3 ∣ n → Set.ncard {b : Fin n → Bool | Reach initial b} = 2 ^ n) := by
  constructor
  · intro hdiv
    have h3 : n % 3 = 0 := Nat.mod_eq_zero_of_dvd hdiv
    have hker : Nat.card L.ker = 4 := by
      let ψ : L.ker → ZMod 2 × ZMod 2 := fun c => (c.1 ⟨0, h0n⟩, c.1 ⟨1, h1n⟩)
      have hψ : Function.Bijective ψ := by
        constructor
        · intro c d h
          have h0 : c.1 ⟨0, h0n⟩ = d.1 ⟨0, h0n⟩ := congrArg Prod.fst h
          have h1 : c.1 ⟨1, h1n⟩ = d.1 ⟨1, h1n⟩ := congrArg Prod.snd h
          apply Subtype.ext
          funext x
          have a := hpat c.1 ((hmem c.1).1 c.2) _ _ h0 h1 x.val x.isLt
          have b := hpat d.1 ((hmem d.1).1 d.2) _ _ rfl rfl x.val x.isLt
          exact a.trans b.symm
        · rintro ⟨a, b⟩
          have hc : (fun x : Fin n => pat a b x.val) ∈ L.ker := by
            rw [hmem]
            intro x
            have hx := x.isLt
            have m1 : (P x).val % 3 = (x.val + 2) % 3 := by rw [hPv]; split_ifs <;> omega
            have p1 : (S x).val % 3 = (x.val + 1) % 3 := by rw [hSv]; split_ifs <;> omega
            have hx3 : x.val % 3 = 0 ∨ x.val % 3 = 1 ∨ x.val % 3 = 2 := by omega
            simp only [pat, m1, p1]
            rcases hx3 with h | h | h
            · have e1 : (x.val + 2) % 3 = 2 := by omega
              have e2 : (x.val + 1) % 3 = 1 := by omega
              rcases h01 a with rfl | rfl <;> rcases h01 b with rfl | rfl <;> simp [h, e1, e2] <;> decide
            · have e1 : (x.val + 2) % 3 = 0 := by omega
              have e2 : (x.val + 1) % 3 = 2 := by omega
              rcases h01 a with rfl | rfl <;> rcases h01 b with rfl | rfl <;> simp [h, e1, e2] <;> decide
            · have e1 : (x.val + 2) % 3 = 1 := by omega
              have e2 : (x.val + 1) % 3 = 0 := by omega
              rcases h01 a with rfl | rfl <;> rcases h01 b with rfl | rfl <;> simp [h, e1, e2] <;> decide
          refine ⟨⟨_, hc⟩, ?_⟩
          simp [ψ, pat]
      rw [Nat.card_congr (Equiv.ofBijective ψ hψ), Nat.card_eq_fintype_card]; rfl
    have hidx := AddSubgroup.card_mul_index L.ker
    rw [hker, hcard, AddSubgroup.index_ker] at hidx
    have hpow : (2:ℕ) ^ n = 4 * 2 ^ (n - 2) := by
      have e : n = (n - 2) + 2 := by omega
      conv_lhs => rw [e]
      rw [pow_add]; ring
    have hr : Nat.card L.range = 2 ^ (n - 2) := by
      rw [hpow] at hidx; exact Nat.eq_of_mul_eq_mul_left (by norm_num) hidx
    rw [hcount, ← AddMonoidHom.coe_range, ← Nat.card_coe_set_eq]
    exact hr
  · intro hnd
    have h3 : n % 3 = 1 ∨ n % 3 = 2 := by
      have : n % 3 ≠ 0 := fun h => hnd (Nat.dvd_of_mod_eq_zero h)
      omega
    have hinj : Function.Injective L := by
      rw [injective_iff_map_eq_zero]
      intro c hc0
      have hc : ∀ x, c (P x) + c x + c (S x) = 0 := (hmem c).1 ((AddMonoidHom.mem_ker).2 hc0)
      obtain ⟨a, ha⟩ : ∃ a, c ⟨0, h0n⟩ = a := ⟨_, rfl⟩
      obtain ⟨b, hb⟩ : ∃ b, c ⟨1, h1n⟩ = b := ⟨_, rfl⟩
      have hp' := hpat c hc a b ha hb
      have w0 := hc ⟨0, h0n⟩
      have q1 : P ⟨0, h0n⟩ = ⟨n - 1, by omega⟩ := by apply Fin.ext; rw [hPv]; simp
      have q2 : S ⟨0, h0n⟩ = ⟨1, h1n⟩ := by
        apply Fin.ext; rw [hSv]; show (if 0 + 1 = n then 0 else 0 + 1) = 1
        rw [if_neg (by omega)]
      rw [q1, q2, hp' (n - 1) (by omega), ha, hb] at w0
      have wl := hc ⟨n - 1, by omega⟩
      have q3 : P ⟨n - 1, by omega⟩ = ⟨n - 2, by omega⟩ := by
        apply Fin.ext; rw [hPv]; show (if n - 1 = 0 then n - 1 else n - 1 - 1) = n - 2
        rw [if_neg (by omega)]; omega
      have q4 : S ⟨n - 1, by omega⟩ = ⟨0, h0n⟩ := by
        apply Fin.ext; rw [hSv]; show (if n - 1 + 1 = n then 0 else n - 1 + 1) = 0
        rw [if_pos (by omega)]
      rw [q3, q4, hp' (n - 2) (by omega), hp' (n - 1) (by omega), ha] at wl
      have hab : a = 0 ∧ b = 0 := by
        rcases h3 with h | h
        · have r1 : (n - 1) % 3 = 0 := by omega
          have r2 : (n - 2) % 3 = 2 := by omega
          simp only [pat, r1, r2] at w0 wl
          revert w0 wl
          rcases h01 a with rfl | rfl <;> rcases h01 b with rfl | rfl <;> decide
        · have r1 : (n - 1) % 3 = 1 := by omega
          have r2 : (n - 2) % 3 = 0 := by omega
          simp only [pat, r1, r2] at w0 wl
          revert w0 wl
          rcases h01 a with rfl | rfl <;> rcases h01 b with rfl | rfl <;> decide
      funext x
      have hx := hp' x.val x.isLt
      rw [hab.1, hab.2] at hx
      simpa [pat] using hx
    rw [hcount, ← Nat.card_coe_set_eq, Nat.card_congr (Equiv.ofInjective L hinj).symm, hcard]`;

export function flipCycleGeneralScripts(theoremType: string): string[] {
  const s = flipCycleGeneralShape(theoremType);
  if (!s) return [];
  const cellText = (k: number) => (k === 0 ? "x.val = i.val" : k === 1 ? "x.val = (i.val + 1) % n" : "x.val = (i.val + n - 1) % n");
  const proofOf = (k: number) => (k === 0 ? "a" : k === 1 ? "b" : "c");
  const inject = (k: number) => {
    const at = s.order.indexOf(k);
    const h = proofOf(k);
    return at === 0 ? `if_pos (Or.inl ${h})` : at === 1 ? `if_pos (Or.inr (Or.inl ${h}))` : `if_pos (Or.inr (Or.inr ${h}))`;
  };
  const none = `if_neg (not_or.2 ⟨${proofOf(s.order[0])}, not_or.2 ⟨${proofOf(s.order[1])}, ${proofOf(s.order[2])}⟩⟩)`;
  const fill: Record<string, string> = { COND: s.order.map(cellText).join(" ∨ "), R0: inject(0), R1: inject(1), R2: inject(-1), R3: none };
  const names = { board: "Board", initial: "initial", step: "Step", reach: "Reach" } as const;
  const intro = [
    `revert ${s.hn}`,
    `revert ${s.n}`,
    "intro n hn",
    `intro ${s.lets.map((l) => names[l]).join(" ")}`,
    ...(s.lets.includes("reach") ? [] : ["let Reach : (Fin n → Bool) → (Fin n → Bool) → Prop := Relation.ReflTransGen Step"]),
    "have hn : 3 ≤ n := by omega",
  ];
  const d1 = s.mod ? "(Nat.dvd_of_mod_eq_zero h)" : "h";
  const d2 = s.mod ? "(fun d => h (Nat.mod_eq_zero_of_dvd d))" : "h";
  const glue =
    s.conclusion === "and"
      ? [`exact ⟨fun h => res.1 ${d1}, fun h => res.2 ${d2}⟩`]
      : s.conclusion === "and_swapped"
        ? [`exact ⟨fun h => res.2 ${d2}, fun h => res.1 ${d1}⟩`]
        : ["split_ifs with h", `· exact res.1 ${d1}`, `· exact res.2 ${d2}`];
  const body = `${GENERAL_COMMON}\n${GENERAL_RESULT}`.replace(/«(\w+)»/g, (_, k: string) => fill[k]);
  return [[...intro, body, ...glue].join("\n")];
}
