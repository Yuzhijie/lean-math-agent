import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ chatJson: vi.fn() }));
vi.mock("@/lib/llm/client", async (orig) => ({ ...(await orig<typeof import("@/lib/llm/client")>()), chatJson: m.chatJson }));

import { knownHardTheorem } from "@/lib/prover/known-theorem";

const args = { problemText: "求所有正整数对 (x, n) 使 x² + 7 = 2ⁿ", statement: "theorem t : {p : ℕ × ℕ | p.1 ^ 2 + 7 = 2 ^ p.2} = {(1, 3)}" };

beforeEach(() => {
  m.chatJson.mockReset();
  vi.unstubAllEnvs();
});

describe("is the problem a known deep theorem?", () => {
  it("names it when the model is sure, in one short call", async () => {
    m.chatJson.mockResolvedValue({ known_deep_theorem: true, name: " Ramanujan–Nagell theorem ", reason: "Needs unique factorization in ℚ(√−7).", confidence: 0.95 });
    expect(await knownHardTheorem(args)).toEqual({ name: "Ramanujan–Nagell theorem", reason: "Needs unique factorization in ℚ(√−7)." });
    const call = m.chatJson.mock.calls[0][0];
    expect(call).toMatchObject({ reasoningEffort: "low", timeoutMs: 45_000, temperature: 0 });
    expect(call.user).toContain("x² + 7 = 2ⁿ");
    expect(call.user).toContain("theorem t :");
    expect(call.system).toContain("When in doubt, answer false");
    // both families are named: number theory, and sharp constants of functional inequalities
    expect(call.system).toMatch(/Ramanujan–Nagell[\s\S]*SHARP constant[\s\S]*Wirtinger \/ Poincaré/);
  });

  it("says nothing when the model is not sure, says no, gives no name, or fails", async () => {
    for (const reply of [
      { known_deep_theorem: true, name: "Catalan", reason: "r", confidence: 0.6 },
      { known_deep_theorem: false, name: "", reason: "", confidence: 0.9 },
      { known_deep_theorem: true, name: " ", reason: "r", confidence: 0.9 },
    ]) {
      m.chatJson.mockResolvedValueOnce(reply);
      expect(await knownHardTheorem(args)).toBeUndefined();
    }
    m.chatJson.mockRejectedValueOnce(new Error("timeout"));
    expect(await knownHardTheorem(args)).toBeUndefined();
  });

  it("can be switched off", async () => {
    vi.stubEnv("LEAN_HARD_CHECK", "off");
    expect(await knownHardTheorem(args)).toBeUndefined();
    expect(m.chatJson).not.toHaveBeenCalled();
  });
});
