import { describe, expect, it } from "vitest";
import { CARDS, checkCertificate, digitCardsScripts, digitCardsShape } from "@/lib/lean/digit-cards";

const st = (k: number, value: number) =>
  `IsLeast {S : ℕ | ∃ ℓ : Fin ${k} → List ℕ, List.Perm (List.flatten (List.ofFn ℓ)) (List.range 10) ∧ (∀ i, ∃ d : ℕ, ∃ t : List ℕ, ℓ i = d :: t ∧ d ≠ 0) ∧ S = ∑ i, Nat.ofDigits 10 (ℓ i).reverse} ${value}`;
const SESSION = st(4, 450);
const REORDERED = ": IsLeast {T : ℕ | ∃ f : Fin 4 → List ℕ, (∀ j : Fin 4, ∃ a, ∃ r, f j = a :: r ∧ 0 < a) ∧ (∑ j, Nat.ofDigits 10 (f j).reverse = T) ∧ (List.ofFn f).flatten.Perm (List.range 10)} 450";

/** The smallest total by search: every way to cut the cards into k lengths, the best assignment for each. */
function smallest(k: number): number {
  let best = Infinity;
  const go = (left: number, parts: number[]) => {
    if (parts.length === k) {
      if (left !== 0) return;
      // places by weight, largest first; 0 goes to the heaviest place that is not a first digit, the others in order
      const places = parts.flatMap((n) => Array.from({ length: n }, (_, m) => ({ w: 10 ** m, head: m === n - 1 }))).sort((a, b) => b.w - a.w);
      const zero = places.findIndex((p) => !p.head);
      if (zero < 0) return;
      const rest = places.filter((_, i) => i !== zero);
      best = Math.min(best, rest.reduce((s, p, i) => s + (i + 1) * p.w, 0));
      return;
    }
    for (let n = 1; n <= left; n++) go(left - n, [...parts, n]);
  };
  go(10, []);
  return best;
}

describe("the ten digit cards in k numbers, the smallest total", () => {
  it("carries a sound certificate for every k, and its minimum is the real one", () => {
    for (const k of [2, 3, 4, 5, 6, 7, 8]) {
      expect(checkCertificate(k, CARDS[k])).toBeUndefined();
      expect(CARDS[k].opt).toBe(smallest(k));
    }
    expect(CARDS[4].opt).toBe(450);
  });

  it("notices a certificate that is wrong", () => {
    const c = CARDS[4];
    expect(checkCertificate(4, { ...c, beta: c.beta + 1 })).toMatch(/first digit|add up/);
    expect(checkCertificate(4, { ...c, g: c.g.map((x, i) => (i === 3 ? x + 1 : x)) })).toMatch(/place/);
    expect(checkCertificate(4, { ...c, numbers: [[0, 1, 6], [2, 3, 7], [4, 8], [5, 9]] })).toMatch(/leading 0/);
    expect(checkCertificate(4, { ...c, opt: 449 })).toBeDefined();
  });

  it("reads the statement in the ways it is written", () => {
    expect(digitCardsShape(SESSION)).toEqual({ k: 4, value: 450, names: { S: "S", l: "ℓ" }, order: ["perm", "heads", "sum"] });
    expect(digitCardsShape(REORDERED)).toEqual({ k: 4, value: 450, names: { S: "T", l: "f" }, order: ["heads", "sum", "perm"] });
    expect(digitCardsShape(st(2, 34047))?.k).toBe(2);
  });

  it("does not read other statements", () => {
    for (const t of [
      SESSION.replace("IsLeast", "IsGreatest"),
      SESSION.replace("List.range 10", "List.range 9"),
      SESSION.replace("Nat.ofDigits 10", "Nat.ofDigits 2"),
      SESSION.replace(" ∧ d ≠ 0", ""),
      SESSION.replace("∑ i,", "∏ i,"),
      st(1, 1023456789),
      st(9, 54),
      "(n : ℕ) : n + 0 = n",
    ]) {
      expect(digitCardsShape(t)).toBeUndefined();
      expect(digitCardsScripts(t)).toEqual([]);
    }
  });

  it("writes no script for a value that is not the minimum", () => {
    expect(digitCardsShape(st(4, 449))).toBeDefined();
    expect(digitCardsScripts(st(4, 449))).toEqual([]);
    expect(digitCardsScripts(st(3, 450))).toEqual([]);
  });

  it("writes the arrangement and the bound, the conditions where the statement has them", () => {
    const [a] = digitCardsScripts(SESSION);
    expect(a).toContain("refine ⟨![[1, 0, 6], [2, 3, 7], [4, 8], [5, 9]], ?_, ?_, ?_⟩");
    expect(a).toContain("rintro S ⟨ℓ, hperm, hne, rfl⟩");
    expect(a).toContain("Fin.sum_univ_four");
    expect(a).toContain("= 6 := by omega");
    expect(a).toContain("(450:ℤ) ≤");
    expect(a).not.toMatch(/«|sorry/);
    const [b] = digitCardsScripts(REORDERED);
    expect(b).toContain("rintro S ⟨ℓ, hne, rfl, hperm⟩");
    expect(b.indexOf("intro i")).toBeLessThan(b.indexOf("· decide"));
    const [c] = digitCardsScripts(st(8, 72));
    expect(c).toContain("Fin.sum_univ_eight");
    expect(c).toContain("obtain ⟨d7, t7, h7, hd7⟩ := hne 7");
  });
});
