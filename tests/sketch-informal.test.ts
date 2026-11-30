import { beforeEach, describe, expect, it, vi } from "vitest";

const { chatMock, sampleMock, openMock, hammerMock, wholeMock, verifyMock, programMock } = vi.hoisted(() => ({
  programMock: vi.fn(),
  chatMock: vi.fn(),
  sampleMock: vi.fn(),
  openMock: vi.fn(),
  hammerMock: vi.fn(),
  wholeMock: vi.fn(),
  verifyMock: vi.fn(),
}));
vi.mock("@/lib/llm/client", async (orig) => ({ ...(await orig<typeof import("@/lib/llm/client")>()), chatText: chatMock, sampleText: sampleMock }));
vi.mock("@/lib/lean/proof-state", () => ({ ProofSession: { open: openMock } }));
vi.mock("@/lib/lean/hammer", () => ({ hammer: hammerMock }));
vi.mock("@/lib/lean/sandbox", async (orig) => ({ ...(await orig<typeof import("@/lib/lean/sandbox")>()), verifyLeanSource: verifyMock }));
vi.mock("@/lib/search/goal-search", () => ({ goalSearch: vi.fn().mockResolvedValue({ ok: false, llmCalls: 0 }) }));
vi.mock("@/lib/prover/whole-proof", async (orig) => ({ ...(await orig<typeof import("@/lib/prover/whole-proof")>()), proveWholeTheorem: wholeMock }));

vi.mock("@/lib/prover/program-holes", () => ({ programHoleProof: programMock }));

import { proveBySketch } from "@/lib/prover/sketch";

const TYPE = "(a b : ℝ) (ha : 0 < a) (hb : 0 < b) : 2 ≤ a / b + b / a";
const SKETCH = `\`\`\`lean\ntheorem t ${TYPE} := by\n  have key : 2 * (a * b) ≤ a ^ 2 + b ^ 2 := by sorry\n  sorry\n\`\`\``;
const BODY = `theorem t ${TYPE} := by\n  have key : 2 * (a * b) ≤ a ^ 2 + b ^ 2 := by sorry\n  sorry`;
const KEY_COL = BODY.split("\n")[1].indexOf("sorry");

beforeEach(() => {
  for (const m of [chatMock, sampleMock, openMock, hammerMock, wholeMock, verifyMock, programMock]) m.mockReset();
  programMock.mockResolvedValue(undefined);
  chatMock.mockResolvedValue("1. 2ab ≤ a² + b² since (a − b)² ≥ 0.\n2. Divide by ab > 0.");
  sampleMock.mockResolvedValue([SKETCH]);
  const session = {
    holes: [
      { state: 1, goal: "a b : ℝ\nha : 0 < a\nhb : 0 < b\n⊢ 2 * (a * b) ≤ a ^ 2 + b ^ 2", line: 2, column: KEY_COL, endLine: 2, endColumn: KEY_COL + 5 },
      { state: 2, goal: "a b : ℝ\nha : 0 < a\nhb : 0 < b\nkey : 2 * (a * b) ≤ a ^ 2 + b ^ 2\n⊢ 2 ≤ a / b + b / a", line: 3, column: 2, endLine: 3, endColumn: 7 },
    ],
    body: BODY,
    verify: vi.fn().mockResolvedValue({ ok: true, log: "", status: "ok" }),
    close: vi.fn(),
  };
  openMock.mockResolvedValue(session);
  // The hammer closes the last step, not the key inequality.
  hammerMock.mockImplementation(async (_s: unknown, state: number) => (state === 2 ? { solved: true, tactic: "rw [div_add_div _ _ hb.ne' ha.ne', le_div_iff₀ (by positivity)]; nlinarith [key]" } : { solved: false }));
  verifyMock.mockResolvedValue({ ok: true, log: "", status: "ok" });
  wholeMock.mockResolvedValue({ ok: true, tactics: "nlinarith [sq_nonneg (a - b)]", samples: 2, candidates: [] });
});

describe("sketch-and-fill: informal proof first, holes to the prover", () => {
  it("writes the informal proof, sketches from it and closes the hole with the prover", async () => {
    const r = await proveBySketch({ sessionId: "s", theoremName: "t", theoremType: TYPE, config: { samples: 1, repairs: 0, holeProver: true, useMathlib: false, holeBudgetMs: 60_000, timeBudgetMs: 300_000 } });
    expect(chatMock).toHaveBeenCalledTimes(1);
    expect(chatMock.mock.calls[0][0]).toMatchObject({ reasoningEffort: "high", role: "planner" });
    expect(sampleMock.mock.calls[0][0].messages[1].content).toContain("follow it step by step");
    expect(sampleMock.mock.calls[0][0].messages[1].content).toContain("2ab ≤ a² + b²");
    // The hole became a lemma with the same names.
    expect(wholeMock).toHaveBeenCalledTimes(1);
    expect(wholeMock.mock.calls[0][0]).toMatchObject({ theoremName: "t_hole1", theoremType: "(a b : ℝ) (ha : 0 < a) (hb : 0 < b) : 2 * (a * b) ≤ a ^ 2 + b ^ 2" });
    expect(r.ok).toBe(true);
    expect(r).toMatchObject({ holes: 2, holesSolved: 2, holesByProver: 1 });
    expect(r.source).toContain("have key : 2 * (a * b) ≤ a ^ 2 + b ^ 2 := by nlinarith [sq_nonneg (a - b)]");
    expect(r.informalProof).toContain("Divide by ab");
  });

  it("uses the caller's hint instead of writing an informal proof, and skips the prover when off", async () => {
    wholeMock.mockClear();
    const r = await proveBySketch({ sessionId: "s", theoremName: "t", theoremType: TYPE, sketchHint: "AM-GM", config: { samples: 1, repairs: 0, holeProver: false, useMathlib: false, goalSearch: { maxNodes: 0 } } });
    expect(chatMock).not.toHaveBeenCalled();
    expect(sampleMock.mock.calls[0][0].messages[1].content).toContain("Informal proof idea (a hint):\nAM-GM");
    expect(wholeMock).not.toHaveBeenCalled();
    expect(r.ok).toBe(false);
  });

  it("does not spend prover samples on a hole whose goal does not elaborate as a lemma", async () => {
    // the lemma check runs on the sketch's own session (it holds the worker)
    const session = (await openMock()) as { verify: ReturnType<typeof vi.fn> };
    openMock.mockClear();
    session.verify.mockResolvedValue({ ok: false, log: "unknown identifier", status: "fail" });
    const r = await proveBySketch({ sessionId: "s", theoremName: "t", theoremType: TYPE, config: { samples: 1, repairs: 0, holeProver: true, useMathlib: false, goalSearch: { maxNodes: 0 } } });
    expect(wholeMock).not.toHaveBeenCalled();
    expect(r.log).toContain("does not elaborate as a lemma");
    expect(verifyMock).not.toHaveBeenCalled(); // never a second lease while the session holds a worker
  });

  it("hands the open hole to the program's provers first, with the session closed, and verifies without it", async () => {
    const session = (await openMock()) as { close: ReturnType<typeof vi.fn>; verify: ReturnType<typeof vi.fn> };
    openMock.mockClear();
    programMock.mockImplementation(async () => {
      // no worker held while a program prover runs
      expect(session.close).toHaveBeenCalled();
      return { tactics: "nlinarith [sq_nonneg (a - b)]", prover: "auto", tried: [] };
    });
    const r = await proveBySketch({ sessionId: "s", theoremName: "t", theoremType: TYPE, config: { samples: 1, repairs: 0, holeProver: true, useMathlib: false, timeBudgetMs: 300_000 } });
    expect(programMock).toHaveBeenCalledTimes(1);
    expect(programMock.mock.calls[0][0]).toMatchObject({ theoremName: "t_hole1", statement: "(a b : ℝ) (ha : 0 < a) (hb : 0 < b) : 2 * (a * b) ≤ a ^ 2 + b ^ 2" });
    expect(wholeMock).not.toHaveBeenCalled();
    expect(openMock).toHaveBeenCalledTimes(1); // not reopened: nothing left for the model
    expect(r).toMatchObject({ ok: true, holesSolved: 2, holesByProgram: 1, holesByProver: 0 });
    expect(r.source).toContain("set_option maxHeartbeats 4000000 in\ntheorem t");
    expect(r.source).toContain(":= by nlinarith [sq_nonneg (a - b)]");
    expect(verifyMock).toHaveBeenCalledTimes(1);
    expect(r.log).toContain("closed by the auto prover");
  });

  it("reopens the sketch for the model when the program's provers leave the hole open", async () => {
    const r = await proveBySketch({ sessionId: "s", theoremName: "t", theoremType: TYPE, config: { samples: 1, repairs: 0, holeProver: true, useMathlib: false, timeBudgetMs: 300_000 } });
    expect(programMock).toHaveBeenCalledTimes(1);
    expect(openMock).toHaveBeenCalledTimes(2);
    expect(wholeMock).toHaveBeenCalledTimes(1);
    expect(r).toMatchObject({ ok: true, holesByProgram: 0, holesByProver: 1 });
    expect(r.source).not.toContain("maxHeartbeats");
    expect(verifyMock).not.toHaveBeenCalled(); // the reopened session verifies
  });

  it("leaves the program's provers out when switched off", async () => {
    await proveBySketch({ sessionId: "s", theoremName: "t", theoremType: TYPE, config: { samples: 1, repairs: 0, holeProver: true, programHoles: false, useMathlib: false, timeBudgetMs: 300_000 } });
    expect(programMock).not.toHaveBeenCalled();
    expect(openMock).toHaveBeenCalledTimes(1);
  });
});

describe("the proof in pieces for the program only: rounds that cut finer", () => {
  const cfg = { samples: 1, repairs: 0, holeProver: false, holeSearch: false, useMathlib: false, holeBudgetMs: 60_000, timeBudgetMs: 300_000 };

  it("a step the program leaves open ends the skeleton without a model call, and the result names the step", async () => {
    const r = await proveBySketch({ sessionId: "s", theoremName: "t", theoremType: TYPE, sketchHint: "AM-GM", config: { ...cfg, refine: 0 } });
    expect(wholeMock).not.toHaveBeenCalled();
    expect(sampleMock).toHaveBeenCalledTimes(1);
    expect(openMock).toHaveBeenCalledTimes(1); // not reopened: nothing else may be asked for the step
    expect(r.ok).toBe(false);
    expect(r.best).toMatchObject({ steps: 2, open: ["⊢ 2 * (a * b) ≤ a ^ 2 + b ^ 2"] });
    expect(r.log).toContain("1 of 2 step(s) left unproved");
  });

  it("asks for a finer skeleton, naming what was proved and what was not; a step tried before is not tried again", async () => {
    // the second skeleton is written differently but leaves the same step open
    sampleMock.mockResolvedValueOnce([SKETCH]).mockResolvedValueOnce([SKETCH.replace("  sorry\n```", "  sorry -- as before\n```")]).mockResolvedValue([SKETCH]);
    const r = await proveBySketch({ sessionId: "s", theoremName: "t", theoremType: TYPE, sketchHint: "AM-GM", config: { ...cfg, refine: 2 } });
    expect(sampleMock).toHaveBeenCalledTimes(3); // the first skeleton and two finer rounds
    const second = sampleMock.mock.calls[1][0].messages[1].content as string;
    expect(second).toContain("⊢ 2 * (a * b) ≤ a ^ 2 + b ^ 2");
    expect(second).toMatch(/smaller/);
    expect(programMock).toHaveBeenCalledTimes(1); // the same lemma came back: its result is remembered
    expect(wholeMock).not.toHaveBeenCalled();
    expect(r.ok).toBe(false);
    expect(r.sketches).toBe(2); // the third reply repeated a skeleton: not tried again
    expect(openMock).toHaveBeenCalledTimes(2);
  });

  it("a finer round whose steps the program proves completes the proof", async () => {
    let calls = 0;
    programMock.mockImplementation(async () => (++calls === 1 ? undefined : { tactics: "nlinarith [sq_nonneg (a - b)]", prover: "auto", tried: [] }));
    // the finer skeleton states the step differently, so it is a new lemma for the program
    const finer = SKETCH.replace("2 * (a * b) ≤ a ^ 2 + b ^ 2", "0 ≤ a ^ 2 + b ^ 2 - 2 * (a * b)");
    sampleMock.mockResolvedValueOnce([SKETCH]).mockResolvedValueOnce([finer]);
    const s2 = { ...(await openMock()) } as { holes: { goal: string; column: number; endColumn: number }[]; body: string };
    s2.holes = s2.holes.map((h, i) => (i === 0 ? { ...h, goal: h.goal.replace("⊢ 2 * (a * b) ≤ a ^ 2 + b ^ 2", "⊢ 0 ≤ a ^ 2 + b ^ 2 - 2 * (a * b)") } : h));
    s2.body = BODY.replace("2 * (a * b) ≤ a ^ 2 + b ^ 2", "0 ≤ a ^ 2 + b ^ 2 - 2 * (a * b)");
    const col = s2.body.split("\n")[1].indexOf("sorry");
    s2.holes = s2.holes.map((h, i) => (i === 0 ? { ...h, column: col, endColumn: col + 5 } : h));
    openMock.mockClear();
    openMock.mockResolvedValueOnce(await openMock.getMockImplementation()?.()).mockResolvedValueOnce(s2);
    const r = await proveBySketch({ sessionId: "s", theoremName: "t", theoremType: TYPE, sketchHint: "AM-GM", config: { ...cfg, refine: 2 } });
    expect(programMock).toHaveBeenCalledTimes(2);
    expect(r.log).toContain("refining: 1 of 2 step(s)");
    expect(r).toMatchObject({ ok: true, holesByProgram: 1, holesByProver: 0 });
    expect(wholeMock).not.toHaveBeenCalled();
  });
});

describe("who writes the skeletons", () => {
  const cfg = { samples: 1, repairs: 0, refine: 0, holeProver: false, holeSearch: false, useMathlib: false, holeBudgetMs: 60_000, timeBudgetMs: 300_000 };
  it("the prover role when it is a hosted chat model — unless the caller says the general model", async () => {
    const before = process.env.LLM_PROVER_MODEL;
    process.env.LLM_PROVER_MODEL = "deepseek/deepseek-v4-pro";
    try {
      await proveBySketch({ sessionId: "s", theoremName: "t", theoremType: TYPE, sketchHint: "AM-GM", config: cfg });
      expect(sampleMock.mock.calls[0][0].role).toBe("prover");
      sampleMock.mockClear();
      await proveBySketch({ sessionId: "s", theoremName: "t", theoremType: TYPE, sketchHint: "AM-GM", config: { ...cfg, skeletonRole: "general" } });
      expect(sampleMock.mock.calls[0][0].role).toBe("general");
    } finally {
      if (before === undefined) delete process.env.LLM_PROVER_MODEL;
      else process.env.LLM_PROVER_MODEL = before;
    }
  });
});
