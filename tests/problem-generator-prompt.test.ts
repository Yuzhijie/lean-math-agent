import { describe, expect, it } from "vitest";
import { PROBLEM_GENERATOR_SYSTEM } from "@/lib/llm/agent-prompt";

describe("the problem generator's instructions", () => {
  it("fix the prime when a problem counts over residues (owner 2026-12-30: a formula in p is proved by nobody)", () => {
    expect(PROBLEM_GENERATOR_SYSTEM).toContain("Concrete numbers when counting over residues");
    expect(PROBLEM_GENERATOR_SYSTEM).toContain("$\\mathbb F_p$");
    expect(PROBLEM_GENERATOR_SYSTEM).toContain("not \"for an odd prime $p$");
  });
});
