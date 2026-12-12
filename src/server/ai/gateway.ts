import Anthropic from "@anthropic-ai/sdk";
import type { ZodType } from "zod";
import { HttpError } from "../http.js";

/**
 * All model calls go through Netlify AI Gateway. Inside a Netlify Function the gateway injects
 * ANTHROPIC_API_KEY and ANTHROPIC_BASE_URL, so the stock Anthropic SDK talks to the gateway with no keys of ours.
 */
export type ModelTier = "fast" | "writer";
export type LlmCall = { tier: ModelTier; system: string; user: string; maxTokens: number };
export type Llm = (call: LlmCall) => Promise<string>;

/** A model call that failed. Answers 503 so the front end can say "AI is unavailable, try again" rather than show a crash. */
export class AiError extends HttpError {
  constructor(message: string, public cause?: unknown) {
    super(503, "ai_unavailable", message);
  }
}

export function modelFor(tier: ModelTier) {
  return tier === "fast"
    ? process.env.AFTERBUILD_MODEL_FAST || "claude-haiku-4-5"
    : process.env.AFTERBUILD_MODEL_WRITER || "claude-sonnet-5-5";
}

let client: Anthropic | undefined;

const gatewayLlm: Llm = async ({ tier, system, user, maxTokens }) => {
  if (!process.env.ANTHROPIC_API_KEY) {
    throw new AiError(
      "Netlify AI Gateway is not available here. On Netlify it needs one production deploy first; locally run `netlify dev`.");
  }
  client ??= new Anthropic();
  try {
    const msg = await client.messages.create({
      model: modelFor(tier),
      max_tokens: maxTokens,
      system,
      messages: [{ role: "user", content: user }],
    }, {
      // Give up before the function itself is cut off, so the step can record the failure and the build moves on.
      timeout: Number(process.env.AFTERBUILD_AI_TIMEOUT_MS) || 8000,
      maxRetries: 0,
    });
    return msg.content.map((b) => (b.type === "text" ? b.text : "")).join("");
  } catch (e: any) {
    throw new AiError(`AI Gateway call failed: ${e?.status ?? ""} ${e?.message ?? String(e)}`.trim(), e);
  }
};

let current: Llm = gatewayLlm;

/** Tests swap in a fake model. */
export function setLlm(fn: Llm | null) {
  current = fn ?? gatewayLlm;
}

export const PROMPT_RULES = [
  "Return only one JSON object that matches the schema. No prose, no code fences.",
  "Never quote more than one short sentence from a private chat.",
  "If the data is too thin to support a claim, say \"not enough data\" instead of guessing.",
  "Use numbers exactly as given. Never invent or recompute numbers.",
  "Be plain and kind; the reader is the founder. Never insulting.",
].join("\n- ");

function extractJson(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  const start = t.indexOf("{");
  const end = t.lastIndexOf("}");
  if (start < 0 || end < start) throw new AiError("Model reply had no JSON object.");
  try {
    return JSON.parse(t.slice(start, end + 1));
  } catch {
    throw new AiError("Model reply was not valid JSON.");
  }
}

/** One call, strict JSON validated against a zod schema. One retry that tells the model what was wrong. */
export async function llmJson<T>(call: LlmCall, schema: ZodType<T>): Promise<T> {
  const system = `${call.system}\n\nRules:\n- ${PROMPT_RULES}`;
  let lastErr = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const user = attempt === 0 ? call.user
      : `${call.user}\n\nYour previous reply was rejected: ${lastErr}. Reply again with JSON that matches the schema exactly.`;
    let text: string;
    try {
      text = await current({ ...call, system, user });
    } catch (e: any) {
      // Any failure reaching the model is an AI failure, so optional steps can record it and move on.
      throw e instanceof AiError ? e : new AiError(`AI Gateway call failed: ${e?.message ?? String(e)}`, e);
    }
    try {
      const parsed = schema.safeParse(extractJson(text));
      if (parsed.success) return parsed.data;
      lastErr = parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    } catch (e: any) {
      lastErr = e.message;
    }
  }
  throw new AiError(`Model output did not match the schema after a retry: ${lastErr}`);
}
