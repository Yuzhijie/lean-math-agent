import { describe, it, expect, vi, beforeEach } from "vitest";
import type { LeanVerifyResult } from "@/lib/lean/sandbox";

const { sampleMock, verifyMock, suggestMock } = vi.hoisted(() => ({
  sampleMock: vi.fn(),
  verifyMock: vi.fn(),
  suggestMock: vi.fn(),
}));

vi.mock("@/lib/llm/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/llm/client")>();
  return { ...actual, sampleText: sampleMock };
});
vi.mock("@/lib/lean/sandbox", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/lean/sandbox")>();
  return { ...actual, verifyLeanSource: verifyMock };
});
vi.mock("@/lib/lean/suggest", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/lean/suggest")>();
  return { ...actual, librarySearchSuggestions: suggestMock };
});

import { extractTactics, proveWholeTheorem, loadWholeProofConfig } from "@/lib/prover/whole-proof";
import { proofLayout } from "@/lib/lean/feedback";

const NAME = "amgm";
const TYPE = "(x y : ℝ) : x * y ≤ (x ^ 2 + y ^ 2) / 2";
const SIG = "∀ (x y : ℝ), x * y ≤ (x ^ 2 + y ^ 2) / 2";

function result(partial: Partial<LeanVerifyResult>): LeanVerifyResult {
  return { ok: false, log: "", status: "fail", backend: "repl", messages: [], sorries: [], goals: [], infos: [], durationMs: 1, ...partial };
}
const OK = result({ ok: true, status: "ok", log: "ok", axioms: { axioms: ["propext"], disallowed: [], usesSorry: false, usesNative: false }, signature: SIG, signatureMatch: true });

/** Tactic block of an assembled source (what the verifier was given). */
function tacticsOf(source: string): string {
  const layout = proofLayout(source)!;
  return layout.bodyLines.map((l) => l.replace(/^ {2}/, "")).join("\n").trim();
}

beforeEach(() => {
  sampleMock.mockReset();
  verifyMock.mockReset();
  suggestMock.mockReset();
  suggestMock.mockResolvedValue({ suggestions: [], unavailable: false, durationMs: 0 });
  delete process.env.WHOLE_PROOF_SAMPLES;
  delete process.env.WHOLE_PROOF_ROUNDS;
});

describe("extractTactics", () => {
  it("takes the tactic block from a fenced complete theorem", () => {
    const text = "Here is the proof:\n```lean\ntheorem amgm (x y : ℝ) : x * y ≤ (x ^ 2 + y ^ 2) / 2 := by\n  nlinarith [sq_nonneg (x - y)]\n```\nDone.";
    expect(extractTactics(text)).toBe("nlinarith [sq_nonneg (x - y)]");
  });

  it("drops imports/options, turns `open` into an `open … in` tactic and keeps nested indentation", () => {
    const text = "```lean4\nimport Mathlib\nset_option maxHeartbeats 400000\nopen Real Nat\n\ntheorem t (n : ℕ) : n = n := by\n  induction n with\n  | zero => rfl\n  | succ k ih =>\n    simp\n```";
    expect(extractTactics(text)).toBe("open Real Nat in\ninduction n with\n| zero => rfl\n| succ k ih =>\n  simp");
  });

  it("wraps term-mode proofs in exact, accepts raw tactics and a lone `by`", () => {
    expect(extractTactics("theorem t (n : ℕ) : n + 0 = n := Nat.add_zero n")).toBe("exact Nat.add_zero n");
    expect(extractTactics("  simp\n  ring")).toBe("simp\nring");
    expect(extractTactics("by\n  omega")).toBe("omega");
    expect(extractTactics("theorem t : True := by trivial")).toBe("trivial");
  });

  it("picks the block that holds the proof when several fences are present", () => {
    const text = "Goal:\n```\nn : ℕ\n⊢ n + 0 = n\n```\nProof:\n```lean\ntheorem t (n : ℕ) : n + 0 = n := by\n  simp\n```\nExplanation:\n```\nsimp closes it\n```";
    expect(extractTactics(text)).toBe("simp");
    // An unterminated first fence must not swallow the real block.
    const nested = "```lean\ntheorem in Lean 4 with Mathlib.\n\n```lean\ntheorem t (n : ℕ) : n + 0 = n := by\n  omega\n```";
    expect(extractTactics(nested)).toBe("omega");
  });

  it("cuts trailing declarations and rejects forbidden commands or empty output", () => {
    expect(extractTactics("```lean\ntheorem t : True := by\n  trivial\n\ntheorem helper : True := by\n  trivial\n```")).toBe("trivial");
    expect(extractTactics("```lean\ntheorem t : True := by\n  trivial\n#eval IO.println \"x\"\n```")).toBe("trivial");
    expect(extractTactics("```lean\ntheorem t : True := by\n  native_decide\n```")).toBe("native_decide"); // caught by the axiom check, not the sanitizer
    expect(extractTactics("```lean\ntheorem t : True := by\n  run_tac pwn\n```")).toBeUndefined();
    expect(extractTactics("I cannot prove this.")).toBe("I cannot prove this."); // verification will reject it
    expect(extractTactics("```lean\n```")).toBeUndefined();
  });
});

describe("loadWholeProofConfig", () => {
  it("reads env defaults and lets overrides win", () => {
    process.env.WHOLE_PROOF_SAMPLES = "6";
    process.env.WHOLE_PROOF_ROUNDS = "1";
    expect(loadWholeProofConfig()).toMatchObject({ samples: 6, rounds: 1, temperature: 0.8, suggest: true });
    expect(loadWholeProofConfig({ samples: 2, rounds: 0, suggest: false })).toMatchObject({ samples: 2, rounds: 0, suggest: false });
  });
});

describe("proveWholeTheorem", () => {
  it("succeeds in round 0 when one of the sampled proofs verifies (statement lock applied)", async () => {
    sampleMock.mockResolvedValueOnce([
      "```lean\ntheorem amgm (x y : ℝ) : x * y ≤ (x ^ 2 + y ^ 2) / 2 := by\n  linarith\n```",
      "```lean\ntheorem amgm (x y : ℝ) : x * y ≤ (x ^ 2 + y ^ 2) / 2 := by\n  nlinarith [sq_nonneg (x - y)]\n```",
    ]);
    verifyMock.mockImplementation(async (_id: string, source: string) =>
      /nlinarith/.test(source)
        ? OK
        : result({ messages: [{ severity: "error", line: 7, column: 2, message: "linarith failed" }] }),
    );

    const r = await proveWholeTheorem({
      sessionId: "s",
      theoremName: NAME,
      theoremType: TYPE,
      expectedSignature: SIG,
      initialGoal: "x y : ℝ\n⊢ x * y ≤ (x ^ 2 + y ^ 2) / 2",
      config: { samples: 2, rounds: 2 },
    });

    expect(r.ok).toBe(true);
    expect(r.tactics).toBe("nlinarith [sq_nonneg (x - y)]");
    expect(r.rounds).toBe(1);
    expect(r.samples).toBe(2);
    expect(r.candidates.map((c) => c.ok)).toEqual([false, true]);
    expect(r.source).toContain(`theorem ${NAME} ${TYPE} := by`);
    // Every verification is the strict one with the statement lock.
    for (const call of verifyMock.mock.calls) {
      expect(call[2]).toMatchObject({ theoremName: NAME, expectedSignature: SIG });
      expect(call[2].allowSorry).toBeFalsy();
    }
    // The prover role, temperature sampling, and the goal state in the prompt.
    expect(sampleMock).toHaveBeenCalledTimes(1);
    const args = sampleMock.mock.calls[0][0];
    expect(args.role).toBe("prover");
    expect(args.n).toBe(2);
    expect(args.messages[1].content).toContain("⊢ x * y ≤ (x ^ 2 + y ^ 2) / 2");
    expect(args.messages[1].content).toContain(`theorem ${NAME} ${TYPE} := by\n  sorry`);
  });

  it("repairs with Lean feedback and library-search suggestions, then succeeds", async () => {
    sampleMock
      .mockResolvedValueOnce(["```lean\ntheorem amgm (x y : ℝ) : x * y ≤ (x ^ 2 + y ^ 2) / 2 := by\n  have h := sq_nonneg (x - y)\n  rw [foo] at h\n  linarith\n```"])
      .mockResolvedValueOnce(["```lean\ntheorem amgm (x y : ℝ) : x * y ≤ (x ^ 2 + y ^ 2) / 2 := by\n  have h := sq_nonneg (x - y)\n  nlinarith [h]\n```"]);
    verifyMock.mockImplementation(async (_id: string, source: string) => {
      const t = tacticsOf(source);
      if (/nlinarith/.test(t)) return OK;
      // error on the second tactic line: header(1) + 3 imports + blank + theorem(6) → body starts at 7
      return result({ messages: [{ severity: "error", line: 8, column: 6, message: "unknown identifier 'foo'" }] });
    });
    suggestMock.mockResolvedValueOnce({
      suggestions: [{ probe: "exact?", tactic: "nlinarith [h]", closesGoal: true }],
      goal: "h : 0 ≤ (x - y) ^ 2\n⊢ x * y ≤ (x ^ 2 + y ^ 2) / 2",
      unavailable: false,
      durationMs: 3,
    });

    const progress: string[] = [];
    const r = await proveWholeTheorem({
      sessionId: "s",
      theoremName: NAME,
      theoremType: TYPE,
      config: { samples: 1, rounds: 2 },
      onProgress: (p) => progress.push(`${p.round}:${p.status}`),
    });

    expect(r.ok).toBe(true);
    expect(r.rounds).toBe(2);
    expect(r.samples).toBe(2);
    expect(r.suggestions).toEqual(["nlinarith [h]"]);
    expect(progress).toEqual(["0:sampling", "0:verifying", "0:fail", "0:searching", "1:sampling", "1:verifying", "1:ok"]);
    // The repair pair (expert iteration data): the failed proof that was fed back and Lean's feedback on it.
    expect(r.repairedFrom?.tactics).toContain("rw [foo] at h");
    expect(r.repairedFrom?.feedback).toContain("unknown identifier 'foo'");

    // The suggestion probe ran after the compiling prefix (before the failing line).
    expect(suggestMock).toHaveBeenCalledTimes(1);
    expect(suggestMock.mock.calls[0][0]).toMatchObject({ theoremName: NAME, prefixTactics: ["have h := sq_nonneg (x - y)"] });

    // The repair prompt: previous attempt, positioned error, suggestion; conversation stays short.
    const repair = sampleMock.mock.calls[1][0].messages;
    expect(repair).toHaveLength(3);
    expect(repair[2].content).toContain("Repair round 1");
    expect(repair[2].content).toContain("rw [foo] at h");
    expect(repair[2].content).toContain("proof line 2: `rw [foo] at h`");
    expect(repair[2].content).toContain("unknown identifier 'foo'");
    expect(repair[2].content).toContain("(exact?, closes the goal) nlinarith [h]");
  });

  it("gives up after the configured rounds with the failure history", async () => {
    sampleMock.mockResolvedValue(["```lean\ntheorem amgm (x y : ℝ) : x * y ≤ (x ^ 2 + y ^ 2) / 2 := by\n  simp\n```"]);
    verifyMock.mockResolvedValue(result({ messages: [{ severity: "error", line: 7, column: 2, message: "simp made no progress" }] }));
    const r = await proveWholeTheorem({ sessionId: "s", theoremName: NAME, theoremType: TYPE, config: { samples: 1, rounds: 1, suggest: false } });
    expect(r.ok).toBe(false);
    expect(r.unavailable).toBe(false);
    // Identical tactics are not re-verified; the second round produced nothing new.
    expect(verifyMock).toHaveBeenCalledTimes(1);
    expect(r.candidates).toHaveLength(1);
    expect(r.log).toContain("simp made no progress");
    expect(suggestMock).not.toHaveBeenCalled();
  });

  it("early stop: gives up after round 0 when no sample got past its first tactic", async () => {
    sampleMock.mockResolvedValue(["```lean\ntheorem amgm (x y : ℝ) : x * y ≤ (x ^ 2 + y ^ 2) / 2 := by\n  simp\n```"]);
    verifyMock.mockResolvedValue(result({ messages: [{ severity: "error", line: 7, column: 2, message: "simp made no progress" }] }));
    const r = await proveWholeTheorem({ sessionId: "s", theoremName: NAME, theoremType: TYPE, config: { samples: 1, rounds: 2, suggest: false, earlyStop: true } });
    expect(r.gaveUpEarly).toBe(true);
    expect(r.candidates[0].progress).toBe(0);
    expect(sampleMock).toHaveBeenCalledTimes(1);
    expect(r.log).toContain("giving up early");
  });

  it("early stop: keeps repairing when a sample got somewhere", async () => {
    sampleMock
      .mockResolvedValueOnce(["```lean\ntheorem amgm (x y : ℝ) : x * y ≤ (x ^ 2 + y ^ 2) / 2 := by\n  have h := sq_nonneg (x - y)\n  linarith\n```"])
      .mockResolvedValueOnce(["```lean\ntheorem amgm (x y : ℝ) : x * y ≤ (x ^ 2 + y ^ 2) / 2 := by\n  nlinarith [sq_nonneg (x - y)]\n```"]);
    verifyMock.mockImplementation(async (_id: string, source: string) =>
      source.includes("nlinarith") ? OK : result({ messages: [{ severity: "error", line: 8, column: 2, message: "linarith failed" }] }),
    );
    const r = await proveWholeTheorem({ sessionId: "s", theoremName: NAME, theoremType: TYPE, config: { samples: 1, rounds: 1, suggest: false, earlyStop: true } });
    expect(r.candidates[0].progress).toBe(1);
    expect(r.gaveUpEarly).toBeUndefined();
    expect(r.ok).toBe(true);
  });

  it("reports Lean unavailable and skips repairs", async () => {
    sampleMock.mockResolvedValue(["```lean\ntheorem amgm (x y : ℝ) : x * y ≤ (x ^ 2 + y ^ 2) / 2 := by\n  nlinarith\n```"]);
    verifyMock.mockResolvedValue(result({ status: "unavailable", log: "no lake" }));
    const r = await proveWholeTheorem({ sessionId: "s", theoremName: NAME, theoremType: TYPE, config: { samples: 1, rounds: 3 } });
    expect(r.ok).toBe(false);
    expect(r.unavailable).toBe(true);
    expect(sampleMock).toHaveBeenCalledTimes(1);
  });

  it("re-verifies sorry-rejected candidates with allowSorry to expose open goals for the repair prompt", async () => {
    sampleMock
      .mockResolvedValueOnce(["```lean\ntheorem amgm (x y : ℝ) : x * y ≤ (x ^ 2 + y ^ 2) / 2 := by\n  have h := sq_nonneg (x - y)\n  sorry\n```"])
      .mockResolvedValueOnce(["```lean\ntheorem amgm (x y : ℝ) : x * y ≤ (x ^ 2 + y ^ 2) / 2 := by\n  nlinarith [sq_nonneg (x - y)]\n```"]);
    verifyMock.mockImplementation(async (_id: string, source: string, opts?: { allowSorry?: boolean }) => {
      if (/nlinarith/.test(source)) return OK;
      if (opts?.allowSorry) {
        return result({ ok: true, status: "ok", sorries: [{ line: 8, column: 2, goal: "h : 0 ≤ (x - y) ^ 2\n⊢ x * y ≤ (x ^ 2 + y ^ 2) / 2" }], goals: ["…"] });
      }
      return result({ rejected: "source contains `sorry`; final verify requires a complete proof", log: "sorry" });
    });
    const r = await proveWholeTheorem({ sessionId: "s", theoremName: NAME, theoremType: TYPE, config: { samples: 1, rounds: 1, suggest: false } });
    expect(r.ok).toBe(true);
    const repair = sampleMock.mock.calls[1][0].messages[2].content as string;
    expect(repair).toContain("Goals still open at `sorry`");
    expect(repair).toContain("⊢ x * y ≤ (x ^ 2 + y ^ 2) / 2");
  });

  it("stops when the time budget is spent and surfaces LLM failures as a non-result", async () => {
    sampleMock.mockRejectedValue(new Error("LLM HTTP 500: down"));
    const r = await proveWholeTheorem({ sessionId: "s", theoremName: NAME, theoremType: TYPE, config: { samples: 1, rounds: 1 } });
    expect(r.ok).toBe(false);
    expect(r.log).toContain("sampling failed");
    expect(verifyMock).not.toHaveBeenCalled();
  });
});

describe("time limits with a slow local prover", () => {
  it("a native prover's stage is capped (WHOLE_PROOF_NATIVE_MAX_MS, default 5 min)", async () => {
    process.env.LLM_PROVER_MODEL = "goedel-prover-v2-8b";
    process.env.LLM_PROVER_TIMEOUT_MS = "900000";
    try {
      sampleMock.mockResolvedValue([]);
      const details: string[] = [];
      await proveWholeTheorem({ sessionId: "s", theoremName: NAME, theoremType: TYPE, onProgress: (p) => p.detail && details.push(p.detail), config: { samples: 1, rounds: 0, timeBudgetMs: 180_000 } });
      expect(sampleMock.mock.calls[0][0].timeoutMs).toBeLessThanOrEqual(300_000);
      expect(sampleMock.mock.calls[0][0].timeoutMs).toBeGreaterThan(290_000);
      expect(details.join(" ")).toMatch(/goedel-prover-v2-8b.*5/);
    } finally {
      delete process.env.LLM_PROVER_MODEL;
      delete process.env.LLM_PROVER_TIMEOUT_MS;
    }
  });

  it("a native prover's first call gets LLM_PROVER_TIMEOUT_MS without the cap, but a sketch hole keeps to its budget", async () => {
    process.env.LLM_PROVER_MODEL = "goedel-prover-v2-8b";
    process.env.LLM_PROVER_TIMEOUT_MS = "900000";
    process.env.WHOLE_PROOF_NATIVE_MAX_MS = "0";
    try {
      sampleMock.mockResolvedValue([]);
      const details: string[] = [];
      await proveWholeTheorem({ sessionId: "s", theoremName: NAME, theoremType: TYPE, onProgress: (p) => p.detail && details.push(p.detail), config: { samples: 1, rounds: 0, timeBudgetMs: 180_000 } });
      expect(sampleMock.mock.calls[0][0].timeoutMs).toBe(900_000);
      expect(details.join(" ")).toMatch(/goedel-prover-v2-8b.*15/);
      sampleMock.mockClear();
      await proveWholeTheorem({ sessionId: "s", theoremName: NAME, theoremType: TYPE, config: { samples: 1, rounds: 0, timeBudgetMs: 60_000, strictBudget: true } });
      expect(sampleMock.mock.calls[0][0].timeoutMs).toBeLessThanOrEqual(60_000);
    } finally {
      delete process.env.LLM_PROVER_MODEL;
      delete process.env.LLM_PROVER_TIMEOUT_MS;
      delete process.env.WHOLE_PROOF_NATIVE_MAX_MS;
    }
  });
});

describe("a hosted reasoning model as the prover (asked the chat way)", () => {
  it("its first call waits LLM_PROVER_TIMEOUT_MS and may write LLM_PROVER_MAX_TOKENS, when the owner set them", async () => {
    process.env.LLM_PROVER_MODEL = "deepseek/deepseek-v4-pro";
    process.env.LLM_PROVER_TIMEOUT_MS = "900000";
    process.env.LLM_PROVER_MAX_TOKENS = "32000";
    try {
      sampleMock.mockResolvedValue([]);
      await proveWholeTheorem({ sessionId: "s", theoremName: NAME, theoremType: TYPE, config: { samples: 2, rounds: 0, timeBudgetMs: 90_000 } });
      const call = sampleMock.mock.calls[0][0];
      expect(call.timeoutMs).toBe(900_000);
      expect(call.maxTokens).toBe(32_000);
      expect(call.n).toBe(2); // a hosted model is still asked for its samples at once
    } finally {
      delete process.env.LLM_PROVER_MODEL;
      delete process.env.LLM_PROVER_TIMEOUT_MS;
      delete process.env.LLM_PROVER_MAX_TOKENS;
    }
  });

  it("nothing set → the general limits, as before", async () => {
    process.env.LLM_PROVER_MODEL = "deepseek/deepseek-v4-pro";
    try {
      sampleMock.mockResolvedValue([]);
      await proveWholeTheorem({ sessionId: "s", theoremName: NAME, theoremType: TYPE, config: { samples: 1, rounds: 0 } });
      expect(sampleMock.mock.calls[0][0].timeoutMs).toBeUndefined();
    } finally {
      delete process.env.LLM_PROVER_MODEL;
    }
  });
});

describe("a candidate that was finished early", () => {
  it("drops the extra tactics and verifies again instead of failing", async () => {
    sampleMock.mockResolvedValue(["```lean\ntheorem amgm (x y : ℝ) : x * y ≤ (x ^ 2 + y ^ 2) / 2 := by\n  nlinarith [sq_nonneg (x - y)]\n  linarith\n```"]);
    verifyMock.mockResolvedValue(OK);
    verifyMock.mockImplementationOnce(async (_id: string, source: string) => {
      const line = source.split("\n").findIndex((l) => l.trim() === "linarith") + 1;
      return result({ messages: [{ severity: "error", line, column: 2, message: "No goals to be solved" }] });
    });
    const r = await proveWholeTheorem({ sessionId: "s", theoremName: NAME, theoremType: TYPE, expectedSignature: SIG, config: { samples: 1, rounds: 0 } });
    expect(r.ok).toBe(true);
    expect(r.tactics).toBe("nlinarith [sq_nonneg (x - y)]");
  });
});

describe("a candidate that was finished early and is still not a proof", () => {
  const PROOF = "```lean\ntheorem amgm (x y : ℝ) : x * y ≤ (x ^ 2 + y ^ 2) / 2 := by\n  have h : 0 ≤ (x - y) ^ 2 := by\n    positivity\n    simp\n  have k : 0 ≤ x := by\n    exact le_rfl\n    rfl\n  linarith [h]\n```";
  const lineOf = (source: string, text: string) => source.split("\n").findIndex((l) => l.trim() === text) + 1;
  const noGoals = (line: number) => ({ severity: "error" as const, line, column: 4, message: "No goals to be solved" });

  it("is kept without its dead tactics: the closest proof says what is really missing, and the repair round starts from it", async () => {
    sampleMock.mockResolvedValue([PROOF]);
    verifyMock.mockImplementation(async (_id: string, source: string) => {
      // Lean stops a block at its first error: the second "no goals" shows only once the first is gone
      if (lineOf(source, "simp")) return result({ messages: [noGoals(lineOf(source, "simp"))] });
      if (lineOf(source, "rfl")) return result({ messages: [noGoals(lineOf(source, "rfl"))] });
      return result({ messages: [{ severity: "error", line: lineOf(source, "linarith [h]"), column: 2, message: "linarith failed to find a contradiction" }] });
    });
    const r = await proveWholeTheorem({ sessionId: "s", theoremName: NAME, theoremType: TYPE, config: { samples: 1, rounds: 0, suggest: false } });
    expect(r.ok).toBe(false);
    expect(verifyMock).toHaveBeenCalledTimes(3);
    expect(r.candidates).toHaveLength(1);
    expect(r.candidates[0].tactics).toBe("have h : 0 ≤ (x - y) ^ 2 := by\n  positivity\nhave k : 0 ≤ x := by\n  exact le_rfl\nlinarith [h]");
    expect(r.candidates[0].summary).toMatch(/linarith failed/);
    expect(r.candidates[0].summary).not.toMatch(/No goals/i);
    expect(r.log).toContain("tactics after its goals were closed were dropped; what is left still fails");
  });

  it("is verified when dropping them twice is all it needed", async () => {
    sampleMock.mockResolvedValue([PROOF]);
    verifyMock.mockImplementation(async (_id: string, source: string) => {
      if (lineOf(source, "simp")) return result({ messages: [noGoals(lineOf(source, "simp"))] });
      if (lineOf(source, "rfl")) return result({ messages: [noGoals(lineOf(source, "rfl"))] });
      return OK;
    });
    const r = await proveWholeTheorem({ sessionId: "s", theoremName: NAME, theoremType: TYPE, expectedSignature: SIG, config: { samples: 1, rounds: 0 } });
    expect(r.ok).toBe(true);
    expect(r.tactics).toBe("have h : 0 ≤ (x - y) ^ 2 := by\n  positivity\nhave k : 0 ≤ x := by\n  exact le_rfl\nlinarith [h]");
    expect(r.log).toContain("were dropped; verified");
  });

  it("stays as it was when Lean could not judge the shorter proof", async () => {
    sampleMock.mockResolvedValue([PROOF]);
    verifyMock.mockImplementationOnce(async (_id: string, source: string) => result({ messages: [noGoals(lineOf(source, "simp"))] }));
    verifyMock.mockResolvedValue(result({ status: "unavailable", messages: [] }));
    const r = await proveWholeTheorem({ sessionId: "s", theoremName: NAME, theoremType: TYPE, config: { samples: 1, rounds: 0, suggest: false } });
    expect(r.ok).toBe(false);
    expect(r.candidates[0].tactics).toContain("simp");
  });
});

describe("unknown names repaired without the model", () => {
  it("replaces a name built the old way (not_mem) and verifies once more before any repair round", async () => {
    sampleMock.mockResolvedValueOnce(["```lean\ntheorem amgm (x y : ℝ) : x * y ≤ (x ^ 2 + y ^ 2) / 2 := by\n  have h := my_not_mem_lemma x\n  nlinarith [sq_nonneg (x - y)]\n```"]);
    verifyMock.mockImplementation(async (_id: string, source: string) =>
      /my_not_mem_lemma/.test(source) ? result({ messages: [{ severity: "error", line: 7, column: 12, message: "Unknown identifier `my_not_mem_lemma`" }] }) : OK,
    );
    const r = await proveWholeTheorem({ sessionId: "s", theoremName: NAME, theoremType: TYPE, config: { samples: 1, rounds: 2, suggest: false } });
    expect(r.ok).toBe(true);
    expect(r.tactics).toContain("my_notMem_lemma x");
    expect(sampleMock).toHaveBeenCalledTimes(1);
    expect(verifyMock).toHaveBeenCalledTimes(2);
    expect(r.log).toContain("unknown names replaced without the model (my_not_mem_lemma → my_notMem_lemma), verified");
  });
});

