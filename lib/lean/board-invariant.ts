/**
 * Numbers on a board, two of them replaced by one until one is left: which number can that be?
 * (2026-12-25: 1 … 10 with a, b ↦ a + b + 2ab; the cascade, the counting prover and the tactic
 * search have nothing to say about a reachability relation over multisets.)
 *
 * The statement, as the formalizer is told to write it:
 *
 *   : let initial : Multiset ℤ := (Multiset.range 10).map (fun n : ℕ => (n : ℤ) + 1);
 *     let step : Multiset ℤ → Multiset ℤ → Prop := fun s t =>
 *       ∃ a b : ℤ, a ∈ s ∧ b ∈ s.erase a ∧ t = (s.erase a).erase b + ({a + b + 2 * a * b} : Multiset ℤ);
 *     let reach : Multiset ℤ → Multiset ℤ → Prop := Relation.ReflTransGen step;
 *     {z : ℤ | reach initial ({z} : Multiset ℤ)} = {6874655287}
 *
 * The proof is the invariant argument, written once. The move a ∘ b = k·a·b + m·(a + b) + c has
 *   - φ(x) = k·x + m with φ(a ∘ b) = φ(a)·φ(b) when k ≠ 0 and k·c + m = m² (a + b + ab, ab,
 *     a + b + 2ab, ab − a − b + 2, …): the product of φ over the board never changes;
 *   - φ(x) = x + c with φ(a ∘ b) = φ(a) + φ(b) when k = 0, m = 1 (a + b, a + b − 1, …): the sum.
 * So the last number z has φ(z) = the product (sum) over the first board, which fixes z; and a last
 * number exists, because every board with two numbers or more has a move and a move makes it one
 * shorter (induction on the size). The program reads k, m, c off the move by evaluating it, checks
 * the stated number, and has Lean compute the product (decide +kernel).
 *
 * Over ℤ, and over ℕ when the move and φ have no subtraction. No script when the stated number is
 * not the one the invariant gives.
 */

const big = (n: number | string) => BigInt(n);
const ZERO = big(0);
const ONE = big(1);

/**
 * The value of an integer expression — numbers, the given variables, + - * ^, parentheses, casts
 * `(n : ℤ)` and `↑n` — or undefined.
 */
export function evalInt(src: string, vars: Record<string, bigint> = {}): bigint | undefined {
  const text = src
    .replace(/\(\s*([^():]+?)\s*:\s*(?:ℤ|ℕ|Int|Nat)\s*\)/g, "($1)")
    .replace(/↑/g, "")
    .replace(/\s+/g, "");
  let i = 0;
  const fail = Symbol("fail");
  const atom = (): bigint => {
    if (text[i] === "(") {
      i++;
      const v = sum();
      if (text[i] !== ")") throw fail;
      i++;
      return v;
    }
    if (text[i] === "-") {
      i++;
      return -power();
    }
    const num = /^\d+/.exec(text.slice(i));
    if (num) {
      i += num[0].length;
      return big(num[0]);
    }
    const id = /^[A-Za-z_][A-Za-z0-9_']*/.exec(text.slice(i));
    if (id && id[0] in vars) {
      i += id[0].length;
      return vars[id[0]];
    }
    throw fail;
  };
  const power = (): bigint => {
    const base = atom();
    if (text[i] !== "^") return base;
    i++;
    const e = power();
    if (e < ZERO || e > big(64)) throw fail;
    return base ** e;
  };
  const product = (): bigint => {
    let v = power();
    while (text[i] === "*") {
      i++;
      v *= power();
    }
    return v;
  };
  const sum = (): bigint => {
    let v = product();
    while (text[i] === "+" || text[i] === "-") {
      const op = text[i++];
      const r = product();
      v = op === "+" ? v + r : v - r;
    }
    return v;
  };
  try {
    const v = sum();
    return i === text.length ? v : undefined;
  } catch (e) {
    if (e === fail) return undefined;
    throw e;
  }
}

export interface BoardShape {
  /** ℤ or ℕ. */
  type: string;
  /** The names the statement gives the first board, the move relation and its closure. */
  initial: string;
  step: string;
  reach: string;
  /** The two numbers of a move, as the statement names them, and the number written for them. */
  a: string;
  b: string;
  move: string;
  /** The numbers on the first board. */
  board: bigint[];
  /** The stated last number. */
  value: bigint;
}

const ID = "[A-Za-z_][A-Za-z0-9_']*";
const MAX_BOARD = 400;

/** The numbers of the first board: a list in braces, an interval, or a map over a range. */
export function boardNumbers(expr: string): bigint[] | undefined {
  let t = expr.trim();
  const unwrap = () => {
    const m = /^\((.*)\)$/.exec(t);
    if (!m) return false;
    let depth = 0;
    for (let i = 0; i < t.length - 1; i++) {
      if (t[i] === "(") depth++;
      else if (t[i] === ")" && --depth === 0) return false;
    }
    t = m[1].trim();
    return true;
  };
  while (unwrap());
  t = t.replace(/\s*:\s*Multiset\s+(?:ℤ|ℕ)$/, "").trim();
  while (unwrap());
  const list = /^\{(.*)\}$/.exec(t);
  if (list) {
    const xs = list[1].split(",").map((x) => evalInt(x));
    return xs.length <= MAX_BOARD && xs.every((x) => x !== undefined) ? (xs as bigint[]) : undefined;
  }
  const icc = /^(?:Multiset\.Icc|\(Finset\.Icc)\s+(\(?-?\d+(?:\s*:\s*[ℤℕ])?\)?)\s+(\(?-?\d+(?:\s*:\s*[ℤℕ])?\)?)(?:\)\.val)?$/.exec(t);
  if (icc) {
    const lo = evalInt(icc[1]);
    const hi = evalInt(icc[2]);
    if (lo === undefined || hi === undefined || hi < lo || hi - lo >= big(MAX_BOARD)) return undefined;
    const out: bigint[] = [];
    for (let x = lo; x <= hi; x += ONE) out.push(x);
    return out;
  }
  const range = /^\(?Multiset\.range\s+(\d+)\)?$/.exec(t);
  const mapped = new RegExp(`^\\(Multiset\\.range\\s+(\\d+)\\)\\.map\\s+\\(fun\\s+(${ID})(?:\\s*:\\s*ℕ)?\\s*=>\\s*(.+)\\)$`).exec(t) ?? new RegExp(`^Multiset\\.map\\s+\\(fun\\s+(${ID})(?:\\s*:\\s*ℕ)?\\s*=>\\s*(.+?)\\)\\s+\\(Multiset\\.range\\s+(\\d+)\\)$`).exec(t);
  const n = range ? Number(range[1]) : mapped ? Number(/^\(Multiset/.test(t) ? mapped[1] : mapped[3]) : NaN;
  if (!Number.isFinite(n) || n > MAX_BOARD) return undefined;
  const out: bigint[] = [];
  for (let k = 0; k < n; k++) {
    const v = range ? big(k) : /^\(Multiset/.test(t) ? evalInt(mapped![3], { [mapped![2]]: big(k) }) : evalInt(mapped![2], { [mapped![1]]: big(k) });
    if (v === undefined) return undefined;
    out.push(v);
  }
  return out;
}

export function boardShape(theoremType: string): BoardShape | undefined {
  const t = theoremType.replace(/\s+/g, " ").trim();
  const re = new RegExp(
    `^: let (${ID}) : Multiset (ℤ|ℕ) := (.+?); ` +
      `let (${ID}) : Multiset \\2 → Multiset \\2 → Prop := fun (${ID}) (${ID}) => ∃ (${ID}) (${ID}) : \\2, \\7 ∈ \\5 ∧ \\8 ∈ \\5\\.erase \\7 ∧ \\6 = \\(\\5\\.erase \\7\\)\\.erase \\8 \\+ \\(?\\{(.+?)\\}(?: : Multiset \\2\\))?; ` +
      `let (${ID}) : Multiset \\2 → Multiset \\2 → Prop := Relation\\.ReflTransGen \\4; ` +
      `\\{(${ID}) : \\2 \\| \\10 \\1 \\(?\\{\\11\\}(?: : Multiset \\2\\))?\\} = \\(?\\{\\s*(\\(?-?\\d+\\)?)\\s*\\}(?: : Set \\2\\))?$`,
  );
  const m = re.exec(t);
  if (!m) return undefined;
  const board = boardNumbers(m[3]);
  const value = evalInt(m[12]);
  if (!board || board.length === 0 || value === undefined) return undefined;
  const names = [m[1], m[4], m[10]];
  // the script's own names must be free
  if (new Set(names).size !== 3 || names.some((x) => ["φ", "hφ", "hstep", "hinv", "hcard", "hex", "hP", "hC"].includes(x))) return undefined;
  if (m[2] === "ℕ" && (board.some((x) => x < ZERO) || value < ZERO)) return undefined;
  return { type: m[2], initial: m[1], step: m[4], reach: m[10], a: m[7], b: m[8], move: m[9].trim(), board, value };
}

export interface BoardInvariant {
  /** product: φ(a ∘ b) = φ(a)·φ(b); sum: φ(a ∘ b) = φ(a) + φ(b). */
  kind: "product" | "sum";
  /** φ(x) = k·x + m. */
  k: bigint;
  m: bigint;
  /** φ over the first board, multiplied (added). */
  total: bigint;
  /** The last number the invariant gives; undefined when φ(z) = total has no integer solution. */
  last: bigint | undefined;
}

const POINTS: Array<[number, number]> = [
  [2, 3],
  [5, -4],
  [-3, 7],
  [6, 6],
  [-2, -5],
];

/** The invariant of the move, read off its values; undefined when the move is not k·a·b + m·(a + b) + c with one. */
export function boardInvariant(s: Pick<BoardShape, "a" | "b" | "move" | "board" | "type">): BoardInvariant | undefined {
  const at = (a: number, b: number) => evalInt(s.move, { [s.a]: big(a), [s.b]: big(b) });
  const c = at(0, 0);
  const m10 = at(1, 0);
  const m11 = at(1, 1);
  if (c === undefined || m10 === undefined || m11 === undefined) return undefined;
  const m = m10 - c;
  const k = m11 - big(2) * m - c;
  for (const [a, b] of POINTS) if (at(a, b) !== k * big(a) * big(b) + m * big(a + b) + c) return undefined;
  const natural = s.type === "ℕ";
  if (natural && (/[-−]/.test(s.move) || k < ZERO || m < ZERO || c < ZERO)) return undefined;
  if (k === ZERO) {
    if (m !== ONE) return undefined;
    // φ(x) = x + c
    const total = s.board.reduce((acc, x) => acc + x + c, ZERO);
    return { kind: "sum", k: ONE, m: c, total, last: total - c };
  }
  if (k * c + m !== m * m) return undefined;
  const total = s.board.reduce((acc, x) => acc * (k * x + m), ONE);
  const last = (total - m) % k === ZERO ? (total - m) / k : undefined;
  return { kind: "product", k, m, total, last };
}

/** Heartbeats for the scripts (the product over the board is one kernel computation). */
export const BOARD_HEARTBEATS = 400_000;

const num = (n: bigint) => (n < ZERO ? `(${n})` : `${n}`);

/** The invariant proof of a board statement (tactic text), or none. */
export function boardInvariantScripts(theoremType: string): string[] {
  const s = boardShape(theoremType);
  if (!s) return [];
  const inv = boardInvariant(s);
  if (!inv || inv.last === undefined || inv.last !== s.value) return [];
  if (s.type === "ℕ" && inv.last < ZERO) return [];
  const T = s.type;
  const prod = inv.kind === "product";
  const fold = prod ? "prod" : "sum";
  const op = prod ? "*" : "+";
  const lemmas = prod
    ? "Multiset.map_add, Multiset.prod_add, Multiset.map_singleton, Multiset.prod_singleton, Multiset.map_cons, Multiset.prod_cons"
    : "Multiset.map_add, Multiset.sum_add, Multiset.map_singleton, Multiset.sum_singleton, Multiset.map_cons, Multiset.sum_cons";
  const single = prod ? "Multiset.map_singleton, Multiset.prod_singleton" : "Multiset.map_singleton, Multiset.sum_singleton";
  const { a, b, move, initial, step, reach } = s;
  // names of the script that the statement's own must not shadow
  const taken = new Set([a, b, initial, step, reach]);
  const fresh = (base: string) => {
    let name = base;
    while (taken.has(name)) name += "'";
    taken.add(name);
    return name;
  };
  const S = fresh("s");
  const U = fresh("t");
  const z = fresh("z");
  const n = fresh("n");
  const size = s.board.length;
  const script = (compute: string) =>
    [
      `intro ${initial} ${step} ${reach}`,
      `let φ : ${T} → ${T} := fun x => ${num(inv.m)} + ${num(inv.k)} * x`,
      `have hφ : ∀ ${a} ${b} : ${T}, φ (${move}) = φ ${a} ${op} φ ${b} := by intro ${a} ${b}; simp only [φ]; ring`,
      `have hstep : ∀ ${S} ${U}, ${step} ${S} ${U} → (${U}.map φ).${fold} = (${S}.map φ).${fold} := by`,
      `  rintro ${S} ${U} ⟨${a}, ${b}, ha, hb, rfl⟩`,
      `  have hs : ${S} = ${a} ::ₘ ${b} ::ₘ (${S}.erase ${a}).erase ${b} := by`,
      `    rw [Multiset.cons_erase hb, Multiset.cons_erase ha]`,
      `  conv_rhs => rw [hs]`,
      `  simp only [${lemmas}, hφ]`,
      `  ring`,
      `have hinv : ∀ ${S} ${U}, ${reach} ${S} ${U} → (${U}.map φ).${fold} = (${S}.map φ).${fold} := by`,
      `  intro ${S} ${U} h`,
      `  induction h with`,
      `  | refl => rfl`,
      `  | tail _ h2 ih => rw [hstep _ _ h2, ih]`,
      `have hcard : ∀ ${S} ${U}, ${step} ${S} ${U} → ${U}.card + 1 = ${S}.card := by`,
      `  rintro ${S} ${U} ⟨${a}, ${b}, ha, hb, rfl⟩`,
      `  have h1 := Multiset.card_erase_add_one ha`,
      `  have h2 := Multiset.card_erase_add_one hb`,
      `  simp only [Multiset.card_add, Multiset.card_singleton]; omega`,
      `have hex : ∀ ${n} : ℕ, ∀ ${S} : Multiset ${T}, ${S}.card = ${n} + 1 → ∃ ${z}, ${reach} ${S} {${z}} := by`,
      `  intro ${n}`,
      `  induction ${n} with`,
      `  | zero => intro ${S} hs; obtain ⟨${z}, rfl⟩ := Multiset.card_eq_one.1 hs; exact ⟨${z}, Relation.ReflTransGen.refl⟩`,
      `  | succ ${n} ih =>`,
      `    intro ${S} hs`,
      `    obtain ⟨${a}, ha⟩ : ∃ ${a}, ${a} ∈ ${S} := Multiset.card_pos_iff_exists_mem.1 (by omega)`,
      `    obtain ⟨${b}, hb⟩ : ∃ ${b}, ${b} ∈ ${S}.erase ${a} := Multiset.card_pos_iff_exists_mem.1 (by have := Multiset.card_erase_add_one ha; omega)`,
      `    have hst : ${step} ${S} ((${S}.erase ${a}).erase ${b} + {${move}}) := ⟨${a}, ${b}, ha, hb, rfl⟩`,
      `    obtain ⟨${z}, hz⟩ := ih ((${S}.erase ${a}).erase ${b} + {${move}}) (by have := hcard _ _ hst; omega)`,
      `    exact ⟨${z}, Relation.ReflTransGen.head hst hz⟩`,
      `have hP : (${initial}.map φ).${fold} = ${num(inv.total)} := by ${compute}`,
      `have hC : ${initial}.card = ${size - 1} + 1 := by ${compute}`,
      `refine Set.ext fun ${z} => ⟨fun h => ?_, fun h => ?_⟩`,
      `· have h : ${reach} ${initial} {${z}} := h`,
      `  have := hinv _ _ h`,
      `  rw [hP] at this`,
      `  simp only [${single}, φ] at this`,
      `  show ${z} = ${num(s.value)}`,
      `  omega`,
      `· have h : ${z} = ${num(s.value)} := h`,
      `  subst h`,
      `  obtain ⟨${z}, hz⟩ := hex ${size - 1} ${initial} hC`,
      `  have := hinv _ _ hz`,
      `  rw [hP] at this`,
      `  simp only [${single}, φ] at this`,
      `  have hz' : ${z} = ${num(s.value)} := by omega`,
      `  exact hz' ▸ hz`,
    ].join("\n");
  // `rfl` in place of `decide +kernel` runs out of recursion depth or heartbeats on the same boards (tried 2026-12-25)
  return [script("decide +kernel")];
}
