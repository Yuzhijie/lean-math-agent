/**
 * "The largest family of subsets none of which contains another", with or without a condition on
 * the members' sizes (a session: subsets of 8 elements of odd size, no member inside another —
 * 56; the family route stops at 7 elements, and the decomposition was left with the LYM inequality
 * itself and "∑ 1/56 = |G|/56"). The argument is the Lubell–Yamamoto–Meshalkin inequality, which
 * Mathlib has (Finset.sum_card_slice_div_choose_le_one): ∑ᵣ |Fᵣ| / C(n, r) ≤ 1 over the members of
 * each size r. A size the condition forbids has no member, a size it allows has C(n, r) ≤ M, so
 * |F| / M ≤ 1. The family of all r-sets for the best allowed r reaches M.
 *
 * Read: `IsGreatest {t : ℕ | ∃ F : Finset (Finset (Fin n)), (∀ A ∈ F, P A.card) ∧ (∀ A ∈ F, ∀ B ∈ F,
 * A ≠ B → ¬ A ⊆ B ∧ ¬ B ⊆ A) ∧ t = F.card} M` — the conditions in any order, any number of size
 * conditions (none: Sperner's theorem), each in brackets.
 *
 * Pure: a statement in, a tactic script out; any n (nothing is enumerated but the n + 1 sizes).
 */
import { squash, stripParens, topIndex } from "../combinatorics/lets";
import { conjuncts, NAME } from "./family";

export interface AntichainShape {
  t: string;
  family: string;
  n: number;
  M: number;
  /** the conditions in the statement's order: a size condition (its member variable, its text) or the antichain condition (how its conclusion is written) */
  items: ({ kind: "size"; v: string; body: string } | { kind: "anti"; a: string; b: string; form: "both" | "one" | "or" })[];
}

const esc = (v: string) => v.replace(/[.*+?^${}()|[\]\\']/g, "\\$&");

export function antichainShape(theoremType: string): AntichainShape | undefined {
  const t0 = squash(theoremType);
  if (!t0.startsWith(":")) return undefined;
  const body = stripParens(t0.slice(1));
  const m = new RegExp(`^IsGreatest \\{(${NAME}) : ℕ \\| ∃ (${NAME}) : Finset \\(Finset \\(Fin (\\d+)\\)\\), ([\\s\\S]+) ∧ \\1 = \\2\\.card\\} (\\d+)$`).exec(body);
  if (!m) return undefined;
  const [, t, family, ns, conds, Ms] = m;
  const n = Number(ns);
  if (n < 1 || n > 30) return undefined;
  const items: AntichainShape["items"] = [];
  for (const c of conjuncts(conds)) {
    const pair = new RegExp(`^∀ (${NAME}) ∈ ${esc(family)}, ∀ (${NAME}) ∈ ${esc(family)}, \\1 ≠ \\2 → ([\\s\\S]+)$`).exec(c);
    if (pair) {
      const [, a, b] = pair;
      const x = stripParens(pair[3]).replace(/¬\s+/g, "¬").replace(/¬\(([^()]*)\)/g, (_, inner: string) => (/[∨∧]/.test(inner) ? `¬(${inner})` : `¬${inner}`));
      const form = x === `¬${a} ⊆ ${b} ∧ ¬${b} ⊆ ${a}` ? "both" : x === `¬${a} ⊆ ${b}` ? "one" : x === `¬(${a} ⊆ ${b} ∨ ${b} ⊆ ${a})` ? "or" : undefined;
      if (!form) return undefined;
      items.push({ kind: "anti", a, b, form });
      continue;
    }
    const one = new RegExp(`^∀ (${NAME}) ∈ ${esc(family)}, ([\\s\\S]+)$`).exec(c);
    if (!one) return undefined;
    // about the member's size only
    if (new RegExp(`(?<![\\w'.])${esc(one[1])}(?![\\w'])(?!\\.card)`).test(one[2])) return undefined;
    items.push({ kind: "size", v: one[1], body: one[2] });
  }
  if (items.filter((i) => i.kind === "anti").length !== 1) return undefined;
  return { t, family, n, M: Number(Ms), items };
}

/** A condition on a size, with the size `r` written in: true / false, or undefined when it is not one the program reads. */
export function sizeAllowed(body: string, v: string, r: number): boolean | undefined {
  const text = stripParens(body.replace(new RegExp(`${esc(v)}\\.card`, "g"), "#"));
  const or = topIndex(text, "∨");
  if (or >= 0) {
    const [x, y] = [sizeAllowed(text.slice(0, or), "", r), sizeAllowed(text.slice(or + 1), "", r)];
    return x === undefined || y === undefined ? undefined : x || y;
  }
  const and = topIndex(text, "∧");
  if (and >= 0) {
    const [x, y] = [sizeAllowed(text.slice(0, and), "", r), sizeAllowed(text.slice(and + 1), "", r)];
    return x === undefined || y === undefined ? undefined : x && y;
  }
  const s = text.trim();
  if (s.startsWith("¬")) {
    const x = sizeAllowed(s.slice(1), "", r);
    return x === undefined ? undefined : !x;
  }
  if (/^Odd #$/.test(s)) return r % 2 === 1;
  if (/^Even #$/.test(s)) return r % 2 === 0;
  const mod = /^# % (\d+) = (\d+)$/.exec(s);
  if (mod) return Number(mod[1]) > 0 && r % Number(mod[1]) === Number(mod[2]);
  const cmp = /^(#|\d+) (=|≠|≤|<|≥|>) (#|\d+)$/.exec(s);
  if (!cmp || (cmp[1] === "#") === (cmp[3] === "#")) return undefined;
  const [x, y] = [cmp[1] === "#" ? r : Number(cmp[1]), cmp[3] === "#" ? r : Number(cmp[3])];
  return { "=": x === y, "≠": x !== y, "≤": x <= y, "<": x < y, "≥": x >= y, ">": x > y }[cmp[2] as "="];
}

function choose(n: number, r: number): bigint {
  let c = 1n;
  for (let k = 0; k < r; k++) c = (c * BigInt(n - k)) / BigInt(k + 1);
  return c;
}

/** The script, or nothing: another statement, a size condition the program does not read, or an M that is not the best C(n, r). */
export function antichainScript(sh: AntichainShape): string | undefined {
  const { n, M, family: F } = sh;
  const sizes = sh.items.flatMap((i, k) => (i.kind === "size" ? [{ ...i, h: `hs${k}_` }] : []));
  const allowed: boolean[] = [];
  /** for a forbidden size: the first condition that forbids it */
  const forbids: (string | undefined)[] = [];
  for (let r = 0; r <= n; r++) {
    let ok = true;
    let by: string | undefined;
    for (const s of sizes) {
      const a = sizeAllowed(s.body, s.v, r);
      if (a === undefined) return undefined;
      if (!a && ok) {
        ok = false;
        by = s.h;
      }
    }
    allowed.push(ok);
    forbids.push(by);
  }
  let best = -1;
  for (let r = 0; r <= n; r++) if (allowed[r] && (best < 0 || choose(n, r) > choose(n, best))) best = r;
  if (best < 0 || choose(n, best) !== BigInt(M)) return undefined;
  const anti = sh.items.find((i) => i.kind === "anti") as Extract<AntichainShape["items"][number], { kind: "anti" }>;
  const same = "(Finset.eq_of_subset_of_card_le h (by omega))";
  const names = sh.items.map((i, k) => (i.kind === "size" ? `hs${k}_` : "hanti_"));
  const lines: string[] = ["constructor", `· refine ⟨Finset.powersetCard ${best} Finset.univ, ${sh.items.map(() => "?_").join(", ")}, ?_⟩`];
  for (const i of sh.items) {
    if (i.kind === "size") lines.push(`  · intro ${i.v} hA_`, `    rw [(Finset.mem_powersetCard.mp hA_).2]`, "    decide");
    else
      lines.push(
        `  · intro ${i.a} hA_ ${i.b} hB_ hne_`,
        "    have ha_ := (Finset.mem_powersetCard.mp hA_).2",
        "    have hb_ := (Finset.mem_powersetCard.mp hB_).2",
        i.form === "both"
          ? `    exact ⟨fun h => hne_ ${same}, fun h => hne_ ${same}.symm⟩`
          : i.form === "one"
            ? `    exact fun h => hne_ ${same}`
            : `    exact fun h => h.elim (fun h => hne_ ${same}) (fun h => hne_ ${same}.symm)`,
      );
  }
  lines.push("  · rw [Finset.card_powersetCard, Finset.card_univ, Fintype.card_fin]", "    rfl");
  const sub = anti.form === "both" ? "(hanti_ A hA B hB hne).1 hsub" : anti.form === "one" ? "hanti_ A hA B hB hne hsub" : "hanti_ A hA B hB hne (Or.inl hsub)";
  const range = `Finset.range (Fintype.card (Fin ${n}) + 1)`;
  lines.push(
    `· rintro ${sh.t} ⟨${F}, ${names.join(", ")}, rfl⟩`,
    `  have hA_ : IsAntichain (· ⊆ ·) (${F} : Set (Finset (Fin ${n}))) := by`,
    "    intro A hA B hB hne hsub",
    `    exact ${sub}`,
    "  have hlym_ := Finset.sum_card_slice_div_choose_le_one (𝕜 := ℚ) hA_",
    `  have hsum_ := Finset.sum_card_slice ${F}`,
    `  have hterm_ : ∀ r ∈ ${range}, ((${F}.slice r).card : ℚ) / ${M} ≤ ((${F}.slice r).card : ℚ) / (Fintype.card (Fin ${n})).choose r := by`,
    "    intro r hr",
    "    simp only [Fintype.card_fin, Finset.mem_range] at hr ⊢",
    "    interval_cases r",
  );
  for (let r = 0; r <= n; r++) {
    if (allowed[r]) lines.push("    · exact div_le_div_of_nonneg_left (by positivity) (by norm_num [Nat.choose]) (by norm_num [Nat.choose])");
    else
      lines.push(
        // no member has a size the condition forbids
        `    · have he_ : ${F}.slice ${r} = ∅ := by`,
        "        apply Finset.eq_empty_of_forall_notMem",
        "        intro A hmem",
        `        have h := ${forbids[r]} A (Finset.mem_slice.mp hmem).1`,
        "        rw [(Finset.mem_slice.mp hmem).2] at h",
        "        exact absurd h (by decide)",
        "      rw [he_]",
        "      simp",
      );
  }
  lines.push(
    `  have h1_ : ((${F}.card : ℕ) : ℚ) / ${M} ≤ 1 := by`,
    `    calc ((${F}.card : ℕ) : ℚ) / ${M} = ∑ r ∈ ${range}, ((${F}.slice r).card : ℚ) / ${M} := by`,
    "          rw [← hsum_, Nat.range_succ_eq_Iic]; push_cast; rw [Finset.sum_div]",
    `      _ ≤ ∑ r ∈ ${range}, ((${F}.slice r).card : ℚ) / (Fintype.card (Fin ${n})).choose r := Finset.sum_le_sum hterm_`,
    "      _ ≤ 1 := hlym_",
    `  have h2_ : (${F}.card : ℚ) ≤ ${M} := (div_le_one (by norm_num : (0 : ℚ) < ${M})).mp h1_`,
    "  exact_mod_cast h2_",
  );
  return lines.join("\n");
}
