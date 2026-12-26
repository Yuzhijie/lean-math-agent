import { afterEach, describe, expect, it, vi } from "vitest";

const autoformalize = vi.fn();
vi.mock("@/lib/llm/autoformalize", async (orig) => ({ ...(await orig<typeof import("@/lib/llm/autoformalize")>()), autoformalize: (...a: unknown[]) => autoformalize(...a) }));

import { proveProblem, setProverHost, type ProveResult } from "@/lib/lean";
import { formalizer } from "@/lib/lean/host";

const proved = (name: string, type: string): ProveResult => ({ proved: true, name, type, source: `theorem ${name} ${type} := by\n  rfl`, tactics: "rfl", strategy: "hammer", tried: [], stages: [], ms: 1 });

afterEach(() => {
  setProverHost({ formalize: undefined });
  autoformalize.mockReset();
});

describe("a problem in words for the prover", () => {
  it("without a formalizer there is nothing: the prover has no model of its own", async () => {
    expect(formalizer()).toBeUndefined();
    expect(await proveProblem({ problem: "证明 1 + 1 = 2" })).toEqual({});
  });

  it("the plugged-in formalizer writes the statement, the prover proves it", async () => {
    const seen: unknown[] = [];
    setProverHost({
      formalize: async (input) => {
        seen.push(input);
        return { ok: true, name: "t", type: ": 1 + 1 = 2", accepted: true, checks: [] };
      },
    });
    const proveWith = vi.fn(async (s: string | { name: string; type: string }) => (typeof s === "string" ? proved("x", s) : proved(s.name, s.type)));
    const r = await proveProblem({ problem: "证明 1 + 1 = 2", answer: "2" }, { budgetMs: 5, proveWith });
    expect(seen).toEqual([{ problem: "证明 1 + 1 = 2", answer: "2" }]);
    expect(r.statement).toBe("theorem t : 1 + 1 = 2 := by sorry");
    expect(r.result?.proved).toBe(true);
    expect(proveWith).toHaveBeenCalledWith({ name: "t", type: ": 1 + 1 = 2" }, expect.objectContaining({ budgetMs: 5 }));
  });

  it("a statement whose checks did not pass is shown, not proved — unless forced", async () => {
    setProverHost({ formalize: async () => ({ ok: true, name: "t", type: ": 1 + 1 = 3", accepted: false, checks: [{ label: "L3", pass: false, detail: "says something else" }] }) });
    const proveWith = vi.fn(async () => proved("t", ": 1 + 1 = 3"));
    const shown = await proveProblem({ problem: "p" }, { proveWith });
    expect(shown.statement).toBe("theorem t : 1 + 1 = 3 := by sorry");
    expect(shown.result).toBeUndefined();
    expect(proveWith).not.toHaveBeenCalled();
    expect((await proveProblem({ problem: "p" }, { proveWith, force: true })).result?.proved).toBe(true);
  });

  it("stops at the statement when asked, and reports a formalizer that failed", async () => {
    setProverHost({ formalize: async ({ problem }) => (problem === "bad" ? { ok: false, reason: "no key" } : { ok: true, name: "t", type: ": True", accepted: true, checks: [] }) });
    const proveWith = vi.fn(async () => proved("t", ": True"));
    expect(await proveProblem({ problem: "p" }, { proveWith, statementOnly: true })).toMatchObject({ statement: "theorem t : True := by sorry" });
    expect(proveWith).not.toHaveBeenCalled();
    expect(await proveProblem({ problem: "bad" }, { proveWith })).toEqual({ formalized: { ok: false, reason: "no key" } });
  });
});

describe("the app's formalizer as the prover's plug", () => {
  it("loading it plugs it in; the answer goes into the problem; the checks come back", async () => {
    const { formalizeForProver } = await import("@/lib/lean-formalizer");
    setProverHost({ formalize: formalizeForProver });
    autoformalize.mockResolvedValue({
      theorem_name: "sum_two",
      theorem_type: ": 1 + 1 = 2",
      domain: "algebra",
      formal_statement: "theorem sum_two : 1 + 1 = 2 := by sorry",
      accepted: true,
      validation_results: [
        { layer: 1, pass: true, detail: "elaborates" },
        { layer: 3, pass: true, detail: "not run", skipped: true },
      ],
    });
    const r = await formalizer()!({ problem: " 求 1 + 1 的值。 ", answer: "2" });
    expect(r).toEqual({
      ok: true,
      name: "sum_two",
      type: ": 1 + 1 = 2",
      accepted: true,
      checks: [
        { label: "L1", pass: true, detail: "elaborates" },
        { label: "L3", pass: true, detail: "not run", skipped: true },
      ],
    });
    const arg = autoformalize.mock.calls[0][0] as { problemText: string; prefer: unknown };
    expect(arg.problemText).toContain("求 1 + 1 的值。");
    expect(arg.problemText).toContain("2");
    expect(arg.problemText).not.toBe("求 1 + 1 的值。");
    expect(typeof arg.prefer).toBe("function");
  });

  it("without an answer the problem goes as it is; a model failure is a reason, not a crash", async () => {
    const { formalizeForProver } = await import("@/lib/lean-formalizer");
    autoformalize.mockRejectedValueOnce(new Error("LLM_API_KEY is not set"));
    expect(await formalizeForProver({ problem: "证明 1 + 1 = 2" })).toEqual({ ok: false, reason: "LLM_API_KEY is not set" });
    expect((autoformalize.mock.calls[0][0] as { problemText: string }).problemText).toBe("证明 1 + 1 = 2");
    expect(await formalizeForProver({ problem: "  " })).toEqual({ ok: false, reason: "empty problem" });
  });
});
