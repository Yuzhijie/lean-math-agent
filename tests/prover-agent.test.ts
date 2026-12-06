import { describe, expect, it, vi } from "vitest";
import { agentEnabled, agentTask, compactReply, loadAgentConfig, proveByAgent, searchQueries } from "@/lib/prover/agent";
import type { LeanVerifyResult } from "@/lib/lean/sandbox";
import type { ChatMessage } from "@/lib/llm/client";
import { assembleLeanSource } from "@/lib/lean/assemble";

const res = (p: Partial<LeanVerifyResult>): LeanVerifyResult => ({ ok: false, log: "", status: "fail", backend: "repl", messages: [], sorries: [], goals: [], infos: [], durationMs: 1, ...p });
const err = (message: string) => res({ messages: [{ severity: "error", line: 5, column: 2, message }] });
const open = (...goals: string[]) => res({ ok: true, status: "ok", sorries: goals.map((goal, i) => ({ line: 5 + i, column: 2, goal })), goals });
const good = res({ ok: true, status: "ok" });
const lean = (t: string, pre = "") => `${pre}\n\`\`\`lean\n${t}\n\`\`\``;
const base = { sessionId: "s", theoremName: "t", theoremType: "(a b : ℕ) : a + b = b + a", search: async (q: string) => `Mathlib search "${q}": Nat.add_comm` };

/** A scripted model and a scripted Lean: reply i is checked with verdict i. */
function script(replies: (string | Error)[], verdicts: LeanVerifyResult[]) {
  const seen: ChatMessage[][] = [];
  let r = 0;
  let v = 0;
  const ask = vi.fn(async (messages: ChatMessage[]) => {
    seen.push(messages);
    const x = replies[Math.min(r++, replies.length - 1)];
    if (x instanceof Error) throw x;
    return x;
  });
  const verify = vi.fn(async () => verdicts[Math.min(v++, verdicts.length - 1)]) as never;
  return { ask, verify, seen };
}

describe("the agent loop", () => {
  it("works on one proof over several turns: error → structure with sorry → proof", async () => {
    const s = script(
      [lean("exact Nat.add_com a b", "SEARCH: add comm"), lean("have h : a + b = b + a := by sorry\nexact h"), lean("have h : a + b = b + a := by omega\nexact h")],
      [err("Unknown identifier `Nat.add_com`"), open("a b : ℕ\n⊢ a + b = b + a"), good],
    );
    const r = await proveByAgent({ ...base, ...s });
    expect(r.ok).toBe(true);
    expect(r.tactics).toBe("have h : a + b = b + a := by omega\nexact h");
    expect(r.steps.map((x) => [x.errors, x.open, x.ok])).toEqual([[1, 0, false], [0, 1, false], [0, 0, true]]);
    expect(r.steps[0].searches).toEqual(["add comm"]);
    // The second call saw Lean's error and the search result; the third the open goal.
    expect(s.seen[1].at(-1)!.content).toMatch(/Draft 1 does not compile yet[\s\S]*Nat\.add_com[\s\S]*Mathlib search "add comm"/);
    expect(s.seen[2].at(-1)!.content).toMatch(/accepted the structure of draft 2; 1 goal\(s\) are still `sorry`[\s\S]*⊢ a \+ b = b \+ a/);
    // A draft with sorry is checked with sorry allowed, a finished one with the statement lock.
    const calls = (s.verify as unknown as { mock: { calls: unknown[][] } }).mock.calls;
    expect(calls[1][2]).toEqual({ allowSorry: true });
    expect(calls[2][2]).toMatchObject({ theoremName: "t" });
  });

  it("keeps the conversation short: older drafts as one line each, with the furthest one in full", async () => {
    const drafts = [lean("have h : a + b = b + a := by sorry\nexact h"), ...Array.from({ length: 5 }, (_, i) => lean(`simp [x${i}]`))];
    const s = script(drafts, [open("g"), ...Array.from({ length: 5 }, (_, i) => err(`boom ${i}`))]);
    const r = await proveByAgent({ ...base, ...s, config: { iterations: 6, keep: 2 } });
    expect(r.ok).toBe(false);
    expect(r.stopped).toBe("iterations");
    expect(r.best?.iteration).toBe(1);
    const last = s.seen[5];
    expect(last).toHaveLength(2 + 2 + 2 * 2);
    expect(last[3].content).toMatch(/Draft 1: compiled with 1 goal\(s\) still `sorry`\nDraft 2: 1 error\(s\): .*boom 0\nDraft 3/);
    expect(last[3].content).toContain("The draft that got furthest so far (draft 1):\n```lean\nhave h : a + b = b + a := by sorry\nexact h");
  });

  it("says so when the same failure comes back, and stops when it keeps coming", async () => {
    const s = script([lean("omega")], [err("omega could not prove the goal")]);
    const r = await proveByAgent({ ...base, ...s, config: { iterations: 10, stall: 3 } });
    expect(r.stopped).toBe("stalled");
    expect(r.steps).toHaveLength(3);
    expect(s.seen[2].at(-1)!.content).toContain("the same failure 2 times in a row");
  });

  it("asks again for a reply without a proof, survives one failed call, and gives up after two", async () => {
    const s = script(["I think induction works.", new Error("timeout"), lean("omega")], [good]);
    const r = await proveByAgent({ ...base, ...s });
    expect(r.ok).toBe(true);
    expect(r.steps.map((x) => x.summary)).toEqual(["no proof in the reply", "the model did not answer", ""]);
    expect(s.seen[1].at(-1)!.content).toContain("no ```lean block");
    const dead = script([new Error("down")], [good]);
    expect((await proveByAgent({ ...base, ...dead })).stopped).toBe("no_reply");
    expect(dead.ask).toHaveBeenCalledTimes(2);
  });

  it("tells a model that spent its whole reply thinking, instead of reading the thinking as a draft", async () => {
    const s = script([new Error("LLM returned empty content (finish_reason length, 32768 completion tokens, 101190 characters of reasoning only)"), lean("omega")], [good]);
    const r = await proveByAgent({ ...base, ...s });
    expect(r.ok).toBe(true);
    expect(r.steps[0].summary).toBe("the model did not answer");
    expect(s.seen[1].at(-1)!.content).toMatch(/used its whole length on thinking and wrote no answer[\s\S]*think for a few sentences at most/);
  });

  it("drops tactics written after the goal was closed and takes the shorter proof", async () => {
    const src = assembleLeanSource({ theoremName: "t", theoremType: base.theoremType, stepCodes: ["omega\nsimp"], useMathlib: true }).split("\n");
    const line = src.findIndex((l) => l.trim() === "simp") + 1;
    const noGoals = res({ messages: [{ severity: "error", line, column: 2, message: "No goals to be solved" }] });
    const s = script([lean("omega\nsimp")], [noGoals, good]);
    const r = await proveByAgent({ ...base, ...s });
    expect(r.ok).toBe(true);
    expect(r.tactics).toBe("omega");
  });

  it("plans the first draft at the configured effort and keeps the later turns short", async () => {
    const s = script([lean("simp"), lean("omega")], [err("simp made no progress"), good]);
    await proveByAgent({ ...base, ...s, config: { callMs: 90_000 } });
    const calls = s.ask.mock.calls as unknown as [ChatMessage[], number, boolean][];
    expect(calls.map((c) => c[2])).toEqual([true, false]);
    expect(calls.every((c) => c[1] <= 90_000)).toBe(true);
    expect(loadAgentConfig()).toMatchObject({ effort: "medium", callMs: 300_000, timeBudgetMs: 2_400_000 });
    vi.stubEnv("LEAN_AGENT_EFFORT", "default");
    expect(loadAgentConfig().effort).toBeUndefined();
    vi.unstubAllEnvs();
  });

  it("answers a reply that only looks lemmas up at once, without spending a draft", async () => {
    const s = script(["SEARCH: Ramanujan Nagell", "SEARCH: ramanujan nagell", lean("omega")], [good]);
    const r = await proveByAgent({ ...base, ...s, config: { iterations: 1 } });
    expect(r.ok).toBe(true);
    expect(r.steps).toHaveLength(1);
    expect(s.seen[1].at(-1)!.content).toMatch(/Mathlib search "Ramanujan Nagell"[\s\S]*Now send the complete tactic proof/);
    expect(s.seen[2].at(-1)!.content).toContain("You have searched this before");
    // … but not without end
    const loop = script(["SEARCH: x"], [good]);
    const stuck = await proveByAgent({ ...base, ...loop, config: { iterations: 3 } });
    expect(loop.ask).toHaveBeenCalledTimes(8 + 3);
    expect(stuck.steps.map((x) => x.summary)).toEqual(["no proof in the reply", "no proof in the reply", "no proof in the reply"]);
  });

  it("stops asking a model that has stopped writing proofs", async () => {
    const dead = script([...Array(8).fill("SEARCH: q"), "SEARCH: q", "no idea", "SEARCH: q", "hmm"], [good]);
    const d = await proveByAgent({ ...base, ...dead, config: { iterations: 20 } });
    expect(d.stopped).toBe("no_proof");
    expect(d.steps).toHaveLength(4);
    expect(dead.seen.at(-1)!.at(-1)!.content).toContain("One more reply without a proof draft ends this run");
  });

  it("does not send a runaway reply back whole", async () => {
    const junk = "SEARCH: a.No results. Let's try again. ".repeat(2000);
    const s = script([`${junk}\n\`\`\`lean\nsimp\n\`\`\``, lean("omega")], [err("simp made no progress"), good]);
    await proveByAgent({ ...base, ...s });
    const sent = s.seen[1];
    expect(sent.at(-2)!.content.length).toBeLessThan(2000);
    expect(sent.at(-2)!.content).toMatch(/characters of this reply are not kept\]\n```lean\nsimp\n```$/);
    expect(sent.at(-1)!.content).toMatch(/Your reply was \d+ characters long/);
  });

  it("stops when Lean is not there", async () => {
    const s = script([lean("omega")], [res({ status: "unavailable", backend: "none" })]);
    expect((await proveByAgent({ ...base, ...s })).unavailable).toBe(true);
  });
});

describe("the agent's protocol", () => {
  it("reads SEARCH lines outside the code block only", () => {
    expect(searchQueries("SEARCH: Nat.Prime.dvd_mul\n- search：  `sum of squares`\nplan\n```lean\n-- SEARCH: no\nsimp\n```\nSEARCH: a\nSEARCH: b", 3)).toEqual(["Nat.Prime.dvd_mul", "sum of squares", "a"]);
  });
  it("reads searches run together on one line, and keeps a short reply as it is", () => {
    expect(searchQueries("SEARCH: Wirtinger inequalitySEARCH: integral_sin_sqSEARCH: Poincaré.", 3)).toEqual(["Wirtinger inequality", "integral_sin_sq", "Poincaré"]);
    expect(compactReply("plan\n```lean\nsimp\n```")).toBe("plan\n```lean\nsimp\n```");
  });
  it("states the theorem, the problem, the hints and what was tried", () => {
    const t = agentTask({ theoremName: "t", theoremType: ": 1 + 1 = 2", problemText: "P", sketch: "S", tried: ["simp", "omega"], opens: ["Real"] });
    expect(t).toContain("open Real in\ntheorem t : 1 + 1 = 2 := by\n  sorry");
    expect(t).toMatch(/formalizes:\nP[\s\S]*S[\s\S]*Already tried without success.*simp; omega/);
  });
  it("is on unless switched off", () => {
    expect(agentEnabled()).toBe(true);
    vi.stubEnv("LEAN_AGENT", "off");
    expect(agentEnabled()).toBe(false);
    vi.unstubAllEnvs();
    expect(loadAgentConfig().iterations).toBe(24);
  });
});
