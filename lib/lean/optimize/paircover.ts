/**
 * "n sets, any two with a common element, no element in more than k of them:
 * the union has at least m elements" — a session's statement (7 sets, at
 * most 3 each: at least 7 elements, the Fano plane), stated over an abstract
 * type, so nothing is finite for the kernel and the search had no rule for it.
 *
 * The proof is the double count, written out: every pair of sets is met at
 * some element of the union; an element in at most k sets meets at most
 * C(k, 2) pairs (decided once, over the subsets of Fin n); so
 * C(n, 2) ≤ C(k, 2) · |U|. When the statement also asks for a configuration
 * that attains the bound (`∃ A0 : Fin n → Finset (Fin m), …`), the program
 * finds one — m blocks of at most k sets each covering every pair — and the
 * kernel checks it.
 */
import { splitLets, squash, stripParens } from "../combinatorics/lets";
import { conjuncts, flatten } from "./family";

const NAME = "[A-Za-z_][\\w'₀-₉]*";

export interface PairCover {
  n: number;
  k: number;
  m: number;
  U: string;
  A: string;
  /** the hypothesis that two sets meet, and how it says so */
  pair: { name: string; form: "exists" | "nonempty" | "ne_empty" };
  /** the hypothesis that an element is in at most k sets */
  degree: string;
  /** why a common element is in U */
  inU: { name: string; form: "subset" | "iff" | "union" };
  /** what the goal asks after the bound (a configuration that attains it), if anything */
  rest?: string;
  /** the witness's type, when the rest is `∃ W : Fin n → Finset (Fin m), …` */
  witness?: { points: number };
}

/** The binder groups before the colon and the goal after it. */
function splitStatement(theoremType: string): { groups: string[]; goal: string } | undefined {
  const t = squash(theoremType);
  const groups: string[] = [];
  let i = 0;
  const close: Record<string, string> = { "(": ")", "{": "}", "[": "]", "⦃": "⦄" };
  for (;;) {
    while (t[i] === " ") i++;
    const c = close[t[i]];
    if (!c) break;
    let depth = 0;
    let j = i;
    for (; j < t.length; j++) {
      if (t[j] === t[i]) depth++;
      else if (t[j] === c && --depth === 0) break;
    }
    if (j >= t.length) return undefined;
    groups.push(t.slice(i, j + 1));
    i = j + 1;
  }
  if (t[i] !== ":" || !groups.length) return undefined;
  return { groups, goal: t.slice(i + 1).trim() };
}

export function pairCoverShape(theoremType: string): PairCover | undefined {
  const st = splitStatement(theoremType);
  if (!st) return undefined;
  const hyps = new Map<string, string>();
  let A: string | undefined, n = 0;
  const sets: string[] = [];
  for (const g of st.groups) {
    if (!g.startsWith("(")) continue;
    const m = new RegExp(`^\\((${NAME}) : ([\\s\\S]+)\\)$`).exec(g);
    if (!m) continue;
    const fam = /^Fin (\d+) → Finset (.+)$/.exec(m[2]);
    if (fam && !A) {
      A = m[1];
      n = Number(fam[1]);
    } else if (/^Finset /.test(m[2])) sets.push(m[1]);
    else hyps.set(m[1], m[2]);
  }
  if (!A || n < 3 || n > 10) return undefined;
  // the goal: m ≤ |U|, and perhaps more
  const gm = new RegExp(`^(\\d+) ≤ (?:(${NAME})\\.card|Finset\\.card (${NAME}))(?: ∧ ([\\s\\S]+))?$`).exec(st.goal);
  if (!gm) return undefined;
  const U = gm[2] ?? gm[3];
  if (!sets.includes(U)) return undefined;
  const m = Number(gm[1]);
  const fin = String.raw`(?: : Fin ${n})?`;
  const x = String.raw`(?: : [^,]+)?`;
  let pair: PairCover["pair"] | undefined, degree: string | undefined, inU: PairCover["inU"] | undefined, k = 0;
  for (const [name, type] of hyps) {
    const p = new RegExp(`^∀ (${NAME}) (${NAME})${fin}, \\1 ≠ \\2 → (.+)$`).exec(type);
    if (p && !pair) {
      const [, i, j, body] = p;
      const Ai = `${A} ${i}`, Aj = `${A} ${j}`;
      if (new RegExp(`^∃ (${NAME})${x}, \\1 ∈ ${Ai} ∧ \\1 ∈ ${Aj}$`).test(body)) pair = { name, form: "exists" };
      else if (body === `(${Ai} ∩ ${Aj}).Nonempty` || body === `Finset.Nonempty (${Ai} ∩ ${Aj})`) pair = { name, form: "nonempty" };
      else if (body === `${Ai} ∩ ${Aj} ≠ ∅`) pair = { name, form: "ne_empty" };
      continue;
    }
    const d = new RegExp(`^∀ (${NAME})(?:${x}, \\1 ∈ ${U} →| ∈ ${U},) .*filter.*\\1 ∈ ${A} .*≤ (\\d+)$`).exec(type);
    if (d && !degree) {
      degree = name;
      k = Number(d[2]);
      continue;
    }
    if (new RegExp(`^∀ (${NAME})${fin}, ${A} \\1 ⊆ ${U}$`).test(type)) inU = { name, form: "subset" };
    else if (!inU && new RegExp(`^∀ (${NAME})${x}, \\1 ∈ ${U} ↔ ∃ (${NAME})${fin}, \\1 ∈ ${A} \\2$`).test(type)) inU = { name, form: "iff" };
    else if (!inU && new RegExp(`^${U} = \\(?Finset\\.univ(?: : Finset \\(Fin ${n}\\))?\\)?\\.biUnion ${A}$`).test(type)) inU = { name, form: "union" };
  }
  if (!pair || !degree || !inU || k < 2 || k > n) return undefined;
  const rest = gm[4];
  const w = rest ? new RegExp(`^∃ ${NAME} : Fin ${n} → Finset \\(Fin (\\d+)\\),`).exec(rest) : null;
  return { n, k, m, U, A, pair, degree, inU, rest, witness: w ? { points: Number(w[1]) } : undefined };
}

/**
 * `points` blocks of at most k of the n sets, every pair of sets in some block (the sets an element lies in):
 * found by always covering the first pair still open. Undefined when there is none within the node budget.
 */
export function pairBlocks(n: number, k: number, points: number, budget = 200_000): number[][] | undefined {
  const pairs: Array<[number, number]> = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) pairs.push([i, j]);
  const covered = new Set<number>();
  const key = (i: number, j: number) => i * n + j;
  const blocks: number[][] = [];
  let nodes = 0;
  const per = (k * (k - 1)) / 2;
  const search = (): boolean => {
    if (++nodes > budget) return false;
    const open = pairs.find(([i, j]) => !covered.has(key(i, j)));
    if (!open) return true;
    if (blocks.length === points) return false;
    if (pairs.length - covered.size > (points - blocks.length) * per) return false;
    // every block of k sets that holds this pair
    const candidates: number[][] = [];
    const others = [...Array(n).keys()].filter((v) => v !== open[0] && v !== open[1]);
    const choose = (chosen: number[], from: number) => {
      if (chosen.length === Math.min(k, n) - 2) {
        candidates.push([open[0], open[1], ...chosen].sort((a, b) => a - b));
        return;
      }
      for (let t = from; t < others.length; t++) choose([...chosen, others[t]], t + 1);
    };
    choose([], 0);
    // the blocks that cover most new pairs first
    const gain = (b: number[]) => {
      let g = 0;
      for (let a = 0; a < b.length; a++) for (let c = a + 1; c < b.length; c++) if (!covered.has(key(b[a], b[c]))) g++;
      return g;
    };
    candidates.sort((a, b) => gain(b) - gain(a));
    for (const b of candidates) {
      const added: number[] = [];
      for (let a = 0; a < b.length; a++) {
        for (let c = a + 1; c < b.length; c++) {
          const q = key(b[a], b[c]);
          if (!covered.has(q)) {
            covered.add(q);
            added.push(q);
          }
        }
      }
      blocks.push(b);
      if (search()) return true;
      blocks.pop();
      for (const q of added) covered.delete(q);
    }
    return false;
  };
  if (!search()) return undefined;
  while (blocks.length < points) blocks.push(blocks[0] ?? []);
  return blocks.map((b) => [...b]);
}

/**
 * The count itself, from `hpairs_` (every pair i < j is met at an element of U) and `hdeg_` (an element of U is in
 * at most k sets): `hbound_ : C(n, 2) ≤ C(k, 2) * U.card`. `U` is any Finset expression.
 */
function countLines(n: number, k: number, U: string, A: string): string[] {
  const pairs = (n * (n - 1)) / 2;
  const per = (k * (k - 1)) / 2;
  const F = `Fin ${n}`;
  const P = `(Finset.univ : Finset (${F} × ${F}))`;
  const S = (xv: string) => `(Finset.univ : Finset (${F})).filter (fun i : ${F} => ${xv} ∈ ${A} i)`;
  return [
    // at most k sets hold at most C(k, 2) pairs
    `have key_ : ∀ S : Finset (${F}), S.card ≤ ${k} → (${P}.filter (fun p => p.1 < p.2 ∧ p.1 ∈ S ∧ p.2 ∈ S)).card ≤ ${per} := by`,
    `  decide +kernel`,
    `have hP_ : (${P}.filter (fun p => p.1 < p.2)).card = ${pairs} := by`,
    `  decide +kernel`,
    `have hsubP_ : ${P}.filter (fun p => p.1 < p.2) ⊆ ${U}.biUnion (fun x => ${P}.filter (fun p => p.1 < p.2 ∧ p.1 ∈ ${S("x")} ∧ p.2 ∈ ${S("x")})) := by`,
    `  intro p hp`,
    `  have hlt := (Finset.mem_filter.mp hp).2`,
    `  obtain ⟨x, hxU, hx1, hx2⟩ := hpairs_ p.1 p.2 hlt`,
    `  exact Finset.mem_biUnion.mpr ⟨x, hxU, Finset.mem_filter.mpr ⟨Finset.mem_univ _, hlt, Finset.mem_filter.mpr ⟨Finset.mem_univ _, hx1⟩, Finset.mem_filter.mpr ⟨Finset.mem_univ _, hx2⟩⟩⟩`,
    `have hbound_ : ${pairs} ≤ ${per} * ${U}.card := by`,
    `  calc ${pairs} = (${P}.filter (fun p => p.1 < p.2)).card := hP_.symm`,
    `    _ ≤ _ := Finset.card_le_card hsubP_`,
    `    _ ≤ ∑ x ∈ ${U}, _ := Finset.card_biUnion_le`,
    `    _ ≤ ∑ _x ∈ ${U}, ${per} := Finset.sum_le_sum (fun x hx => key_ _ (hdeg_ x hx))`,
    `    _ = ${per} * ${U}.card := by rw [Finset.sum_const, smul_eq_mul, mul_comm]`,
  ];
}

/** The table of a configuration on `points` elements: set i = the elements whose block holds i. */
function witnessTerm(n: number, k: number, points: number): string | undefined {
  const blocks = pairBlocks(n, k, points);
  if (!blocks) return undefined;
  const table = [...Array(n).keys()].map((i) => `[${blocks.flatMap((b, x) => (b.includes(i) ? [x] : [])).join(", ")}]`).join(", ");
  return `fun i => ((([${table}] : List (List (Fin ${points}))).getD i.val []).toFinset)`;
}

/** The whole tactic script, or the reason there is none. */
export function pairCoverScript(st: PairCover): { tactics?: string; reason: string } {
  const { n, k, m, U, A } = st;
  const pairs = (n * (n - 1)) / 2;
  const per = (k * (k - 1)) / 2;
  const least = Math.ceil(pairs / per);
  if (m > least) return { reason: `counting the pairs of sets gives only ${least} ≤ |${U}| (${pairs} pairs, at most ${per} at one element), not ${m}` };
  const F = `Fin ${n}`;
  const S = (xv: string) => `(Finset.univ : Finset (${F})).filter (fun i : ${F} => ${xv} ∈ ${A} i)`;
  const common =
    st.pair.form === "exists"
      ? `${st.pair.name} i j hne`
      : st.pair.form === "nonempty"
        ? `(${st.pair.name} i j hne).imp (fun _ h => Finset.mem_inter.mp h)`
        : `(Finset.nonempty_iff_ne_empty.mpr (${st.pair.name} i j hne)).imp (fun _ h => Finset.mem_inter.mp h)`;
  const inU =
    st.inU.form === "subset"
      ? `${st.inU.name} i hx1`
      : st.inU.form === "iff"
        ? `(${st.inU.name} x).mpr ⟨i, hx1⟩`
        : `${st.inU.name} ▸ Finset.mem_biUnion.mpr ⟨i, Finset.mem_univ _, hx1⟩`;
  const lines = [
    // every pair of sets is met at an element of the union
    `have hpairs_ : ∀ i j : ${F}, i < j → ∃ x ∈ ${U}, x ∈ ${A} i ∧ x ∈ ${A} j := by`,
    `  intro i j hij`,
    `  have hne : i ≠ j := ne_of_lt hij`,
    `  obtain ⟨x, hx1, hx2⟩ : ∃ x, x ∈ ${A} i ∧ x ∈ ${A} j := ${common}`,
    `  exact ⟨x, ${inU}, hx1, hx2⟩`,
    `have hdeg_ : ∀ x ∈ ${U}, (${S("x")}).card ≤ ${k} := by`,
    `  intro x hx`,
    `  first | exact ${st.degree} x hx | exact ${st.degree} x`,
    ...countLines(n, k, U, A),
  ];
  if (!st.rest) return { tactics: [...lines, `omega`].join("\n"), reason: "" };
  lines.push(`refine ⟨by omega, ?_⟩`);
  if (st.witness) {
    const w = witnessTerm(n, k, st.witness.points);
    if (!w) return { reason: `no ${st.witness.points} elements, each in at most ${k} of the ${n} sets, give every two sets a common one` };
    lines.push(`refine ⟨${w}, ?_⟩`);
  }
  lines.push(`decide +kernel`);
  return { tactics: lines.join("\n"), reason: "" };
}

// ── The same problem as "the least n with such sets inside Fin n" ───────────────────────────────

export interface PairLeast {
  n: number;
  k: number;
  m: number;
  /** the conditions' `rintro` pattern and names */
  pattern: string;
  hyps: string[];
  /** the term that gives "two sets have a common element" / "an element is in at most k sets", when the condition is read */
  pairTerm?: string;
  degTerm?: string;
  /** lets to introduce and the statement to show without them */
  opening: string[];
}

/**
 * `IsLeast {p : ℕ | ∃ A : Fin n → Finset (Fin p), …} m`, the conditions in any order and grouping and behind
 * helper lets (`let Good := fun p => ∃ A, …; IsLeast {p | Good p} m`): the same problem with the union's size
 * as the number minimised. What the conditions say is not read here beyond "one of them bounds a filter's card
 * by k": the proof states the two it needs in its own words and takes each from whichever condition gives it.
 */
export function pairLeastShape(theoremType: string): PairLeast | undefined {
  const t0 = squash(theoremType);
  const split = splitLets(t0);
  const lets = split?.lets ?? [];
  let body = split ? split.body : t0.startsWith(":") ? stripParens(t0.slice(1)) : undefined;
  if (!body) return undefined;
  body = stripParens(body);
  const opening: string[] = [];
  if (lets.length) {
    // a helper `fun v => BODY` applied to a name is written out
    for (const l of [...lets].reverse()) {
      const f = new RegExp(`^fun (${NAME})(?: : [^=]+?)? => ([\\s\\S]+)$`).exec(stripParens(l.value));
      if (!f) return undefined;
      const [, v, fb] = f;
      body = body.replace(new RegExp(`(?<![\\w.'])${l.name} (${NAME})(?![\\w'])`, "g"), (_m, arg: string) => `(${fb.replace(new RegExp(`(?<![\\w.'])${v}(?![\\w'])`, "g"), arg)})`);
      if (new RegExp(`(?<![\\w.'])${l.name}(?![\\w'])`).test(body)) return undefined;
    }
    opening.push(`intro ${lets.map((l) => l.name).join(" ")}`, `show ${body}`);
  }
  const m = new RegExp(`^IsLeast\\s*\\(?\\{\\s*(${NAME})\\s*(?::\\s*ℕ)?\\s*\\|\\s*([\\s\\S]+)\\}(?:\\s*:\\s*Set ℕ\\s*\\))?\\s*(\\d+)$`).exec(body);
  if (!m) return undefined;
  const [, p, inner0, mText] = m;
  const inner = stripParens(inner0.trim());
  const ex = new RegExp(`^∃ (${NAME}) : Fin (\\d+) → Finset \\(Fin ${p}\\), ([\\s\\S]+)$`).exec(inner);
  if (!ex) return undefined;
  const [, A, nText, conds] = ex;
  const n = Number(nText);
  if (n < 3 || n > 10) return undefined;
  const { flat, pattern } = flatten(conjuncts(conds), 0);
  const deg = flat.map((c) => new RegExp(`filter.*∈ ${A} .*≤ (\\d+)$`).exec(c)).find((x) => x);
  if (!deg || !flat.some((c) => /≠/.test(c) && new RegExp(`${A} ${NAME}`).test(c))) return undefined;
  const k = Number(deg[1]);
  if (k < 2 || k > n) return undefined;
  // which condition says what, when it is written one of the usual ways (else Lean is left to pick)
  let pairTerm: string | undefined, degTerm: string | undefined;
  const x = String.raw`(?: : [^,]+)?`;
  flat.forEach((c, i) => {
    const h = `hc${i}`;
    const pm = new RegExp(`^∀ (${NAME}) (${NAME})${x}, \\1 ≠ \\2 → (.+)$`).exec(c);
    if (pm && !pairTerm) {
      const [, a, b, rest] = pm;
      const Aa = `${A} ${a}`, Ab = `${A} ${b}`;
      if (new RegExp(`^∃ (${NAME})${x}, \\1 ∈ ${Aa} ∧ \\1 ∈ ${Ab}$`).test(rest)) pairTerm = h;
      else if (rest === `(${Aa} ∩ ${Ab}).Nonempty`) pairTerm = `fun i j hij => (${h} i j hij).imp fun _ hx => Finset.mem_inter.mp hx`;
      else if (rest === `${Aa} ∩ ${Ab} ≠ ∅`) pairTerm = `fun i j hij => (Finset.nonempty_iff_ne_empty.mpr (${h} i j hij)).imp fun _ hx => Finset.mem_inter.mp hx`;
    }
    if (!degTerm && new RegExp(`filter.*∈ ${A} .*≤ ${k}$`).test(c)) {
      if (new RegExp(`^∀ (${NAME})${x}, \\1 ∈ \\(?Finset\\.univ[^→]*→ `).test(c) || new RegExp(`^∀ (${NAME}) ∈ \\(?Finset\\.univ`).test(c)) degTerm = `fun x => ${h} x (Finset.mem_univ x)`;
      else if (new RegExp(`^∀ (${NAME})${x}, [^→]*$`).test(c)) degTerm = h;
    }
  });
  return { n, k, m: Number(mText), pattern, hyps: flat.map((_c, i) => `hc${i}`), opening, ...(pairTerm ? { pairTerm } : {}), ...(degTerm ? { degTerm } : {}) };
}

export function pairLeastScript(st: PairLeast): { tactics?: string; reason: string } {
  const { n, k, m } = st;
  const pairs = (n * (n - 1)) / 2;
  const per = (k * (k - 1)) / 2;
  const least = Math.ceil(pairs / per);
  if (m !== least) return { reason: `counting the pairs of sets gives ${least} as the least number of elements (${pairs} pairs, at most ${per} at one element), not ${m}` };
  const w = witnessTerm(n, k, m);
  if (!w) return { reason: `no ${m} elements, each in at most ${k} of the ${n} sets, give every two sets a common one` };
  const F = `Fin ${n}`;
  const U = "(Finset.univ : Finset (Fin p_))";
  // the two facts the count needs, each taken from whichever condition gives it (Lean decides which)
  const from = (terms: (h: string) => string[]) => `first | ${st.hyps.flatMap((h) => terms(h)).map((t) => `with_reducible exact ${t}`).join(" | ")}`;
  const pairGlue = st.pairTerm ? `exact ${st.pairTerm}` : from((h) => [h]);
  const degGlue = st.degTerm ? `exact ${st.degTerm}` : from((h) => [h, `fun x => ${h} x (Finset.mem_univ x)`]);
  const lines = [
    ...st.opening,
    `have core_ : ∀ (p_ : ℕ) (A : ${F} → Finset (Fin p_)), (∀ i j : ${F}, i ≠ j → ∃ x : Fin p_, x ∈ A i ∧ x ∈ A j) → (∀ x : Fin p_, ((Finset.univ : Finset (${F})).filter (fun i : ${F} => x ∈ A i)).card ≤ ${k}) → ${m} ≤ p_ := by`,
    `  intro p_ A hp_ hd_`,
    `  have hpairs_ : ∀ i j : ${F}, i < j → ∃ x ∈ ${U}, x ∈ A i ∧ x ∈ A j := by`,
    `    intro i j hij`,
    `    obtain ⟨x, hx1, hx2⟩ := hp_ i j (ne_of_lt hij)`,
    `    exact ⟨x, Finset.mem_univ x, hx1, hx2⟩`,
    `  have hdeg_ : ∀ x ∈ ${U}, ((Finset.univ : Finset (${F})).filter (fun i : ${F} => x ∈ A i)).card ≤ ${k} := fun x _ => hd_ x`,
    ...countLines(n, k, U, "A").map((l) => `  ${l}`),
    `  simp only [Finset.card_univ, Fintype.card_fin] at hbound_`,
    `  omega`,
    `refine ⟨?_, ?_⟩`,
    `· refine ⟨${w}, ?_⟩`,
    `  decide +kernel`,
    `· rintro p_ ⟨A, ${st.pattern}⟩`,
    `  refine core_ p_ A ?_ ?_`,
    `  · ${pairGlue}`,
    `  · ${degGlue}`,
  ];
  return { tactics: lines.join("\n"), reason: "" };
}
