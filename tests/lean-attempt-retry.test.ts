import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// "再试一次": a statement that passed the checks is proved again before anything is formalized
// anew (once), and a new formalization is told what was wrong with the earlier one.

const m = vi.hoisted(() => ({
  autoformalize: vi.fn(),
  hammerTheorem: vi.fn(),
  verifyLeanSource: vi.fn(),
  checkLeanAvailable: vi.fn(),
  tryTrivialProof: vi.fn(),
  proveWholeTheorem: vi.fn(),
  buildProverContext: vi.fn(),
  rememberVerifiedProof: vi.fn(),
  replayRecalled: vi.fn(),
  rememberRepair: vi.fn(),
  proveBySketch: vi.fn(),
  proveByAgent: vi.fn(),
  knownHardTheorem: vi.fn(),
}));

vi.mock("@/lib/llm/autoformalize", () => ({ autoformalize: m.autoformalize }));
vi.mock("@/lib/lean/hammer", () => ({ hammerTheorem: m.hammerTheorem }));
vi.mock("@/lib/lean/sandbox", () => ({ verifyLeanSource: m.verifyLeanSource, checkLeanAvailable: m.checkLeanAvailable }));
vi.mock("@/lib/lean/trivial-proof", () => ({ tryTrivialProof: m.tryTrivialProof }));
vi.mock("@/lib/prover/whole-proof", () => ({ proveWholeTheorem: m.proveWholeTheorem, wholeProofEnabled: () => true }));
vi.mock("@/lib/prover/context", () => ({ buildProverContext: m.buildProverContext, rememberVerifiedProof: m.rememberVerifiedProof }));
vi.mock("@/lib/prover/sketch", () => ({ proveBySketch: m.proveBySketch }));
vi.mock("@/lib/prover/agent", async (orig) => ({ ...(await orig<typeof import("@/lib/prover/agent")>()), proveByAgent: m.proveByAgent }));
vi.mock("@/lib/prover/known-theorem", () => ({ knownHardTheorem: m.knownHardTheorem }));
vi.mock("@/lib/prover/replay", () => ({ replayRecalled: m.replayRecalled }));
vi.mock("@/lib/lean/proof-memory", () => ({ rememberRepair: m.rememberRepair }));

const { attemptLeanFormalization, parseFormalStatement, statementWasAccepted, previousAttemptFeedback, statementPool } = await import("@/lib/pipeline/lean-attempt");

const GCD = {
  theorem_name: "gcd_two_powers",
  theorem_type: ": Nat.gcd (2 ^ (2024 : ℕ) + 1) (2 ^ (3036 : ℕ) - 1) = 1",
  formal_statement: "theorem gcd_two_powers : Nat.gcd (2 ^ (2024 : ℕ) + 1) (2 ^ (3036 : ℕ) - 1) = 1 := by sorry",
  formal_signature: "Nat.gcd (2 ^ 2024 + 1) (2 ^ 3036 - 1) = 1",
  validation_results: [],
  accepted: true,
};
const okVerify = { ok: true, backend: "repl", axioms: { axioms: [] }, signatureMatch: true, messages: [], log: "ok" };
const FAILED_BEFORE = {
  attempted: true,
  success: false,
  formal_statement: GCD.formal_statement,
  failure_reason: "陈述通过了检查，但这次没有找到能通过 Lean 检查的证明",
  limitations: ["已尝试：自动化策略组合", "最接近的一个证明卡在：unsolved goals"],
};

beforeEach(() => {
  for (const f of Object.values(m)) f.mockReset();
  // These cases are about the whole-proof loop (a native prover model, or LEAN_AGENT=off); the agent loop has its own below / in prover-agent.test.ts.
  vi.stubEnv("LEAN_AGENT", "off");
  // the offer of a model proof (the Lean tab's button) is off by default since 2026-12-19; these cases are about it
  vi.stubEnv("LEAN_MODEL_BUTTON", "on");
  m.proveBySketch.mockResolvedValue({ ok: false, unavailable: false, sketches: 0, holes: 0, holesSolved: 0, holesByProver: 0, holesByProgram: 0, llmCalls: 0, log: "", durationMs: 1 });
  m.autoformalize.mockResolvedValue(GCD);
  m.checkLeanAvailable.mockResolvedValue({ ok: true });
  m.hammerTheorem.mockResolvedValue(undefined);
  m.tryTrivialProof.mockResolvedValue(null);
  m.verifyLeanSource.mockResolvedValue(okVerify);
  m.buildProverContext.mockResolvedValue({ block: "", premises: [], recalled: [] });
  m.rememberVerifiedProof.mockResolvedValue(true);
  m.replayRecalled.mockResolvedValue(undefined);
  m.rememberRepair.mockResolvedValue(true);
  m.proveWholeTheorem.mockResolvedValue({ ok: false, candidates: [], samples: 0, rounds: 0 });
});

describe("the earlier attempt's statement", () => {
  it("reads it back, and knows whether it passed the checks (also from attempts stored before the flag)", () => {
    expect(parseFormalStatement(GCD.formal_statement)).toEqual({ theorem_name: "gcd_two_powers", theorem_type: GCD.theorem_type });
    expect(parseFormalStatement("theorem t : 1 = 1 := by\n  rfl")).toBeUndefined();
    expect(statementWasAccepted(FAILED_BEFORE)).toBe(true);
    expect(statementWasAccepted({ ...FAILED_BEFORE, failure_reason: "没能写出一条通过检查的 Lean 陈述" })).toBe(false);
    expect(statementWasAccepted({ ...FAILED_BEFORE, failure_reason: "x", statement_accepted: true })).toBe(true);
    expect(statementWasAccepted(undefined)).toBe(false);
  });

  it("is proved again (checked by the program only) instead of formalizing anew, and says so", async () => {
    m.autoformalize.mockResolvedValueOnce({ ...GCD, validation_results: [{ layer: 1, pass: true, detail: "" }, { layer: 6, pass: true, detail: "" }] });
    m.hammerTheorem.mockResolvedValue({ tactic: "decide +kernel", attempts: [], durationMs: 5 });
    const a = await attemptLeanFormalization("p", { answer: "1", previous: FAILED_BEFORE });
    expect(m.autoformalize).toHaveBeenCalledTimes(1);
    expect(m.autoformalize.mock.calls[0][0]).toMatchObject({ reuse: { theorem_name: "gcd_two_powers", theorem_type: GCD.theorem_type } });
    expect(a).toMatchObject({ success: true, statement_accepted: true, reused_statement: true });
    expect(a.limitations?.join("\n")).toContain("沿用上次通过检查的陈述");
  });

  it("is reused once only: the next try formalizes anew and tells the formalizer what was tried", async () => {
    const a = await attemptLeanFormalization("p", { answer: "1", previous: { ...FAILED_BEFORE, reused_statement: true, statement_accepted: true } });
    // the statement stays in the problem's pool: the program's provers get it once more (no model), then the model formalizes anew
    expect(m.autoformalize).toHaveBeenCalledTimes(2);
    expect(m.autoformalize.mock.calls[0][0].reuse).toBeDefined();
    const args = m.autoformalize.mock.calls[1][0];
    expect(args.reuse).toBeUndefined();
    expect(args.feedback).toContain(GCD.formal_statement);
    expect(args.feedback).toContain("neither the program's provers nor the model could prove it");
    expect(args.feedback).toContain("最接近的一个证明卡在");
    expect(a).toMatchObject({ success: false, statement_accepted: true });
    expect(a.reused_statement).toBeUndefined();
  });

  it("is formalized anew with the reason when it no longer passes the program's checks", async () => {
    m.autoformalize.mockResolvedValueOnce({ ...GCD, accepted: false, validation_results: [{ layer: 6, pass: false, detail: "陈述为假：Xx = 0.79；结论的第 1/4 部分在这里不成立" }] });
    await attemptLeanFormalization("p", { answer: "1", previous: FAILED_BEFORE });
    expect(m.autoformalize).toHaveBeenCalledTimes(2);
    expect(m.autoformalize.mock.calls[1][0].feedback).toContain("no longer passes the program's checks: L6: 陈述为假");
  });

  it("tells the formalizer why a rejected statement was rejected", () => {
    const f = previousAttemptFeedback({ attempted: true, success: false, failure_reason: "没能写出一条通过检查的 Lean 陈述", limitations: ["L6: 陈述为假"] }, "theorem t : False := by sorry");
    expect(f).toContain("It was rejected");
    expect(f).toContain("L6: 陈述为假");
  });

  it("a first attempt has no earlier statement: plain formalization, no feedback", async () => {
    await attemptLeanFormalization("p", { answer: "1" });
    expect(m.autoformalize.mock.calls[0][0].feedback).toBeUndefined();
    expect(m.autoformalize.mock.calls[0][0].reuse).toBeUndefined();
  });
});

// Each formalization of a problem is written differently and the program's provers go by how a statement is
// written: every statement that passed the checks is kept, and each attempt tries the provers on all of them.
describe("the problem's other accepted statements", () => {
  const OTHER = "theorem other_shape (n : ℕ) (h : n = 1) : Nat.gcd (2 ^ (2024 : ℕ) + 1) (2 ^ (3036 : ℕ) - 1) = n := by sorry";
  const reusedOf = (st: string) => {
    const p = parseFormalStatement(st)!;
    return { ...GCD, theorem_name: p.theorem_name, theorem_type: p.theorem_type, formal_statement: st, formal_signature: undefined };
  };

  it("collects them newest first, each once, whatever the spacing", () => {
    const pool = statementPool({
      previous: { ...FAILED_BEFORE, statement_accepted: true, earlier_statements: [OTHER, GCD.formal_statement.replace(": Nat", ":  Nat")] },
      pool: [OTHER, "not a statement"],
    });
    expect(pool).toEqual([GCD.formal_statement, OTHER]);
    // a statement that did not pass the checks is not one of them
    expect(statementPool({ previous: { ...FAILED_BEFORE, failure_reason: "没能写出一条通过检查的 Lean 陈述" } })).toEqual([]);
  });

  it("an earlier statement the program can prove is proved before anything is formalized anew", async () => {
    m.autoformalize.mockImplementation(async (args: { reuse?: { theorem_name: string; theorem_type: string } }) => (args.reuse ? reusedOf(`theorem ${args.reuse.theorem_name} ${args.reuse.theorem_type} := by sorry`) : GCD));
    // the provers read only the other shape
    m.hammerTheorem.mockImplementation(async () => undefined);
    m.verifyLeanSource.mockImplementation(async () => okVerify);
    m.hammerTheorem.mockResolvedValueOnce(undefined).mockResolvedValueOnce({ tactic: "omega", attempts: [], durationMs: 5 });
    const a = await attemptLeanFormalization("p", {
      answer: "1",
      previous: { ...FAILED_BEFORE, statement_accepted: true, reused_statement: true, earlier_statements: [OTHER] },
    });
    expect(a).toMatchObject({ success: true, proved_earlier_statement: true, formal_statement: OTHER });
    // no formalization by the model: both calls only checked a stored statement again
    expect(m.autoformalize.mock.calls.every((c) => c[0].reuse)).toBe(true);
    expect(a.limitations?.join("\n")).toContain("此前通过检查的一条陈述");
  });

  it("a failed attempt keeps them, with the statement it replaced", async () => {
    const NEW = { ...GCD, theorem_name: "third_shape", formal_statement: "theorem third_shape : Nat.gcd (2 ^ (2024 : ℕ) + 1) (2 ^ (3036 : ℕ) - 1) = 1 ∧ True := by sorry", theorem_type: ": Nat.gcd (2 ^ (2024 : ℕ) + 1) (2 ^ (3036 : ℕ) - 1) = 1 ∧ True" };
    m.autoformalize.mockImplementation(async (args: { reuse?: { theorem_name: string; theorem_type: string } }) => (args.reuse ? reusedOf(`theorem ${args.reuse.theorem_name} ${args.reuse.theorem_type} := by sorry`) : NEW));
    const a = await attemptLeanFormalization("p", {
      answer: "1",
      previous: { ...FAILED_BEFORE, statement_accepted: true, reused_statement: true, earlier_statements: [OTHER] },
    });
    expect(a.success).toBe(false);
    expect(a.formal_statement).toBe(NEW.formal_statement);
    expect(a.earlier_statements).toEqual([GCD.formal_statement, OTHER]);
    expect(a.limitations?.join("\n")).toContain("此前通过检查的 2 条陈述");
  });

  it("statements from the caller's other sessions count too", async () => {
    m.autoformalize.mockImplementation(async (args: { reuse?: { theorem_name: string; theorem_type: string } }) => (args.reuse ? reusedOf(`theorem ${args.reuse.theorem_name} ${args.reuse.theorem_type} := by sorry`) : GCD));
    m.hammerTheorem.mockResolvedValueOnce({ tactic: "omega", attempts: [], durationMs: 5 });
    const a = await attemptLeanFormalization("p", { answer: "1", pool: [OTHER] });
    expect(a).toMatchObject({ success: true, proved_earlier_statement: true, formal_statement: OTHER });
    expect(m.autoformalize).toHaveBeenCalledTimes(1);
  });
});

describe("the program first, the model only when asked", () => {
  it("offers no model proof by default: the run ends with what the program tried", async () => {
    vi.stubEnv("LEAN_MODEL_BUTTON", "");
    const a = await attemptLeanFormalization("p", { answer: "1", prover: "program" });
    expect(a.success).toBe(false);
    expect(a.statement_accepted).toBe(true);
    expect(a.model_offer).toBeUndefined();
    expect(m.proveWholeTheorem).not.toHaveBeenCalled();
    expect(a.failure_reason).toBe("陈述通过了检查，但程序没有证出（整体证明和分段证明都试过）");
    expect(a.failure_reason).not.toMatch(/模型/);
    expect(a.limitations?.some((l) => l.startsWith("已尝试："))).toBe(true);
  });

  it("stops after the program's routes and offers the model, without a model proof call", async () => {
    const a = await attemptLeanFormalization("p", { answer: "1", prover: "program" });
    expect(a.success).toBe(false);
    expect(m.proveWholeTheorem).not.toHaveBeenCalled();
    expect(a.model_offer).toBeDefined();
    expect(a.failure_reason).toMatch(/会产生模型费用/);
    expect(a.statement_accepted).toBe(true);
    expect(a.limitations?.join("\n")).toMatch(/已尝试（不用模型写证明）/);
  });

  it("does not offer anything when the program proves it", async () => {
    m.hammerTheorem.mockResolvedValue({ tactic: "decide +kernel", attempts: [], durationMs: 5 });
    const a = await attemptLeanFormalization("p", { answer: "1", prover: "program" });
    expect(a.success).toBe(true);
    expect(a.model_offer).toBeUndefined();
  });

  it("asked for the model: keeps the statement, skips the program's routes and runs the model", async () => {
    const offered = await attemptLeanFormalization("p", { answer: "1", prover: "program" });
    for (const f of [m.autoformalize, m.hammerTheorem, m.tryTrivialProof, m.replayRecalled]) f.mockClear();
    m.proveWholeTheorem.mockResolvedValue({ ok: true, verification: okVerify, source: "theorem gcd_two_powers : True := by trivial", tactics: "trivial", samples: 2, rounds: 1, candidates: [] });
    const a = await attemptLeanFormalization("p", { answer: "1", prover: "model", previous: offered });
    expect(m.autoformalize).toHaveBeenCalledTimes(1);
    expect(m.autoformalize.mock.calls[0][0].reuse).toBeDefined();
    expect(m.hammerTheorem).not.toHaveBeenCalled();
    expect(m.tryTrivialProof).not.toHaveBeenCalled();
    expect(m.proveWholeTheorem).toHaveBeenCalledTimes(1);
    expect(a.success).toBe(true);
    expect(a.strategy).toBe("whole_proof");
    expect(a.model_offer).toBeUndefined();
  });

  it("the offer says when the problem looks like a known deep theorem — and only the offer asks", async () => {
    const plain = await attemptLeanFormalization("p", { answer: "1", prover: "program" });
    expect(m.knownHardTheorem).toHaveBeenCalledTimes(1);
    expect(m.knownHardTheorem.mock.calls[0][0]).toMatchObject({ problemText: expect.stringContaining("p"), statement: expect.stringContaining("theorem gcd_two_powers") });
    expect(plain.model_offer?.hard).toBeUndefined();
    m.knownHardTheorem.mockResolvedValue({ name: "Ramanujan–Nagell theorem", reason: "needs unique factorization in ℚ(√−7)" });
    const hard = await attemptLeanFormalization("p", { answer: "1", prover: "program", previous: plain });
    expect(hard.model_offer).toMatchObject({ hard: { name: "Ramanujan–Nagell theorem", reason: "needs unique factorization in ℚ(√−7)" } });
    // the model's own run does not ask again
    m.knownHardTheorem.mockClear();
    m.proveWholeTheorem.mockResolvedValue({ ok: false, unavailable: false, rounds: 1, candidates: [] });
    await attemptLeanFormalization("p", { answer: "1", prover: "model", previous: hard });
    expect(m.knownHardTheorem).not.toHaveBeenCalled();
  });

  it("a statement judged hard is not cut into pieces: the judgement comes before the decomposition", async () => {
    // not judged hard: the proof is cut into pieces as before
    const plain = await attemptLeanFormalization("p", { answer: "1", prover: "program" });
    expect(m.proveBySketch).toHaveBeenCalledTimes(1);
    expect(plain.limitations?.join(" ")).not.toContain("没有把证明分段");
    // judged hard (by the model or by the program's own rules): no decomposition, a line saying so, the warning on the offer
    m.proveBySketch.mockClear();
    m.knownHardTheorem.mockClear();
    m.knownHardTheorem.mockResolvedValue({ name: "", reason: "", kind: "count_limit" });
    const hard = await attemptLeanFormalization("p", { answer: "1", prover: "program", previous: plain });
    expect(m.proveBySketch).not.toHaveBeenCalled();
    expect(m.knownHardTheorem).toHaveBeenCalledTimes(1);
    expect(hard.model_offer?.hard).toEqual({ name: "", reason: "", kind: "count_limit" });
    expect(hard.limitations?.join(" ")).toContain("没有把证明分段");
    expect(hard.limitations?.join(" ")).not.toContain("把证明分段，各段由程序证明");
    // the switch: decompose all the same
    vi.stubEnv("LEAN_DECOMPOSE_HARD", "on");
    const forced = await attemptLeanFormalization("p", { answer: "1", prover: "program", previous: plain });
    expect(m.proveBySketch).toHaveBeenCalledTimes(1);
    expect(forced.model_offer?.hard).toBeDefined();
    vi.unstubAllEnvs();
  });

  it("asked for the model: it works with Lean over several turns (the agent loop), not a few whole proofs", async () => {
    vi.stubEnv("LEAN_AGENT", "");
    const offered = await attemptLeanFormalization("p", { answer: "1", prover: "program" });
    for (const f of [m.hammerTheorem, m.tryTrivialProof]) f.mockClear();
    const step = { iteration: 3, tactics: "trivial", ok: true, errors: 0, open: 0, summary: "", searches: [] };
    m.proveByAgent.mockResolvedValue({ ok: true, unavailable: false, verification: okVerify, source: "theorem gcd_two_powers : True := by trivial", tactics: "trivial", steps: [step, step, step], best: step, model: "deepseek/deepseek-v4-pro", durationMs: 1 });
    const a = await attemptLeanFormalization("p", { answer: "1", prover: "model", previous: offered, solution: { steps: [{ title: "s", content: "use the Euclidean algorithm" }] } as never });
    expect(m.proveWholeTheorem).not.toHaveBeenCalled();
    expect(m.hammerTheorem).not.toHaveBeenCalled();
    expect(m.proveByAgent).toHaveBeenCalledTimes(1);
    const args = m.proveByAgent.mock.calls[0][0];
    expect(args.theoremName).toBe("gcd_two_powers");
    expect(args.expectedSignature).toBe(GCD.formal_signature);
    expect(a.success).toBe(true);
    expect(a.strategy).toBe("agent");
    expect(a.rounds).toBe(3);

    // Not proved: what it did and where the furthest draft stands; no second, different model loop after it.
    const far = { iteration: 7, tactics: "have h : 1 = 1 := by sorry\nomega", ok: false, errors: 0, open: 2, summary: "2 goal(s) still open", searches: [] };
    m.proveByAgent.mockResolvedValue({ ok: false, unavailable: false, steps: Array(24).fill(far), best: far, stopped: "iterations", model: "deepseek/deepseek-v4-pro", durationMs: 1 });
    const b = await attemptLeanFormalization("p", { answer: "1", prover: "model", previous: offered });
    expect(b.success).toBe(false);
    expect((b.limitations ?? []).join("\n")).toMatch(/模型 deepseek\/deepseek-v4-pro 与 Lean 多轮往返（24 稿，用完了稿数）[\s\S]*第 7 稿）结构已被 Lean 接受，还有 2 处没有证完/);
    expect(m.proveWholeTheorem).not.toHaveBeenCalled();
    expect(b.model_offer).toBeUndefined();
  });

  it("asked for the model after an earlier reuse: still the same statement", async () => {
    const offered = { ...(await attemptLeanFormalization("p", { answer: "1", prover: "program" })), reused_statement: true };
    m.autoformalize.mockClear();
    const a = await attemptLeanFormalization("p", { answer: "1", prover: "model", previous: offered });
    expect(m.autoformalize.mock.calls[0][0].reuse).toBeDefined();
    expect(m.proveWholeTheorem).toHaveBeenCalledTimes(1);
    expect(a.failure_reason).toMatch(/没有找到能通过 Lean 检查的证明/);
    expect(a.model_offer).toBeUndefined();
  });

  it("without a mode both run in one call, as before", async () => {
    const a = await attemptLeanFormalization("p", { answer: "1" });
    expect(m.proveWholeTheorem).toHaveBeenCalledTimes(1);
    expect(a.model_offer).toBeUndefined();
  });
});

describe("a local prover model is not called unasked", () => {
  const env = { ...process.env };
  beforeEach(() => {
    process.env.LLM_API_KEY = "k";
    process.env.LLM_BASE_URL = "https://openrouter.ai/api/v1";
    process.env.LLM_MODEL = "openai/gpt-5.6-luna";
    process.env.LLM_PROVER_MODEL = "goedel-prover-v2-8b";
    process.env.LLM_PROVER_BASE_URL = "http://localhost:11434/v1";
    process.env.LLM_PROVER_API_KEY = "ollama";
    delete process.env.LEAN_LOCAL_PROVER;
  });
  afterEach(() => {
    process.env = { ...env };
  });

  it("the program fails → no whole proof by the local model; it is offered as free", async () => {
    const a = await attemptLeanFormalization("p", { answer: "1", prover: "program" });
    expect(m.proveWholeTheorem).not.toHaveBeenCalled();
    expect(a.success).toBe(false);
    expect(a.model_offer).toMatchObject({ model: "goedel-prover-v2-8b", free: true });
    expect(a.failure_reason).toMatch(/本地模型可以再试一次，无费用/);
  });

  it("asked for → the local model writes proofs inside a free-only scope", async () => {
    const { freeModelsOnly } = await import("@/lib/llm/free-models");
    let freeInside: boolean | undefined;
    m.proveWholeTheorem.mockImplementation(async () => {
      freeInside = freeModelsOnly();
      return { ok: true, verification: okVerify, source: "theorem gcd_two_powers : True := by trivial", tactics: "trivial", samples: 1, rounds: 1, candidates: [] };
    });
    const first = await attemptLeanFormalization("p", { answer: "1", prover: "program" });
    const a = await attemptLeanFormalization("p", { answer: "1", prover: "model", previous: first });
    expect(freeInside).toBe(true);
    expect(a.success).toBe(true);
  });

  it("LEAN_LOCAL_PROVER=on: it runs by itself after the program, as before, and nothing is offered", async () => {
    process.env.LEAN_LOCAL_PROVER = "on";
    const a = await attemptLeanFormalization("p", { answer: "1", prover: "program" });
    expect(m.proveWholeTheorem).toHaveBeenCalledTimes(1);
    expect(m.proveBySketch.mock.calls[0][0].config).toMatchObject({ holeProver: true, freeHoleProver: true });
    expect(a.model_offer).toBeUndefined();
    expect(a.limitations?.join("\n")).toMatch(/改用本地模型 goedel-prover-v2-8b 写证明（无费用）/);
  });

  it("a hosted prover model is offered at its price", async () => {
    process.env.LLM_PROVER_BASE_URL = "https://openrouter.ai/api/v1";
    process.env.LLM_PROVER_MODEL = "google/gemini-3.1-pro-preview";
    const a = await attemptLeanFormalization("p", { answer: "1", prover: "program" });
    expect(m.proveWholeTheorem).not.toHaveBeenCalled();
    expect(a.model_offer?.model).toBe("google/gemini-3.1-pro-preview");
    expect(a.model_offer?.free).toBeUndefined();
  });
});

describe("the proof in pieces, each for the program", () => {
  const env = { ...process.env };
  beforeEach(() => {
    process.env.LLM_API_KEY = "k";
    process.env.LLM_BASE_URL = "https://openrouter.ai/api/v1";
    process.env.LLM_MODEL = "openai/gpt-5.6-luna";
    process.env.LLM_PROVER_MODEL = "google/gemini-3.1-pro-preview";
    process.env.LLM_PROVER_BASE_URL = "https://openrouter.ai/api/v1";
    delete process.env.LEAN_DECOMPOSE;
    delete process.env.LEAN_DECOMPOSE_REFINE;
    delete process.env.LEAN_LOCAL_PROVER;
    delete process.env.LEAN_SERVER_MODE;
  });
  afterEach(() => {
    process.env = { ...env };
  });
  const sketchOk = { ok: true, unavailable: false, sketches: 1, holes: 4, holesSolved: 4, holesByProver: 0, holesByProgram: 2, llmCalls: 1, log: "", durationMs: 5, source: "theorem gcd_two_powers : True := by\n  have h : True := trivial\n  exact h", tactics: "have h : True := trivial\nexact h", verification: okVerify };

  it("the program fails on the whole → the pieces go to the program only, with rounds that cut finer", async () => {
    m.proveBySketch.mockResolvedValue(sketchOk);
    const a = await attemptLeanFormalization("p", { answer: "1", prover: "program", solution: { summary: "先化简再配方", steps: [{ title: "化简", content: "…" }] } as never });
    expect(m.proveBySketch).toHaveBeenCalledTimes(1);
    const arg = m.proveBySketch.mock.calls[0][0];
    expect(arg.config).toMatchObject({ holeProver: false, holeSearch: false, refine: 2, skeletonRole: "general" });
    expect(arg.sketchHint).toContain("先化简再配方");
    expect(m.proveWholeTheorem).not.toHaveBeenCalled();
    expect(a.success).toBe(true);
    expect(a.strategy).toBe("sketch");
    expect(a.holes).toBe(4);
    expect(a.model_offer).toBeUndefined();
    expect(a.limitations?.join("\n")).toMatch(/分成小段分别证明.*全部由程序证明/);
  });

  it("pieces left unproved → named in the result, and the model is offered, not run", async () => {
    m.proveBySketch.mockResolvedValue({ ...sketchOk, ok: false, sketches: 3, holesSolved: 2, source: undefined, verification: undefined, best: { steps: 5, open: ["⊢ a ∣ b", "⊢ b < c"] } });
    const a = await attemptLeanFormalization("p", { answer: "1", prover: "program" });
    expect(m.proveWholeTheorem).not.toHaveBeenCalled();
    expect(a.success).toBe(false);
    expect(a.model_offer?.model).toBe("google/gemini-3.1-pro-preview");
    const text = a.limitations?.join("\n") ?? "";
    expect(text).toMatch(/把证明分段，各段由程序证明（3 种分法，走得最远的一种分成 5 段、证出 3 段）/);
    expect(text).toMatch(/分段后仍未证出的段：⊢ a ∣ b；⊢ b < c/);
  });

  it("a decomposition that throws does not end the attempt", async () => {
    m.proveBySketch.mockRejectedValue(new Error("boom"));
    const a = await attemptLeanFormalization("p", { answer: "1", prover: "program" });
    expect(a.model_offer).toBeDefined();
    expect(a.limitations?.join("\n")).toMatch(/这一步出错，已跳过/);
  });

  it("is not run when switched off, when the model was asked for, or in a run that does both in one call", async () => {
    process.env.LEAN_DECOMPOSE = "off";
    const first = await attemptLeanFormalization("p", { answer: "1", prover: "program" });
    delete process.env.LEAN_DECOMPOSE;
    await attemptLeanFormalization("p", { answer: "1" });
    await attemptLeanFormalization("p", { answer: "1", prover: "model", previous: first });
    expect(m.proveBySketch).not.toHaveBeenCalled();
  });
});
