/**
 * "Find all (p, x, y), p a prime, x and y positive integers, with y ^ 3 + 1 = p ^ x" (a session: the
 * program's routes and ten drafts of the model's agent loop proved nothing; the closest draft stopped
 * at a type mismatch): only (2, 1, 1) and (3, 2, 2). Nothing here is decided or bounded — three free
 * variables — so the program writes the argument:
 *
 *   y ^ 3 + 1 = (y + 1) (y² − y + 1), so both factors are powers of p (Nat.dvd_prime_pow); y + 1 ≥ 2
 *   gives p ∣ y + 1. For y = 1 that is 2 = p ^ x. For y ≥ 2 the second factor is > 1, so p divides it
 *   too, and y² − y + 1 = (y + 1)(y − 2) + 3 gives p ∣ 3, p = 3; with y + 1 = 3m the second factor is
 *   9(m² − m) + 3, not divisible by 9, so it is 3 itself: y = 2, and 9 = 3 ^ x.
 *
 * The key lemma is written once with names of its own; the glue reads only what it needs from the
 * statement (the three names, which side of a ↔ holds the equation, how many conjuncts stand there)
 * and leaves the rest to `omega` / `tauto`, so the order of conjuncts, the way positivity is written
 * and the way the triples are listed do not matter. A statement with a triple missing or one too many
 * gets the script too and Lean refuses it. Pure: a statement in, a tactic script out.
 */
import { splitTop, unwrap } from "./tower-residues";

export interface CubePowerShape {
  p: string;
  x: string;
  y: string;
  /** The names are bound after the colon (`∀ p x y, …`): they are introduced first. */
  intro: boolean;
  /** A ↔ at the top: which side holds the equation, and how many conjuncts stand on that side. */
  iff?: { equationFirst: boolean; conjuncts: number };
}

const ID = String.raw`[A-Za-z_][\w']*`;

export function cubePowerShape(theoremType: string): CubePowerShape | undefined {
  const t = theoremType.replace(/\s+/g, " ").trim();
  if (/[∃∑∏√ℝℤℚ!%∣]|Finset|let |IsLeast|IsGreatest|Set\./.test(t)) return undefined;
  const eq = t.match(new RegExp(String.raw`(${ID}) \^ 3 \+ 1 = (${ID}) \^ (${ID})\b`)) ?? undefined;
  const rev = t.match(new RegExp(String.raw`(${ID}) \^ (${ID}) = (${ID}) \^ 3 \+ 1\b`)) ?? undefined;
  const [y, p, x] = eq ? [eq[1], eq[2], eq[3]] : rev ? [rev[3], rev[1], rev[2]] : [];
  if (!y || !p || !x || new Set([p, x, y]).size !== 3) return undefined;
  // one equation of this kind, the base said to be prime, no other power in the statement
  if ((t.match(/\^/g) ?? []).length !== 2) return undefined;
  if (!new RegExp(String.raw`Nat\.Prime ${p}\b|\b${p}\.Prime\b`).test(t)) return undefined;
  const head = splitTop(t, ":")[0];
  const body = t.slice(t.indexOf(":", head.length) + 1).trim();
  const bound = (name: string) => new RegExp(String.raw`\(([^():]*\s)?${name}(\s[^():]*)?:\s*ℕ\s*\)`).test(head);
  const before = [p, x, y].filter(bound).length;
  let intro = false;
  let rest = body;
  if (before === 0) {
    const all = body.match(new RegExp(String.raw`^∀ \(?((?:${ID} ){2}${ID}) ?(?:: ℕ\)?)? ?, (.*)$`));
    if (!all) return undefined;
    // the script introduces them under their own names, in the binder's order
    if ([p, x, y].some((n) => !all[1].split(" ").includes(n))) return undefined;
    intro = true;
    rest = all[2];
  } else if (before !== 3) return undefined;
  // the conclusion (after hypotheses `A → B → …`, possibly in brackets) is a ↔ or the list of triples
  const last = splitTop(rest, "→").pop()!;
  const lr = splitTop(unwrap(last), "↔");
  if (lr.length > 2) return undefined;
  if (lr.length === 2) {
    const equationFirst = lr[0].includes("^");
    const side = unwrap(lr[equationFirst ? 0 : 1]);
    return { p, x, y, intro, iff: { equationFirst, conjuncts: splitTop(side, "∧").length } };
  }
  return { p, x, y, intro };
}

/** For every prime p and y > 0: y ^ 3 + 1 = p ^ x only for (y, p, x) = (1, 2, 1) and (2, 3, 2). */
export const CUBE_POWER_LEMMA = `have cube_key_ : ∀ p x y : ℕ, Nat.Prime p → 0 < y → y ^ 3 + 1 = p ^ x → (y = 1 ∧ p = 2 ∧ x = 1) ∨ (y = 2 ∧ p = 3 ∧ x = 2) := by
  intro p x y hp hy h
  obtain ⟨k, rfl⟩ : ∃ k, y = k + 1 := ⟨y - 1, by omega⟩
  have hx : x ≠ 0 := by
    rintro rfl
    simp at h
  have hfac : (k + 2) * (k * (k + 1) + 1) = p ^ x := by rw [← h]; ring
  obtain ⟨i, -, hi⟩ := (Nat.dvd_prime_pow hp).1 (Dvd.intro _ hfac)
  obtain ⟨j, -, hj⟩ := (Nat.dvd_prime_pow hp).1 (Dvd.intro_left _ hfac)
  have hi0 : i ≠ 0 := by rintro rfl; simp at hi
  have hpa : p ∣ k + 2 := by rw [hi]; exact dvd_pow_self p hi0
  rcases Nat.eq_zero_or_pos k with rfl | hk
  · left
    have h2 : p ^ x = 2 := by rw [← h]; norm_num
    have hp2 : p ∣ 2 := by rw [← h2]; exact dvd_pow_self p hx
    have hp' : p = 2 := (Nat.prime_dvd_prime_iff_eq hp Nat.prime_two).1 hp2
    subst hp'
    have hx1 : x = 1 := by
      have h21 : (2:ℕ) ^ x = 2 ^ 1 := by simpa using h2
      exact Nat.pow_right_injective (le_refl 2) h21
    omega
  · right
    have hj0 : j ≠ 0 := by
      rintro rfl
      have hk1 : k * (k + 1) + 1 = 1 := by simpa using hj
      have hk0 : k * (k + 1) = 0 := by omega
      rcases Nat.mul_eq_zero.1 hk0 with h0 | h0 <;> omega
    have hpb : p ∣ k * (k + 1) + 1 := by rw [hj]; exact dvd_pow_self p hj0
    have hb : k * (k + 1) + 1 = (k + 2) * (k - 1) + 3 := by
      obtain ⟨m, rfl⟩ : ∃ m, k = m + 1 := ⟨k - 1, by omega⟩
      simp; ring
    have hp3 : p ∣ 3 := by
      rw [hb] at hpb
      exact (Nat.dvd_add_right (Dvd.dvd.mul_right hpa _)).1 hpb
    have hp' : p = 3 := (Nat.prime_dvd_prime_iff_eq hp Nat.prime_three).1 hp3
    subst hp'
    obtain ⟨m, hm⟩ := hpa
    have hj1 : j = 1 := by
      by_contra hne
      have h9 : 9 ∣ k * (k + 1) + 1 := by
        rw [hj]; exact (pow_dvd_pow 3 (by omega : 2 ≤ j))
      obtain ⟨n, rfl⟩ : ∃ n, m = n + 1 := ⟨m - 1, by omega⟩
      have hk' : k = 3 * n + 1 := by omega
      subst hk'
      have hexp : (3 * n + 1) * (3 * n + 1 + 1) + 1 = 9 * (n * n + n) + 3 := by ring
      omega
    rw [hj1] at hj
    have hk1 : k = 1 := by
      have hk2 : k * (k + 1) = 2 := by omega
      nlinarith
    subst hk1
    have h9 : (3:ℕ) ^ x = 3 ^ 2 := by rw [← h]; norm_num
    have hx2 : x = 2 := Nat.pow_right_injective (by norm_num : 2 ≤ 3) h9
    omega`;

export function cubePowerScripts(theoremType: string): string[] {
  const s = cubePowerShape(theoremType);
  if (!s) return [];
  const { p, x, y } = s;
  // the hypotheses are in the context by now, bare or inside a conjunction
  const use = `have K_ := cube_key_ ${p} ${x} ${y} (by first | assumption | tauto) (by first | omega | (simp_all; done) | tauto) (by first | assumption | (symm; assumption) | tauto | (symm; tauto))`;
  const close = `first | omega | (simp only [Prod.mk.injEq]; omega) | tauto`;
  const lines = [CUBE_POWER_LEMMA];
  if (s.intro) lines.push(`intro ${theoremType.replace(/\s+/g, " ").match(new RegExp(String.raw`∀ \(?((?:${ID} ){2}${ID})`))![1]}`);
  lines.push("intros");
  if (!s.iff) {
    lines.push(use, close);
    return [lines.join("\n")];
  }
  const names = Array.from({ length: s.iff.conjuncts }, (_, i) => `H${i + 1}_`);
  const forward = [
    "· intro H_",
    s.iff.conjuncts > 1 ? `  obtain ⟨${names.join(", ")}⟩ := H_` : "  have H1_ := H_",
    `  ${use}`,
    `  ${close}`,
  ];
  const backward = [
    "· intro H_",
    `  have V_ : (${p} = 2 ∧ ${x} = 1 ∧ ${y} = 1) ∨ (${p} = 3 ∧ ${x} = 2 ∧ ${y} = 2) := by first | omega | (simp only [Prod.mk.injEq] at H_; omega)`,
    `  rcases V_ with ⟨rfl, rfl, rfl⟩ | ⟨rfl, rfl, rfl⟩ <;> first | (norm_num; done) | simp_all`,
  ];
  lines.push("constructor", ...(s.iff.equationFirst ? [...forward, ...backward] : [...backward, ...forward]));
  return [lines.join("\n")];
}
