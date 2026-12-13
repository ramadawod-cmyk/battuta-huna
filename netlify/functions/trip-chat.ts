import Anthropic from "@anthropic-ai/sdk";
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
import { supabaseRest } from "./_shared/supabase";
import { identifyCaller, loadOwnedTrip } from "./_shared/tripAccess";
import { findChatPlaces } from "./_shared/chatPlaces";
import { attachPlaces, extractPlaceNames, splitPlaces } from "../../src/lib/chatPlaces";
import { SONNET, costUsd, type AiMessage, type TokenUsage } from "../../src/lib/ai/tasks";
import {
  TRIP_CHAT_HISTORY_LIMIT,
  TRIP_CHAT_MAX_MESSAGE_CHARS,
  buildTripChatMessages,
  buildTripChatSystem,
} from "../../src/lib/ai/tripChatPrompt";

/*
 * The trip chat (M2). Only the trip's owner (see _shared/tripAccess.ts) can read or add to its
 * conversation. The prompt is built here from the trip as stored in the database, never from trip
 * data the browser sends. Each reply is rate-limited and logged in ai_usage with the trip id, like
 * every other AI call, ready for the per-trip allowance in M4.
 *
 *   { action: "history", tripId }         -> { messages }
 *   { action: "send", tripId, text, language } -> { messages: [traveller's message, Battuta's reply] }
 *   (language: the app's language, "en" or "ar", used only when the message's own language is unclear)
 * A reply that names places is saved with the Google place IDs found for them (see
 * src/lib/chatPlaces.ts); the chat shows a Google card for each.
 */

const MAX_BODY_BYTES = 16 * 1024;
const MODEL = SONNET;
const MAX_TOKENS = 1000;
const HISTORY_SHOWN = 200;

export type ChatMessageRow = {
  id: number;
  role: "user" | "assistant";
  content: string;
  edit: unknown;
  edit_status: string | null;
  created_at: string;
};

const MESSAGE_FIELDS = "id,role,content,edit,edit_status,created_at";

let client: Anthropic | null = null;

async function loadMessages(tripId: string, limit: number): Promise<ChatMessageRow[]> {
  // Newest first, then reversed: the latest `limit` messages, oldest first.
  const res = await supabaseRest(
    `trip_messages?trip_id=eq.${tripId}&select=${MESSAGE_FIELDS}&order=id.desc&limit=${limit}`,
    { method: "GET" },
  );
  if (!res || !res.ok) throw new Error(`Loading messages failed: ${res?.status}`);
  return ((await res.json()) as ChatMessageRow[]).reverse();
}

export const handler = async (event: NetlifyEvent): Promise<NetlifyResponse> => {
  const origin = header(event, "origin");
  if (!isAllowedOrigin(origin)) return json(403, { error: "Origin not allowed" });
  if ((event.body || "").length > MAX_BODY_BYTES) return json(413, { error: "Request too large" }, origin);
  if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" }, origin);

  let body: { action?: unknown; tripId?: unknown; text?: unknown; language?: unknown };
  try {
    body = JSON.parse(event.body || "");
  } catch {
    return json(400, { error: "Invalid JSON body" }, origin);
  }
  const tripId = typeof body.tripId === "string" ? body.tripId : "";

  const deviceId = deviceIdFrom(event);
  const caller = await identifyCaller(event, deviceId);
  if (!caller.ok) return json(caller.status, { error: caller.error }, origin);

  try {
    const trip = await loadOwnedTrip(tripId, caller);
    if (!trip) return json(404, { error: "Trip not found" }, origin);

    if (body.action === "history") {
      return json(200, { messages: await loadMessages(trip.id, HISTORY_SHOWN) }, origin);
    }

    if (body.action !== "send") return json(400, { error: "Unknown action" }, origin);

    const text = typeof body.text === "string" ? body.text.trim() : "";
    if (!text) return json(400, { error: "Message is empty" }, origin);
    if (text.length > TRIP_CHAT_MAX_MESSAGE_CHARS) return json(400, { error: "Message is too long" }, origin);

    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) return json(500, { error: "AI is not configured on the server" }, origin);

    const ipHash = ipHashFrom(event);
    const limited = await overLimit(deviceId, ipHash);
    if (limited) return json(429, { error: "Too many requests", code: "rate_limited", limit: limited }, origin);

    const history: AiMessage[] = (await loadMessages(trip.id, TRIP_CHAT_HISTORY_LIMIT)).map((m) => ({
      role: m.role,
      // Battuta sees its earlier replies without their saved place cards.
      content: splitPlaces(m.content).text,
    }));
    const started = Date.now();
    const baseRow = { device_id: deviceId, ip_hash: ipHash, trip_id: trip.id, task: "tripChat", model: MODEL };
    client ??= new Anthropic({ apiKey, timeout: 25_000, maxRetries: 0 });

    let reply: string;
    try {
      const message = await client.messages.create({
        model: MODEL,
        max_tokens: MAX_TOKENS,
        // The system prompt holds the whole itinerary and stays the same for every turn of a
        // conversation until the trip changes, so later turns read it from cache.
        system: [{ type: "text", text: buildTripChatSystem(trip, new Date(), body.language === "ar" ? "ar" : "en"), cache_control: { type: "ephemeral" } }],
        messages: buildTripChatMessages(history, text),
      });
      const usage = message.usage as TokenUsage;
      await logUsage({
        ...baseRow,
        input_tokens: usage.input_tokens,
        output_tokens: usage.output_tokens,
        cache_read_tokens: usage.cache_read_input_tokens || 0,
        cache_write_tokens: usage.cache_creation_input_tokens || 0,
        cost_usd: costUsd(MODEL, usage),
        duration_ms: Date.now() - started,
        status: "ok",
      });
      reply = message.content
        .filter((block): block is Anthropic.TextBlock => block.type === "text")
        .map((block) => block.text)
        .join("")
        .trim();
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
      console.error("[trip-chat] Anthropic error", err instanceof Anthropic.APIError ? err.status : "", err instanceof Error ? err.message : err);
      return json(502, { error: "AI request failed" }, origin);
    }
    const { text: replyText, names } = extractPlaceNames(reply);
    if (!replyText) return json(502, { error: "The AI returned no answer" }, origin);
    const places = await findChatPlaces(names, trip);

    // Saved only once there is a reply, so a failed call leaves no unanswered message behind.
    const saved = await supabaseRest(`trip_messages?select=${MESSAGE_FIELDS}`, {
      body: [
        { trip_id: trip.id, role: "user", content: text },
        { trip_id: trip.id, role: "assistant", content: attachPlaces(replyText, places) },
      ],
      prefer: "return=representation",
    });
    if (!saved || !saved.ok) throw new Error(`Saving messages failed: ${saved?.status}`);
    return json(200, { messages: (await saved.json()) as ChatMessageRow[] }, origin);
  } catch (err) {
    console.error("[trip-chat] error", err instanceof Error ? err.message : err);
    return json(500, { error: "Something went wrong, please try again" }, origin);
  }
};
