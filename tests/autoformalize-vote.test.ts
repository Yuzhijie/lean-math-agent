import { beforeEach, describe, expect, it, vi } from "vitest";

// Candidate voting + counterexample layer, with the LLM and Lean mocked.
const { chatJson, sampleText, verifyLeanSource } = vi.hoisted(() => ({
  chatJson: vi.fn(),
  sampleText: vi.fn(),
  verifyLeanSource: vi.fn(),
}));

vi.mock("@/lib/llm/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/llm/client")>();
  return { ...actual, chatJson, sampleText };
});

vi.mock("@/lib/lean/sandbox", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/lean/sandbox")>();
  return { ...actual, verifyLeanSource };
});

import { autoformalize } from "@/lib/llm/autoformalize";
import { statementToProp } from "@/lib/lean/refute";

const A = { theorem_name: "t", theorem_type: "(n : ℕ) : n - 1 + 1 = n", domain: "nat_arithmetic", natural_language_restatement: "对所有自然数 n，n-1+1=n", numerical_instances: [{ variables: { n: "3" }, expected_result: "true" }] };
const B = { ...A, theorem_type: "(n : ℕ) (h : 0 < n) : n - 1 + 1 = n" };
const B2 = { ...A, theorem_type: "(m : ℕ) (hm : 0 < m) : m - 1 + 1 = m" };

function llmAnswers(formalizations: object[], relevance: object = { extra_assumptions: [], contradictions: [], redundant: [], analysis: "相关" }) {
  let calls = 0;
  chatJson.mockImplementation(async (args: { schemaName: string }) => {
    switch (args.schemaName) {
      case "formalizeResponse":
        return structuredClone(formalizations[Math.min(calls++, formalizations.length - 1)]);
      case "nonTrivialityCheck":
        return { is_non_trivial: true, reasoning: "有意义" };
      case "backTranslation":
        return { natural_language: "same", semantic_equivalence: 0.95, discrepancies: [] };
      case "equivalenceCheck":
        return { equivalent: true, score: 0.95, discrepancies: [], analysis: "等价" };
      case "numericalVerification":
        return { all_consistent: true, results: [] };
      case "hypothesisRelevance":
        return structuredClone(relevance);
      default:
        throw new Error(`unexpected schema ${args.schemaName}`);
    }
  });
}

/** Lean stand-in: elaborates everything, signatures from the statement, plausible refutes statements without `0 < n`. */
function leanAnswers() {
  verifyLeanSource.mockImplementation(async (_id: string, source: string, opts: { wantSignature?: boolean }) => {
    const base = { log: "ok", status: "ok", backend: "repl", messages: [], sorries: [], goals: [], infos: [], durationMs: 1 };
    if (/by decide/.test(source)) {
      return { ...base, ok: false, messages: [{ severity: "error", line: 1, column: 0, message: "failed to synthesize\n  Decidable (∀ (n : ℕ), n - 1 + 1 = n)" }] };
    }
    if (/plausible/.test(source)) {
      if (/0 < /.test(source)) return { ...base, ok: true };
      return { ...base, ok: false, messages: [{ severity: "error", line: 1, column: 2, message: "Found a counter-example!\nn := 0\nissue: 0 - 1 + 1 = 0 does not hold" }] };
    }
    const m = source.match(/theorem \S+ (.*) := by sorry/);
    const signature = opts.wantSignature && m ? statementToProp(m[1]) : undefined;
    return { ...base, ok: true, signature };
  });
}

beforeEach(() => {
  chatJson.mockReset();
  sampleText.mockReset();
  verifyLeanSource.mockReset();
  delete process.env.AUTOFORMALIZE_CANDIDATES;
  delete process.env.REFUTE_ENABLED;
});

describe("autoformalize: candidate voting", () => {
  it("picks the statement most sampled candidates agree on (α-equivalent signatures)", async () => {
    llmAnswers([A]);
    sampleText.mockResolvedValue([JSON.stringify(B), "```json\n" + JSON.stringify(B2) + "\n```", "not json at all"]);
    leanAnswers();
    const r = await autoformalize({ problemText: "证明对正整数 n 有 n-1+1=n", candidates: 4, maxRetries: 0 });
    expect(r.accepted).toBe(true);
    expect(r.theorem_type).toBe(B.theorem_type);
    expect(r.vote).toEqual({ candidates: 3, elaborated: 3, agreeing: 2 });
    expect(r.refutation?.verdict).toBe("no_counterexample");
    expect(r.validation_results.map((v) => v.layer)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(r.validation_results[0].detail).toContain("候选投票：3 个候选");
    expect(sampleText).toHaveBeenCalledWith(expect.objectContaining({ n: 3, role: "planner" }));
  });

  it("does not sample when a single candidate is requested", async () => {
    llmAnswers([B]);
    leanAnswers();
    const r = await autoformalize({ problemText: "…", candidates: 1, maxRetries: 0 });
    expect(r.accepted).toBe(true);
    expect(r.vote).toBeUndefined();
    expect(sampleText).not.toHaveBeenCalled();
  });
});

describe("autoformalize: non-triviality layer", () => {
  it("judges the statement against the original problem, so an easy problem formalized faithfully is fine", async () => {
    llmAnswers([B]);
    leanAnswers();
    await autoformalize({ problemText: "Prove that n + 0 = n for every natural number n", candidates: 1, maxRetries: 0 });
    const call = chatJson.mock.calls.find((c) => (c[0] as { schemaName: string }).schemaName === "nonTrivialityCheck")![0] as { system: string; user: string };
    expect(call.user).toContain("Original problem:\nProve that n + 0 = n for every natural number n");
    expect(call.system).toContain("NOT degenerate");
    expect(call.system).toMatch(/faithful formalization of a problem that is itself easy/);
  });
});

describe("autoformalize: hypothesis layer", () => {
  // A 13-14-15 triangle stated as acute as well: redundant, but it follows from the data.
  const H = { ...A, theorem_type: "(n : ℕ) : 0 < n → n - 1 + 1 = n" };

  it("accepts redundant hypotheses that follow from the problem, and says so", async () => {
    llmAnswers([H], { extra_assumptions: [], contradictions: [], redundant: ["0 < n 由题设推出"], analysis: "假设与题目一致" });
    leanAnswers();
    const r = await autoformalize({ problemText: "Prove n - 1 + 1 = n for every positive integer n", candidates: 1, maxRetries: 0 });
    const l5 = r.validation_results.find((v) => v.layer === 5)!;
    expect(l5.pass).toBe(true);
    expect(l5.detail).toMatch(/多余但成立|Redundant/);
    const call = chatJson.mock.calls.find((c) => (c[0] as { schemaName: string }).schemaName === "hypothesisRelevance")![0] as { system: string; user: string };
    expect(call.user).toContain("Original problem:\nProve n - 1 + 1 = n for every positive integer n");
    expect(call.system).toMatch(/Redundant hypotheses are ACCEPTABLE/);
  });

  it("fails an assumption the problem does not make", async () => {
    llmAnswers([H], { extra_assumptions: ["0 < n：题目对所有自然数成立"], contradictions: [], redundant: [], analysis: "多了条件" });
    leanAnswers();
    const r = await autoformalize({ problemText: "Prove n - 1 + 1 = n", candidates: 1, maxRetries: 0 });
    const l5 = r.validation_results.find((v) => v.layer === 5)!;
    expect(l5.pass).toBe(false);
    expect(l5.detail).toMatch(/问题中没有的假设|Assumptions the problem does not make/);
  });
});

describe("autoformalize: counterexample layer", () => {
  it("rejects a refuted statement and feeds the counterexample into the retry", async () => {
    llmAnswers([A, B]);
    leanAnswers();
    const r = await autoformalize({ problemText: "…", maxRetries: 1 });
    expect(r.accepted).toBe(true);
    expect(r.theorem_type).toBe(B.theorem_type);
    const formalizeCalls = chatJson.mock.calls.filter((c) => (c[0] as { schemaName: string }).schemaName === "formalizeResponse");
    expect(formalizeCalls).toHaveLength(2);
    expect((formalizeCalls[1][0] as { user: string }).user).toContain("Layer 6");
    expect((formalizeCalls[1][0] as { user: string }).user).toContain("n := 0");
    // No LLM validation layers were spent on the refuted candidate.
    const spent = chatJson.mock.calls.filter((c) => (c[0] as { schemaName: string }).schemaName === "nonTrivialityCheck");
    expect(spent).toHaveLength(1);
  });

  it("returns the refuted result when retries are exhausted", async () => {
    llmAnswers([A]);
    leanAnswers();
    const r = await autoformalize({ problemText: "…", maxRetries: 0 });
    expect(r.accepted).toBe(false);
    expect(r.refutation).toEqual({ verdict: "refuted", counterexample: "n := 0; issue: 0 - 1 + 1 = 0 does not hold" });
    const l6 = r.validation_results.find((v) => v.layer === 6)!;
    expect(l6.pass).toBe(false);
    expect(l6.detail).toContain("n := 0");
  });

  it("can be switched off", async () => {
    llmAnswers([A]);
    leanAnswers();
    const r = await autoformalize({ problemText: "…", maxRetries: 0, refute: false });
    expect(r.accepted).toBe(true);
    expect(r.validation_results.map((v) => v.layer)).toEqual([1, 2, 3, 4, 5]);
    expect(verifyLeanSource.mock.calls.some((c) => /plausible/.test(c[1] as string))).toBe(false);
  });
});

describe("autoformalize: an earlier statement and what was wrong with it", () => {
  it("re-checks an earlier statement with the program's layers only (no model call)", async () => {
    leanAnswers();
    const ok = await autoformalize({ problemText: "p", reuse: { theorem_name: "t", theorem_type: B.theorem_type } });
    expect(ok.accepted).toBe(true);
    expect(ok.validation_results.map((v) => v.layer)).toEqual([1, 6]);
    expect(chatJson).not.toHaveBeenCalled();
    // the counterexample search now refutes it: not accepted, still no model call
    const bad = await autoformalize({ problemText: "p", reuse: { theorem_name: "t", theorem_type: A.theorem_type } });
    expect(bad.accepted).toBe(false);
    expect(bad.validation_results.find((v) => v.layer === 6)?.pass).toBe(false);
    expect(chatJson).not.toHaveBeenCalled();
  });

  it("gives the formalizer the earlier statement's faults", async () => {
    llmAnswers([B]);
    leanAnswers();
    await autoformalize({ problemText: "证明对正整数 n 有 n-1+1=n", maxRetries: 0, feedback: "theorem t (n : ℕ) : n - 1 + 1 = n := by sorry\nIt was rejected: L6" });
    const first = chatJson.mock.calls.find((c) => c[0].schemaName === "formalizeResponse")![0];
    expect(first.user).toContain("An earlier formalization of this problem:\ntheorem t (n : ℕ)");
    expect(first.user).toContain("Write a statement that does not repeat this.");
  });
});

describe("autoformalize: the model's checks run together", () => {
  const layers = ["nonTrivialityCheck", "backTranslation", "numericalVerification", "hypothesisRelevance"];
  /** The most layer checks in flight at once, and the order they finished being asked. */
  async function inFlight(): Promise<number> {
    llmAnswers([B]);
    const answer = chatJson.getMockImplementation()!;
    let now = 0;
    let most = 0;
    chatJson.mockImplementation(async (args: { schemaName: string }) => {
      if (!layers.includes(args.schemaName)) return answer(args);
      most = Math.max(most, ++now);
      await new Promise((r) => setTimeout(r, 5));
      now--;
      return answer(args);
    });
    const r = await autoformalize({ problemText: "对正整数 n，n-1+1=n", maxRetries: 0 });
    expect(r.accepted).toBe(true);
    expect(r.validation_results.map((v) => v.layer)).toEqual([1, 2, 3, 4, 5, 6]);
    return most;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    leanAnswers();
    delete process.env.AUTOFORMALIZE_PARALLEL;
  });

  it("layers 2–5 are asked at once: a statement that passes waits for the slowest, not the sum", async () => {
    expect(await inFlight()).toBeGreaterThanOrEqual(3); // the numerical layer asks only when Lean has instances to check
  });

  it("AUTOFORMALIZE_PARALLEL=0: one after the other", async () => {
    process.env.AUTOFORMALIZE_PARALLEL = "0";
    expect(await inFlight()).toBe(1);
    delete process.env.AUTOFORMALIZE_PARALLEL;
  });

  it("a refuted statement asks no check of the model", async () => {
    llmAnswers([A]);
    const r = await autoformalize({ problemText: "对所有自然数 n，n-1+1=n", maxRetries: 0 });
    expect(r.accepted).toBe(false);
    expect(chatJson.mock.calls.map((c) => c[0].schemaName).filter((n: string) => layers.includes(n))).toEqual([]);
  });
});

describe("autoformalize: a preferred candidate", () => {
  const prefersA = (t: string) => t === A.theorem_type;

  it("wins over a larger group when Lean elaborates it, and says so", async () => {
    llmAnswers([A]);
    sampleText.mockResolvedValue([JSON.stringify(B), JSON.stringify(B2)]);
    leanAnswers();
    const r = await autoformalize({ problemText: "…", candidates: 3, maxRetries: 0, prefer: prefersA });
    expect(r.theorem_type).toBe(A.theorem_type);
    expect(r.vote).toEqual({ candidates: 3, elaborated: 3, agreeing: 1, preferred: true });
    expect(r.validation_results[0].detail).toContain("程序有现成证明脚本的写法");
  });

  it("changes nothing when the vote's winner is preferred anyway, or nothing is preferred", async () => {
    llmAnswers([A]);
    sampleText.mockResolvedValue([JSON.stringify(B), JSON.stringify(B2)]);
    leanAnswers();
    const r = await autoformalize({ problemText: "…", candidates: 3, maxRetries: 0, prefer: (t) => t === B.theorem_type || t === B2.theorem_type });
    expect(r.theorem_type).toBe(B.theorem_type);
    expect(r.vote).toEqual({ candidates: 3, elaborated: 3, agreeing: 2 });
    llmAnswers([A]);
    const none = await autoformalize({ problemText: "…", candidates: 3, maxRetries: 0, prefer: () => false });
    expect(none.theorem_type).toBe(B.theorem_type);
    expect(none.vote?.preferred).toBeUndefined();
  });

  it("goes back to the vote when the checks reject a preferred statement only a minority wrote", async () => {
    // A is refuted by the counterexample search (no 0 < n); B passes
    llmAnswers([A]);
    sampleText.mockResolvedValue([JSON.stringify(B), JSON.stringify(B2)]);
    leanAnswers();
    const prefer = vi.fn(prefersA);
    const r = await autoformalize({ problemText: "…", candidates: 3, maxRetries: 1, prefer });
    expect(r.accepted).toBe(true);
    expect(r.theorem_type).toBe(B.theorem_type);
    expect(r.vote).toEqual({ candidates: 3, elaborated: 3, agreeing: 2 });
  });

  it("survives a preference that throws", async () => {
    llmAnswers([A]);
    sampleText.mockResolvedValue([JSON.stringify(B), JSON.stringify(B2)]);
    leanAnswers();
    const r = await autoformalize({
      problemText: "…",
      candidates: 3,
      maxRetries: 0,
      prefer: () => {
        throw new Error("no");
      },
    });
    expect(r.theorem_type).toBe(B.theorem_type);
  });
});
