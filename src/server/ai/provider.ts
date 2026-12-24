import Anthropic from "@anthropic-ai/sdk";
import { jsonSchemaOutputFormat } from "@anthropic-ai/sdk/helpers/json-schema";
import { getConfig, type Config } from "@/server/lib/config";
import { logger } from "@/server/lib/logger";
import { recordAiCall, recordAiTokens } from "@/server/lib/metrics";

/**
 * The AI provider adapter (§8 M6): `complete({ system, user, json?, maxTokens, timeoutMs })`.
 * The provider is chosen by env: groq, gemini, openrouter (§8 M6) or anthropic (Claude, the
 * user's decision 7 in docs/PHASES.md); "mock" for tests. AI keys never leave the server.
 * The fast model does commentary, moderation and innings summaries; the smart model does Ask.
 */

export type ModelTier = "fast" | "smart";

/** A flat JSON Schema object for a strict JSON answer (all the AI features need). */
export type JsonObjectSchema = {
  type: "object";
  properties: Record<
    string,
    { type: "string" | "boolean" | "number" | "integer"; description?: string }
  >;
  required: string[];
  additionalProperties: false;
};

export interface CompleteRequest {
  /** For the token-usage log (§8 M6: "log token usage per feature"). */
  feature: string;
  tier: ModelTier;
  system: string;
  user: string;
  /** Ask for a JSON object matching this schema; `text` is then the JSON. */
  json?: JsonObjectSchema;
  maxTokens: number;
  timeoutMs: number;
  signal?: AbortSignal;
  /**
   * How hard the model thinks, where the provider supports it (Claude). Default: low for the
   * fast tier, medium for the smart one. Ask uses low: two calls must fit in 8 s.
   */
  effort?: "low" | "medium" | "high";
}

export interface CompleteResult {
  text: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

/** No key configured: callers use their fallback straight away. */
export class AiUnavailableError extends Error {
  constructor() {
    super("No AI provider is configured");
    this.name = "AiUnavailableError";
  }
}

/** The model declined (e.g. a safety refusal) or returned nothing usable. */
export class AiNoAnswerError extends Error {
  constructor(
    reason: string,
    /** What it cost anyway: a refused or cut-off answer is still billed. */
    readonly usage?: { model: string; inputTokens: number; outputTokens: number },
  ) {
    super(`The AI gave no usable answer: ${reason}`);
    this.name = "AiNoAnswerError";
  }
}

export interface AiProvider {
  readonly name: string;
  modelFor(tier: ModelTier): string;
  complete(request: CompleteRequest & { model: string }): Promise<CompleteResult>;
}

/** Used when AI_MODEL_FAST / AI_MODEL_SMART are blank. */
export const DEFAULT_MODELS: Record<
  Exclude<Config["AI_PROVIDER"], "mock">,
  Record<ModelTier, string>
> = {
  anthropic: { fast: "claude-haiku-5-5", smart: "claude-opus-5-5" },
  groq: { fast: "llama-3.1-8b-instant", smart: "llama-3.3-70b-versatile" },
  gemini: { fast: "gemini-2.5-flash-lite", smart: "gemini-2.5-flash" },
  openrouter: {
    fast: "meta-llama/llama-3.1-8b-instruct",
    smart: "meta-llama/llama-3.3-70b-instruct",
  },
};

function chooseModels(config: Config, defaults: Record<ModelTier, string>) {
  return (tier: ModelTier) =>
    (tier === "fast" ? config.AI_MODEL_FAST : config.AI_MODEL_SMART) ?? defaults[tier];
}

/** Claude, through the official SDK. No SDK retries: callers have tight deadlines and fallbacks. */
export function anthropicProvider(config: Config): AiProvider {
  const client = new Anthropic({ apiKey: config.AI_API_KEY, maxRetries: 0 });
  return {
    name: "anthropic",
    modelFor: chooseModels(config, DEFAULT_MODELS.anthropic),
    async complete(request) {
      // Short, simple answers: Haiku runs without thinking. Models where thinking can't be
      // turned off (Opus 5.5, Sonnet 5.5) run at low effort, with room for it in max_tokens.
      const canSkipThinking = request.model.includes("haiku");
      const response = await client.messages.create(
        {
          model: request.model,
          max_tokens: canSkipThinking ? request.maxTokens : request.maxTokens + 4_000,
          system: request.system,
          messages: [{ role: "user", content: request.user }],
          ...(canSkipThinking ? { thinking: { type: "disabled" as const } } : {}),
          output_config: {
            effort: request.effort ?? (request.tier === "fast" ? "low" : "medium"),
            ...(request.json ? { format: jsonSchemaOutputFormat(request.json) } : {}),
          },
        },
        { timeout: request.timeoutMs, maxRetries: 0, signal: request.signal },
      );
      const usage = {
        model: response.model,
        inputTokens: response.usage.input_tokens,
        outputTokens: response.usage.output_tokens,
      };
      if (response.stop_reason === "refusal") throw new AiNoAnswerError("refused", usage);
      if (response.stop_reason === "max_tokens") throw new AiNoAnswerError("cut off", usage);
      const text = response.content
        .flatMap((block) => (block.type === "text" ? [block.text] : []))
        .join("")
        .trim();
      return { text, ...usage };
    },
  };
}

/** Groq and OpenRouter speak the OpenAI-style chat completions API. */
function chatCompletionsProvider(
  config: Config,
  name: "groq" | "openrouter",
  url: string,
): AiProvider {
  return {
    name,
    modelFor: chooseModels(config, DEFAULT_MODELS[name]),
    async complete(request) {
      const res = await fetch(url, {
        method: "POST",
        signal: withDeadline(request.signal, request.timeoutMs),
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${config.AI_API_KEY}`,
        },
        body: JSON.stringify({
          model: request.model,
          max_tokens: request.maxTokens,
          messages: [
            {
              role: "system",
              content: request.json
                ? `${request.system}\nReply with only a JSON object matching this schema: ${JSON.stringify(request.json)}`
                : request.system,
            },
            { role: "user", content: request.user },
          ],
          ...(request.json ? { response_format: { type: "json_object" } } : {}),
        }),
      });
      if (!res.ok) throw new Error(`${name} answered ${res.status}`);
      const data = (await res.json()) as {
        model?: string;
        choices?: Array<{ message?: { content?: string }; finish_reason?: string }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const choice = data.choices?.[0];
      const usage = {
        model: data.model ?? request.model,
        inputTokens: data.usage?.prompt_tokens ?? 0,
        outputTokens: data.usage?.completion_tokens ?? 0,
      };
      if (choice?.finish_reason === "length") throw new AiNoAnswerError("cut off", usage);
      return { text: (choice?.message?.content ?? "").trim(), ...usage };
    },
  };
}

function geminiProvider(config: Config): AiProvider {
  return {
    name: "gemini",
    modelFor: chooseModels(config, DEFAULT_MODELS.gemini),
    async complete(request) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(request.model)}:generateContent`;
      const res = await fetch(url, {
        method: "POST",
        signal: withDeadline(request.signal, request.timeoutMs),
        headers: { "Content-Type": "application/json", "x-goog-api-key": config.AI_API_KEY ?? "" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: request.system }] },
          contents: [{ role: "user", parts: [{ text: request.user }] }],
          generationConfig: {
            maxOutputTokens: request.maxTokens,
            ...(request.json
              ? { responseMimeType: "application/json", responseJsonSchema: request.json }
              : {}),
          },
        }),
      });
      if (!res.ok) throw new Error(`gemini answered ${res.status}`);
      const data = (await res.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> };
          finishReason?: string;
        }>;
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
      };
      const candidate = data.candidates?.[0];
      const usage = {
        model: request.model,
        inputTokens: data.usageMetadata?.promptTokenCount ?? 0,
        outputTokens: data.usageMetadata?.candidatesTokenCount ?? 0,
      };
      if (candidate?.finishReason === "SAFETY") throw new AiNoAnswerError("refused", usage);
      if (candidate?.finishReason === "MAX_TOKENS") throw new AiNoAnswerError("cut off", usage);
      return {
        text: (candidate?.content?.parts ?? [])
          .map((p) => p.text ?? "")
          .join("")
          .trim(),
        ...usage,
      };
    },
  };
}

/**
 * Tests only. Answers after AI_MOCK_DELAY_MS with a canned reply: for JSON requests, a value
 * matching the schema's field names (moderation: allowed unless the text says "mock-block").
 */
/** The mock's tool choice for Ask: a few keywords, enough for tests and local runs. */
function mockAskPick(user: string): { tool: string; argsJson: string } {
  const question = user.toLowerCase();
  if (/rain|weather|win|baarish|बारिश/.test(question)) return { tool: "none", argsJson: "{}" };
  if (question.includes("mock-badtool")) return { tool: "getWeather", argsJson: "{}" };
  if (/top scorer|most runs/.test(question)) return { tool: "getTopScorers", argsJson: '{"n":3}' };
  if (/need|required/.test(question)) return { tool: "getRequiredRate", argsJson: "{}" };
  return { tool: "getScore", argsJson: "{}" };
}

export function mockProvider(delayMs: number): AiProvider {
  return {
    name: "mock",
    modelFor: (tier) => `mock-${tier}`,
    async complete(request) {
      await sleep(delayMs, request.signal);
      const text =
        request.feature === "summary"
          ? JSON.stringify({
              summary: "A gripping innings from start to finish.",
              highlight1: "The batters attacked from the first over.",
              highlight2: "The bowlers fought back in the middle overs.",
              highlight3: "The crowd loved every moment.",
            })
          : request.feature === "ask-pick"
            ? JSON.stringify(mockAskPick(request.user))
            : request.feature === "ask-answer"
              ? request.user.includes("mock-badnumbers")
                ? "They have scored 98765 runs."
                : "Here's the latest from this match."
              : request.json
                ? JSON.stringify(
                    request.user.includes("mock-block")
                      ? { allowed: false, reason: "mock block" }
                      : { allowed: true, reason: "" },
                  )
                : "What a moment in this match!";
      return { text, model: request.model, inputTokens: 0, outputTokens: 0 };
    },
  };
}

function createProvider(config: Config): AiProvider | null {
  if (config.AI_PROVIDER === "mock") return mockProvider(config.AI_MOCK_DELAY_MS);
  if (!config.AI_API_KEY) return null;
  switch (config.AI_PROVIDER) {
    case "anthropic":
      return anthropicProvider(config);
    case "groq":
      return chatCompletionsProvider(
        config,
        "groq",
        "https://api.groq.com/openai/v1/chat/completions",
      );
    case "openrouter":
      return chatCompletionsProvider(
        config,
        "openrouter",
        "https://openrouter.ai/api/v1/chat/completions",
      );
    case "gemini":
      return geminiProvider(config);
  }
}

/** One provider per process (route handlers are bundled apart from server.ts). */
const globalForAi = globalThis as typeof globalThis & { __krikbuzzAi?: AiProvider | null };

export function getProvider(): AiProvider | null {
  if (globalForAi.__krikbuzzAi === undefined)
    globalForAi.__krikbuzzAi = createProvider(getConfig());
  return globalForAi.__krikbuzzAi;
}

/** Tests: use this provider (or none) instead of the one from env. */
export function setProvider(provider: AiProvider | null | undefined): void {
  globalForAi.__krikbuzzAi = provider;
}

/**
 * Asks the configured model. Always finishes within `timeoutMs` (a hard deadline on top of the
 * provider's own), logs tokens per feature, and throws on any failure: every caller has a
 * fallback and must use it.
 */
export async function complete(request: CompleteRequest): Promise<CompleteResult> {
  const provider = getProvider();
  if (!provider) throw new AiUnavailableError();
  const model = provider.modelFor(request.tier);
  const controller = new AbortController();
  const stop = () => controller.abort();
  request.signal?.addEventListener("abort", stop, { once: true });
  const started = Date.now();
  let ok = false;
  const logTokens = (used: { model: string; inputTokens: number; outputTokens: number }) => {
    recordAiTokens(request.feature, used.inputTokens, used.outputTokens);
    logger.info(
      {
        feature: request.feature,
        provider: provider.name,
        model: used.model,
        inputTokens: used.inputTokens,
        outputTokens: used.outputTokens,
        ms: Date.now() - started,
      },
      "ai tokens",
    );
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      provider.complete({ ...request, model, signal: controller.signal }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error(`${request.feature}: the AI took longer than ${request.timeoutMs} ms`));
        }, request.timeoutMs);
      }),
    ]);
    logTokens(result);
    if (!result.text) throw new AiNoAnswerError("empty");
    ok = true;
    return result;
  } catch (error) {
    if (error instanceof AiNoAnswerError && error.usage) logTokens(error.usage);
    throw error;
  } finally {
    recordAiCall(request.feature, Date.now() - started, ok);
    clearTimeout(timer);
    request.signal?.removeEventListener("abort", stop);
  }
}

function withDeadline(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const deadline = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, deadline]) : deadline;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error("aborted"));
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(new Error("aborted"));
      },
      { once: true },
    );
  });
}
