import Anthropic from "@anthropic-ai/sdk";
import { withErrorReporting } from "./_shared/errors";
import {
  deviceIdFrom,
  header,
  ipHashFrom,
  json,
  logUsage,
  overLimit,
  type NetlifyEvent,
  type NetlifyResponse,
} from "./_shared/aiUsage";
import { isAllowedOrigin } from "./_shared/origins";
import { AI_TASKS, TaskInputError, costUsd, isAiTaskName, type TaskSpec, type TokenUsage } from "../../src/lib/ai/tasks";

/*
 * The app's route to Claude for planning and content (the trip chat has its own, trip-chat.ts).
 * The browser names a task from src/lib/ai/tasks.ts and sends that
 * task's structured input; the prompt, model and output cap are chosen here, so the endpoint can't
 * be used as a general-purpose Claude proxy. Every call is rate-limited per device and per IP and
 * logged with its token use and cost in the ai_usage table (see _shared/aiUsage.ts).
 *
 * The Origin allowlist and body size cap stay as a first, cheap filter: browsers always send Origin
 * on a cross-site POST, so they stop other websites; a script can fake Origin, which is what the
 * task registry and the rate limits are for.
 */

const MAX_BODY_BYTES = 200 * 1024;

// --- Handler -------------------------------------------------------------------------------------

let client: Anthropic | null = null;

const handle = async (event: NetlifyEvent): Promise<NetlifyResponse> => {
  const origin = header(event, "origin");
  if (!isAllowedOrigin(origin)) return json(403, { error: "Origin not allowed" });
  if ((event.body || "").length > MAX_BODY_BYTES) return json(413, { error: "Request too large" });
  if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });

  let parsed: { task?: unknown; input?: unknown; tripId?: unknown };
  try {
    parsed = JSON.parse(event.body || "");
  } catch {
    return json(400, { error: "Invalid JSON body" });
  }

  if (!isAiTaskName(parsed.task)) return json(400, { error: "Unknown task" });
  const taskName = parsed.task;
  const spec: TaskSpec = AI_TASKS[taskName];
  const input = parsed.input && typeof parsed.input === "object" && !Array.isArray(parsed.input) ? parsed.input : {};

  let request;
  try {
    request = spec.build(input as Record<string, unknown>, new Date());
  } catch (err) {
    if (err instanceof TaskInputError) return json(400, { error: `Invalid input for ${taskName}: ${err.message}` });
    throw err;
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return json(500, { error: "AI is not configured on the server" });

  const deviceId = deviceIdFrom(event);
  const ipHash = ipHashFrom(event);
  const limited = await overLimit(deviceId, ipHash);
  if (limited) {
    console.warn("[plan-agent] rate limited", { task: taskName, limit: limited });
    return json(429, { error: "Too many requests", code: "rate_limited", limit: limited }, origin);
  }

  const tripId = typeof parsed.tripId === "string" && parsed.tripId.length <= 64 ? parsed.tripId : null;
  const started = Date.now();
  const baseRow = { device_id: deviceId, ip_hash: ipHash, trip_id: tripId, task: taskName, model: spec.model };

  client ??= new Anthropic({ apiKey, timeout: 25_000, maxRetries: 0 });

  try {
    const message = await client.messages.create({
      model: spec.model,
      max_tokens: spec.maxTokens,
      // Cached so repeat calls of the same task (12 POI batches for one city, a chat's later turns)
      // read the prompt at a tenth of the price. Prompts under the model's minimum cacheable
      // length are simply not cached; that is harmless.
      system: [{ type: "text", text: request.system, cache_control: { type: "ephemeral" } }],
      messages: request.messages,
      ...(spec.effort ? { output_config: { effort: spec.effort } } : {}),
    });

    const usage = message.usage as TokenUsage;
    await logUsage({
      ...baseRow,
      input_tokens: usage.input_tokens,
      output_tokens: usage.output_tokens,
      cache_read_tokens: usage.cache_read_input_tokens || 0,
      cache_write_tokens: usage.cache_creation_input_tokens || 0,
      cost_usd: costUsd(spec.model, usage),
      duration_ms: Date.now() - started,
      status: "ok",
    });

    // Read text blocks by type: Haiku 5.5 can open with a thinking block.
    const text = message.content
      .filter((block): block is Anthropic.TextBlock => block.type === "text")
      .map((block) => block.text)
      .join("");
    if (!text) {
      console.warn("[plan-agent] empty reply", { task: taskName, stop_reason: message.stop_reason });
      return json(502, { error: "The AI returned no answer", stopReason: message.stop_reason }, origin);
    }
    return json(200, { text, stopReason: message.stop_reason }, origin);
  } catch (err) {
    await logUsage({
      ...baseRow,
      input_tokens: 0,
      output_tokens: 0,
      cache_read_tokens: 0,
      cache_write_tokens: 0,
      cost_usd: 0,
      duration_ms: Date.now() - started,
      status: "error",
    });
    if (err instanceof Anthropic.RateLimitError || (err instanceof Anthropic.APIError && err.status === 529)) {
      return json(503, { error: "The AI is busy right now", code: "ai_busy" }, origin);
    }
    if (err instanceof Anthropic.APIError) {
      console.error("[plan-agent] Anthropic error", err.status, err.message);
      return json(502, { error: "AI request failed" }, origin);
    }
    console.error("[plan-agent] error", err instanceof Error ? err.message : err);
    return json(500, { error: "AI request failed" }, origin);
  }
};

// Errors and 5xx answers go to Sentry when SENTRY_DSN is set (_shared/errors.ts).
export const handler = withErrorReporting("plan-agent", handle);
