// ── Centralized LLM Configuration ─────────────────────────────────────
//
// Parses all LLM-related environment variables into a typed config object.
// Single source of truth — consumed by client.ts on every request.

export interface ModelEndpoint {
  model: string;
  baseUrl: string;
  apiKey: string;
}

export type LogLevel = "silent" | "error" | "info" | "debug";

/**
 * Which kind of work a call does. Each role has its own endpoint chain so a
 * specialised prover (e.g. Goedel-Prover-V2 / DeepSeek-Prover served by vLLM)
 * can write Lean while a general chat model does classification, natural
 * language and planning:
 *
 *   general — default chain (LLM_MODEL + LLM_FALLBACK_MODELS)
 *   prover  — LLM_PROVER_MODEL (+ LLM_PROVER_BASE_URL / LLM_PROVER_API_KEY);
 *             falls back to the general chain unless
 *             LLM_PROVER_FALLBACK_TO_GENERAL=false
 *   vision  — LLM_VISION_MODEL: reads page images (scanned / photographed
 *             questions imported into a bank); defaults to the general chain,
 *             which then must accept images
 *   planner — LLM_PLANNER_MODEL (reasoning model for formalization /
 *             method enumeration / planning); defaults to the general chain
 */
export type ModelRole = "general" | "prover" | "planner" | "vision";

export const MODEL_ROLES: readonly ModelRole[] = ["general", "prover", "planner", "vision"];

/** Price per 1M tokens (any currency), keyed by model name. */
export type ModelPrices = Record<string, { input: number; output: number }>;

export const REASONING_EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];

/**
 * OpenAI reasoning-model families (GPT-5.x incl. gpt-5.6-luna/sol/terra,
 * GPT-6, o1/o3/o4): they reject `temperature`/`top_p`/`max_tokens` and take
 * `reasoning_effort` + `max_completion_tokens`. Provider prefixes such as
 * `openai/gpt-5.6-luna` (OpenRouter) are recognised too.
 */
export function isOpenAiReasoningModel(model: string): boolean {
  const name = model.split("/").pop() ?? model;
  if (/^gpt-5-chat/i.test(name)) return false; // gpt-5-chat-latest is a plain chat model
  return /^(gpt-[5-9]|gpt-\d{2}|o[1-9])(?![a-z])/i.test(name);
}

export interface LlmConfig {
  /** Primary model endpoint */
  primary: ModelEndpoint;
  /** Fallback chain — tried in order after primary is exhausted */
  fallbacks: ModelEndpoint[];
  /** Endpoint chain per role (see ModelRole); `general` = [primary, ...fallbacks] */
  roles: Record<ModelRole, ModelEndpoint[]>;
  /** Optional price table (LLM_PRICES JSON) for cost estimates */
  prices: ModelPrices;
  /** Max HTTP retries per endpoint for 429/5xx (default 3) */
  maxHttpRetries: number;
  /** Base delay for exponential backoff in ms (default 500) */
  baseRetryDelayMs: number;
  /** Per-request timeout in ms (default 120000) */
  timeoutMs: number;
  /** Whether to send response_format: json_object (default true) */
  jsonMode: boolean;
  /** Whether to enable thinking mode for thinking-capable models (default false) */
  enableThinking: boolean;
  /**
   * `reasoning_effort` for OpenAI-style reasoning models (LLM_REASONING_EFFORT:
   * none | minimal | low | medium | high | xhigh | max). Unset = not sent.
   */
  reasoningEffort?: ReasoningEffort;
  /** Per-role override (LLM_PROVER_REASONING_EFFORT / LLM_PLANNER_REASONING_EFFORT). */
  roleReasoningEffort: Partial<Record<ModelRole, ReasoningEffort>>;
  /**
   * Whether to send `temperature` / `top_p` (LLM_SAMPLING_PARAMS): "auto"
   * (default) omits them for reasoning models unless reasoning is "none",
   * because GPT-5.x / o-series reject the parameters outright; "always" /
   * "never" force it.
   */
  samplingParams: "auto" | "always" | "never";
  /**
   * Name of the completion cap field (LLM_MAX_TOKENS_PARAM): "auto" (default)
   * uses `max_completion_tokens` for OpenAI / reasoning models (which reject
   * `max_tokens`) and `max_tokens` elsewhere.
   */
  maxTokensParam: "auto" | "max_tokens" | "max_completion_tokens";
  /**
   * Extra completion tokens allowed for hidden reasoning when a cap is set
   * on a reasoning model, since the cap counts reasoning tokens too
   * (LLM_REASONING_TOKEN_BUDGET, default 16384).
   */
  reasoningTokenBudget: number;
  /**
   * How the reasoning effort is sent (LLM_REASONING_PARAM): "auto" (default)
   * uses OpenRouter's `reasoning: { effort }` object on openrouter.ai and
   * OpenAI's top-level `reasoning_effort` elsewhere; the other values force one.
   */
  reasoningParam: "auto" | "reasoning_effort" | "reasoning";
  /** Enable in-memory LRU response cache (default false) */
  cacheEnabled: boolean;
  /** Max entries in the LRU cache (default 100) */
  cacheMaxSize: number;
  /** Log verbosity (default "error") */
  logLevel: LogLevel;
}

const VALID_LOG_LEVELS = new Set<LogLevel>([
  "silent",
  "error",
  "info",
  "debug",
]);

/**
 * Load LLM configuration from environment variables.
 * Called per-request so env changes take effect without restart.
 */
export function loadConfig(): LlmConfig {
  const apiKey = process.env.LLM_API_KEY;
  if (!apiKey) {
    // Defer the error — client.ts will throw LlmError when it actually needs the key
    // This allows config to be loaded in contexts that don't make API calls.
  }

  const baseUrl = normalizeBaseUrl(process.env.LLM_BASE_URL, "LLM_BASE_URL") ?? "https://api.openai.com/v1";
  const model = normalizeModel(process.env.LLM_MODEL) ?? "gpt-4.1";

  // Parse fallback models
  const fallbackModels = parseFallbackModels(
    process.env.LLM_FALLBACK_MODELS,
  );
  const fallbackBaseUrl = normalizeBaseUrl(process.env.LLM_FALLBACK_BASE_URL, "LLM_FALLBACK_BASE_URL") ?? baseUrl;
  const fallbackApiKey = process.env.LLM_FALLBACK_API_KEY ?? apiKey ?? "";

  const fallbacks: ModelEndpoint[] = fallbackModels.map((m) => ({
    model: m,
    baseUrl: fallbackBaseUrl,
    apiKey: fallbackApiKey,
  }));

  // Parse log level
  const rawLogLevel = (process.env.LLM_LOG_LEVEL ?? "error").toLowerCase();
  const logLevel: LogLevel = VALID_LOG_LEVELS.has(rawLogLevel as LogLevel)
    ? (rawLogLevel as LogLevel)
    : "error";

  const primary: ModelEndpoint = { model, baseUrl, apiKey: apiKey ?? "" };
  const general = [primary, ...fallbacks];

  const proverChain = roleChain("PROVER", baseUrl, apiKey ?? "");
  const proverFallsBack = process.env.LLM_PROVER_FALLBACK_TO_GENERAL !== "false";
  const plannerChain = roleChain("PLANNER", baseUrl, apiKey ?? "");
  const visionChain = roleChain("VISION", baseUrl, apiKey ?? "");

  return {
    primary,
    fallbacks,
    roles: {
      general,
      prover: proverChain.length ? (proverFallsBack ? [...proverChain, ...general] : proverChain) : general,
      planner: plannerChain.length ? [...plannerChain, ...general] : general,
      // A text-only general model cannot read images: no fallback to it when a vision model is set.
      vision: visionChain.length ? visionChain : general,
    },
    prices: parsePrices(process.env.LLM_PRICES),
    maxHttpRetries: parseNonNegativeInt(process.env.LLM_MAX_HTTP_RETRIES, 3),
    baseRetryDelayMs: parsePositiveInt(
      process.env.LLM_BASE_RETRY_DELAY_MS,
      500,
    ),
    timeoutMs: parsePositiveInt(process.env.LLM_TIMEOUT_MS, 120_000),
    jsonMode: process.env.LLM_JSON_MODE !== "false",
    enableThinking: process.env.LLM_ENABLE_THINKING === "true",
    reasoningEffort: parseEffort(process.env.LLM_REASONING_EFFORT),
    roleReasoningEffort: {
      prover: parseEffort(process.env.LLM_PROVER_REASONING_EFFORT),
      planner: parseEffort(process.env.LLM_PLANNER_REASONING_EFFORT),
      vision: parseEffort(process.env.LLM_VISION_REASONING_EFFORT),
    },
    samplingParams: parseChoice(process.env.LLM_SAMPLING_PARAMS, ["auto", "always", "never"] as const, "auto"),
    maxTokensParam: parseChoice(
      process.env.LLM_MAX_TOKENS_PARAM,
      ["auto", "max_tokens", "max_completion_tokens"] as const,
      "auto",
    ),
    reasoningTokenBudget: parseNonNegativeInt(process.env.LLM_REASONING_TOKEN_BUDGET, 16_384),
    reasoningParam: parseChoice(
      process.env.LLM_REASONING_PARAM,
      ["auto", "reasoning_effort", "reasoning"] as const,
      "auto",
    ),
    cacheEnabled: process.env.LLM_CACHE_ENABLED === "true",
    cacheMaxSize: parsePositiveInt(process.env.LLM_CACHE_MAX_SIZE, 100),
    logLevel,
  };
}

// ── Helpers ───────────────────────────────────────────────────────────

/**
 * Endpoint chain for a role from `LLM_<ROLE>_MODEL[S]` (comma-separated),
 * `LLM_<ROLE>_BASE_URL` and `LLM_<ROLE>_API_KEY` (both default to the
 * general endpoint's values). Empty when the role is not configured.
 */
function roleChain(role: string, defaultBaseUrl: string, defaultApiKey: string): ModelEndpoint[] {
  const models = parseFallbackModels(
    process.env[`LLM_${role}_MODEL`] ?? process.env[`LLM_${role}_MODELS`],
  );
  if (models.length === 0) return [];
  const baseUrl = normalizeBaseUrl(process.env[`LLM_${role}_BASE_URL`], `LLM_${role}_BASE_URL`) ?? defaultBaseUrl;
  const apiKey = process.env[`LLM_${role}_API_KEY`] ?? defaultApiKey;
  return models.map((m) => ({ model: m, baseUrl, apiKey }));
}

/** Thrown by loadConfig for an unusable value; the client reports it without retrying. */
export class LlmConfigError extends Error {}

/**
 * Clean up a base URL from the environment. Tolerates the usual copy-paste
 * accidents — surrounding quotes, whitespace, a repeated `NAME=` prefix, a
 * pasted `/chat/completions` endpoint, trailing slashes — and rejects
 * anything that is still not an http(s) URL with a message that names the
 * variable, instead of letting fetch fail with "Failed to parse URL".
 */
export function normalizeBaseUrl(raw: string | undefined, name: string): string | undefined {
  if (raw === undefined) return undefined;
  let v = raw.trim().replace(/^["']|["']$/g, "").trim();
  if (v === "") return undefined;
  // `LLM_BASE_URL=LLM_BASE_URL=https://…` (the variable name pasted into its own value)
  v = v.replace(/^(?:[A-Z][A-Z0-9_]*=)+/, "");
  v = v.replace(/\/+$/, "").replace(/\/(?:chat\/completions|completions)$/i, "").replace(/\/+$/, "");
  let parsed: URL;
  try {
    parsed = new URL(v);
  } catch {
    throw new LlmConfigError(`${name} is not a valid URL: "${raw}" (expected e.g. https://api.openai.com/v1)`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new LlmConfigError(`${name} must start with http:// or https:// (got "${raw}")`);
  }
  return v;
}

/** Trim quotes/whitespace and a pasted `LLM_MODEL=` prefix from a model name. */
function normalizeModel(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const v = raw.trim().replace(/^["']|["']$/g, "").replace(/^(?:[A-Z][A-Z0-9_]*=)+/, "").trim();
  return v === "" ? undefined : v;
}

function parseEffort(raw: string | undefined): ReasoningEffort | undefined {
  const v = raw?.trim().toLowerCase();
  return v && (REASONING_EFFORTS as readonly string[]).includes(v) ? (v as ReasoningEffort) : undefined;
}

function parseChoice<T extends string>(raw: string | undefined, choices: readonly T[], dflt: T): T {
  const v = raw?.trim().toLowerCase();
  return v && (choices as readonly string[]).includes(v) ? (v as T) : dflt;
}

function parsePrices(raw: string | undefined): ModelPrices {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, { input?: unknown; output?: unknown }>;
    const out: ModelPrices = {};
    for (const [model, p] of Object.entries(parsed)) {
      const input = Number(p?.input);
      const output = Number(p?.output);
      if (Number.isFinite(input) && Number.isFinite(output)) out[model] = { input, output };
    }
    return out;
  } catch {
    return {};
  }
}

function parseFallbackModels(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseNonNegativeInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : fallback;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

/**
 * How whole proofs are asked for. Dedicated Lean provers (DeepSeek-Prover-V2, Goedel-Prover-V2,
 * Kimina-Prover) are trained on one prompt — "Complete the following Lean 4 code: …" with a
 * proof plan first — and do worse with our chat instructions; general chat models need the
 * instructions. LLM_PROVER_PROMPT=native|chat overrides; "auto" (default) picks native when
 * the first prover model's name contains "prover".
 */
export type ProverPromptStyle = "native" | "chat";

export function proverPromptStyle(): ProverPromptStyle {
  const raw = (process.env.LLM_PROVER_PROMPT ?? "auto").trim().toLowerCase();
  if (raw === "native" || raw === "chat") return raw;
  const first = parseFallbackModels(process.env.LLM_PROVER_MODEL ?? process.env.LLM_PROVER_MODELS)[0];
  return first && /prover/i.test(first) ? "native" : "chat";
}

/**
 * Does the prover work in repair chains (lib/prover/repair-chains.ts: the OProver loop — retrieved
 * proofs, the last attempt and Lean's errors in one prompt, round after round)? LLM_PROVER_LOOP
 * chains | whole; auto = when the prover model's name says OProver.
 */
export function proverRepairChains(): boolean {
  const raw = (process.env.LLM_PROVER_LOOP ?? "auto").trim().toLowerCase();
  if (raw === "chains") return true;
  if (raw === "whole") return false;
  const first = parseFallbackModels(process.env.LLM_PROVER_MODEL ?? process.env.LLM_PROVER_MODELS)[0];
  return !!first && /oprover/i.test(first);
}

/** The first configured prover model's name (for progress messages), else "prover". */
export function proverModelName(): string {
  return parseFallbackModels(process.env.LLM_PROVER_MODEL ?? process.env.LLM_PROVER_MODELS)[0] ?? "prover";
}

/**
 * What the owner set for the prover role itself (LLM_PROVER_TIMEOUT_MS / LLM_PROVER_MAX_TOKENS), for a
 * prover that is asked the chat way — a hosted reasoning model: its first call of the whole-proof
 * loop had the general LLM_TIMEOUT_MS (a proof by deepseek-v4-pro was cut off after exactly 300 s
 * with LLM_PROVER_TIMEOUT_MS=900000 set), and the general completion cap. Unset → undefined: the
 * general values, as before.
 */
export function chatProverLimits(): { maxTokens?: number; timeoutMs?: number } {
  const num = (name: string) => {
    const v = Number(process.env[name]);
    return process.env[name] && Number.isFinite(v) && v > 0 ? v : undefined;
  };
  return { maxTokens: num("LLM_PROVER_MAX_TOKENS"), timeoutMs: num("LLM_PROVER_TIMEOUT_MS") };
}

/** Settings for native prover calls: long chain-of-thought output needs room and time. */
export function nativeProverSettings(): { maxTokens: number; timeoutMs: number; temperature?: number } {
  const num = (name: string) => {
    const v = Number(process.env[name]);
    return process.env[name] && Number.isFinite(v) && v > 0 ? v : undefined;
  };
  return {
    maxTokens: num("LLM_PROVER_MAX_TOKENS") ?? 16_384,
    timeoutMs: num("LLM_PROVER_TIMEOUT_MS") ?? 600_000,
    temperature: num("LLM_PROVER_TEMPERATURE"),
  };
}

/**
 * Role for prover-side calls that use our chat prompts (sketch skeletons, one tactic per goal):
 * a native prover is trained only on whole proofs and answers with a long plan, so those calls
 * go to the general chain when the prover is native.
 */
export function chatProverRole(): ModelRole {
  return proverPromptStyle() === "native" ? "general" : "prover";
}
