import { z } from "zod";

type ChatMessage = { role: "system" | "user" | "assistant"; content: string };
// No-argument async callbacks are also compatible. Callers own authorization
// checks and safe guard errors; this signal cancels their shared dispatch budget.
export type BeforeQwenDispatch = (signal: AbortSignal) => Promise<void>;
export type QwenErrorCode =
  | "QWEN_UNAVAILABLE"
  | "QWEN_BUSY"
  | "QWEN_TIMEOUT"
  | "QWEN_INVALID_INPUT"
  | "QWEN_INVALID_RESPONSE";
const SAFE_ERRORS: Record<QwenErrorCode, string> = {
  QWEN_UNAVAILABLE:
    "Qwen is unavailable. Continue your research manually and try again later.",
  QWEN_BUSY: "Qwen is busy. Please wait a few seconds and try again.",
  QWEN_TIMEOUT:
    "Qwen timed out. Your research can continue without AI; please try again later.",
  QWEN_INVALID_INPUT:
    "This Qwen request is too large or invalid. Shorten the context and try again.",
  QWEN_INVALID_RESPONSE:
    "Qwen returned an unusable response. Please try again later.",
};
export class QwenProviderError extends Error {
  readonly retryAfterSeconds: number | undefined;
  constructor(readonly code: QwenErrorCode) {
    super(SAFE_ERRORS[code]);
    this.name = "QwenProviderError";
    this.retryAfterSeconds = code === "QWEN_BUSY" ? 5 : undefined;
  }
}

const MAX_INPUT_CHARS = 16_000;
const MAX_MESSAGE_BYTES = 64 * 1024;
const MAX_REQUEST_BYTES = 128 * 1024;
const MAX_RESPONSE_BYTES = 128 * 1024;
const MAX_OUTPUT_CHARS = 16_000;
const MAX_HISTORY_MESSAGES = 8;
// A small extra window recovers whole turns across dangling boundary rows.
const HISTORY_SCAN_MESSAGES = MAX_HISTORY_MESSAGES + 2;
// Covers the bounded model identifier and fixed callQwen request envelope.
const REQUEST_ENVELOPE_RESERVE_BYTES = 1024;
const REACHABILITY_TTL_MS = 60_000;

function boundedInteger(
  value: string | undefined,
  fallback: number,
  min: number,
  max: number
) {
  const parsed = Number(value);
  return value?.trim() && Number.isInteger(parsed)
    ? Math.max(min, Math.min(max, parsed))
    : fallback;
}

// This is an alias allowlist, NOT proof of model ancestry or model artifacts.
// The intended custom Ollama alias is explicitly allowed; unrelated names containing
// "qwen" are not. Operators must independently inspect the deployed model artifacts.
function isQwenAlias(model: string) {
  if (model === "sky-qwen-guide") return true;
  const alias = model.toLowerCase().replace(/^qwen\//, "");
  // Standard chat-family aliases, optional parameter size / instruction variant,
  // and Ollama tags. Arbitrary custom "qwen-something" names are not admitted.
  return /^(?:qwen|qwen2|qwen2\.5(?:-coder|-math|-vl)?|qwen3(?:-coder|-vl|-next)?)(?:-\d+(?:\.\d+)?b(?:-a\d+b)?)?(?:-(?:instruct|thinking|base|chat))?(?:-\d{4})?(?::[a-z0-9][a-z0-9._-]*)?$/.test(
    alias
  );
}
function normalizeEndpoint(value: string) {
  try {
    if (!value || value.length > 2048 || value !== value.trim()) return null;
    const url = new URL(value);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      return null;
    // HTTP is opt-in only for controlled local services, never public hosts.
    const localHost = [
      "localhost",
      "127.0.0.1",
      "[::1]",
      "ollama",
      "host.docker.internal",
    ].includes(url.hostname.toLowerCase());
    if (
      url.protocol === "http:" &&
      !(localHost && process.env.QWEN_ALLOW_LOCAL_HTTP === "true")
    )
      return null;
    const path = url.pathname.replace(/\/+$/, "");
    if (path === "") url.pathname = "/v1/chat/completions";
    else if (path.endsWith("/v1")) url.pathname = `${path}/chat/completions`;
    else if (path.endsWith("/chat/completions")) url.pathname = path;
    else return null;
    return url.toString();
  } catch {
    return null;
  }
}
function configuration() {
  const rawEndpoint =
    process.env.QWEN_BASE_URL || process.env.OLLAMA_BASE_URL || "";
  const rawModel = process.env.QWEN_MODEL || process.env.OLLAMA_MODEL || "";
  // Invalid identifiers must not become a vehicle for leaking URLs/credentials in status.
  const model = /^[a-z0-9][a-z0-9._:/-]{0,159}$/i.test(rawModel)
    ? rawModel
    : null;
  const endpoint = normalizeEndpoint(rawEndpoint);
  const modelAliasAllowed = Boolean(model && isQwenAlias(model));
  const key = process.env.QWEN_API_KEY || "";
  const keyValid = key.length <= 4096 && !/[\r\n]/.test(key);
  return {
    endpoint,
    model,
    endpointConfigured: Boolean(rawEndpoint),
    modelConfigured: Boolean(rawModel),
    modelAliasAllowed,
    configured: Boolean(endpoint && modelAliasAllowed && keyValid),
    key,
    id: JSON.stringify([endpoint, model]),
    timeoutMs: boundedInteger(
      process.env.QWEN_TIMEOUT_MS,
      30_000,
      1000,
      30_000
    ),
    maxActive: boundedInteger(process.env.QWEN_MAX_ACTIVE, 2, 1, 4),
    maxQueue: boundedInteger(process.env.QWEN_MAX_QUEUE, 8, 0, 16),
    queueTimeoutMs: boundedInteger(
      process.env.QWEN_QUEUE_TIMEOUT_MS,
      5000,
      250,
      10_000
    ),
  };
}
let activeRequests = 0;
type Waiting = {
  resolve: () => void;
  reject: (error: QwenProviderError) => void;
  timer: ReturnType<typeof setTimeout>;
  maxActive: number;
};
const waiting: Waiting[] = [];
let lastObservation: {
  id: string;
  at: number;
  reachable: boolean;
  responseModelReported: boolean;
  completionValidated: boolean;
} | null = null;

export function conciergeProviderStatus() {
  const config = configuration();
  const observation =
    lastObservation?.id === config.id &&
    Date.now() - lastObservation.at < REACHABILITY_TTL_MS
      ? lastObservation
      : null;
  return {
    provider: "qwen-self-hosted",
    primaryModel: config.modelAliasAllowed ? config.model : null,
    fallbackModel: null,
    endpointConfigured: config.endpointConfigured,
    modelConfigured: config.modelConfigured,
    isQwenConfigured: config.configured,
    configured: config.configured,
    modelAliasAllowed: config.modelAliasAllowed,
    // Configured names and even response.model cannot establish artifact provenance.
    ready: false,
    provenance: "unverified" as const,
    modelIdentityVerified: false,
    reachability: observation
      ? observation.reachable
        ? "reachable"
        : "unreachable"
      : "not_verified",
    reachabilityCheckedAt: observation
      ? new Date(observation.at).toISOString()
      : null,
    responseModelReported: observation?.responseModelReported ?? false,
    lastCompletionValidated: observation?.completionValidated ?? false,
    activeRequests,
    queuedRequests: waiting.length,
    limits: {
      maxActive: config.maxActive,
      maxQueue: config.maxQueue,
      timeoutMs: config.timeoutMs,
      queueTimeoutMs: config.queueTimeoutMs,
    },
  };
}

async function acquire(config: ReturnType<typeof configuration>) {
  if (activeRequests < config.maxActive && waiting.length === 0) {
    activeRequests++;
    return;
  }
  if (waiting.length >= config.maxQueue)
    throw new QwenProviderError("QWEN_BUSY");
  await new Promise<void>((resolve, reject) => {
    const entry: Waiting = {
      resolve,
      reject,
      maxActive: config.maxActive,
      timer: setTimeout(() => {
        const index = waiting.indexOf(entry);
        if (index !== -1) waiting.splice(index, 1);
        reject(new QwenProviderError("QWEN_BUSY"));
      }, config.queueTimeoutMs),
    };
    waiting.push(entry);
  });
}
function release() {
  activeRequests--;
  const next = waiting[0];
  if (next && activeRequests < next.maxActive) {
    waiting.shift();
    clearTimeout(next.timer);
    activeRequests++;
    next.resolve();
  }
}
function input<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new QwenProviderError("QWEN_INVALID_INPUT");
  return parsed.data;
}
const contentSchema = z.string().trim().min(1).max(MAX_OUTPUT_CHARS);
const completionSchema = z.object({
  model: z.string().min(1).max(160).optional(),
  choices: z
    .array(
      z.object({
        // Missing metadata remains compatible; explicit incomplete/tool/filtered
        // answers must never be persisted or charged as validated completions.
        finish_reason: z.literal("stop").optional(),
        message: z.object({
          content: z.union([
            contentSchema,
            z
              .array(
                z
                  .object({
                    type: z.literal("text").optional(),
                    text: z.string().max(MAX_OUTPUT_CHARS),
                  })
                  .strict()
              )
              .min(1)
              .max(32),
          ]),
        }),
      })
    )
    .min(1)
    .max(4),
});
async function boundedResponseText(response: Response, signal: AbortSignal) {
  const declared = response.headers.get("content-length");
  if (
    declared &&
    (!/^\d+$/.test(declared) || Number(declared) > MAX_RESPONSE_BYTES)
  ) {
    void response.body?.cancel().catch(() => {});
    throw new QwenProviderError("QWEN_INVALID_RESPONSE");
  }
  if (!response.body) throw new QwenProviderError("QWEN_INVALID_RESPONSE");
  const reader = response.body.getReader();
  let size = 0;
  const chunks: Uint8Array[] = [];
  const cancel = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    if (signal.aborted) throw new QwenProviderError("QWEN_TIMEOUT");
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_RESPONSE_BYTES)
        throw new QwenProviderError("QWEN_INVALID_RESPONSE");
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString("utf8");
  } finally {
    signal.removeEventListener("abort", cancel);
    // Cancellation must never extend the request deadline if a provider stalls.
    cancel();
  }
}

async function callQwen<T = string>(
  prepareMessages: () => ChatMessage[],
  maxTokens: number,
  validate: (text: string) => T = text => text as T,
  beforeDispatch?: BeforeQwenDispatch
) {
  const config = configuration();
  if (!config.configured || !config.endpoint || !config.model)
    throw new QwenProviderError("QWEN_UNAVAILABLE");
  await acquire(config);
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadlineAt = Date.now() + config.timeoutMs;
  let guardFailure: { error: unknown } | undefined;
  let dispatched = false;
  const checkDeadline = () => {
    if (controller.signal.aborted || Date.now() >= deadlineAt) {
      controller.abort();
      throw new QwenProviderError("QWEN_TIMEOUT");
    }
  };
  // Observe only actual user-requested inference. Health never triggers an inference.
  const observation = {
    id: config.id,
    at: Date.now(),
    reachable: false,
    responseModelReported: false,
    completionValidated: false,
  };
  try {
    // Start the deadline before invoking the guard, not just before fetch.
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new QwenProviderError("QWEN_TIMEOUT"));
      }, config.timeoutMs);
    });
    const work = async () => {
      checkDeadline();
      if (beforeDispatch) {
        try {
          await beforeDispatch(controller.signal);
        } catch (error) {
          // Preserve authorization/error categories for router fallback/refund.
          // Provider exceptions below still undergo the existing sanitization.
          guardFailure = { error };
          throw error;
        }
      }
      // A timed-out guard may ignore cancellation and resolve later. It must
      // never copy content or start a late fetch after the active slot is freed.
      checkDeadline();
      const messages = prepareMessages();
      input(
        z
          .array(
            z
              .object({
                role: z.enum(["system", "user", "assistant"]),
                content: z.string().min(1).max(MAX_INPUT_CHARS),
              })
              .strict()
          )
          .min(2)
          .max(10),
        messages
      );
      if (
        messages.reduce(
          (size, message) => size + Buffer.byteLength(message.content),
          0
        ) > MAX_MESSAGE_BYTES
      )
        throw new QwenProviderError("QWEN_INVALID_INPUT");
      const body = JSON.stringify({
        model: config.model,
        messages,
        max_tokens: maxTokens,
        temperature: 0.2,
        stream: false,
      });
      if (Buffer.byteLength(body) > MAX_REQUEST_BYTES)
        throw new QwenProviderError("QWEN_INVALID_INPUT");
      const headers: Record<string, string> = {
        "content-type": "application/json",
      };
      if (config.key) headers.authorization = `Bearer ${config.key}`;
      // No async gap between authorization, synchronous preparation and fetch.
      checkDeadline();
      dispatched = true;
      const response = await fetch(config.endpoint!, {
        method: "POST",
        headers,
        body,
        signal: controller.signal,
        redirect: "error",
      });
      if (controller.signal.aborted) {
        void response.body?.cancel().catch(() => {});
        throw new QwenProviderError("QWEN_TIMEOUT");
      }
      observation.reachable = true;
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        throw new QwenProviderError("QWEN_UNAVAILABLE");
      }
      const raw = await boundedResponseText(response, controller.signal);
      let payload: unknown;
      try {
        payload = JSON.parse(raw);
      } catch {
        throw new QwenProviderError("QWEN_INVALID_RESPONSE");
      }
      const parsed = completionSchema.safeParse(payload);
      if (!parsed.success) throw new QwenProviderError("QWEN_INVALID_RESPONSE");
      observation.responseModelReported = parsed.data.model !== undefined;
      if (parsed.data.model !== undefined && parsed.data.model !== config.model)
        throw new QwenProviderError("QWEN_INVALID_RESPONSE");
      const content = parsed.data.choices[0].message.content;
      const text =
        typeof content === "string"
          ? content
          : content
              .map(part => part.text)
              .join("\n")
              .trim();
      const output = contentSchema.safeParse(text);
      if (!output.success) throw new QwenProviderError("QWEN_INVALID_RESPONSE");
      const validated = validate(output.data);
      observation.completionValidated = true;
      return validated;
    };
    return await Promise.race([work(), timeout]);
  } catch (error) {
    // Never attach a provider body, URL, key, cause or driver exception to this error.
    if (controller.signal.aborted) throw new QwenProviderError("QWEN_TIMEOUT");
    if (guardFailure) throw guardFailure.error;
    throw error instanceof QwenProviderError
      ? error
      : new QwenProviderError("QWEN_UNAVAILABLE");
  } finally {
    clearTimeout(timer);
    controller.abort();
    if (dispatched) lastObservation = { ...observation, at: Date.now() };
    release();
  }
}
function parseJson<T>(text: string, schema: z.ZodType<T>): T {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i, "$1")
    .trim();
  let value: unknown;
  try {
    value = JSON.parse(cleaned);
  } catch {
    throw new QwenProviderError("QWEN_INVALID_RESPONSE");
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new QwenProviderError("QWEN_INVALID_RESPONSE");
  return parsed.data;
}

export async function evaluateFocus(
  focus: string,
  beforeDispatch?: BeforeQwenDispatch
) {
  return callQwen(
    () => {
      focus = input(z.string().trim().min(2).max(160), focus);
      return [
        {
          role: "system",
          content:
            "You are SKY's focus-confirmation validator. Decide only whether the user's proposed focus is a legitimate research area. Do not brainstorm, expand, recommend a topic, or write an essay. Accept real academic, scientific, technical, social-science, humanities, design, or interdisciplinary areas. Reject spam, jokes, insults, random characters, advertising, and meaningless strings. Return only compact JSON with no explanation outside the object.",
        },
        {
          role: "user",
          content: `Evaluate this proposed focus: ${focus}\nReturn exactly {"valid":true|false,"normalizedFocus":"...","reason":"one short sentence"}.`,
        },
      ];
    },
    600,
    raw =>
      parseJson(
        raw,
        z
          .object({
            valid: z.boolean(),
            normalizedFocus: z.string().trim().min(1).max(160),
            reason: z.string().trim().min(1).max(500),
          })
          .strict()
          .refine(
            value =>
              !value.valid ||
              (value.normalizedFocus.length >= 2 &&
                value.normalizedFocus.toLowerCase() !== "unassigned")
          )
      ),
    beforeDispatch
  );
}

export async function reviewFeedback(
  article: { title: string; abstract: string; body: string },
  comment: string,
  beforeDispatch?: BeforeQwenDispatch
) {
  const result = await callQwen(
    () => {
      article = input(
        z
          .object({
            title: z.string().max(240),
            abstract: z.string().max(10_000),
            body: z.string().max(500_000),
          })
          .strict(),
        article
      );
      comment = input(z.string().trim().min(1).max(4000), comment);
      return [
        {
          role: "system",
          content:
            "You review feedback on student research. Constructive feedback identifies something specific, explains why it matters, and suggests a testable next step. Reject vague praise, insults, personal attacks, spam, or comments unrelated to the work. Return only compact JSON with no explanation outside the object.",
        },
        {
          role: "user",
          content: `Article title: ${article.title}\nArticle context: ${article.abstract}\n${article.body.slice(0, 1800)}\n\nFeedback: ${comment}\nReturn exactly {"approved":true|false,"score":0-100,"reason":"one short sentence explaining the decision"}.`,
        },
      ];
    },
    600,
    raw =>
      parseJson(
        raw,
        z
          .object({
            approved: z.boolean(),
            score: z.number().min(0).max(100),
            reason: z.string().trim().min(1).max(500),
          })
          .strict()
      ),
    beforeDispatch
  );
  return { ...result, approved: result.approved && result.score >= 60 };
}

export async function conciergeReply(
  history: Array<{ role: "user" | "assistant"; content: string }>,
  prompt: string,
  beforeDispatch?: BeforeQwenDispatch
) {
  return callQwen(
    () => {
      prompt = input(z.string().trim().min(1).max(MAX_INPUT_CHARS), prompt);
      if (!Array.isArray(history))
        throw new QwenProviderError("QWEN_INVALID_INPUT");
      const recent = input(
        z
          .array(
            z
              .object({
                role: z.enum(["user", "assistant"]),
                content: z.string().min(1).max(MAX_INPUT_CHARS),
              })
              .strict()
          )
          .max(HISTORY_SCAN_MESSAGES),
        history.slice(-HISTORY_SCAN_MESSAGES)
      );
      const system: ChatMessage = {
        role: "system",
        content:
          "You are SKY Concierge, a guide-only research coach for self-directed high-school and early-university students. Never invent research ideas for the user, never turn a vague prompt into a new topic on your own, and never write a full essay, paper, literature review, or submission-ready section. Use the user's own idea as the starting point. Ask one or two clarifying questions, identify assumptions, suggest a method or next test, and offer outlines or sentence starters only when requested. You may explain concepts briefly, but keep the user doing the thinking and writing. Do not pretend to be a credentialed expert, do not fabricate sources, and do not publish on the user's behalf. Respond directly to the latest message and finish every response completely.",
      };
      const current: ChatMessage = { role: "user", content: prompt };
      let bytes =
        Buffer.byteLength(system.content, "utf8") +
        Buffer.byteLength(prompt, "utf8");
      if (bytes > MAX_MESSAGE_BYTES)
        throw new QwenProviderError("QWEN_INVALID_INPUT");
      const fitted: ChatMessage[] = [];
      // Only adjacent user/assistant pairs are complete turns. Keep a newest
      // suffix, never an orphan answer, partial turn, or sliced historical text.
      for (
        let i = recent.length - 1;
        i > 0 && fitted.length < MAX_HISTORY_MESSAGES;
        i--
      ) {
        if (recent[i].role !== "assistant" || recent[i - 1].role !== "user")
          continue;
        const pair = [recent[i - 1], recent[i]];
        const pairBytes = pair.reduce(
          (size, message) => size + Buffer.byteLength(message.content, "utf8"),
          0
        );
        const candidate = [system, ...pair, ...fitted, current];
        if (
          bytes + pairBytes > MAX_MESSAGE_BYTES ||
          Buffer.byteLength(JSON.stringify(candidate), "utf8") >
            MAX_REQUEST_BYTES - REQUEST_ENVELOPE_RESERVE_BYTES
        )
          break;
        fitted.unshift(...pair);
        bytes += pairBytes;
        i--;
      }
      return [system, ...fitted, current];
    },
    900,
    undefined,
    beforeDispatch
  );
}
