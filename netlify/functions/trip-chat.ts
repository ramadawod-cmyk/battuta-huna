import { createHash } from "node:crypto";
import { withErrorReporting } from "./_shared/errors";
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
import { loadChatCounts, type ChatCounts } from "./_shared/chatCounts";
import { hasActivePass } from "./_shared/passes";
import { canApplyEdit, editAllowance, editLimitOn, freeEditsFrom, type EditAllowance } from "../../src/lib/editAllowance";
import { loadCatalogue, tripCities } from "./_shared/catalogue";
import {
  FIND_PLACE_PRICE_USD,
  FIND_PLACE_TOOL,
  MAX_FINDS_PER_MESSAGE,
  loadTripCities,
  newPlaceRow,
  parseFoundPlaces,
  searchPlaces,
} from "./_shared/findPlace";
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
 *   (every answer also has counts: the questions asked and edits applied, see _shared/chatCounts.ts,
 *    and allowance: the free changes left, see src/lib/editAllowance.ts. Apply answers 402
 *    { code: "edit_limit" } when none are left and the trip has no pass.)
 *   (language: the app's language, "en" or "ar", used only when the message's own language is unclear)
 *
 * Edits: Battuta proposes a change with its propose_edit tool (src/lib/tripEdits.ts). The new plan
 * is worked out and saved with the reply as a pending edit, but the trip itself changes only when
 * the traveller taps Apply. Applying keeps the plan as it was in trip_versions, so each applied
 * edit can be undone, newest first; `versions` lists the message ids of the edits that can still be
 * undone, newest first. An edit can't be applied, or undone, once the plan has changed in some
 * other way since, so neither can overwrite a change the traveller made elsewhere.
 *
 * New places: Battuta can search Google for a place that isn't saved (find_place, see
 * _shared/findPlace.ts) and propose adding it. The place is saved to the catalogue (sites or
 * activities, source "chat") when the traveller applies that edit.
 *
 * A reply that names places is saved with the Google place IDs found for them (see
 * src/lib/chatPlaces.ts); the chat shows a Google card for each.
 */

const MAX_BODY_BYTES = 16 * 1024;
const MODEL = SONNET;
const MAX_TOKENS = 1000;
const HISTORY_SHOWN = 200;
// Battuta may search for a place, then propose, then correct a proposal that breaks the day; the
// last round can't call tools. Past FINAL_ROUND_AFTER_MS (since the request arrived) the next round is the last, so the reply
// fits in the function's 30 seconds (netlify.toml).
const MAX_ROUNDS = 5;
const FINAL_ROUND_AFTER_MS = 15_000;
// Counted from when the request arrived: loading the trip and places can take several seconds.
const REPLY_DEADLINE_MS = 27_000;

export type ChatMessageRow = {
  id: number;
  role: "user" | "assistant";
  content: string;
  edit: unknown;
  edit_status: string | null;
  created_at: string;
};

/** A pending edit as saved: the preview, the whole new plan, and a hash of the plan it was made from. */
type StoredEdit = { summary: string; preview: EditPreviewItem[]; warnings?: DayWarning[]; days: TripDay[]; baseHash: string; newPlaces?: Site[] };
type Proposal = { summary: string; preview: EditPreviewItem[]; warnings: DayWarning[]; days: TripDay[]; newPlaces: Site[] };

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

/**
 * Adds the places an applied edit brought in to the catalogue, so later trips and chats can use
 * them. A place someone saved meanwhile is left as it is. Failing here doesn't undo the edit.
 */
async function saveNewPlaces(places: Site[]): Promise<void> {
  for (const place of places) {
    const { table, row } = newPlaceRow(place);
    try {
      const res = await supabaseRest(`${table}?on_conflict=id`, { body: row, prefer: "resolution=ignore-duplicates,return=minimal" });
      if (!res || !res.ok) console.warn("[trip-chat] saving a new place failed", table, res?.status, res ? (await res.text()).slice(0, 200) : "");
    } catch (err) {
      console.warn("[trip-chat] saving a new place failed", err instanceof Error ? err.message : err);
    }
  }
}

/**
 * The trip's free-change allowance, or null when it can't be worked out (counts or passes
 * unreadable): then changes are allowed, so a database hiccup never blocks a traveller.
 */
async function loadAllowance(tripId: string, counts: ChatCounts | null): Promise<EditAllowance | null> {
  // No allowance while the limit is off (EDIT_LIMIT): no limit, and the app shows no count.
  if (!counts || !editLimitOn(process.env.EDIT_LIMIT)) return null;
  try {
    return editAllowance(counts.edits, freeEditsFrom(process.env.FREE_EDITS_PER_TRIP), await hasActivePass(tripId));
  } catch (err) {
    console.warn("[trip-chat] pass check unavailable", err instanceof Error ? err.message : err);
    return null;
  }
}

/** What every answer carries besides its own data: the undoable edits, the chat's use so far, and the allowance. */
async function chatState(
  tripId: string,
): Promise<{ versions: (number | null)[]; counts: ChatCounts | null; allowance: EditAllowance | null }> {
  const [versions, counts] = await Promise.all([
    loadVersions(tripId),
    loadChatCounts(tripId).catch((err) => {
      console.warn("[trip-chat] counts unavailable", err instanceof Error ? err.message : err);
      return null;
    }),
  ]);
  return { versions, counts, allowance: await loadAllowance(tripId, counts) };
}

const handle = async (event: NetlifyEvent): Promise<NetlifyResponse> => {
  const requestStarted = Date.now();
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
      const [messages, state] = await Promise.all([loadMessages(trip.id, HISTORY_SHOWN), chatState(trip.id)]);
      return json(200, { messages: messages.map(toClient), ...state }, origin);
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
        return json(200, { message: toClient(updated ?? { ...row, edit_status: "cancelled" }), ...(await chatState(trip.id)) }, origin);
      }

      // The free allowance (M4). The change stays pending, so it can be applied after unlocking.
      const state = await chatState(trip.id);
      if (state.allowance && !canApplyEdit(state.allowance)) {
        return json(402, { error: "No free changes left on this trip", code: "edit_limit", ...state }, origin);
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
      await saveNewPlaces(edit.newPlaces ?? []);
      return json(200, { message: toClient(updated ?? { ...row, edit_status: "applied" }), days: edit.days, ...(await chatState(trip.id)) }, origin);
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
      return json(200, { days: latest.days, ...(await chatState(trip.id)) }, origin);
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

    // Loaded together: one after another they took several seconds.
    const [recent, catalogue, cities] = await Promise.all([
      loadMessages(trip.id, TRIP_CHAT_HISTORY_LIMIT),
      loadCatalogue(tripCities(trip.city)).catch((err): Site[] => {
        console.warn("[trip-chat] catalogue unavailable", err instanceof Error ? err.message : err);
        return [];
      }),
      loadTripCities(tripCities(trip.city)),
    ]);
    const history: AiMessage[] = recent.map((m) => ({
      role: m.role,
      // Battuta sees its earlier replies without their saved place cards.
      content: splitPlaces(m.content).text,
    }));
    const placesKey = process.env.GOOGLE_PLACES_KEY;
    // Searching needs the Google key and a city to search in.
    const tools = placesKey && cities.length > 0 ? [PROPOSE_EDIT_TOOL, FIND_PLACE_TOOL] : [PROPOSE_EDIT_TOOL];
    // Places find_place returned during this message: Battuta may add any of them.
    const found: Site[] = [];
    let finds = 0;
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
      const lastRound = round === MAX_ROUNDS - 1 || started - requestStarted > FINAL_ROUND_AFTER_MS;
      let message: Anthropic.Message;
      try {
        message = await client.messages.create({
          model: MODEL,
          max_tokens: MAX_TOKENS,
          system,
          tools,
          tool_choice: lastRound ? { type: "none" } : { type: "auto" },
          messages: conversation,
        }, { timeout: Math.max(5_000, REPLY_DEADLINE_MS - (started - requestStarted)) });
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
      // Text written before a tool call is usually Battuta thinking out loud ("let me propose that
      // now"): when a later round has its own text, only the latest is shown.
      if (roundText) texts.splice(0, texts.length, roundText);

      const toolUses = message.content.filter((block): block is Anthropic.ToolUseBlock => block.type === "tool_use");
      if (message.stop_reason !== "tool_use" || toolUses.length === 0) break;

      const findPlace = async (use: Anthropic.ToolUseBlock): Promise<Anthropic.ToolResultBlockParam> => {
        const input = (use.input ?? {}) as { query?: unknown; city?: unknown; kind?: unknown; category?: unknown };
        const fail = (content: string): Anthropic.ToolResultBlockParam => ({ type: "tool_result", tool_use_id: use.id, content, is_error: true });
        if (finds >= MAX_FINDS_PER_MESSAGE) return fail("No more searches for this message. Work with what you found, or ask the traveller.");
        const query = typeof input.query === "string" ? input.query.trim().slice(0, 200) : "";
        if (!query) return fail("Give a query.");
        const city = cities.find((c) => typeof input.city === "string" && c.name.toLowerCase() === input.city.trim().toLowerCase()) ?? cities[0];
        const kind = input.kind === "activity" ? "activity" : "site";
        const category = typeof input.category === "string" && FIND_PLACE_TOOL.input_schema.properties.category.enum.includes(input.category) ? input.category : kind === "activity" ? "Food Experience" : "Sightseeing";
        finds++;
        const started = Date.now();
        let places: ReturnType<typeof parseFoundPlaces>;
        try {
          places = parseFoundPlaces(await searchPlaces(placesKey!, query, city), city, kind, category);
        } catch (err) {
          console.warn("[trip-chat] find_place failed", err instanceof Error ? err.message : err);
          await logUsage({ ...baseRow, task: "placesLookup", model: "google-places-text-search", input_tokens: 1, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, cost_usd: FIND_PLACE_PRICE_USD, duration_ms: Date.now() - started, status: "error" });
          return fail("The search didn't work just now. Tell the traveller you couldn't look it up and suggest trying again shortly.");
        }
        await logUsage({ ...baseRow, task: "placesLookup", model: "google-places-text-search", input_tokens: 1, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, cost_usd: FIND_PLACE_PRICE_USD, duration_ms: Date.now() - started, status: "ok" });
        for (const p of places) if (!found.some((f) => f.google_place_id === p.site.google_place_id)) found.push(p.site);
        if (places.length === 0) return { type: "tool_result", tool_use_id: use.id, content: "Google found no open places for that search. Try different words once, or tell the traveller." };
        return {
          type: "tool_result",
          tool_use_id: use.id,
          content: [
            `Open places Google found for "${query}" in ${city.name}:`,
            ...places.map((p, i) => `${i + 1}. ${p.site.name}${p.type ? ` (${p.type})` : ""}, ${p.address} @ ${p.site.lat.toFixed(3)},${p.site.lng.toFixed(3)}`),
            "Google matched your words, but it can't confirm details such as halal, prices or opening hours: say so, and suggest checking before going. To add one, use propose_edit with its name exactly as written here and fill in \"about\".",
          ].join("\n"),
        };
      };

      const results: Anthropic.ToolResultBlockParam[] = [];
      for (const use of toolUses) {
        if (use.name === FIND_PLACE_TOOL.name) {
          results.push(await findPlace(use));
          continue;
        }
        const input = (use.input ?? {}) as { summary?: unknown; changes?: unknown };
        const result =
          use.name === PROPOSE_EDIT_TOOL.name ? applyEditChanges(planDays, input.changes, catalogue, found) : { ok: false as const, error: "Unknown tool." };
        if (!result.ok) {
          results.push({ type: "tool_result", tool_use_id: use.id, content: result.error, is_error: true });
          continue;
        }
        proposal = {
          summary: typeof input.summary === "string" ? input.summary.trim().slice(0, 300) : "",
          preview: result.preview,
          warnings: result.warnings,
          days: result.days,
          newPlaces: result.newPlaces,
        };
        const shown = "The preview is now shown under your reply with Apply and Cancel buttons. Nothing has changed yet.";
        if (result.warnings.length === 0) {
          results.push({ type: "tool_result", tool_use_id: use.id, content: `${shown} The changed days still work: no overlaps, enough time to travel between stops.` });
          continue;
        }
        // The traveller sees these too, as heads-up lines under the preview.
        results.push({
          type: "tool_result",
          tool_use_id: use.id,
          content: [
            shown,
            "But this change breaks the day:",
            ...result.warnings.map((w) => `- ${describeWarning(w)}`),
            "Fix it if you can: call propose_edit again with all the changes plus the fixes (for example shift the later stops, shorten one, move one to another day, or drop one). If there is no good fix, keep this proposal and tell the traveller plainly what the problem is and what they could do.",
          ].join("\n"),
        });
      }
      // The next round can't use tools: say so, or Battuta may stop with almost nothing to show.
      const nextIsLast = round + 1 === MAX_ROUNDS - 1 || Date.now() - requestStarted > FINAL_ROUND_AFTER_MS;
      const content: (Anthropic.ToolResultBlockParam | Anthropic.TextBlockParam)[] = [...results];
      if (nextIsLast) {
        content.push({
          type: "text",
          text: "No more tool calls now. Write your reply to the traveller: what you proposed and why, that they can tap Apply, and any problem the last result reported.",
        });
      }
      conversation.push({ role: "assistant", content: message.content }, { role: "user", content });
    }

    const { text: replyText, names } = extractPlaceNames(texts.join("\n\n"));
    const finalProposal = proposal as Proposal | null;
    const shownText = replyText || finalProposal?.summary || "";
    if (!shownText) return json(502, { error: "The AI returned no answer" }, origin);
    const places = await findChatPlaces(names, trip, [...catalogue, ...found]);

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
    return json(200, { messages, ...(await chatState(trip.id)) }, origin);
  } catch (err) {
    console.error("[trip-chat] error", err instanceof Error ? err.message : err);
    return json(500, { error: "Something went wrong, please try again" }, origin);
  }
};

// Errors and 5xx answers go to Sentry when SENTRY_DSN is set (_shared/errors.ts).
export const handler = withErrorReporting("trip-chat", handle);
