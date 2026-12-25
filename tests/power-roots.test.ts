import { describe, expect, it } from "vitest";
import { exponentChunks, powerRootsCount, powerRootsScripts, powerRootsShape } from "@/lib/lean/power-roots";
import { programReads, tooManyToCount } from "@/lib/lean/prover-stages";

const N = "2 ^ 8 * 3 ^ 6 * 5 ^ 3 * 7 ^ 2 * 13 * 19";
const SESSION = `(Finset.filter (fun x : ℕ => x ^ (2 ^ 8 * 3 ^ 4 * 5 ^ 2) % (${N}) = 1 % (${N})) (Finset.range (${N}))).card = 2687385600`;

describe("the x below N with x ^ K ≡ 1 (mod N)", () => {
  it("reads the session's statement", () => {
    const s = powerRootsShape(SESSION)!;
    expect(s).toMatchObject({ variable: "x", form: "mod_mod", literalModulus: false, exponent: BigInt(518400), modulus: BigInt(2) ** BigInt(8) * BigInt(3) ** BigInt(6) * BigInt(125) * BigInt(49) * BigInt(13) * BigInt(19), value: BigInt(2687385600) });
    expect(s.factors.map((f) => f.text)).toEqual(["2 ^ 8", "3 ^ 6", "5 ^ 3", "7 ^ 2", "13", "19"]);
    const k = powerRootsCount(s)!;
    // gcd(K, φ) per odd prime power, 2 · 64 modulo 2⁸
    expect(k.local.map(Number)).toEqual([128, 162, 100, 6, 12, 18]);
    expect(k.count).toBe(BigInt(2687385600));
    expect(k.chunks.map(Number)).toEqual([256, 81, 25]);
  });

  it("reads the other ways of writing it", () => {
    expect(powerRootsShape(": ((Finset.range 1000000).filter (fun x => x ^ 4 % 1000000 = 1)).card = 32")).toMatchObject({ form: "mod_one", literalModulus: true, factors: [{ text: "2 ^ 6", value: BigInt(64) }, { text: "5 ^ 6", value: BigInt(15625) }] });
    expect(powerRootsShape("(Finset.filter (fun n : ℕ => n ^ 10 ≡ 1 [MOD 11 ^ 2]) (Finset.range (11 ^ 2))).card = 10")).toMatchObject({ form: "modeq", variable: "n", exponent: BigInt(10) });
    expect(powerRootsShape("(Finset.filter (fun x : ℕ => x ^ (3 ^ 2 * 5) ≡ 1 [MOD 31 * 61 * 151]) (Finset.range (31 * 61 * 151))).card = 3375")?.factors).toHaveLength(3);
  });

  it("does not read other statements", () => {
    for (const t of [
      SESSION.replace("= 1 % (", "= 2 % ("),
      SESSION.replace(`(Finset.range (${N}))`, `(Finset.range (${N} + 1))`),
      SESSION.replace(`(Finset.range (${N}))`, "(Finset.range 1000)"), // another range than the modulus
      "(Finset.filter (fun x : ℕ => x ^ 4 % (4 * 6) = 1) (Finset.range (4 * 6))).card = 4", // factors share a prime
      "(Finset.filter (fun x : ℕ => 100 ∣ x ^ 4 - 1) (Finset.range 100)).card = 9",
      "(n : ℕ) : n + 0 = n",
    ]) {
      expect(powerRootsShape(t), t).toBeUndefined();
      expect(powerRootsScripts(t)).toEqual([]);
    }
  });

  it("counts as trying every x does", () => {
    for (const [k, n] of [[4, 1000], [6, 2 * 9 * 7], [10, 121], [1, 30], [12, 16 * 27]]) {
      let brute = 0;
      for (let x = 0; x < n; x++) {
        let r = 1 % n;
        for (let i = 0; i < k; i++) r = (r * x) % n;
        if (r === 1 % n) brute++;
      }
      const s = powerRootsShape(`((Finset.range ${n}).filter (fun x => x ^ ${k} % ${n} = 1)).card = ${brute}`)!;
      expect(powerRootsCount(s)?.count, `${k} ${n}`).toBe(BigInt(brute));
    }
  });

  it("cuts the exponent into factors Lean evaluates, and has no proof past its limits", () => {
    expect(exponentChunks(BigInt(12288))?.map(Number)).toEqual([256, 48]);
    expect(exponentChunks(BigInt(7))?.map(Number)).toEqual([7]);
    expect(exponentChunks(BigInt(2 * 257))).toBeUndefined(); // a prime factor above 256
    // a prime power of the modulus too large to count
    expect(powerRootsScripts("((Finset.range (3 * 100003)).filter (fun x => x ^ 2 % (3 * 100003) = 1)).card = 4")).toEqual([]);
  });

  it("writes one script for the right count and none for a wrong one", () => {
    const [script] = powerRootsScripts(SESSION);
    expect(script).toContain("have crt : ∀ (K m n : ℕ), Nat.Coprime m n → 0 < m → 0 < n →");
    expect(script).toContain("((x ^ 256 % q) ^ 81 % q) ^ 25 % q");
    expect(script).toContain("have c1 : ((Finset.range (3 ^ 6)).filter (fun x : ℕ => x ^ (2 ^ 8 * 3 ^ 4 * 5 ^ 2) % (3 ^ 6) = 1 % (3 ^ 6))).card = 162 := loc _ _ (by decide +kernel)");
    expect(script).toContain("crt _ (2 ^ 8 * 3 ^ 6 * 5 ^ 3 * 7 ^ 2 * 13) 19 (by norm_num) (by norm_num) (by norm_num)");
    expect(script).not.toContain("sorry");
    expect(script).not.toContain("native_decide");
    expect(powerRootsScripts(SESSION.replace("2687385600", "2687385601"))).toEqual([]);
    expect(programReads(SESSION)).toBe(true);
    // a number as modulus is first rewritten as its prime powers; one prime power needs no splitting
    expect(powerRootsScripts("((Finset.range 1000000).filter (fun x => x ^ 4 % 1000000 = 1)).card = 32")[0]).toContain("rw [show (1000000 : ℕ) = 2 ^ 6 * 5 ^ 6 from by norm_num]");
    expect(powerRootsScripts("(Finset.filter (fun n : ℕ => n ^ 10 ≡ 1 [MOD 11 ^ 2]) (Finset.range (11 ^ 2))).card = 10")[0].endsWith("exact c0")).toBe(true);
  });

  it("is kept away from the kernel's brute force", () => {
    expect(tooManyToCount(SESSION)).toBe(true);
  });
});

describe("the script goes before the automation where the automation is slow", () => {
  it("a product of primes from 10 000 on: the order stage first, no cascade", async () => {
    const { planStages, scriptCountsFaster } = await import("@/lib/lean/prover-stages");
    const type = ": (Finset.filter (fun x : ℕ => x ^ (3 ^ 2 * 5) ≡ 1 [MOD 31 * 61 * 151]) (Finset.range (31 * 61 * 151))).card = 3375";
    expect(scriptCountsFaster(type)).toBe(true);
    const ids = planStages({ sessionId: "t", theoremName: "t", theoremType: type, useMathlib: true }).map((x) => x.stage.id);
    expect(ids[0]).toBe("order");
    expect(ids).not.toContain("hammer");
    expect(ids).not.toContain("trivial");
  });

  it("a wrong value or a small modulus: the automation keeps its turn", async () => {
    const { planStages, scriptCountsFaster } = await import("@/lib/lean/prover-stages");
    const wrong = ": (Finset.filter (fun x : ℕ => x ^ (3 ^ 2 * 5) ≡ 1 [MOD 31 * 61 * 151]) (Finset.range (31 * 61 * 151))).card = 3374";
    const small = ": (Finset.filter (fun n : ℕ => n ^ 10 ≡ 1 [MOD 11 ^ 2]) (Finset.range (11 ^ 2))).card = 10";
    expect(scriptCountsFaster(wrong)).toBe(false);
    expect(scriptCountsFaster(small)).toBe(false);
    expect(planStages({ sessionId: "t", theoremName: "t", theoremType: small, useMathlib: true })[0].stage.id).toBe("hammer");
  });
});
