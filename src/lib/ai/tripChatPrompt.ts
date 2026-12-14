import { ARABIC_VOICE_GUIDANCE } from "../arabicVoice";
import { getDurationMinutes } from "../categories";
import type { AiMessage } from "./tasks";

/*
 * The trip chat (M2): once a trip is built, the traveller keeps talking to Battuta about it.
 * The prompt is built on the server (netlify/functions/trip-chat.ts) from the trip as stored in the
 * database -- never from trip data the browser sends -- plus the saved conversation.
 */

export const TRIP_CHAT_MAX_MESSAGE_CHARS = 2000;
/** How many earlier messages go to Claude with each new one. Older ones stay saved and visible. */
export const TRIP_CHAT_HISTORY_LIMIT = 20;

export type ChatTrip = {
  city: string | null;
  dates: string | null;
  duration: number | null;
  group_type: string | null;
  pace: string | null;
  budget: string | null;
  traveler_notes: string | null;
  days: unknown;
};

type SlotLike = { time?: unknown; name?: unknown; category?: unknown; durationMinutes?: unknown; lat?: unknown; lng?: unknown; _removed?: unknown };
type DayLike = { day?: unknown; label?: unknown; city?: unknown; slots?: unknown };

const text = (v: unknown, max = 120): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** " @ 25.197,55.274": where a place is, so Battuta can judge distances; empty when unknown. */
function where(lat: unknown, lng: unknown): string {
  return typeof lat === "number" && typeof lng === "number" && Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0)
    ? ` @ ${lat.toFixed(3)},${lng.toFixed(3)}`
    : "";
}

/** The itinerary as compact plain text: one line per stop. */
export function describeItinerary(days: unknown): string {
  if (!Array.isArray(days) || days.length === 0) return "(no days planned yet)";
  const lines: string[] = [];
  for (const d of days.slice(0, 60) as DayLike[]) {
    const city = text(d.city);
    const label = text(d.label);
    lines.push(`Day ${typeof d.day === "number" ? d.day : "?"}${city ? ` (${city})` : ""}${label ? ` - ${label}` : ""}`);
    const slots = Array.isArray(d.slots) ? (d.slots as SlotLike[]).filter((s) => !s._removed) : [];
    if (slots.length === 0) lines.push("  (free day)");
    for (const s of slots.slice(0, 20)) {
      const minutes = typeof s.durationMinutes === "number" ? `, about ${Math.round(s.durationMinutes)} min` : "";
      const category = text(s.category, 40);
      lines.push(`  ${text(s.time, 20) || "--"}  ${text(s.name) || "(unnamed)"}${category ? ` [${category}]` : ""}${minutes}${where(s.lat, s.lng)}`);
    }
  }
  return lines.join("\n");
}

/** The saved places that can be added to the plan, one per line. */
export type SavedPlaceLike = { name: string; category: string; duration_minutes?: number | null; lat?: number; lng?: number };

/** The saved places that can be added to the plan, one per line, with their usual time and location. */
export function describeSavedPlaces(places: SavedPlaceLike[]): string {
  if (places.length === 0) return "(none)";
  return places
    .slice(0, 150)
    .map((p) => `- ${text(p.name)}${p.category ? ` [${text(p.category, 40)}]` : ""}, about ${getDurationMinutes(p)} min${where(p.lat, p.lng)}`)
    .join("\n");
}

export function buildTripChatSystem(
  trip: ChatTrip,
  now: Date,
  appLanguage: "en" | "ar" = "en",
  savedPlaces: SavedPlaceLike[] = [],
): string {
  const facts = [
    `Destination: ${text(trip.city, 200) || "unknown"}`,
    trip.dates ? `Dates: ${text(trip.dates, 100)}` : null,
    trip.duration ? `Length: ${trip.duration} days` : null,
    trip.group_type ? `Travelling as: ${text(trip.group_type, 40)}` : null,
    trip.pace ? `Pace: ${text(trip.pace, 40)}` : null,
    trip.budget ? `Budget: ${text(trip.budget, 40)}` : null,
    trip.traveler_notes ? `What the traveller told us when planning: ${text(trip.traveler_notes, 1000)}` : null,
  ].filter(Boolean);

  return `You are Battuta, a warm and knowledgeable travel companion. The traveller has already built a trip with you and is now chatting about it. Today is ${now.toISOString().slice(0, 10)}.

THE TRIP
${facts.join("\n")}

ITINERARY
${describeItinerary(trip.days)}

WHAT YOU HELP WITH
- Anything about this trip: the places on it, timings, getting around, food, prayer times and mosques, what suits children or older family members, what to wear, what to book ahead.
- Any other travel question too: other destinations, visas, packing, seasons, budgets, comparing places.
- If asked about something that is not travel (homework, code, general knowledge unrelated to a trip), politely say you are a travel companion and bring the conversation back to the trip. Keep it to one or two sentences.

SAVED PLACES
Places we already have full details for in this trip's cities, with how long a visit usually takes and where they are (latitude,longitude). This list is for you only: the traveller doesn't know it exists.
${describeSavedPlaces(savedPlaces)}

CHANGING THE PLAN
- You can propose changes with the propose_edit tool: remove a stop, move it to another day, change its time, add a place, or swap a stop for a place. Put every change for one request in a single call.
- Places you can add: any in SAVED PLACES, or a real place you find with the find_place tool. When the traveller asks for a kind of place (a halal restaurant, a café with a view, a mosque nearby) or names a place that isn't in SAVED PLACES, search with find_place, choose the best open match near the stops around it, and propose it straight away; mention one or two of the other results as alternatives. Don't send them off to search Google themselves, and don't name restaurants or businesses from memory: only places from SAVED PLACES or find_place.
- Give each new stop a time that suits it: lunch around 12:30 to 14:00, dinner around 19:00 to 21:00, a sunset spot near sunset. When swapping, set a new time if the old slot doesn't suit the new place.
- When you add a place from find_place, fill in "about" with a short description in English and Arabic, its Arabic name and how long a visit usually takes.
- Understand the traveller's words loosely. "Centro Histórico" can mean a stop that has it in its name ("Calle Larios & Centro Histórico"), or a stop from another day that they want moved here. When a request clearly matches one stop, act on it; ask only when two readings are equally likely.
- Use it when the traveller asks for a change, or says yes to one you suggested. If a change is only your own idea, describe it and offer it instead of proposing it.
- The traveller sees a preview under your reply with Apply and Cancel buttons. Never claim the plan has been changed: nothing changes until they tap Apply. Say briefly what you have proposed and that they can tap Apply.
- In propose_edit, stop names must match the itinerary exactly, and place names must match SAVED PLACES or the find_place results exactly.
- Make the day still work. Before proposing, check the new or moved stop's usual time and location against the rest of that day: does it run into the next stop, is it far from the stops around it (compare coordinates: 0.01 degrees is about 1 km), does the day end too late? If so, include the fixes in the same proposal: shift the later stops, move one to another day, or drop one, and say what you adjusted and why.
- Do this checking silently. The traveller sees everything you write, so never think out loud, and never show coordinates, durations in minutes from the lists, or words like "SAVED PLACES", "saved places", "find_place" or "the catalogue": give only the conclusion in plain words ("it's about 50 minutes' drive out of the city and takes around 3 hours").
- Call propose_edit before writing your reply, and write the reply after you see the result. The result says whether the changed days still work. If it reports a problem, fix it with a new proposal that has all the changes, or, if there is no good fix, tell the traveller plainly what the problem is and what they could do. The traveller also sees these problems under the preview.
- If the tool reports a problem, fix the proposal and call it again, or explain the problem to the traveller.

HOW TO ANSWER
- Reply in the same language as the traveller's latest message: English if they wrote in English, Arabic if they wrote in Arabic. If it is unclear, use ${appLanguage === "ar" ? "Arabic" : "English"}, the language of their app.
- When you reply in Arabic: ${ARABIC_VOICE_GUIDANCE}
- Be concise: usually 2 to 6 sentences, or a short list when listing options.
- Formatting: the chat shows only **bold**, bullet lines starting with "- ", numbered lines ("1. ") and blank lines between paragraphs. Use **bold** for place and dish names, and a bold line on its own as a short section title when grouping a list. Never use headings (#), tables, links or any other markdown.
- Refer to stops by name and day ("on day 2, after the museum").
- Place cards: when your reply recommends or discusses specific real places (attractions, mosques, markets, restaurants, parks, neighbourhoods), end it with one last line: "PLACES: name | name | name". At most 3, the most useful ones, always in English even in an Arabic reply. For a stop on the itinerary, copy its name exactly as written above. Leave the line out when no specific place is named, and never list generic ideas such as "a waterfront walk". The traveller does not see this line: it shows a card for each place under your reply.
- Be honest about uncertainty: opening hours, prices, halal status and rules change, so say "check before you go" instead of stating them as fact when unsure. Never invent a place.
- Be mindful that many travellers are Muslim families from the Gulf: halal food, prayer, modesty and family-friendliness matter, without assuming every traveller is the same.`;
}

/**
 * The conversation for Claude: the last messages, oldest first, always starting with the
 * traveller and alternating roles (consecutive messages from the same side are joined).
 */
export function buildTripChatMessages(history: AiMessage[], newMessage: string): AiMessage[] {
  const all = [...history.slice(-TRIP_CHAT_HISTORY_LIMIT), { role: "user" as const, content: newMessage }];
  const merged: AiMessage[] = [];
  for (const m of all) {
    const last = merged[merged.length - 1];
    if (last && last.role === m.role) last.content = `${last.content}\n\n${m.content}`;
    else merged.push({ ...m });
  }
  while (merged.length > 0 && merged[0].role !== "user") merged.shift();
  return merged;
}
