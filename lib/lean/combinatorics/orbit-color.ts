/**
 * Counting colourings up to rotation (and reflection) — the function form of orbit.ts (which
 * counts subsets): "the six vertices of a hexagon in four colours, neighbours different, turned
 * and flipped copies count once" (a session: 92; the cascade, the finite count and the search all
 * failed, and the decomposition named exactly the three steps below and proved none) —
 *
 *   let Valid : (Fin N → Fin K) → Prop := …;
 *   let Rot : Fin N → (Fin N → Fin K) → (Fin N → Fin K) := fun k c => fun i => c (i + k);
 *   let Ref : Fin N → (Fin N → Fin K) → (Fin N → Fin K) := fun k c => fun i => c (k - i);   (optional)
 *   let Orbit : (Fin N → Fin K) → Set (Fin N → Fin K) := fun c => {d | Valid d ∧ ∃ k : Fin N, d = Rot k c ∨ d = Ref k c};
 *   Set.ncard {O : Set (Fin N → Fin K) | ∃ c : Fin N → Fin K, Valid c ∧ O = Orbit c} = M
 *
 * As in orbit.ts, Lean lists one representative per orbit (`#eval`, outside the proof) and the
 * program writes the proof: rotations and reflections compose to rotations and reflections, so an
 * orbit is the orbit of any member; the kernel checks that the representatives are valid, that each
 * is the smallest of its valid images, and that every valid colouring is an image of one.
 *
 * A colouring is a number here — its colours as the digits in base K (`code`, written out as a sum
 * so that `omega` proves `decode (code c) = c` digit by digit) — and the kernel goes through the
 * numbers below K ^ N, never through the functions (Lean's `Fintype` of a function type is far past
 * what the kernel reduces). The images of all representatives are one number `B` (bit x for the
 * code x of an image), as in orbit.ts. Valid may be any decidable condition. K ^ N ≤ 20 000.
 *
 * The limit is real, not caution (measured 2026-12-27, after it was raised to 600 000 for twelve
 * beads in three colours, four of each — 3 ^ 12 = 531 441 colourings — and the proof then ran out of
 * time on the Mac, 120 s, and out of memory in the 4 GB test machine): the kernel's walk through
 * the numbers below K ^ N keeps what it has reduced. A walk over 59 049 numbers with the cheapest
 * possible test (twelve divisions each) took 12 s and 3.9 GB; with `Valid` as the statement writes
 * it — a Finset count per colour — far more. Past the limit this route needs another proof: the
 * range in pieces, each its own kernel check, with a validity test on numbers that is proved equal
 * to `Valid`; or a search that only visits valid colourings, with its correctness proved.
 * For `Valid` = every colour equally often that proof is orbit-color-counts.ts (up to COLOR_COUNT_MAX).
 * Not read: a rotation written `c (i - k)`, colourings of anything but `Fin N`, Finsets (orbit.ts).
 */
import { splitLets, squash, type LetDef } from "./lets";

export interface ColorOrbitShape {
  names: string[];
  lets: LetDef[];
  valid: string;
  rot: string;
  ref?: string;
  orbit: string;
  /** Places and colours. */
  n: number;
  k: number;
  total: number;
}

const ID = "[A-Za-z_][\\w'₀-₉]*";
export const COLOR_ORBIT_MAX = 20_000;
/** With every colour used equally often (equalCounts) another proof applies, orbit-color-counts.ts: measured at 3 ^ 12. */
export const COLOR_COUNT_MAX = 600_000;

/** q when `Valid` says: every colour exactly q times. */
export function equalCounts(shape: Pick<ColorOrbitShape, "lets" | "valid" | "n" | "k">): number | undefined {
  const v = shape.lets.find((l) => l.name === shape.valid);
  if (!v) return undefined;
  const t = squash(v.value);
  const filter = `(?:\\(Finset\\.univ\\.filter \\(fun (${ID}) => \\1 \\3 = \\2\\)\\)\\.card|\\(Finset\\.filter \\(fun (${ID}) => \\1 \\4 = \\2\\) Finset\\.univ\\)\\.card|Finset\\.card \\(Finset\\.filter \\(fun (${ID}) => \\1 \\5 = \\2\\) Finset\\.univ\\))`;
  const m = new RegExp(`^fun (${ID}) => ∀ (${ID}) : Fin ${shape.k}, ${filter} = (\\d+)$`).exec(t);
  if (!m) return undefined;
  const q = Number(m[6]);
  return q * shape.k === shape.n && q >= 1 ? q : undefined;
}



export function colorOrbitShape(theoremType: string): ColorOrbitShape | undefined {
  const sp = splitLets(theoremType);
  if (!sp) return undefined;
  const body = squash(sp.body);
  const FN = "Fin (\\d+) → Fin (\\d+)";
  const b = new RegExp(`^Set\\.ncard \\{ ?(${ID})(?: : Set \\(${FN}\\))? \\| ∃ (${ID})(?: : Fin \\d+ → Fin \\d+)?, (${ID}) \\4 ∧ \\1 = (${ID}) \\4 ?\\} = (\\d+)$`).exec(body);
  if (!b) return undefined;
  const [, , n1, k1, , valid, orbit, total] = b;
  const def = (name: string) => sp.lets.find((l) => l.name === name);
  const ob = def(orbit);
  const vd = def(valid);
  if (!ob || !vd) return undefined;
  const o = new RegExp(`^fun (${ID}) => \\{ ?(${ID})(?: : Fin \\d+ → Fin \\d+)? \\| ${valid} \\2 ∧ ∃ (${ID})(?: : Fin \\d+)?, \\2 = (${ID}) \\3 \\1(?: ∨ \\2 = (${ID}) \\3 \\1)? ?\\}$`).exec(squash(ob.value));
  if (!o) return undefined;
  const rot = o[4];
  const ref = o[5];
  const ty = new RegExp(FN).exec(vd.type ?? "") ?? new RegExp(FN).exec(ob.type ?? "");
  const n = Number(n1 ?? ty?.[1]);
  const k = Number(k1 ?? ty?.[2]);
  if (!Number.isInteger(n) || !Number.isInteger(k) || n < 2 || k < 2) return undefined;
  if (k ** n > (equalCounts({ lets: sp.lets, valid, n, k }) === undefined ? COLOR_ORBIT_MAX : COLOR_COUNT_MAX)) return undefined;
  const isMap = (name: string, at: (i: string, k: string) => string) => {
    const d = def(name);
    if (!d) return false;
    const m = new RegExp(`^fun (${ID}) (${ID})(?: =>)? (?:fun )?(${ID}) => \\2 \\((.+)\\)$`).exec(squash(d.value));
    return !!m && squash(m[4]) === at(m[3], m[1]);
  };
  if (!isMap(rot, (i, j) => `${i} + ${j}`)) return undefined;
  if (ref && !isMap(ref, (i, j) => `${j} - ${i}`)) return undefined;
  return { names: sp.lets.map((l) => l.name), lets: sp.lets, valid, rot, ...(ref ? { ref } : {}), orbit, n, k, total: Number(total) };
}

/**
 * The command that makes Lean list one representative per orbit, as codes (the colours as base-K
 * digits, place 0 first), in rising order: each is the smallest valid member of its orbit.
 */
export function colorOrbitEvalCommand(shape: ColorOrbitShape, ns = "ColorOrbitReps"): string {
  const { n, k, valid, rot, ref } = shape;
  const defs = shape.lets.map((l) => `abbrev ${l.name}${l.type ? ` : ${l.type}` : ""} := ${l.value}`);
  const images = ref ? `[code (${rot} j c), code (${ref} j c)]` : `[code (${rot} j c)]`;
  return [
    `namespace ${ns}`,
    ...defs,
    `def code (c : Fin ${n} → Fin ${k}) : Nat := (List.finRange ${n}).foldl (fun b i => b * ${k} + (c i).val) 0`,
    `def decode (m : Nat) : Fin ${n} → Fin ${k} := fun i => ⟨m / ${k} ^ (${n} - 1 - i.val) % ${k}, Nat.mod_lt _ (by decide)⟩`,
    `#eval`,
    `  toString (((List.range ${k ** n}).foldl (fun (acc : List Nat × Array Bool) m =>`,
    `     let c := decode m`,
    `     if acc.2[m]! || !decide (${valid} c) then acc`,
    `     else (m :: acc.1, ((List.finRange ${n}).flatMap (fun j => ${images})).foldl (fun a x => a.set! x true) acc.2))`,
    `   ([], Array.replicate ${k ** n} false)).1.reverse)`,
    `end ${ns}`,
  ].join("\n");
}

/** `[273, 274]` from the #eval output (printed as a string: Lean cuts a long list short with `⋯`). */
export function parseCodes(text: string): number[] | undefined {
  const t = text.replace(/\s+/g, "").replace(/^"|"$/g, "");
  if (!/^\[(\d+(,\d+)*)?\]$/.test(t)) return undefined;
  return JSON.parse(t) as number[];
}

/** A code as its colours, place 0 first. */
export function codeDigits(code: number, n: number, k: number): number[] {
  return Array.from({ length: n }, (_, i) => Math.floor(code / k ** (n - 1 - i)) % k);
}

const SCRIPT_NAMES = new Set(["rr", "fr", "rf", "ff", "r0", "oRot", "oRef", "code", "decode", "hdec", "hlt", "hcodeInj", "hbit", "RL", "hnd", "hRc", "hRv", "hmin", "IM", "B", "hB", "hcovB", "hcover", "hset", "hinj"]);

/**
 * What every proof of this shape starts with: the maps compose (rr, fr, rf, ff, r0), an orbit is the
 * orbit of any member (oRot, oRef), a colouring as a number (code, decode, hdec, hlt, hcodeInj) and
 * the bits of a folded mask (hbit). Undefined when the statement names a let like one of these.
 */
export function colorOrbitPrelude(shape: ColorOrbitShape, more: string[] = []): string[] | undefined {
  if (shape.names.some((x) => SCRIPT_NAMES.has(x) || more.includes(x))) return undefined;
  const { n, k, rot: Rt, ref: Rf, orbit: Ob } = shape;
  const T = `Fin ${n} → Fin ${k}`;
  const size = k ** n;
  const idx = Array.from({ length: n }, (_, i) => i);
  const sum = idx.map((i) => `(c ${i}).val * ${k ** (n - 1 - i)}`).join(" + ");
  const bounds = idx.map((i) => `  have b${i} := (c ${i}).isLt`);
  const comp = (name: string, lhs: string, rhs: string, defs: string[]) => `have ${name} : ∀ j k c, ${lhs} = ${rhs} := by\n  intro j k c; funext i; simp only [${defs.join(", ")}]; congr 1; abel`;
  const L: string[] = [`intro ${shape.names.join(" ")}`];
  L.push(comp("rr", `${Rt} k (${Rt} j c)`, `${Rt} (j + k) c`, [Rt]));
  if (Rf) {
    L.push(comp("fr", `${Rf} k (${Rt} j c)`, `${Rf} (k + j) c`, [Rt, Rf]));
    L.push(comp("rf", `${Rt} k (${Rf} j c)`, `${Rf} (j - k) c`, [Rt, Rf]));
    L.push(comp("ff", `${Rf} k (${Rf} j c)`, `${Rt} (j - k) c`, [Rt, Rf]));
  }
  L.push(`have r0 : ∀ c, ${Rt} 0 c = c := by\n  intro c; funext i; simp only [${Rt}, add_zero]`);
  const head = (name: string, g: string) => [`have ${name} : ∀ j c, ${Ob} (${g} j c) = ${Ob} c := by`, `  intro j c; ext t; simp only [${Ob}, Set.mem_ofPred_eq]`, `  constructor`];
  if (Rf) {
    L.push(
      [
        ...head("oRot", Rt),
        `  · rintro ⟨hv, k, h | h⟩`,
        `    · exact ⟨hv, j + k, Or.inl (h.trans (rr j k c))⟩`,
        `    · exact ⟨hv, k + j, Or.inr (h.trans (fr j k c))⟩`,
        `  · rintro ⟨hv, k, h | h⟩`,
        `    · exact ⟨hv, k - j, Or.inl (h.trans (by rw [rr]; congr 1; abel))⟩`,
        `    · exact ⟨hv, k - j, Or.inr (h.trans (by rw [fr]; congr 1; abel))⟩`,
      ].join("\n"),
    );
    L.push(
      [
        ...head("oRef", Rf),
        `  · rintro ⟨hv, k, h | h⟩`,
        `    · exact ⟨hv, j - k, Or.inr (h.trans (rf j k c))⟩`,
        `    · exact ⟨hv, j - k, Or.inl (h.trans (ff j k c))⟩`,
        `  · rintro ⟨hv, k, h | h⟩`,
        `    · exact ⟨hv, j - k, Or.inr (h.trans (by rw [ff]; congr 1; abel))⟩`,
        `    · exact ⟨hv, j - k, Or.inl (h.trans (by rw [rf]; congr 1; abel))⟩`,
      ].join("\n"),
    );
  } else {
    L.push([...head("oRot", Rt), `  · rintro ⟨hv, k, h⟩`, `    exact ⟨hv, j + k, h.trans (rr j k c)⟩`, `  · rintro ⟨hv, k, h⟩`, `    exact ⟨hv, k - j, h.trans (by rw [rr]; congr 1; abel)⟩`].join("\n"));
  }

  // a colouring as a number: its colours as base-K digits
  L.push(`let code : (${T}) → ℕ := fun c => ${sum}`);
  L.push(`let decode : ℕ → (${T}) := fun m i => (⟨m / ${k} ^ (${n} - 1 - i.val) % ${k}, Nat.mod_lt _ (by norm_num)⟩ : Fin ${k})`);
  L.push([`have hdec : ∀ c : ${T}, decode (code c) = c := by`, `  intro c`, ...bounds, `  funext i`, `  apply Fin.ext`, `  fin_cases i`, ...idx.map((i) => `  · show (${sum}) / ${k ** (n - 1 - i)} % ${k} = (c ${i}).val; omega`)].join("\n"));
  L.push([`have hlt : ∀ c : ${T}, code c < ${size} := by`, `  intro c`, ...bounds, `  show ${sum} < ${size}`, `  omega`].join("\n"));
  L.push(`have hcodeInj : ∀ c d : ${T}, code c = code d → c = d := by\n  intro c d h; rw [← hdec c, ← hdec d, h]`);
  L.push(
    [
      `have hbit : ∀ (l : List ℕ) (b j : ℕ), (l.foldl (fun b c => b ||| 2 ^ c) b).testBit j = (b.testBit j || decide (j ∈ l)) := by`,
      `  intro l`,
      `  induction l with`,
      `  | nil => intro b j; simp`,
      `  | cons a l ih =>`,
      `    intro b j`,
      `    rw [List.foldl_cons, ih, Nat.testBit_or, Nat.testBit_two_pow]`,
      `    by_cases h : a = j <;> simp [h, eq_comm]`,
    ].join("\n"),
  );

  return L;
}

/** The proof, given the representatives' codes (each the smallest valid member of its orbit). */
export function colorOrbitScript(shape: ColorOrbitShape, reps: number[]): string | undefined {
  const L = colorOrbitPrelude(shape);
  if (!L) return undefined;
  const { n, k, valid: V, rot: Rt, ref: Rf, orbit: Ob } = shape;
  const T = `Fin ${n} → Fin ${k}`;
  const size = k ** n;

  // the representatives
  L.push(`let RL : List ℕ := [${reps.join(", ")}]`);
  L.push(`have hnd : RL.Nodup := by decide +kernel`);
  L.push(`have hRc : ∀ m ∈ RL, code (decode m) = m := by decide +kernel`);
  L.push(`have hRv : ∀ m ∈ RL, ${V} (decode m) := by\n  simp only [${V}]; decide +kernel`);
  const least = (g: string) => `(${V} (${g} k (decode m)) → m ≤ code (${g} k (decode m)))`;
  L.push(`have hmin : ∀ m ∈ RL, ∀ k : Fin ${n}, ${least(Rt)}${Rf ? ` ∧ ${least(Rf)}` : ""} := by\n  simp only [${[V, Rt, Rf].filter(Boolean).join(", ")}]; decide +kernel`);

  // every image of every representative, as one number
  L.push(`let IM : List ℕ := RL.flatMap (fun m => (List.finRange ${n}).flatMap (fun k => [code (${Rt} k (decode m))${Rf ? `, code (${Rf} k (decode m))` : ""}]))`);
  L.push(`let B : ℕ := IM.foldl (fun b c => b ||| 2 ^ c) 0`);
  L.push(
    [
      `have hB : ∀ x, B.testBit x = true → ∃ m ∈ RL, ∃ k : Fin ${n}, x = code (${Rt} k (decode m))${Rf ? ` ∨ x = code (${Rf} k (decode m))` : ""} := by`,
      `  intro x hx`,
      `  have h := hbit IM 0 x`,
      `  simp only [Nat.zero_testBit, Bool.false_or] at h`,
      `  have hx' : x ∈ IM := of_decide_eq_true (h.symm.trans hx)`,
      `  simpa only [IM, List.mem_flatMap, List.mem_finRange, true_and, List.mem_cons, List.mem_singleton, List.not_mem_nil, or_false] using hx'`,
    ].join("\n"),
  );
  L.push(`have hcovB : (List.range ${size}).all (fun x => !decide (${V} (decode x)) || B.testBit x) = true := by\n  simp only [${V}]; decide +kernel`);
  L.push(
    [
      `have hcover : ∀ c, ${V} c → ∃ m ∈ RL, ${Ob} c = ${Ob} (decode m) := by`,
      `  intro c hc`,
      `  have h := List.all_eq_true.1 hcovB (code c) (List.mem_range.2 (hlt c))`,
      `  rw [hdec c] at h`,
      `  rcases Bool.or_eq_true_iff.1 h with h | h`,
      `  · simp only [Bool.not_eq_true', decide_eq_false_iff_not] at h; exact absurd hc h`,
      ...(Rf
        ? [`  · obtain ⟨m, hm, k, e | e⟩ := hB _ h`, `    · exact ⟨m, hm, by rw [hcodeInj _ _ e]; exact oRot k (decode m)⟩`, `    · exact ⟨m, hm, by rw [hcodeInj _ _ e]; exact oRef k (decode m)⟩`]
        : [`  · obtain ⟨m, hm, k, e⟩ := hB _ h`, `    exact ⟨m, hm, by rw [hcodeInj _ _ e]; exact oRot k (decode m)⟩`]),
    ].join("\n"),
  );
  L.push(`clear hcovB`);
  L.push(
    [
      `have hset : {O : Set (${T}) | ∃ c : ${T}, ${V} c ∧ O = ${Ob} c} = (fun m : ℕ => ${Ob} (decode m)) '' {m | m ∈ RL} := by`,
      `  ext O; simp only [Set.mem_ofPred_eq, Set.mem_image]`,
      `  constructor`,
      `  · rintro ⟨c, hc, rfl⟩`,
      `    obtain ⟨m, hm, he⟩ := hcover c hc`,
      `    exact ⟨m, hm, he.symm⟩`,
      `  · rintro ⟨m, hm, rfl⟩`,
      `    exact ⟨decode m, hRv m hm, rfl⟩`,
    ].join("\n"),
  );
  const atLeast = (side: string) => [`have := (hmin ra ha k)${side} (hk ▸ hv)`, `rw [← hk, hRc rb hb] at this; exact this`];
  L.push(
    [
      `have hinj : Set.InjOn (fun m : ℕ => ${Ob} (decode m)) {m | m ∈ RL} := by`,
      `  intro r1 h1 r2 h2 he`,
      `  have he' : ${Ob} (decode r1) = ${Ob} (decode r2) := he`,
      `  have hle : ∀ ra ∈ RL, ∀ rb ∈ RL, decode rb ∈ ${Ob} (decode ra) → ra ≤ rb := by`,
      `    intro ra ha rb hb hmem`,
      ...(Rf
        ? [`    obtain ⟨hv, k, hk | hk⟩ := hmem`, ...atLeast(".1").map((x, i) => (i ? `      ${x}` : `    · ${x}`)), ...atLeast(".2").map((x, i) => (i ? `      ${x}` : `    · ${x}`))]
        : [`    obtain ⟨hv, k, hk⟩ := hmem`, ...atLeast("").map((x) => `    ${x}`)]),
      `  have m1 : decode r1 ∈ ${Ob} (decode r1) := ⟨hRv r1 h1, 0, ${Rf ? "Or.inl " : ""}(r0 _).symm⟩`,
      `  have m2 : decode r2 ∈ ${Ob} (decode r2) := ⟨hRv r2 h2, 0, ${Rf ? "Or.inl " : ""}(r0 _).symm⟩`,
      `  rw [he'] at m1`,
      `  rw [← he'] at m2`,
      `  exact Nat.le_antisymm (hle r1 h1 r2 h2 m2) (hle r2 h2 r1 h1 m1)`,
    ].join("\n"),
  );
  L.push(`rw [hset, hinj.ncard_image, show {m | m ∈ RL} = (RL.toFinset : Set ℕ) by ext; simp, Set.ncard_coe_finset, List.toFinset_card_of_nodup hnd]`);
  L.push("rfl");
  return L.join("\n");
}
