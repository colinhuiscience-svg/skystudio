type ChatMessage = { role: "system" | "user" | "assistant"; content: string };
const EXPLICIT_QWEN_URL = process.env.QWEN_BASE_URL || process.env.OLLAMA_BASE_URL;
const QWEN_URL = EXPLICIT_QWEN_URL || "http://ollama:11434/v1/chat/completions";
const QWEN_MODEL = process.env.QWEN_MODEL || process.env.OLLAMA_MODEL || "sky-qwen-guide";

export function conciergeProviderStatus() {
  return { provider: "qwen-self-hosted", primaryModel: QWEN_MODEL, endpointConfigured: Boolean(EXPLICIT_QWEN_URL), modelConfigured: Boolean(process.env.QWEN_MODEL || process.env.OLLAMA_MODEL), fallbackModel: null, isQwenConfigured: Boolean(EXPLICIT_QWEN_URL && (process.env.QWEN_MODEL || process.env.OLLAMA_MODEL)?.toLowerCase().includes("qwen")) };
}

async function callQwen(messages: ChatMessage[], maxTokens: number) {
  let response: Response;
  try {
    response = await fetch(QWEN_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model: QWEN_MODEL, messages, max_tokens: maxTokens, temperature: 0.2, stream: false }) });
  } catch (error) {
    throw new Error(`Qwen endpoint unreachable: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!response.ok) throw new Error(`Qwen endpoint request failed: ${response.status} ${await response.text()}`);
  const payload = await response.json() as { choices?: Array<{ message?: { content?: unknown } }> };
  const content = payload?.choices?.[0]?.message?.content;
  const text = typeof content === "string" ? content : Array.isArray(content) ? content.filter(part => typeof part === "object" && part !== null && "text" in part).map(part => String((part as { text?: unknown }).text || "")).join("\n") : "";
  if (!text.trim()) throw new Error("Qwen endpoint returned no completion");
  return text.trim();
}

function parseJson<T>(text: string): T {
  const cleaned = text.replace(/```json|```/g, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("Qwen response was not JSON");
  return JSON.parse(cleaned.slice(start, end + 1)) as T;
}

export async function evaluateFocus(focus: string) {
  const raw = await callQwen([{ role: "system", content: "You are SKY's focus-confirmation validator. Decide only whether the user's proposed focus is a legitimate research area. Do not brainstorm, expand, recommend a topic, or write an essay. Accept real academic, scientific, technical, social-science, humanities, design, or interdisciplinary areas. Reject spam, jokes, insults, random characters, advertising, and meaningless strings. Return only compact JSON with no explanation outside the object." }, { role: "user", content: `Evaluate this proposed focus: ${focus}\nReturn exactly {"valid":true|false,"normalizedFocus":"...","reason":"one short sentence"}.` }], 600);
  const result = parseJson<{ valid?: boolean; normalizedFocus?: string; reason?: string }>(raw);
  return { valid: result.valid === true && Boolean(result.normalizedFocus?.trim()), normalizedFocus: (result.normalizedFocus || focus).trim().slice(0, 160), reason: (result.reason || "Focus reviewed by the self-hosted Qwen Concierge.").slice(0, 500) };
}

export async function reviewFeedback(article: { title: string; abstract: string; body: string }, comment: string) {
  const raw = await callQwen([{ role: "system", content: "You review feedback on student research. Constructive feedback identifies something specific, explains why it matters, and suggests a testable next step. Reject vague praise, insults, personal attacks, spam, or comments unrelated to the work. Return only compact JSON with no explanation outside the object." }, { role: "user", content: `Article title: ${article.title}\nArticle context: ${article.abstract}\n${article.body.slice(0, 1800)}\n\nFeedback: ${comment}\nReturn exactly {"approved":true|false,"score":0-100,"reason":"one short sentence explaining the decision"}.` }], 600);
  const result = parseJson<{ approved?: boolean; score?: number; reason?: string }>(raw);
  const score = Math.max(0, Math.min(100, Number(result.score) || 0));
  return { approved: result.approved === true && score >= 60, score, reason: (result.reason || "The self-hosted Qwen Concierge reviewed this response.").slice(0, 500) };
}

export async function conciergeReply(history: Array<{ role: "user" | "assistant"; content: string }>, prompt: string) {
  return callQwen([{ role: "system", content: "You are SKY Concierge, a guide-only research coach for self-directed high-school and early-university students. Never invent research ideas for the user, never turn a vague prompt into a new topic on your own, and never write a full essay, paper, literature review, or submission-ready section. Use the user's own idea as the starting point. Ask one or two clarifying questions, identify assumptions, suggest a method or next test, and offer outlines or sentence starters only when requested. You may explain concepts briefly, but keep the user doing the thinking and writing. Do not pretend to be a credentialed expert, do not fabricate sources, and do not publish on the user's behalf. Respond directly to the latest message and finish every response completely." }, ...history.slice(-8), { role: "user", content: prompt }], 900);
}
