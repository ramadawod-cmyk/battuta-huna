import { createHash } from "node:crypto";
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
import { identifyCaller, loadOwnedTrip, ownedTripFilter, type OwnedTrip } from "./_shared/tripAccess";
import { findChatPlaces } from "./_shared/chatPlaces";
import { loadCatalogue, tripCities } from "./_shared/catalogue";
import { attachPlaces, extractPlaceNames, splitPlaces } from "../../src/lib/chatPlaces";
import {
  PROPOSE_EDIT_TOOL,
  applyEditChanges,
  describeWarning,
  stableStringify,
  type DayWarning,
  type EditPreviewItem,
} from "../../src/lib/tripEdits";
import { SONNET, costUsd, type AiMessage, type TokenUsage } from "../../src/lib/ai/tasks";
import {
  TRIP_CHAT_HISTORY_LIMIT,
  TRIP_CHAT_MAX_MESSAGE_CHARS,
  buildTripChatMessages,
  buildTripChatSystem,
} from "../../src/lib/ai/tripChatPrompt";
import type { Site, TripDay } from "../../src/lib/types";

/*
 * The trip chat (M2). Only the trip's owner (see _shared/tripAccess.ts) can read or add to its
 * conversation. The prompt is built here from the trip as stored in the database, never from trip
 * data the browser sends. Each reply is rate-limited and logged in ai_usage with the trip id, like
 * every other AI call, ready for the per-trip allowance in M4.
 *
 *   { action: "history", tripId }               -> { messages, versions }
 *   { action: "send", tripId, text, language }  -> { messages: [traveller's message, Battuta's reply], versions }
 *   { action: "apply", tripId, messageId }      -> { message, days, versions }
 *   { action: "cancel", tripId, messageId }     -> { message, versions }
 *   { action: "undo", tripId }                  -> { days, versions }
 *   (language: the app's language, "en" or "ar", used only when the message's own language is unclear)
 *
 * Edits: Battuta proposes a change with its propose_edit tool (src/lib/tripEdits.ts). The new plan
 * is worked out and saved with the reply as a pending edit, but the trip itself changes only when
 * the traveller taps Apply. Applying keeps the plan as it was in trip_versions, so each applied
 * edit can be undone, newest first; `versions` lists the message ids of the edits that can still be
 * undone, newest first. An edit can't be applied, or undone, once the plan has changed in some
 * other way since, so neither can overwrite a change the traveller made elsewhere.
 *
 * A reply that names places is saved with the Google place IDs found for them (see
 * src/lib/chatPlaces.ts); the chat shows a Google card for each.
 */

const MAX_BODY_BYTES = 16 * 1024;
const MODEL = SONNET;
const MAX_TOKENS = 1000;
const HISTORY_SHOWN = 200;
// Battuta may correct a rejected proposal, or one that breaks the day, once or twice; the last round
// can't call the tool.
const MAX_ROUNDS = 3;

export type ChatMessageRow = {
  id: number;
  role: "user" | "assistant";
  content: string;
  edit: unknown;
  edit_status: string | null;
  created_at: string;
};

/** A pending edit as saved: the preview, the whole new plan, and a hash of the plan it was made from. */
type StoredEdit = { summary: string; preview: EditPreviewItem[]; warnings?: DayWarning[]; days: TripDay[]; baseHash: string };
type Proposal = { summary: string; preview: EditPreviewItem[]; warnings: DayWarning[]; days: TripDay[] };

const MESSAGE_FIELDS = "id,role,content,edit,edit_status,created_at";

let client: Anthropic | null = null;

const hashDays = (days: unknown) => createHash("sha256").update(stableStringify(days)).digest("hex");

function storedEdit(value: unknown): StoredEdit | null {
  const e = value as StoredEdit | null;
  return e && Array.isArray(e.days) && Array.isArray(e.preview) && typeof e.baseHash === "string" ? e : null;
}

/** A message as the app gets it: the edit without the whole new plan. */
function toClient(row: ChatMessageRow) {
  const edit = storedEdit(row.edit);
  return { ...row, edit: edit ? { summary: edit.summary, preview: edit.preview, warnings: edit.warnings ?? [] } : null };
}

async function rest(path: string, init: Parameters<typeof supabaseRest>[1], what: string): Promise<Response> {
  const res = await supabaseRest(path, init);
  if (!res || !res.ok) throw new Error(`${what} failed: ${res?.status}`);
  return res;
}

async function loadMessages(tripId: string, limit: number): Promise<ChatMessageRow[]> {
  // Newest first, then reversed: the latest `limit` messages, oldest first.
  const res = await rest(`trip_messages?trip_id=eq.${tripId}&select=${MESSAGE_FIELDS}&order=id.desc&limit=${limit}`, { method: "GET" }, "Loading messages");
  return ((await res.json()) as ChatMessageRow[]).reverse();
}

/** The message ids of the edits that can still be undone, newest first. */
async function loadVersions(tripId: string): Promise<(number | null)[]> {
  const res = await rest(`trip_versions?trip_id=eq.${tripId}&select=message_id&order=id.desc&limit=50`, { method: "GET" }, "Loading versions");
  return ((await res.json()) as { message_id: number | null }[]).map((v) => v.message_id);
}

async function setTripDays(trip: OwnedTrip, caller: { userId: string | null; deviceId: string }, days: unknown): Promise<void> {
  const res = await rest(
    `trips?id=eq.${trip.id}&${ownedTripFilter(caller)}&select=id`,
    { method: "PATCH", body: { days }, prefer: "return=representation" },
    "Saving the trip",
  );
  if (((await res.json()) as unknown[]).length !== 1) throw new Error("Saving the trip matched no row");
}

export const handler = async (event: NetlifyEvent): Promise<NetlifyResponse> => {
  const origin = header(event, "origin");
  if (!isAllowedOrigin(origin)) return json(403, { error: "Origin not allowed" });
  if ((event.body || "").length > MAX_BODY_BYTES) return json(413, { error: "Request too large" }, origin);
  if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" }, origin);

  let body: { action?: unknown; tripId?: unknown; text?: unknown; language?: unknown; messageId?: unknown };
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
      const [messages, versions] = await Promise.all([loadMessages(trip.id, HISTORY_SHOWN), loadVersions(trip.id)]);
      return json(200, { messages: messages.map(toClient), versions }, origin);
    }

    if (body.action === "apply" || body.action === "cancel") {
      const messageId = Number(body.messageId);
      if (!Number.isSafeInteger(messageId) || messageId <= 0) return json(400, { error: "Missing message id" }, origin);
      const found = await rest(
        `trip_messages?id=eq.${messageId}&trip_id=eq.${trip.id}&role=eq.assistant&select=${MESSAGE_FIELDS}`,
        { method: "GET" },
        "Loading the edit",
      );
      const row = ((await found.json()) as ChatMessageRow[])[0];
      const edit = row ? storedEdit(row.edit) : null;
      if (!row || !edit || row.edit_status !== "pending") {
        return json(409, { error: "This change is no longer waiting for an answer", code: "not_pending" }, origin);
      }
      const setStatus = async (status: "applied" | "cancelled") => {
        const res = await rest(
          `trip_messages?id=eq.${messageId}&edit_status=eq.pending&select=${MESSAGE_FIELDS}`,
          { method: "PATCH", body: { edit_status: status }, prefer: "return=representation" },
          "Updating the edit",
        );
        return ((await res.json()) as ChatMessageRow[])[0];
      };

      if (body.action === "cancel") {
        const updated = await setStatus("cancelled");
        return json(200, { message: toClient(updated ?? { ...row, edit_status: "cancelled" }), versions: await loadVersions(trip.id) }, origin);
      }

      if (hashDays(trip.days) !== edit.baseHash) {
        await setStatus("cancelled");
        return json(409, { error: "The plan has changed since this was suggested", code: "plan_changed" }, origin);
      }
      // The plan as it was, so this edit can be undone.
      const versionRes = await rest(
        "trip_versions?select=id",
        { body: { trip_id: trip.id, days: trip.days, reason: edit.summary || "Trip chat edit", message_id: messageId }, prefer: "return=representation" },
        "Saving the previous plan",
      );
      const versionId = ((await versionRes.json()) as { id: number }[])[0]?.id;
      try {
        await setTripDays(trip, caller, edit.days);
      } catch (err) {
        if (versionId) await supabaseRest(`trip_versions?id=eq.${versionId}`, { method: "DELETE" }).catch(() => null);
        throw err;
      }
      const updated = await setStatus("applied");
      return json(200, { message: toClient(updated ?? { ...row, edit_status: "applied" }), days: edit.days, versions: await loadVersions(trip.id) }, origin);
    }

    if (body.action === "undo") {
      const latestRes = await rest(`trip_versions?trip_id=eq.${trip.id}&select=id,days,message_id&order=id.desc&limit=1`, { method: "GET" }, "Loading the previous plan");
      const latest = ((await latestRes.json()) as { id: number; days: unknown; message_id: number | null }[])[0];
      if (!latest) return json(409, { error: "Nothing to undo", code: "nothing_to_undo" }, origin);
      if (latest.message_id) {
        const msgRes = await rest(`trip_messages?id=eq.${latest.message_id}&select=edit`, { method: "GET" }, "Loading the edit");
        const edit = storedEdit(((await msgRes.json()) as { edit: unknown }[])[0]?.edit);
        if (edit && hashDays(trip.days) !== hashDays(edit.days)) {
          return json(409, { error: "The plan has changed since this edit", code: "plan_changed" }, origin);
        }
      }
      await setTripDays(trip, caller, latest.days);
      await rest(`trip_versions?id=eq.${latest.id}`, { method: "DELETE" }, "Removing the undone version");
      return json(200, { days: latest.days, versions: await loadVersions(trip.id) }, origin);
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
    const catalogue: Site[] = await loadCatalogue(tripCities(trip.city)).catch((err) => {
      console.warn("[trip-chat] catalogue unavailable", err instanceof Error ? err.message : err);
      return [];
    });
    const planDays: TripDay[] = Array.isArray(trip.days) ? (trip.days as TripDay[]) : [];
    const baseRow = { device_id: deviceId, ip_hash: ipHash, trip_id: trip.id, task: "tripChat", model: MODEL };
    client ??= new Anthropic({ apiKey, timeout: 25_000, maxRetries: 0 });

    // The system prompt holds the whole itinerary and saved places and stays the same for every
    // turn of a conversation until the trip changes, so later turns read it from cache.
    const system: Anthropic.TextBlockParam[] = [
      {
        type: "text",
        text: buildTripChatSystem(trip, new Date(), body.language === "ar" ? "ar" : "en", catalogue),
        cache_control: { type: "ephemeral" },
      },
    ];
    const conversation: Anthropic.MessageParam[] = buildTripChatMessages(history, text);
    const texts: string[] = [];
    let proposal: Proposal | null = null;

    for (let round = 0; round < MAX_ROUNDS; round++) {
      const started = Date.now();
      let message: Anthropic.Message;
      try {
        message = await client.messages.create({
          model: MODEL,
          max_tokens: MAX_TOKENS,
          system,
          tools: [PROPOSE_EDIT_TOOL],
          tool_choice: round === MAX_ROUNDS - 1 ? { type: "none" } : { type: "auto" },
          messages: conversation,
        });
      } catch (err) {
        await logUsage({ ...baseRow, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, cost_usd: 0, duration_ms: Date.now() - started, status: "error" });
        if (err instanceof Anthropic.RateLimitError || (err instanceof Anthropic.APIError && err.status === 529)) {
          return json(503, { error: "The AI is busy right now", code: "ai_busy" }, origin);
        }
        console.error("[trip-chat] Anthropic error", err instanceof Anthropic.APIError ? err.status : "", err instanceof Error ? err.message : err);
        return json(502, { error: "AI request failed" }, origin);
      }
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

      const roundText = message.content
        .filter((block): block is Anthropic.TextBlock => block.type === "text")
        .map((block) => block.text)
        .join("")
        .trim();
      if (roundText) texts.push(roundText);

      const toolUses = message.content.filter((block): block is Anthropic.ToolUseBlock => block.type === "tool_use");
      if (message.stop_reason !== "tool_use" || toolUses.length === 0) break;

      const results: Anthropic.ToolResultBlockParam[] = toolUses.map((use) => {
        const input = (use.input ?? {}) as { summary?: unknown; changes?: unknown };
        const result =
          use.name === PROPOSE_EDIT_TOOL.name ? applyEditChanges(planDays, input.changes, catalogue) : { ok: false as const, error: "Unknown tool." };
        if (!result.ok) return { type: "tool_result", tool_use_id: use.id, content: result.error, is_error: true };
        proposal = {
          summary: typeof input.summary === "string" ? input.summary.trim().slice(0, 300) : "",
          preview: result.preview,
          warnings: result.warnings,
          days: result.days,
        };
        const shown = "The preview is now shown under your reply with Apply and Cancel buttons. Nothing has changed yet.";
        if (result.warnings.length === 0) {
          return { type: "tool_result", tool_use_id: use.id, content: `${shown} The changed days still work: no overlaps, enough time to travel between stops.` };
        }
        // The traveller sees these too, as heads-up lines under the preview.
        return {
          type: "tool_result",
          tool_use_id: use.id,
          content: [
            shown,
            "But this change breaks the day:",
            ...result.warnings.map((w) => `- ${describeWarning(w)}`),
            "Fix it if you can: call propose_edit again with all the changes plus the fixes (for example shift the later stops, shorten one, move one to another day, or drop one). If there is no good fix, keep this proposal and tell the traveller plainly what the problem is and what they could do.",
          ].join("\n"),
        };
      });
      conversation.push({ role: "assistant", content: message.content }, { role: "user", content: results });
    }

    const { text: replyText, names } = extractPlaceNames(texts.join("\n\n"));
    const finalProposal = proposal as Proposal | null;
    const shownText = replyText || finalProposal?.summary || "";
    if (!shownText) return json(502, { error: "The AI returned no answer" }, origin);
    const places = await findChatPlaces(names, trip, catalogue);

    let edit: StoredEdit | null = null;
    if (finalProposal) {
      edit = { ...finalProposal, baseHash: hashDays(trip.days) };
      // Only the newest suggestion can be applied.
      await rest(`trip_messages?trip_id=eq.${trip.id}&edit_status=eq.pending`, { method: "PATCH", body: { edit_status: "cancelled" } }, "Closing older suggestions");
    }

    // Saved only once there is a reply, so a failed call leaves no unanswered message behind.
    const saved = await rest(
      `trip_messages?select=${MESSAGE_FIELDS}`,
      {
        body: [
          { trip_id: trip.id, role: "user", content: text, edit: null, edit_status: null },
          { trip_id: trip.id, role: "assistant", content: attachPlaces(shownText, places), edit, edit_status: edit ? "pending" : null },
        ],
        prefer: "return=representation",
      },
      "Saving messages",
    );
    const messages = ((await saved.json()) as ChatMessageRow[]).map(toClient);
    return json(200, { messages, versions: await loadVersions(trip.id) }, origin);
  } catch (err) {
    console.error("[trip-chat] error", err instanceof Error ? err.message : err);
    return json(500, { error: "Something went wrong, please try again" }, origin);
  }
};
