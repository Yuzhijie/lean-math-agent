import { afterEach, describe, expect, it, vi } from "vitest";
import { chainReferences, loadRepairChainsConfig, oproverPrompt, proveByRepairChains, referenceText, refusedWithoutLean, timeoutFeedback } from "@/lib/prover/repair-chains";
import { nativeProverCode, nativeProverPrompt } from "@/lib/llm/prompts";
import { proverRepairChains } from "@/lib/llm/config";
import { localEvalItems, localEvalReport, type LocalEvalRow } from "@/lib/prover/local-eval";
import type { LeanVerifyResult } from "@/lib/lean/sandbox";
import type { RecheckItem } from "@/lib/pipeline/lean-recheck";

const okResult = { ok: true, status: "ok", messages: [], sorries: [], durationMs: 5 } as unknown as LeanVerifyResult;
const failResult = (msg: string) => ({ ok: false, status: "error", messages: [{ severity: "error", message: msg, line: 9, column: 2 }], sorries: [], durationMs: 5 }) as unknown as LeanVerifyResult;
const reply = (tactics: string) => `### Plan\nTry it.\n\n\`\`\`lean4\nimport Mathlib\n\ntheorem t (n : ℕ) : n + 0 = n := by\n${tactics.split("\n").map((l) => "  " + l).join("\n")}\n\`\`\``;
const base = { sessionId: "s", theoremName: "t", theoremType: "(n : ℕ) : n + 0 = n", references: [] as string[] };

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("OProver's prompt", () => {
  const code = nativeProverCode({ theoremName: "t", theoremType: "(n : ℕ) : n + 0 = n" });

  it("is the proof_rag_feedback template, word for word", () => {
    expect(oproverPrompt({ code })).toBe(
      "**Current Task:**\nComplete the following Lean 4 code:\n\n```lean4\n" +
        code +
        "\n```\n\nBefore producing the Lean 4 code to formally prove the given theorem, provide a detailed proof plan outlining the main proof steps and strategies.\n" +
        "The plan should highlight key ideas, intermediate lemmas, and proof structures that will guide the construction of the final formal proof.\n" +
        "Please learn from the previous failed attempt and error messages to avoid similar mistakes. \n\n\n\n" +
        "**Previous Failed Attempt:**\n\n```lean4\nNo previous attempt\n```\n\n**Error Messages:**\n\nNo error messages\n",
    );
  });

  it("puts the references, the last attempt and the errors where the template has them", () => {
    const p = oproverPrompt({ code, references: ["theorem a : 1 = 1 := by\n  rfl", "theorem b : 2 = 2 := by\n  rfl"], previous: "theorem t … := by\n  simp", errors: "error: simp made no progress" });
    expect(p).toContain("similar mistakes. \n\n\n\nReference theorems and proofs:\ntheorem a : 1 = 1 := by\n  rfl\n\ntheorem b : 2 = 2 := by\n  rfl\n\n**Previous Failed Attempt:**");
    expect(p).toContain("```lean4\ntheorem t … := by\n  simp\n```\n\n**Error Messages:**\n\nerror: simp made no progress\n");
  });

  it("asks for the same file as the native prompt, and writes a proof into it", () => {
    expect(nativeProverPrompt({ theoremName: "t", theoremType: "(n : ℕ) : n + 0 = n" })).toContain(code);
    expect(code.endsWith("theorem t (n : ℕ) : n + 0 = n := by\n  sorry")).toBe(true);
    expect(nativeProverCode({ theoremName: "t", theoremType: ": True", proof: "constructor\n\ntrivial" }).endsWith(":= by\n  constructor\n\n  trivial")).toBe(true);
    expect(referenceText({ theorem_name: "x", theorem_type: ": True", tactics: "trivial" })).toBe("theorem x : True := by\n  trivial");
  });

  it("gives each chain another pair of references", () => {
    const c = ["a", "b", "c", "d"];
    expect(chainReferences(c, 0, 2)).toEqual(["a", "b"]);
    expect(chainReferences(c, 1, 2)).toEqual(["b", "c"]);
    expect(chainReferences(c, 3, 2)).toEqual(["d", "a"]);
    expect(chainReferences(["a"], 5, 2)).toEqual(["a"]);
    expect(chainReferences(c, 0, 0)).toEqual([]);
  });
});

describe("repair chains", () => {
  it("repairs inside a chain with the last attempt and Lean's errors", async () => {
    const prompts: string[] = [];
    const ask = vi.fn(async (p: string, _o?: unknown) => {
      prompts.push(p);
      return prompts.length === 1 ? reply("simp_all_wrong") : reply("simp");
    });
    const verify = vi.fn(async (_s: string, source: string) => (source.includes("simp_all_wrong") ? failResult("unknown tactic") : okResult));
    const r = await proveByRepairChains({ ...base, ask, verify: verify as never, config: { chains: 2, rounds: 3 } });
    expect(r.ok).toBe(true);
    expect(r.stopped).toBe("proof");
    expect(r.steps.map((s) => [s.chain, s.round, s.ok])).toEqual([[0, 0, false], [0, 1, true]]);
    expect(prompts[0]).toContain("No previous attempt");
    expect(prompts[1]).toContain("theorem t (n : ℕ) : n + 0 = n := by\n  simp_all_wrong\n```");
    expect(prompts[1]).toContain("unknown tactic");
    expect(ask.mock.calls[0][1]).toMatchObject({ temperature: 1, topP: 0.999 });
  });

  it("starts a fresh chain when the rounds are used up, and stops after the last chain", async () => {
    const prompts: string[] = [];
    const ask = async (p: string) => {
      prompts.push(p);
      return reply(`wrong${prompts.length}`);
    };
    const r = await proveByRepairChains({ ...base, ask, verify: (async () => failResult("nope")) as never, references: ["A", "B", "C"], config: { chains: 2, rounds: 2 } });
    expect(r.ok).toBe(false);
    expect(r.stopped).toBe("chains");
    expect(r.chains).toBe(2);
    expect(r.steps).toHaveLength(4);
    // round 1 of the second chain starts clean, with the next pair of references
    expect(prompts[2]).toContain("No previous attempt");
    expect(prompts[0]).toContain("Reference theorems and proofs:\nA\n\nB");
    expect(prompts[2]).toContain("Reference theorems and proofs:\nB\n\nC");
    expect(r.best).toMatchObject({ errors: 1 });
  });

  it("a reply without a proof ends its chain; two calls that fail in a row end the run", async () => {
    let n = 0;
    const r1 = await proveByRepairChains({ ...base, ask: async () => (++n === 1 ? "I cannot do this." : reply("simp")), verify: (async () => okResult) as never, config: { chains: 3, rounds: 3 } });
    expect(r1.ok).toBe(true);
    expect(r1.steps.map((s) => [s.chain, s.parsed])).toEqual([[0, false], [1, true]]);
    const r2 = await proveByRepairChains({ ...base, ask: async () => { throw new Error("fetch failed"); }, verify: (async () => okResult) as never, config: { chains: 5, rounds: 3 } });
    expect(r2.stopped).toBe("no_reply");
    expect(r2.steps).toHaveLength(2);
  });

  it("stops when the time is used up or Lean is not there", async () => {
    const r = await proveByRepairChains({ ...base, ask: async () => reply("simp"), verify: (async () => okResult) as never, config: { budgetMs: 1000 } });
    expect(r.stopped).toBe("time");
    expect(r.steps).toHaveLength(0);
    const u = await proveByRepairChains({ ...base, ask: async () => reply("simp"), verify: (async () => ({ ok: false, status: "unavailable", messages: [], sorries: [], durationMs: 0 })) as never });
    expect(u.unavailable).toBe(true);
    expect(u.stopped).toBe("unavailable");
  });

  it("does not send native_decide or a repeated proof to Lean, and says why", async () => {
    const prompts: string[] = [];
    const replies = [reply("native_decide"), reply("omega_wrong"), reply("omega_wrong"), reply("simp")];
    const ask = async (p: string) => {
      prompts.push(p);
      return replies[prompts.length - 1];
    };
    const verify = vi.fn(async (_s: string, source: string) => (source.includes("omega_wrong") ? failResult("Lean REPL command timed out after 120000ms") : okResult));
    const r = await proveByRepairChains({ ...base, ask, verify: verify as never, note: "Note: about 8.3e9 cases.", config: { chains: 2, rounds: 4 } });
    expect(r.ok).toBe(true);
    // Lean saw the timed-out proof once and the right one once
    expect(verify).toHaveBeenCalledTimes(2);
    expect(r.steps.map((s) => [s.chain, s.round, !!s.refused])).toEqual([[0, 0, true], [0, 1, false], [0, 2, true], [1, 0, false]]);
    expect(prompts[0]).toContain("Note: about 8.3e9 cases.");
    expect(prompts[1]).toContain("`native_decide` is not accepted");
    expect(prompts[2]).toContain("Sending the same proof again will time out again");
    // the repeated proof ended its chain: the next prompt is a fresh start
    expect(prompts[3]).toContain("No previous attempt");
  });

  it("names the closest attempt among those Lean judged", async () => {
    const replies = [reply("native_decide"), reply("slow"), reply("linarith")];
    let n = 0;
    const verify = async (_s: string, source: string) => (source.includes("slow") ? failResult("Lean REPL command timed out after 120000ms") : failResult("linarith failed"));
    const r = await proveByRepairChains({ ...base, ask: async () => replies[n++], verify: verify as never, config: { chains: 1, rounds: 3 } });
    expect(r.best?.summary).toContain("linarith failed");
    expect(refusedWithoutLean("intro x\n  simp")).toBeUndefined();
    expect(refusedWithoutLean("exact sorry")).toContain("sorry");
    expect(timeoutFeedback("unknown identifier foo")).toBe("unknown identifier foo");
  });

  it("is switched on by the model's name or LLM_PROVER_LOOP", () => {
    vi.stubEnv("LLM_PROVER_MODEL", "OProver-8B-8bit");
    expect(proverRepairChains()).toBe(true);
    vi.stubEnv("LLM_PROVER_LOOP", "whole");
    expect(proverRepairChains()).toBe(false);
    vi.stubEnv("LLM_PROVER_MODEL", "goedel-prover-v2-8b");
    vi.stubEnv("LLM_PROVER_LOOP", "");
    expect(proverRepairChains()).toBe(false);
    vi.stubEnv("LLM_PROVER_LOOP", "chains");
    expect(proverRepairChains()).toBe(true);
    vi.stubEnv("LEAN_CHAINS", "3");
    expect(loadRepairChainsConfig()).toMatchObject({ chains: 3, rounds: 4, references: 2, temperature: 1, maxTokens: 12000 });
  });
});

describe("the local prover's evaluation", () => {
  const item = (id: string, problem: string, before: RecheckItem["before"]): RecheckItem => ({ sessionId: id, problem, kind: "lean_attempt", theoremName: "t", theoremType: ": True", before, beforeDetail: "", tries: 1, createdAt: 0 });

  it("takes the statements the program did not prove and leaves the held-out test problems out", () => {
    const r = localEvalItems([item("a", "求 x", "no_proof"), item("b", "已证的题", "proved"), item("c", "留出 的题目  文本", "no_proof"), item("d", "没有陈述", "no_statement")], ["留出的题目文本"]);
    expect(r.items.map((i) => i.sessionId)).toEqual(["a"]);
    expect(r.heldOut).toBe(1);
  });

  it("reports how many were proved and how", () => {
    const row = (id: string, ok: boolean, round: number): LocalEvalRow => ({ id, problem: "题目 | 一", statement: "theorem t : True", ok, stopped: ok ? "proof" : "chains", chains: 1, rounds: round, ...(ok ? { provedAt: { chain: 1, round } } : { best: "unknown identifier" }), references: 2, ms: 120_000, steps: Array.from({ length: round }, (_, i) => ({ chain: 0, round: i, ms: 1, parsed: true, ok: ok && i === round - 1, errors: 1, summary: "" })) });
    const md = localEvalReport([row("a", true, 1), row("b", true, 3), row("c", false, 4), { ...row("d", false, 1), stopped: "no_reply" }], { date: "2026-12-18", model: "OProver-8B", chains: 8, rounds: 4, budgetMin: 45, references: 2, heldOut: 3, byProgram: 2 });
    expect(md).toContain("另有 2 条陈述程序现在自己就能证出");
    expect(md).toContain("**证出 2/3**（另有 1 条因模型或 Lean 没有应答而没有结果）");
    expect(md).toContain("1 条在链的第一轮证出，1 条靠按报错修改证出");
    expect(md).toContain("排除了 3 条");
    expect(md).toContain("题目 \\| 一");
  });
});
