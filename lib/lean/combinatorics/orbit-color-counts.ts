/**
 * Colourings up to rotation and reflection when every colour is used the same number of times,
 * past the size orbit-color.ts can walk (2026-12-27: twelve beads, three colours, four of each —
 * 1493; 3 ^ 12 = 531 441 colourings).
 *
 * orbit-color.ts has the kernel test `Valid (decode x)` for every number x below K ^ N. That is a
 * Finset count per colour per number — about 2 ms each, a quarter of an hour here — and the kernel
 * keeps what it reduces, so the memory goes with it. This proof never evaluates `Valid` on a
 * function:
 *
 *   - `Valid c` is proved equal to one equation between numbers, once and for all c: with W = N + 1,
 *     Σᵢ W ^ (c i) = q·(1 + W + … + W^(K−1)) — each colour counted in its own base-W digit (hV).
 *   - The kernel's walk is a recursion over the digits, most significant first, carrying that sum:
 *     `go n x acc` — three additions a node instead of twelve divisions a number (hgo is its
 *     meaning, by induction). It is cut into pieces of at most 3 ^ 9 leaves, each its own
 *     `decide +kernel`, so the memory of one piece is returned before the next.
 *   - Rotations and reflections act on the numbers by closed formulas (a rotation by j is
 *     x % K^(N−j) · K^j + x / K^(N−j)), each proved once against the maps of the statement (hr j,
 *     hF j, horbit), so an orbit is 2N numbers the kernel computes by arithmetic.
 *   - At a valid leaf x the kernel does not search the orbit. The program writes, for each piece, a
 *     table saying which image of x is the representative (one number, a base-2N digit a leaf);
 *     the kernel computes that one image and tests one bit of a mask of the representatives (BL,
 *     a number of about max-representative bits, checked against its definition once: hBL).
 *     Everything the kernel does is arithmetic on numbers: list walks, `min`, `contains` and a mask
 *     of all K ^ N bits each cost seconds or gigabytes at this size (measured, see CLAUDE.md).
 *
 * Reads the shape of orbit-color.ts with `Valid := fun c => ∀ col : Fin K, (Finset.univ.filter
 * (fun i => c i = col)).card = q` and K·q = N, K ^ N ≤ 600 000. The representatives come from Lean
 * as before (colorOrbitEvalCommand: 4 s for 531 441).
 */
import { COLOR_COUNT_MAX, colorOrbitPrelude, equalCounts, type ColorOrbitShape } from "./orbit-color";

/** Leaves of one kernel check (3 ^ 9: about 0.5 GB and a second in the kernel). */
const PIECE = 19_683;

const NAMES = ["ref0", "ref0K", "orbitN", "href0", "horbit", "hmemR", "hmemF", "wtR", "hcov", "hwt", "hfin", "hpow", "hcnt", "hV", "hRw", "hRc0", "hminN", "hbitN", "B", "BL", "hBL", "hB", "imgP", "himg", "himgN", "hKK", "nA", "nM", "nD", "nR", "nP", "nS", "nB0", "nB1", "hlen", "aV", "aTop"];

/** The numbers of the orbit of x: the N rotations, then (with reflections) the reflection of each. */
export function orbitNumbers(x: number, n: number, k: number, reflect: boolean): number[] {
  const rot = Array.from({ length: n }, (_, j) => (x % k ** (n - j)) * k ** j + Math.floor(x / k ** (n - j)));
  if (!reflect) return rot;
  const ref0 = (y: number) => {
    let out = 0;
    for (let i = 0; i < n; i++) out += (Math.floor(y / k ** (n - 1 - ((n - i) % n))) % k) * k ** (n - 1 - i);
    return out;
  };
  return [...rot, ...rot.map(ref0)];
}

/** The proof for equal colour counts, given the representatives' codes; `piece` = leaves of one kernel check. */
export function colorOrbitCountScript(shape: ColorOrbitShape, reps: number[], piece = PIECE): string | undefined {
  const q = equalCounts(shape);
  if (q === undefined || shape.k ** shape.n > COLOR_COUNT_MAX) return undefined;
  const prelude = colorOrbitPrelude(shape, NAMES);
  if (!prelude) return undefined;
  const { n, k, valid: V, rot: Rt, ref: Rf, orbit: Ob } = shape;
  const T = `Fin ${n} → Fin ${k}`;
  const size = k ** n;
  const idx = Array.from({ length: n }, (_, i) => i);
  const cols = Array.from({ length: k }, (_, j) => j);
  const sum = idx.map((i) => `(c ${i}).val * ${k ** (n - 1 - i)}`).join(" + ");
  const W = n + 1;
  const target = q * cols.reduce((a, j) => a + W ** j, 0);
  const E = Rf ? 2 * n : n;
  const sorted = [...reps].sort((x, y) => x - y);

  // U: everything about numbers alone, written before the statement's own names are introduced. The
  // context is then nearly empty, and that is the point: the same `omega` that takes 50 ms here took
  // 0.8 s with the maps, the lists and four dozen facts in sight (58 of them: 48 s), and a
  // `decide +kernel` there cost seconds of elaboration before the kernel started.
  const U: string[] = [];
  // C: the facts about colourings, after the prelude.
  const C: string[] = [];

  // ── arithmetic on N digits below K ─────────────────────────────────────
  const vs = idx.map((i) => `v${i}`);
  const small = vs.map((v) => `${v} < ${k}`).join(" → ");
  const vsum = idx.map((i) => `v${i} * ${k ** (n - 1 - i)}`).join(" + ");
  const fact = (name: string, statement: string) => U.push(`have ${name} : ∀ ${vs.join(" ")} : ℕ, ${small} → ${statement} := by\n  intros; omega`);
  const at = (name: string) => `${name} ${idx.map(() => "_").join(" ")} ${idx.map((i) => `(c ${i}).isLt`).join(" ")}`;
  const rotOf = (x: string, j: number) => `${x} % ${k ** (n - j)} * ${k ** j} + ${x} / ${k ** (n - j)}`;
  const pi = (i: number) => (n - i) % n;
  const digit = (i: number) => `(${sum})${idx.slice(0, i).map((t) => ` % ${k ** (n - 1 - t)}`).join("")} / ${k ** (n - 1 - i)}`;
  for (const j of idx) fact(`aR${j}`, `${idx.map((i) => `v${(i + j) % n} * ${k ** (n - 1 - i)}`).join(" + ")} = ${rotOf(`(${vsum})`, j)}`);
  if (Rf) for (const i of idx) fact(`aD${i}`, `(${vsum}) / ${k ** (n - 1 - i)} % ${k} = v${i}`);
  for (const i of idx) fact(`aG${i}`, `(${vsum})${idx.slice(0, i).map((t) => ` % ${k ** (n - 1 - t)}`).join("")} / ${k ** (n - 1 - i)} = v${i}`);
  const as0 = cols.map((j) => `a${j}`);
  U.push(`have aV : ∀ ${as0.join(" ")} : ℕ, ${as0.map((a) => `${a} ≤ ${n}`).join(" → ")} → (${cols.map((j) => `${W ** j} * a${j}`).join(" + ")} = ${target} ↔ ${as0.map((a) => `${a} = ${q}`).join(" ∧ ")}) := by\n  intros; omega`);

  // ── the maps on numbers, the representatives, the mask of their bits ──
  if (Rf) U.push(`let ref0 : ℕ → ℕ := fun x => ${idx.map((i) => `x / ${k ** (n - 1 - pi(i))} % ${k} * ${k ** (n - 1 - i)}`).join(" + ")}`);
  U.push(`let orbitN : ℕ → List ℕ := fun x => [${[...idx.map((j) => rotOf("x", j)), ...(Rf ? idx.map((j) => `ref0 (${rotOf("x", j)})`) : [])].join(", ")}]`);
  let mask = BigInt(0);
  for (const m of sorted) mask |= BigInt(1) << BigInt(m);
  U.push(`let RL : List ℕ := [${sorted.join(", ")}]`);
  // "no two equal" as "rising": one comparison a neighbour (all pairs, a million comparisons, ran the kernel out of memory)
  U.push(`have hnd : RL.Nodup := (List.isChain_iff_pairwise.1 (by decide +kernel : List.IsChain (· < ·) RL)).nodup`);
  U.push(`have hlen : RL.length = ${sorted.length} := by decide +kernel`);
  // the code of a colouring and back, as in the prelude (which defines them again, after the statement's names):
  // the round trip is checked on the representatives here (in general it is N divisions in one `omega`: out of memory)
  U.push(`have hRc0 : ∀ m ∈ RL, (fun (c : ${T}) => ${sum}) (fun i => (⟨m / ${k} ^ (${n} - 1 - i.val) % ${k}, Nat.mod_lt _ (by norm_num)⟩ : Fin ${k})) = m := by decide +kernel`);
  U.push(`have hminN : ∀ m ∈ RL, ∀ y ∈ orbitN m, m ≤ y := by decide +kernel`);
  U.push(
    [
      `have hbitN : ∀ (l : List ℕ) (b j : ℕ), (l.foldl (fun b c => b ||| 2 ^ c) b).testBit j = (b.testBit j || decide (j ∈ l)) := by`,
      `  intro l`,
      `  induction l with`,
      `  | nil => intro b j; simp`,
      `  | cons a l ih =>`,
      `    intro b j`,
      `    rw [List.foldl_cons, ih, Nat.testBit_or, Nat.testBit_two_pow]`,
      `    by_cases h : a = j <;> simp [h, eq_comm]`,
    ].join("\n"),
  );
  U.push(`let B : ℕ := RL.foldl (fun b c => b ||| 2 ^ c) 0`);
  U.push(`let BL : ℕ := 0x${mask.toString(16)}`);
  U.push(`have hBL : B = BL := by decide +kernel`);
  U.push(
    [
      `have hB : ∀ x, BL.testBit x = true → x ∈ RL := by`,
      `  intro x hx`,
      `  rw [← hBL] at hx`,
      `  have h := hbitN RL 0 x`,
      `  simp only [Nat.zero_testBit, Bool.false_or] at h`,
      `  exact of_decide_eq_true (h.symm.trans hx)`,
    ].join("\n"),
  );

  // ── one image, chosen by a number e: rotation e / 2 (with reflections: reflected when e is odd) ──
  // What the kernel evaluates is written with the bare operations (Nat.add, Nat.mod, …): through the
  // notation every `+` and `%` is several instance unfoldings, about twice the time and a third more memory.
  const nat = {
    add: (a: string, b: string) => `Nat.add (${a}) (${b})`,
    mul: (a: string, b: string) => `Nat.mul (${a}) (${b})`,
    div: (a: string, b: string) => `Nat.div (${a}) (${b})`,
    mod: (a: string, b: string) => `Nat.mod (${a}) (${b})`,
    pow: (a: string, b: string) => `Nat.pow (${a}) (${b})`,
  };
  const turn = Rf ? nat.div("e", "2") : "e";
  const shift = nat.pow(`${k}`, `Nat.sub ${n} (${turn})`);
  const rotK = nat.add(nat.mul(nat.mod("x", shift), nat.pow(`${k}`, turn)), nat.div("x", shift));
  if (Rf) {
    const ref0K = idx.map((i) => nat.mul(nat.mod(nat.div("x", `${k ** (n - 1 - pi(i))}`), `${k}`), `${k ** (n - 1 - i)}`)).reduce((a, b) => nat.add(a, b));
    U.push(`let ref0K : ℕ → ℕ := fun x => ${ref0K}`);
    U.push(`let imgP : ℕ → ℕ → ℕ := fun e x => cond (Nat.beq (${nat.mod("e", "2")}) 1) (ref0K (${rotK})) (${rotK})`);
  } else U.push(`let imgP : ℕ → ℕ → ℕ := fun e x => ${rotK}`);
  // every image is an entry of the orbit list — proved on numbers, here, by rewriting the bare operations into
  // the notation (asking Lean to see imgP e (code c) and the entry as the same term by unfolding took minutes)
  const bare = ["nA", "nM", "nD", "nR", "nP", "nS"];
  U.push("have nA : ∀ a b : ℕ, Nat.add a b = a + b := fun _ _ => rfl");
  U.push("have nM : ∀ a b : ℕ, Nat.mul a b = a * b := fun _ _ => rfl");
  U.push("have nD : ∀ a b : ℕ, Nat.div a b = a / b := fun _ _ => rfl");
  U.push("have nR : ∀ a b : ℕ, Nat.mod a b = a % b := fun _ _ => rfl");
  U.push("have nP : ∀ a b : ℕ, Nat.pow a b = a ^ b := fun _ _ => rfl");
  U.push("have nS : ∀ a b : ℕ, Nat.sub a b = a - b := fun _ _ => rfl");
  U.push("have nB0 : Nat.beq 0 1 = false := rfl");
  U.push("have nB1 : Nat.beq 1 1 = true := rfl");
  if (Rf) U.push(`have hKK : ∀ x, ref0K x = ref0 x := fun x => by simp only [ref0K, ref0, ${bare.join(", ")}]`);
  U.push(`have himgN : ∀ (x e : ℕ), e < ${E} → imgP e x ∈ orbitN x := by\n  intro x e he\n  interval_cases e <;> simp [imgP, orbitN, nB0, nB1, ${Rf ? "hKK, " : ""}${bare.join(", ")}]`);
  U.push(`let wtR : ℕ → ℕ → ℕ := fun n => Nat.rec (fun _ => 0) (fun n ih y => ${W} ^ (y / ${k} ^ n) + ih (y % ${k} ^ n)) n`);
  U.push(`have hRw : ∀ m ∈ RL, wtR ${n} m = ${target} := by decide +kernel`);

  // ── the walk over the digits: every number below K ^ N with the valid sum has a representative among its images ──
  // the pieces: the first `depth` digits fixed, `below` digits walked by one kernel check
  let below = n;
  while (k ** below > piece && below > 1) below--;
  const depth = n - below;
  const P = k ** below;
  // which image of x is the representative, for every valid x: the table of a piece is one number, digit y for x = p·P + y
  const tables: bigint[] = Array.from({ length: k ** depth }, () => BigInt(0));
  for (let x = 0; x < size; x++) {
    let acc = 0;
    for (let i = 0; i < n; i++) acc += W ** (Math.floor(x / k ** i) % k);
    if (acc !== target) continue;
    const orbit = orbitNumbers(x, n, k, !!Rf);
    const where = orbit.indexOf(Math.min(...orbit));
    const e = Rf ? (where < n ? 2 * where : 2 * (where - n) + 1) : where;
    tables[Math.floor(x / P)] += BigInt(e) * BigInt(E) ** BigInt(x % P);
  }
  const leaf = (tb: string, x: string) => `Nat.testBit BL (imgP (${nat.mod(nat.div(tb, nat.pow(`${E}`, nat.mod(x, `${P}`))), `${E}`)}) (${x}))`;
  const kid = (j: number) => (j === 0 ? `${k} * x` : `${k} * x + ${j}`);
  const kidK = (j: number) => (j === 0 ? nat.mul(`${k}`, "x") : nat.add(nat.mul(`${k}`, "x"), `${j}`));
  const part = (j: number) => `h'${".1".repeat(k - 1 - j)}${j === 0 ? "" : ".2"}`;
  const bs = cols.map((j) => `b${j}`);
  const packed = (xs: string[]) => xs.map((x, j) => (j === 0 ? x : `${W ** j} * ${x}`)).join(" + ");
  const digitBound = [
    `    have hd : y / ${k} ^ n < ${k} := by`,
    `      rw [Nat.div_lt_iff_lt_mul (by positivity)]`,
    `      calc y < ${k} ^ (n + 1) := hy`,
    `        _ = ${k} * ${k} ^ n := by ring`,
    `    have hr : y % ${k} ^ n < ${k} ^ n := Nat.mod_lt _ (by positivity)`,
  ];
  const pieces: { p: number; w: number; digits: number[] }[] = [];
  const collect = (digits: number[], p: number, w: number) => {
    if (digits.length === depth) pieces.push({ p, w, digits });
    else for (const j of cols) collect([...digits, j], k * p + j, w + W ** j);
  };
  collect([], 0, 0);
  const top = (t: number) => `y${Array.from({ length: t }, (_, u) => ` % ${k ** (n - 1 - u)}`).join("")} / ${k ** (n - 1 - t)}`;
  const rest = `y${Array.from({ length: depth }, (_, u) => ` % ${k ** (n - 1 - u)}`).join("")}`;
  const tops = Array.from({ length: depth }, (_, t) => t);
  const unfolded = tops.reduceRight((acc2, t) => `${W} ^ (${top(t)}) + (${acc2})`, `wtR ${below} (${rest})`);
  if (depth > 0) {
    U.push(
      `have aTop : ∀ y : ℕ, y < ${size} → ${[...tops.map((t) => `${top(t)} < ${k}`), `${rest} < ${k} ^ ${below}`, `y = (${tops.map((t) => `${top(t)} * ${k ** (depth - 1 - t)}`).join(" + ")}) * ${P} + ${rest}`].join(" ∧ ")} := by\n  intro y hy; omega`,
    );
  }
  const counts = (digits: number[]) => cols.map((j) => digits.filter((d) => d === j).length).join(" ");
  // The walk and its pieces live inside the proof of hcov: once hcov is there, none of it stays in the context.
  const walk: string[] = [
    // a prefix that already uses a colour more than q times has no valid completion: the walk stops there
    `let full : ℕ → Bool := fun acc => ${cols.map((j) => `Nat.blt ${q} (${j === 0 ? nat.mod("acc", `${W}`) : nat.mod(nat.div("acc", `${W ** j}`), `${W}`)})`).reduce((a, b) => `or (${a}) (${b})`)}`,
    `let go : ℕ → ℕ → ℕ → ℕ → Bool := fun tb n => Nat.rec (fun x acc => or (not (Nat.beq acc ${target})) (${leaf("tb", "x")})) (fun _ ih x acc => or (full acc) (${cols.map((j) => `ih (${kidK(j)}) (${nat.add("acc", `${W ** j}`)})`).reduce((a, b) => `and (${a}) (${b})`)})) n`,
    [
      `have hwb : ∀ n y, y < ${k} ^ n → ∃ ${bs.join(" ")}, wtR n y = ${packed(bs)} ∧ ${bs.join(" + ")} = n := by`,
      `  intro n`,
      `  induction n with`,
      `  | zero => intro y hy; exact ⟨${cols.map(() => "0").join(", ")}, rfl, rfl⟩`,
      `  | succ n ih =>`,
      `    intro y hy`,
      ...digitBound,
      `    obtain ⟨${bs.join(", ")}, hb, hs⟩ := ih (y % ${k} ^ n) hr`,
      `    have hu : wtR (n + 1) y = ${W} ^ (y / ${k} ^ n) + wtR n (y % ${k} ^ n) := rfl`,
      `    rw [hu, hb]`,
      `    generalize y / ${k} ^ n = d at hd ⊢`,
      `    interval_cases d`,
      ...cols.map((j) => `    · exact ⟨${bs.map((b, t) => (t === j ? `${b} + 1` : b)).join(", ")}, by ring, by omega⟩`),
    ].join("\n"),
    [
      `have hgo : ∀ tb n x acc ${as0.join(" ")}, acc = ${packed(as0)} → ${as0.join(" + ")} + n = ${n} → go tb n x acc = true → ∀ y, y < ${k} ^ n → acc + wtR n y = ${target} → ${leaf("tb", `x * ${k} ^ n + y`)} = true := by`,
      `  intro tb n`,
      `  induction n with`,
      `  | zero =>`,
      `    intro x acc ${as0.join(" ")} hacc hsum h y hy hw`,
      `    have hy0 : y = 0 := by simpa using hy`,
      `    subst hy0`,
      `    have h' : (or (not (Nat.beq acc ${target})) (${leaf("tb", "x")})) = true := h`,
      `    have hw' : acc + 0 = ${target} := hw`,
      `    rw [Nat.add_zero] at hw'`,
      `    rw [hw'] at h'`,
      `    have hx0 : x * ${k} ^ 0 + 0 = x := by simp`,
      `    rw [hx0]`,
      `    exact h'`,
      `  | succ n ih =>`,
      `    intro x acc ${as0.join(" ")} hacc hsum h y hy hw`,
      `    have h0 : (full acc || (${cols.map((j) => `go tb n (${kid(j)}) (acc + ${W ** j})`).join(" && ")})) = true := h`,
      `    have hw' : acc + (${W} ^ (y / ${k} ^ n) + wtR n (y % ${k} ^ n)) = ${target} := hw`,
      ...digitBound,
      `    rcases Bool.or_eq_true_iff.1 h0 with ho | h'`,
      `    · exfalso`,
      `      obtain ⟨${bs.join(", ")}, hb, hs⟩ := hwb (n + 1) y hy`,
      `      have hw2 : acc + wtR (n + 1) y = ${target} := hw`,
      `      have ho' : (${cols.map((j) => `Nat.blt ${q} (acc${j === 0 ? "" : ` / ${W ** j}`} % ${W})`).join(" || ")}) = true := ho`,
      `      simp only [Bool.or_eq_true, Nat.blt_eq] at ho'`,
      `      omega`,
      `    · simp only [Bool.and_eq_true] at h'`,
      `      have he : x * ${k} ^ (n + 1) + y = (${k} * x + y / ${k} ^ n) * ${k} ^ n + y % ${k} ^ n := by`,
      `        have := Nat.div_add_mod' y (${k} ^ n)`,
      `        calc x * ${k} ^ (n + 1) + y = x * ${k} ^ (n + 1) + (y / ${k} ^ n * ${k} ^ n + y % ${k} ^ n) := by rw [this]`,
      `          _ = _ := by ring`,
      `      rw [he]`,
      `      generalize y / ${k} ^ n = d at hd hw' ⊢`,
      `      interval_cases d`,
      ...cols.map((j) => `      · exact ih _ _ ${as0.map((a, t) => (t === j ? `(${a} + 1)` : a)).join(" ")} (by omega) (by omega) ${part(j)} _ hr (by first | omega | (norm_num at hw'; omega))`),
    ].join("\n"),
    // the table of a piece is a number of thousands of digits: an opaque tb, so that nothing below reads it
    ...pieces.map(({ p, w }, i) => `obtain ⟨tb${i}, hg${i}⟩ : ∃ tb, go tb ${below} ${p} ${w} = true := ⟨0x${tables[p].toString(16)}, by decide +kernel⟩`),
    `intro y hy hw`,
    ...(depth === 0
      ? [`have h := hgo _ ${n} 0 0 ${cols.map(() => "0").join(" ")} (by norm_num) (by norm_num) hg0 y hy (by simpa using hw)`, `have hy1 : 0 * ${k} ^ ${n} + y = y := by simp`, `rw [hy1] at h`, `exact ⟨_, Nat.mod_lt _ (by norm_num), h⟩`]
      : [
          `have hw' : ${unfolded} = ${target} := hw`,
          `obtain ⟨${[...tops.map((t) => `ht${t}`), "hz", "hy'"].join(", ")}⟩ := aTop y hy`,
          ...tops.map((t) => `generalize ${top(t)} = d${t} at hw' ht${t} hy'`),
          `generalize ${rest} = z at hw' hz hy'`,
          `subst hy'`,
          `${tops.map((t) => `interval_cases d${t}`).join(" <;> ")}`,
          ...pieces.map(
            ({ p, w, digits }, i) =>
              `· exact ⟨_, Nat.mod_lt _ (by norm_num), hgo _ ${below} ${p} ${w} ${counts(digits)} (by norm_num) (by norm_num) hg${i} z hz (by ${depth > 1 ? `rw [${Array.from({ length: depth - 1 }, () => "← Nat.add_assoc").join(", ")}] at hw'; ` : ""}exact hw')⟩`,
          ),
        ]),
  ];
  U.push([`have hcov : ∀ y, y < ${size} → wtR ${n} y = ${target} → ∃ e, e < ${E} ∧ BL.testBit (imgP e y) = true := by`, ...walk.flatMap((b) => b.split("\n")).map((line) => `  ${line}`)].join("\n"));
  // the lists and the mask have done their work for the kernel: from here on only their names
  U.push(`clear_value B BL RL`);

  // ── the maps of the statement against the maps on numbers ─────────────
  for (const j of idx) C.push(`have hr${j} : ∀ c : ${T}, code (${Rt} ${j} c) = ${rotOf("code c", j)} := fun c => ${at(`aR${j}`)}`);
  if (Rf) {
    C.push(
      [
        `have href0 : ∀ c : ${T}, code (${Rf} 0 c) = ref0 (code c) := by`,
        `  intro c`,
        ...idx.map((i) => `  have hd${i} : (${sum}) / ${k ** (n - 1 - i)} % ${k} = (c ${i}).val := ${at(`aD${i}`)}`),
        `  show ${idx.map((i) => `(c ${pi(i)}).val * ${k ** (n - 1 - i)}`).join(" + ")} = ${idx.map((i) => `(${sum}) / ${k ** (n - 1 - pi(i))} % ${k} * ${k ** (n - 1 - i)}`).join(" + ")}`,
        `  rw [${idx.map((i) => `hd${i}`).join(", ")}]`,
      ].join("\n"),
    );
    for (const j of idx) C.push(`have hF${j} : ∀ c : ${T}, code (${Rf} ${j} c) = ref0 (${rotOf("code c", j)}) := fun c => by\n  rw [← hr${j} c, ← href0 (${Rt} ${j} c), fr ${j} 0 c, zero_add]`);
  }
  const images = [...idx.map((j) => `code (${Rt} ${j} c)`), ...(Rf ? idx.map((j) => `code (${Rf} ${j} c)`) : [])];
  C.push(
    [`have horbit : ∀ c : ${T}, orbitN (code c) = [${images.join(", ")}] := by`, `  intro c`, `  simp only [orbitN, ${[...idx.map((j) => `hr${j} c`), ...(Rf ? idx.map((j) => `hF${j} c`) : [])].join(", ")}]`].join("\n"),
  );
  C.push(`have hmemR : ∀ (c : ${T}) (j : Fin ${n}), code (${Rt} j c) ∈ orbitN (code c) := by\n  intro c j; rw [horbit c]; fin_cases j <;> simp`);
  if (Rf) C.push(`have hmemF : ∀ (c : ${T}) (j : Fin ${n}), code (${Rf} j c) ∈ orbitN (code c) := by\n  intro c j; rw [horbit c]; fin_cases j <;> simp`);
  C.push(`have himg : ∀ (c : ${T}) (e : ℕ), e < ${E} → imgP e (code c) ∈ orbitN (code c) := fun c e he => himgN (code c) e he`);
  C.push(`have hRc : ∀ m ∈ RL, code (decode m) = m := hRc0`);

  // ── Valid as one equation between numbers ─────────────────────────────
  const nested = (f: (i: number) => string) => idx.reduceRight((acc, i) => `${f(i)} + (${acc})`, "0");
  C.push(
    [
      `have hwt : ∀ c : ${T}, wtR ${n} (code c) = ${nested((i) => `${W} ^ (c ${i}).val`)} := by`,
      `  intro c`,
      ...idx.map((i) => `  have hd${i} : ${digit(i)} = (c ${i}).val := ${at(`aG${i}`)}`),
      `  show ${nested((i) => `${W} ^ (${digit(i)})`)} = ${nested((i) => `${W} ^ (c ${i}).val`)}`,
      `  rw [${idx.map((i) => `hd${i}`).join(", ")}]`,
    ].join("\n"),
  );
  C.push(`have hfin : ∀ c : ${T}, (∑ i : Fin ${n}, ${W} ^ (c i).val) = ${nested((i) => `${W} ^ (c ${i}).val`)} := by\n  intro c; simp only [Fin.sum_univ_succ, Fin.sum_univ_zero]; rfl`);
  const cnt = (j: number) => `(Finset.univ.filter (fun i => c i = (${j} : Fin ${k}))).card`;
  C.push(`have hpow : ∀ d : Fin ${k}, ${W} ^ d.val = ${cols.map((j) => `${W ** j} * (if d = ${j} then 1 else 0)`).join(" + ")} := by decide`);
  C.push([`have hcnt : ∀ c : ${T}, (∑ i : Fin ${n}, ${W} ^ (c i).val) = ${cols.map((j) => `${W ** j} * ${cnt(j)}`).join(" + ")} := by`, `  intro c`, `  simp only [hpow, Finset.sum_add_distrib, ← Finset.mul_sum, Finset.card_filter]`].join("\n"));
  C.push(
    [
      `have hV : ∀ c : ${T}, ${V} c ↔ wtR ${n} (code c) = ${target} := by`,
      `  intro c`,
      `  have s := hcnt c`,
      `  rw [hfin c, ← hwt c] at s`,
      ...cols.map((j) => `  have hb${j} : ${cnt(j)} ≤ ${n} := (Finset.card_le_univ _).trans (by simp)`),
      `  have hv := aV ${cols.map(() => "_").join(" ")} ${cols.map((j) => `hb${j}`).join(" ")}`,
      `  rw [← s] at hv`,
      `  simp only [${V}]`,
      `  rw [hv]`,
      `  constructor`,
      `  · intro h`,
      `    exact ⟨${cols.map((j) => `h ${j}`).join(", ")}⟩`,
      `  · rintro ⟨${cols.map((j) => `h${j}`).join(", ")}⟩ col`,
      `    fin_cases col`,
      ...cols.map((j) => `    · exact h${j}`),
    ].join("\n"),
  );
  C.push(`have hRv : ∀ m ∈ RL, ${V} (decode m) := fun m hm => (hV (decode m)).2 (by rw [hRc m hm]; exact hRw m hm)`);

  // ── every valid colouring has a representative among its images ───────
  C.push(
    [
      `have hcover : ∀ c, ${V} c → ∃ m ∈ RL, ${Ob} c = ${Ob} (decode m) := by`,
      `  intro c hc`,
      `  obtain ⟨e, he, ht⟩ := hcov (code c) (hlt c) ((hV c).1 hc)`,
      `  have hm := hB _ ht`,
      `  have hmem := himg c e he`,
      `  generalize imgP e (code c) = m at hm hmem`,
      `  rw [horbit c] at hmem`,
      `  simp only [List.mem_cons, List.mem_singleton, List.not_mem_nil, or_false] at hmem`,
      `  rcases hmem with ${images.map(() => "e'").join(" | ")}`,
      ...idx.map((j) => `  · exact ⟨m, hm, by rw [e', hdec]; exact (oRot ${j} c).symm⟩`),
      ...(Rf ? idx.map((j) => `  · exact ⟨m, hm, by rw [e', hdec]; exact (oRef ${j} c).symm⟩`) : []),
    ].join("\n"),
  );
  C.push(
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
  const least = (lemma: string) => [`have hin := ${lemma} (decode ra) j`, `rw [← hj, hRc rb hb, hRc ra ha] at hin`, `exact hminN ra ha rb hin`];
  C.push(
    [
      `have hinj : Set.InjOn (fun m : ℕ => ${Ob} (decode m)) {m | m ∈ RL} := by`,
      `  intro r1 h1 r2 h2 he`,
      `  have he' : ${Ob} (decode r1) = ${Ob} (decode r2) := he`,
      `  have hle : ∀ ra ∈ RL, ∀ rb ∈ RL, decode rb ∈ ${Ob} (decode ra) → ra ≤ rb := by`,
      `    intro ra ha rb hb hmem`,
      ...(Rf
        ? [`    obtain ⟨hv, j, hj | hj⟩ := hmem`, ...least("hmemR").map((x, i) => (i ? `      ${x}` : `    · ${x}`)), ...least("hmemF").map((x, i) => (i ? `      ${x}` : `    · ${x}`))]
        : [`    obtain ⟨hv, j, hj⟩ := hmem`, ...least("hmemR").map((x) => `    ${x}`)]),
      `  have m1 : decode r1 ∈ ${Ob} (decode r1) := ⟨hRv r1 h1, 0, ${Rf ? "Or.inl " : ""}(r0 _).symm⟩`,
      `  have m2 : decode r2 ∈ ${Ob} (decode r2) := ⟨hRv r2 h2, 0, ${Rf ? "Or.inl " : ""}(r0 _).symm⟩`,
      `  rw [he'] at m1`,
      `  rw [← he'] at m2`,
      `  exact Nat.le_antisymm (hle r1 h1 r2 h2 m2) (hle r2 h2 r1 h1 m1)`,
    ].join("\n"),
  );
  C.push(`rw [hset, hinj.ncard_image, show {m | m ∈ RL} = (RL.toFinset : Set ℕ) by ext; simp, Set.ncard_coe_finset, List.toFinset_card_of_nodup hnd]`);
  C.push("exact hlen");
  return [...U, ...prelude, ...C].join("\n");
}
