/**
 * Models that cost nothing to call: one served on this machine or the local network (Ollama, an
 * mlx / llama.cpp server), or one the price table (LLM_PRICES) prices at 0 in and 0 out.
 *
 * withFreeModelsOnly(fn): inside fn the LLM client calls only such models — a role's chain is cut
 * down to its free endpoints, so a local prover that is down or times out does not fall back to
 * the paid general model (the prover chain ends in it by default). Used where the product has
 * promised a step is free: the Lean tab's local-model proof after the program's own routes fail.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import type { ModelEndpoint, ModelPrices } from "./config";

/** A base URL on this machine or a private network. */
export function isLocalUrl(baseUrl: string): boolean {
  let host: string;
  try {
    host = new URL(baseUrl).hostname.toLowerCase().replace(/^\[|\]$/g, "");
  } catch {
    return false;
  }
  if (host === "localhost" || host === "0.0.0.0" || host === "::1" || host === "host.docker.internal") return true;
  if (host.endsWith(".local") || host.endsWith(".localhost")) return true;
  const m = host.match(/^(\d+)\.(\d+)\.\d+\.\d+$/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

export function isFreeEndpoint(e: ModelEndpoint, prices: ModelPrices): boolean {
  if (isLocalUrl(e.baseUrl)) return true;
  const p = prices[e.model];
  return !!p && p.input === 0 && p.output === 0;
}

const freeOnly = new AsyncLocalStorage<true>();

export function withFreeModelsOnly<T>(fn: () => Promise<T>): Promise<T> {
  return freeOnly.run(true, fn);
}

export function freeModelsOnly(): boolean {
  return freeOnly.getStore() === true;
}
