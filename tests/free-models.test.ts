import { describe, expect, it } from "vitest";
import { freeModelsOnly, isFreeEndpoint, isLocalUrl, withFreeModelsOnly } from "@/lib/llm/free-models";

describe("free models", () => {
  it("knows a local server from a hosted one", () => {
    for (const u of ["http://localhost:11434/v1", "http://127.0.0.1:8080/v1", "http://[::1]:1234/v1", "http://192.168.1.20:11434/v1", "http://10.0.0.5/v1", "http://172.20.1.1/v1", "http://mac-studio.local:11434/v1", "http://host.docker.internal:11434/v1"])
      expect(isLocalUrl(u), u).toBe(true);
    for (const u of ["https://openrouter.ai/api/v1", "https://api.openai.com/v1", "http://172.32.0.1/v1", "http://localhost.evil.com/v1", "not a url"])
      expect(isLocalUrl(u), u).toBe(false);
  });
  it("counts a model priced 0 as free, an unpriced hosted one as not", () => {
    const hosted = { model: "x/free", baseUrl: "https://openrouter.ai/api/v1", apiKey: "k" };
    expect(isFreeEndpoint(hosted, { "x/free": { input: 0, output: 0 } })).toBe(true);
    expect(isFreeEndpoint(hosted, {})).toBe(false);
    expect(isFreeEndpoint(hosted, { "x/free": { input: 0, output: 1.2 } })).toBe(false);
    expect(isFreeEndpoint({ model: "goedel", baseUrl: "http://localhost:11434/v1", apiKey: "ollama" }, {})).toBe(true);
  });
  it("marks the calls made inside, and only those", async () => {
    expect(freeModelsOnly()).toBe(false);
    expect(await withFreeModelsOnly(async () => { await Promise.resolve(); return freeModelsOnly(); })).toBe(true);
    expect(freeModelsOnly()).toBe(false);
  });
});
