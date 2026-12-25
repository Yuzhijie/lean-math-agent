/**
 * Pairs of subsets counted by a size modulo m (2026-12-25: the (A, B) with A ∪ B = {1, …, 2024} and
 * 3 ∣ |A ∩ B| — 3 ^ 2023 − 3 ^ 1011. Nothing in the stages reaches it: 2 ^ 4048 pairs cannot be
 * enumerated, and the sum of binomials the proof by parts arrived at needs a roots-of-unity filter).
 *
 * The statement, as the formalizer is told to write it:
 *
 *   : let S : Finset ℕ := Finset.Icc 1 2024;
 *     ((S.powerset ×ˢ S.powerset).filter (fun p : Finset ℕ × Finset ℕ =>
 *        p.1 ∪ p.2 = S ∧ 3 ∣ (p.1 ∩ p.2).card)).card = 3 ^ 2023 - 3 ^ 1011
 *
 * (also one subset: `(S.powerset.filter (fun A : Finset ℕ => 3 ∣ A.card)).card = V`).
 *
 * The argument is the one of a transfer matrix, written once. Every element of S is of one of four
 * kinds — in neither set, in the first only, in the second only, in both (two kinds for one subset).
 * A condition like A ∪ B = S, A ∩ B = ∅ or A ⊆ B allows some kinds; the set whose size is taken
 * holds some kinds. With c allowed kinds outside that set and d allowed kinds inside it, the number
 * F(s, r) of pairs over s with size ≡ r satisfies, for a ∉ s,
 *
 *     F(insert a s, r) = c · F(s, r) + d · F(s, r − 1)
 *
 * (Finset.sum_powerset_insert on both sums; one fact per kind). So F(s, ·) is the vector reached
 * from (1, 0, …, 0) in |s| steps, which Lean's kernel computes (2024 steps of m big numbers), and
 * the program computes first to check the stated number. No script when the number is wrong.
 */

const big = (n: number | string) => BigInt(n);
const ZERO = big(0);
const ONE = big(1);

const MAX_ELEMENTS = 3000;
const MAX_MODULUS = 12;
/** Heartbeats for the scripts (the kernel computes the vector outside the count). */
export const SUBSET_RESIDUE_HEARTBEATS = 400_000;

/** The value of a natural-number expression (numbers, + - * / ^, parentheses; ℕ's subtraction and division), or undefined. */
export function evalNat(src: string): bigint | undefined {
  const text = src.replace(/\s+/g, "");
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
    const num = /^\d+/.exec(text.slice(i));
    if (!num) throw fail;
    i += num[0].length;
    return big(num[0]);
  };
  const power = (): bigint => {
    const base = atom();
    if (text[i] !== "^") return base;
    i++;
    const e = power();
    // the result must stay a number one can write down
    if (e > big(200_000) || (base > ONE && Number(e) * base.toString(2).length > 400_000)) throw fail;
    return base ** e;
  };
  const product = (): bigint => {
    let v = power();
    while (text[i] === "*" || text[i] === "/") {
      const op = text[i++];
      const r = power();
      v = op === "*" ? v * r : r === ZERO ? ZERO : v / r;
    }
    return v;
  };
  const sum = (): bigint => {
    let v = product();
    while (text[i] === "+" || text[i] === "-") {
      const op = text[i++];
      const r = product();
      v = op === "+" ? v + r : v > r ? v - r : ZERO;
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

/** A set built from the subsets: the first, the second, or one operation on the two. */
export type SetExpr = "X" | "Y" | "X∪Y" | "Y∪X" | "X∩Y" | "Y∩X" | "X\\Y" | "Y\\X";

/** Is an element of kind (inX, inY) in the set? */
export function memberOf(e: SetExpr, inX: boolean, inY: boolean): boolean {
  switch (e) {
    case "X":
      return inX;
    case "Y":
      return inY;
    case "X∪Y":
    case "Y∪X":
      return inX || inY;
    case "X∩Y":
    case "Y∩X":
      return inX && inY;
    case "X\\Y":
      return inX && !inY;
    case "Y\\X":
      return inY && !inX;
  }
}

export type Condition = { kind: "all"; set: SetExpr } | { kind: "empty"; set: SetExpr } | { kind: "subset"; left: SetExpr; right: SetExpr };

export interface SubsetResidueShape {
  /** Two subsets (a filter over powerset ×ˢ powerset) or one. */
  sets: 1 | 2;
  /** The ground set: the name a `let` gives it, or the expression itself. */
  ground: string;
  /** `let NAME : Finset ℕ := EXPR` when the statement has one. */
  groundLet?: { name: string; expr: string };
  /** Its number of elements. */
  n: number;
  /** The bound variable of the filter. */
  variable: string;
  /** The count as the statement writes it, from the filter to `.card`. */
  countText: string;
  conditions: Condition[];
  /** The set whose size is taken, the modulus and the residue. */
  sized: SetExpr;
  modulus: number;
  residue: number;
  valueText: string;
  value: bigint;
}

const ID = "[A-Za-z_][A-Za-z0-9_']*";

function stripParens(text: string): string {
  let t = text.trim();
  for (;;) {
    if (!t.startsWith("(") || !t.endsWith(")")) return t;
    let depth = 0;
    let closesAtEnd = true;
    for (let i = 0; i < t.length - 1; i++) {
      if (t[i] === "(") depth++;
      else if (t[i] === ")" && --depth === 0) {
        closesAtEnd = false;
        break;
      }
    }
    if (!closesAtEnd) return t;
    t = t.slice(1, -1).trim();
  }
}

/** Split at the top-level occurrences of a separator. */
function splitTop(text: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let last = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")") depth--;
    else if (depth === 0 && text.startsWith(sep, i)) {
      out.push(text.slice(last, i));
      last = i + sep.length;
      i = last - 1;
    }
  }
  out.push(text.slice(last));
  return out.map((x) => x.trim());
}

/** A set expression over the filter's variable (`p.1 ∪ p.2`; for one subset the variable itself). */
function setExpr(text: string, v: string, sets: 1 | 2): SetExpr | undefined {
  const t = stripParens(text);
  if (sets === 1) return t === v ? "X" : undefined;
  if (t === `${v}.1`) return "X";
  if (t === `${v}.2`) return "Y";
  for (const [op, name] of [
    ["∪", "∪"],
    ["∩", "∩"],
    ["\\", "\\"],
  ] as const) {
    const parts = splitTop(t, ` ${op} `);
    if (parts.length !== 2) continue;
    const [l, r] = parts.map((x) => stripParens(x));
    if (l === `${v}.1` && r === `${v}.2`) return `X${name}Y` as SetExpr;
    if (l === `${v}.2` && r === `${v}.1`) return `Y${name}X` as SetExpr;
  }
  return undefined;
}

/** The ground set's size: Finset.Icc a b, Finset.range n. */
function groundSize(expr: string): number | undefined {
  const t = stripParens(expr);
  const icc = /^Finset\.Icc \(?(\d+)(?: : ℕ)?\)? \(?(\d+)(?: : ℕ)?\)?$/.exec(t);
  if (icc) return Number(icc[2]) >= Number(icc[1]) ? Number(icc[2]) - Number(icc[1]) + 1 : 0;
  const range = /^Finset\.range \(?(\d+)\)?$/.exec(t);
  return range ? Number(range[1]) : undefined;
}

export function subsetResidueShape(theoremType: string): SubsetResidueShape | undefined {
  let t = theoremType.replace(/\s+/g, " ").trim();
  if (!t.startsWith(": ")) return undefined;
  t = t.slice(2);
  let groundLet: SubsetResidueShape["groundLet"];
  const letM = new RegExp(`^let (${ID}) : Finset ℕ := (.+?); (.+)$`).exec(t);
  if (letM) {
    groundLet = { name: letM[1], expr: letM[2] };
    t = letM[3];
  }
  const eq = splitTop(t, " = ");
  if (eq.length !== 2) return undefined;
  const lhs = stripParens(eq[0]);
  if (!lhs.endsWith(".card")) return undefined;
  const filter = stripParens(lhs.slice(0, -".card".length));
  // (DOMAIN).filter (fun v … => PRED)   or   Finset.filter (fun v … => PRED) (DOMAIN)
  const FUN = `\\(fun (${ID})(?: : [^=]+?)? => (.+)\\)`;
  const prefix = new RegExp(`^Finset\\.filter ${FUN} (\\(.+\\)|\\S+)$`).exec(filter);
  const method = prefix ? undefined : new RegExp(`^(.+?)\\.filter ${FUN}$`).exec(filter);
  const domainText = method ? method[1] : prefix?.[3];
  const variable = method ? method[2] : prefix?.[1];
  const pred = method ? method[3] : prefix?.[2];
  if (!domainText || !variable || !pred) return undefined;
  const domain = stripParens(domainText);
  const pair = / ×ˢ /.test(domain) ? splitTop(domain, " ×ˢ ").map((x) => stripParens(x)) : undefined;
  if (pair && (pair.length !== 2 || pair[0] !== pair[1])) return undefined;
  const one = pair ? pair[0] : domain;
  if (!one.endsWith(".powerset")) return undefined;
  const ground = one.slice(0, -".powerset".length);
  const sets = pair ? 2 : 1;
  if (groundLet ? ground !== groundLet.name : false) return undefined;
  const n = groundSize(groundLet ? groundLet.expr : ground);
  if (n === undefined || n < 1 || n > MAX_ELEMENTS) return undefined;
  const conditions: Condition[] = [];
  let sized: SetExpr | undefined;
  let modulus = 0;
  let residue = 0;
  for (const raw of splitTop(stripParens(pred), " ∧ ")) {
    const atom = stripParens(raw);
    const dvd = /^(\d+) ∣ (.+)\.card$/.exec(atom);
    const mod = /^(.+)\.card % (\d+) = (\d+)$/.exec(atom);
    if (dvd || mod) {
      if (sized) return undefined;
      sized = setExpr(dvd ? dvd[2] : mod![1], variable, sets);
      modulus = Number(dvd ? dvd[1] : mod![2]);
      residue = dvd ? 0 : Number(mod![3]);
      if (!sized) return undefined;
      continue;
    }
    const sub = splitTop(atom, " ⊆ ");
    if (sub.length === 2) {
      const left = setExpr(sub[0], variable, sets);
      const right = setExpr(sub[1], variable, sets);
      if (!left || !right) return undefined;
      conditions.push({ kind: "subset", left, right });
      continue;
    }
    const sides = splitTop(atom, " = ");
    if (sides.length !== 2) return undefined;
    const set = setExpr(sides[0], variable, sets);
    const rhs = stripParens(sides[1]);
    if (!set) return undefined;
    if (rhs === ground) conditions.push({ kind: "all", set });
    else if (rhs === "∅") conditions.push({ kind: "empty", set });
    else return undefined;
  }
  if (!sized || modulus < 2 || modulus > MAX_MODULUS || residue >= modulus) return undefined;
  const value = evalNat(eq[1]);
  if (value === undefined) return undefined;
  const taken = ["F", "G", "hF", "hinj", "hne", "hemp", "hsubF", "hins", "hmain", "hV", "hc", "e"];
  // the script's own names: the ground set of its lemmas is `s`
  if (variable === "s" || (groundLet && [...taken, "s", "r", "a", "A", "B"].includes(groundLet.name))) return undefined;
  return { sets, ground, groundLet, n, variable, countText: lhs, conditions, sized, modulus, residue, valueText: eq[1].trim(), value };
}

/** The kinds an element can be of: (in the first set, in the second). */
const KINDS2: Array<[boolean, boolean]> = [
  [false, false],
  [true, false],
  [false, true],
  [true, true],
];
const KINDS1: Array<[boolean, boolean]> = [
  [false, false],
  [true, false],
];

const allowed = (cs: Condition[], x: boolean, y: boolean) =>
  cs.every((c) => (c.kind === "all" ? memberOf(c.set, x, y) : c.kind === "empty" ? !memberOf(c.set, x, y) : !memberOf(c.left, x, y) || memberOf(c.right, x, y)));

export interface SubsetResidueCount {
  /** Allowed kinds outside the sized set, and inside it. */
  c: number;
  d: number;
  /** The number of pairs (subsets) for each residue. */
  vector: bigint[];
}

export function subsetResidueCount(s: Pick<SubsetResidueShape, "sets" | "conditions" | "sized" | "modulus" | "n">): SubsetResidueCount {
  const kinds = s.sets === 2 ? KINDS2 : KINDS1;
  const ok = kinds.filter(([x, y]) => allowed(s.conditions, x, y));
  const d = ok.filter(([x, y]) => memberOf(s.sized, x, y)).length;
  const c = ok.length - d;
  let v = Array.from({ length: s.modulus }, (_, r) => (r === 0 ? ONE : ZERO));
  for (let i = 0; i < s.n; i++) v = v.map((_, r) => big(c) * v[r] + big(d) * v[(r + s.modulus - 1) % s.modulus]);
  return { c, d, vector: v };
}

/** A set expression as Lean text over the two sets' texts. */
function leanSet(e: SetExpr, X: string, Y: string): string {
  switch (e) {
    case "X":
      return X;
    case "Y":
      return Y;
    case "X∪Y":
      return `${X} ∪ ${Y}`;
    case "Y∪X":
      return `${Y} ∪ ${X}`;
    case "X∩Y":
      return `${X} ∩ ${Y}`;
    case "Y∩X":
      return `${Y} ∩ ${X}`;
    case "X\\Y":
      return `${X} \\ ${Y}`;
    case "Y\\X":
      return `${Y} \\ ${X}`;
  }
}

const compound = (e: SetExpr) => e !== "X" && e !== "Y";

/** The proof of a subset-residue count (tactic text), or none. */
export function subsetResidueScripts(theoremType: string): string[] {
  const s = subsetResidueShape(theoremType);
  if (!s) return [];
  const { c, d, vector } = subsetResidueCount(s);
  if (vector[s.residue] !== s.value) return [];
  const m = s.modulus;
  const two = s.sets === 2;
  const kinds = two ? KINDS2 : KINDS1;
  const prev = `(r + ${m - 1}) % ${m}`;
  const exprs = [...new Set<SetExpr>([...s.conditions.flatMap((x) => (x.kind === "subset" ? [x.left, x.right] : [x.set])), s.sized])];
  const nm = (e: SetExpr) => `n${exprs.indexOf(e)}`;
  // the predicate over sets X, Y of ground set g, for residue text r
  const cond = (X: string, Y: string, g: string) =>
    s.conditions
      .map((x) => (x.kind === "all" ? `(${leanSet(x.set, X, Y)} = ${g})` : x.kind === "empty" ? `(${leanSet(x.set, X, Y)} = ∅)` : `(${leanSet(x.left, X, Y)} ⊆ ${leanSet(x.right, X, Y)})`))
      .join(" ∧ ");
  const hasCond = s.conditions.length > 0;
  const pred = (X: string, Y: string, g: string, r: string) => `${hasCond ? `(${cond(X, Y, g)}) ∧ ` : ""}(${leanSet(s.sized, X, Y)}).card % ${m} = ${r}`;
  const ind = (X: string, Y: string, g: string, r: string) => `(if ${pred(X, Y, g, r)} then 1 else 0)`;
  const ins = (on: boolean, x: string) => (on ? `insert a ${x}` : x);
  const terms = kinds.map(([x, y]) => ind(ins(x, "A"), ins(y, "B"), "insert a s", "r"));
  const rhs = `${c} * ${ind("A", "B", "s", "r")} + ${d} * ${ind("A", "B", "s", prev)}`;
  const dom = two ? "(s.powerset ×ˢ s.powerset)" : "s.powerset";
  const fun = two ? `fun p : Finset ℕ × Finset ℕ => ${pred("p.1", "p.2", "s", "r")}` : `fun p : Finset ℕ => ${pred("p", "p", "s", "r")}`;
  const sums = two ? "∑ A ∈ s.powerset, ∑ B ∈ s.powerset, " : "∑ A ∈ s.powerset, ";
  const bind = two ? "∀ A ∈ s.powerset, ∀ B ∈ s.powerset," : "∀ A ∈ s.powerset,";
  const congr = two ? "Finset.sum_congr rfl fun A hA => Finset.sum_congr rfl fun B hB => key A hA B hB" : "Finset.sum_congr rfl fun A hA => key A hA";

  // per kind: how each compound set changes, and the lemma that rewrites each atom
  const facts: string[] = [];
  const lemmas: string[] = [];
  kinds.forEach(([x, y], k) => {
    if (!x && !y) return;
    exprs.filter(compound).forEach((e) => {
      const name = `x${k}_${exprs.indexOf(e)}`;
      const lhs = leanSet(e, ins(x, "A"), ins(y, "B"));
      const base = leanSet(e, "A", "B");
      facts.push(`have ${name} : ${lhs} = ${memberOf(e, x, y) ? `insert a (${base})` : base} := by ext x; by_cases hx : x = a <;> simp [hx, haA, haB]`);
      lemmas.push(name);
    });
  });
  const base = (e: SetExpr) => `(${leanSet(e, "A", "B")})`;
  for (const cnd of s.conditions) {
    if (cnd.kind === "all") lemmas.push(`hinj a ${base(cnd.set)} s ${nm(cnd.set)} ha`, `hne a ${base(cnd.set)} s ${nm(cnd.set)}`);
    else if (cnd.kind === "empty") lemmas.push(`hemp a ${base(cnd.set)}`);
    else lemmas.push(`Finset.insert_subset_insert_iff ${nm(cnd.left)}`, `hsubF a ${base(cnd.left)} ${base(cnd.right)} ${nm(cnd.right)}`, `Finset.subset_insert_iff_of_notMem ${nm(cnd.left)}`);
  }
  lemmas.push(`Finset.card_insert_of_notMem ${nm(s.sized)}`, "false_and", "and_false", "and_true", "true_and");

  const G = `fun n => Nat.rec [${Array.from({ length: m }, (_, r) => (r === 0 ? 1 : 0)).join(", ")}] (fun _ v => [${Array.from({ length: m }, (_, r) => `${c} * v.getD ${r} 0 + ${d} * v.getD ${(r + m - 1) % m} 0`).join(", ")}]) n`;
  const groundName = s.groundLet ? s.groundLet.name : `(${stripParens(s.ground)})`;
  // the statement's own count, over any ground set s
  const general = s.groundLet
    ? s.countText.replace(new RegExp(`(?<![A-Za-z0-9_'.])${s.groundLet.name}(?![A-Za-z0-9_'])`, "g"), "s")
    : s.countText.split(s.ground).join("s");

  const lines = [
    ...(s.groundLet ? [`intro ${s.groundLet.name}`] : []),
    `let F : Finset ℕ → ℕ → ℕ := fun s r => (${dom}.filter (${fun})).card`,
    `have hF : ∀ s r, F s r = ${sums}${ind("A", "B", "s", "r")} := by`,
    `  intro s r`,
    `  simp only [F]`,
    two ? `  rw [Finset.card_filter, Finset.sum_product]` : `  rw [Finset.card_filter]`,
    `have hinj : ∀ (a : ℕ) (X Y : Finset ℕ), a ∉ X → a ∉ Y → (insert a X = insert a Y ↔ X = Y) :=`,
    `  fun a X Y hX hY => ⟨fun h => by rw [← Finset.erase_insert hX, h, Finset.erase_insert hY], fun h => by rw [h]⟩`,
    `have hne : ∀ (a : ℕ) (X Y : Finset ℕ), a ∉ X → (X = insert a Y ↔ False) :=`,
    `  fun a X Y hX => ⟨fun h => hX (h ▸ Finset.mem_insert_self a Y), False.elim⟩`,
    `have hemp : ∀ (a : ℕ) (X : Finset ℕ), (insert a X = (∅ : Finset ℕ) ↔ False) :=`,
    `  fun a X => ⟨fun h => Finset.insert_ne_empty a X h, False.elim⟩`,
    `have hsubF : ∀ (a : ℕ) (X Y : Finset ℕ), a ∉ Y → (insert a X ⊆ Y ↔ False) :=`,
    `  fun a X Y hY => ⟨fun h => hY (h (Finset.mem_insert_self a X)), False.elim⟩`,
    `have hins : ∀ (a : ℕ) (s : Finset ℕ), a ∉ s → ∀ r, r < ${m} → F (insert a s) r = ${c} * F s r + ${d} * F s (${prev}) := by`,
    `  intro a s ha r hr`,
    `  have key : ${bind}`,
    `      ${terms.join("\n      + ")}`,
    `      = ${rhs} := by`,
    two ? `    intro A hA B hB` : `    intro A hA`,
    `    have haA : a ∉ A := fun h => ha (Finset.mem_powerset.1 hA h)`,
    ...(two ? [`    have haB : a ∉ B := fun h => ha (Finset.mem_powerset.1 hB h)`] : []),
    ...exprs.map((e) => `    have ${nm(e)} : a ∉ ${base(e)} := by simp [haA${two ? ", haB" : ""}]`),
    ...facts.map((f) => `    ${two ? f : f.replace(", haB", "")}`),
    `    simp only [${lemmas.join(", ")}]`,
    ...(hasCond
      ? [
          `    by_cases hc : (${cond("A", "B", "s")})`,
          `    · simp only [hc, true_and, if_false]`,
          `      all_goals (first | omega | (split_ifs <;> omega))`,
          `    · first | (simp only [hc, false_and, if_false]; done) | simp [hc]`,
        ]
      : [`    all_goals (first | omega | (split_ifs <;> omega))`]),
    `  calc F (insert a s) r`,
    `      = ${sums}(${terms.join(" + ")}) := by`,
    `        rw [hF, Finset.sum_powerset_insert ha]`,
    two ? `        simp only [Finset.sum_powerset_insert ha, Finset.sum_add_distrib]` : `        simp only [Finset.sum_add_distrib]`,
    two ? `        ring` : `        try ring`,
    `    _ = ${sums}(${rhs}) :=`,
    `        ${congr}`,
    `    _ = ${c} * F s r + ${d} * F s (${prev}) := by`,
    `        rw [hF, hF]`,
    `        simp only [Finset.sum_add_distrib, Finset.mul_sum]`,
    `let G : ℕ → List ℕ := ${G}`,
    `have hV : (G ${s.n}).getD ${s.residue} 0 = ${s.valueText} := by decide +kernel`,
    `have hmain : ∀ s : Finset ℕ, ∀ r, r < ${m} → F s r = (G s.card).getD r 0 := by`,
    `  intro s`,
    `  induction s using Finset.induction_on with`,
    `  | empty =>`,
    `    intro r hr`,
    `    interval_cases r <;> first | rfl | decide | simp [F, G]`,
    `  | insert a s ha ih =>`,
    `    intro r hr`,
    `    rw [hins a s ha r hr, ih r hr, ih _ (Nat.mod_lt _ (by norm_num)), Finset.card_insert_of_notMem ha]`,
    `    interval_cases r <;> rfl`,
    `have e : ∀ s : Finset ℕ, ${general} = F s ${s.residue} := by`,
    `  intro s`,
    `  first`,
    `    | (simp only [F, Nat.dvd_iff_mod_eq_zero]; done)`,
    `    | (simp only [F]; congr 1; apply Finset.filter_congr; intro p _; (try simp only [Nat.dvd_iff_mod_eq_zero]); tauto)`,
    `have hc : ${groundName}.card = ${s.n} := by first | simp only [${s.groundLet ? `${s.groundLet.name}, ` : ""}Nat.card_Icc, Finset.card_range] | simp${s.groundLet ? ` [${s.groundLet.name}]` : ""}`,
    `rw [e ${groundName}, hmain ${groundName} ${s.residue} (by norm_num), hc]`,
    `exact hV`,
  ];
  return [lines.join("\n")];
}
