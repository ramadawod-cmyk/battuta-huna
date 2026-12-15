import { ACTIVITY_TYPES } from "../activityTypes";
import { ARABIC_VOICE_GUIDANCE } from "../arabicVoice";
import { CATEGORIES } from "../categories";
import { buildGatherSystemPrompt } from "./gatherPrompt";
import { SUGGESTION_TAGS } from "../suggestionTags";
import { TIP_CATEGORIES, arabicKey } from "../tipCategories";

/*
 * The server-owned registry of every AI call the app makes. The browser sends only a task name and
 * that task's structured input; the plan-agent Netlify function looks the task up here, validates
 * the input, and builds the system prompt, messages, model and output cap itself. Before this, the
 * browser sent a whole system prompt, which let anyone use the endpoint as a free Claude proxy.
 *
 * Model routing (M1 in the launch build plan): the planning chat and the content-generation calls
 * stay on Sonnet; the simple translate/classify/title calls run on Haiku. Each task also has its
 * own max_tokens cap sized for its expected output instead of one shared 4000.
 */

export const SONNET = "claude-sonnet-4-6";
export const HAIKU = "claude-haiku-5-5";

export type AiMessage = { role: "user" | "assistant"; content: string };

export type BuiltRequest = { system: string; messages: AiMessage[] };

export type TaskSpec = {
  model: string;
  maxTokens: number;
  /** Only sent to models that take it (Haiku 5.5): lower effort means less thinking, so faster and cheaper. */
  effort?: "low" | "medium";
  build: (input: Record<string, unknown>, now: Date) => BuiltRequest;
};

/** Thrown for a malformed task input; the function turns it into a 400. */
export class TaskInputError extends Error {}

// ---------------------------------------------------------------------------------------------
// Input validation helpers. Every free-text field is length-capped so no single request can be
// stuffed with a huge prompt.
// ---------------------------------------------------------------------------------------------

function str(input: Record<string, unknown>, key: string, max: number, optional = false): string {
  const v = input[key];
  if (v == null || v === "") {
    if (optional) return "";
    throw new TaskInputError(`Missing "${key}"`);
  }
  if (typeof v !== "string") throw new TaskInputError(`"${key}" must be a string`);
  if (v.length > max) throw new TaskInputError(`"${key}" is too long`);
  return v;
}

function int(input: Record<string, unknown>, key: string, min: number, max: number): number {
  const v = input[key];
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) {
    throw new TaskInputError(`"${key}" must be an integer from ${min} to ${max}`);
  }
  return v;
}

function oneOf(input: Record<string, unknown>, key: string, allowed: readonly string[]): string {
  const v = input[key];
  if (typeof v !== "string" || !allowed.includes(v)) throw new TaskInputError(`"${key}" is not an allowed value`);
  return v;
}

function list(input: Record<string, unknown>, key: string, maxItems: number): unknown[] {
  const v = input[key];
  if (!Array.isArray(v) || v.length === 0 || v.length > maxItems) {
    throw new TaskInputError(`"${key}" must be a list of 1 to ${maxItems} items`);
  }
  return v;
}

function obj(v: unknown, what: string): Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new TaskInputError(`${what} must be an object`);
  return v as Record<string, unknown>;
}

type Place = { name: string; category?: string; description: string };

/** A list of places (name + description, optionally category) passed through as JSON context. */
function places(input: Record<string, unknown>, key: string, maxItems: number, withCategory: boolean): Place[] {
  return list(input, key, maxItems).map((raw, i) => {
    const item = obj(raw, `${key}[${i}]`);
    const place: Place = { name: str(item, "name", 200), description: str(item, "description", 600, true) };
    if (withCategory) {
      return { name: place.name, category: str(item, "category", 80, true), description: place.description };
    }
    return place;
  });
}

const MAX_CHAT_MESSAGES = 40;
const MAX_CHAT_MESSAGE_CHARS = 4000;

function chatMessages(input: Record<string, unknown>): AiMessage[] {
  const messages = list(input, "messages", MAX_CHAT_MESSAGES).map((raw, i) => {
    const m = obj(raw, `messages[${i}]`);
    if (m.role !== "user" && m.role !== "assistant") throw new TaskInputError("Invalid message role");
    return { role: m.role, content: str(m, "content", MAX_CHAT_MESSAGE_CHARS) } as AiMessage;
  });
  if (messages[messages.length - 1].role !== "user") throw new TaskInputError("The last message must be from the user");
  return messages;
}

const user = (content: string): AiMessage[] => [{ role: "user", content }];

const TIP_KEYS = TIP_CATEGORIES.map((c) => c.key);

/** poiBatch focus: a category's best-known highlights, its hidden gems, or the city's top sights overall. */
export const POI_FOCUS_MODES = ["highlights", "hiddenGem", "top"] as const;
export type PoiFocusMode = (typeof POI_FOCUS_MODES)[number];

// ---------------------------------------------------------------------------------------------
// The tasks. Prompt text is moved here verbatim from the call sites it used to live in.
// ---------------------------------------------------------------------------------------------

export const AI_TASKS = {
  /** Plan.tsx: the free-text conversation that settles destination(s) and duration. */
  gather: {
    model: SONNET,
    maxTokens: 1024,
    build: (input, now) => {
      const language = input.language === "ar" ? "ar" : "en";
      return { system: buildGatherSystemPrompt(now, language), messages: chatMessages(input) };
    },
  },

  /** sites.ts generatePoiBatch: one category-scoped batch of points of interest for a city. */
  poiBatch: {
    model: SONNET,
    maxTokens: 1500,
    build: (input) => {
      const city = str(input, "city", 120);
      const country = str(input, "country", 120, true);
      const focusMode = oneOf(input, "focus", POI_FOCUS_MODES);
      const count = int(input, "count", 1, 4);
      let focus: string;
      if (focusMode === "top") {
        focus =
          "Focus on the single most popular, iconic highlights overall -- the handful of things a " +
          "first-time visitor would recognize immediately.";
      } else {
        const category = oneOf(input, "category", CATEGORIES);
        focus =
          focusMode === "hiddenGem"
            ? `Focus specifically on the "${category}" category. Favor lesser-known "hidden gem" spots locals love, not tourist staples.`
            : `Focus specifically on the "${category}" category, on the best-known, must-see highlights.`;
      }
      const system = `You are a travel research assistant for Battuta, a cultural-discovery app. Generate up to ${count} real, accurate points of interest for a given city. ${focus} Every place must be in that city or a short trip from it (under about an hour away): never a well-known place from another city in the same country. If the city has fewer real places that fit, return fewer (even an empty array) rather than filling the list from elsewhere. Categories MUST be exactly one of these 8 strings, verbatim, no variations: ${CATEGORIES.map((c) => `"${c}"`).join(", ")}. Tags MUST be 1-2 of exactly these strings, verbatim, no variations: ${SUGGESTION_TAGS.map((t) => `"${t}"`).join(", ")}. Coordinates must be the place's own real location, not the city centre or a nearby landmark's. Keep descriptions to 10-14 words. ${ARABIC_VOICE_GUIDANCE} Respond with ONLY a JSON array, no prose, no markdown fences. Each item: {"name": string, "nameAr": string (the place's real Arabic name if one exists, otherwise a natural Arabic rendering), "category": string (one of the 8 exact category strings above), "tags": string[1-2] (from the exact tag list above, whichever genuinely fit -- omit any that don't), "description": string (10-14 words, warm editorial tone, no markdown), "descriptionAr": string (10-14 words), "lat": number, "lng": number, "mustSee": boolean (true only for iconic, unmissable landmarks a first-time visitor shouldn't skip), "durationMinutes": number (typical time a visitor spends here, in minutes)}.`;
      return { system, messages: user(`Generate up to ${count} points of interest for ${city}, ${country}.`) };
    },
  },

  /** activities.ts generateActivityBatch: activities of one type for a city. */
  activityBatch: {
    model: SONNET,
    maxTokens: 1500,
    build: (input) => {
      const city = str(input, "city", 120);
      const country = str(input, "country", 120, true);
      const activityType = oneOf(input, "activityType", ACTIVITY_TYPES);
      const count = int(input, "count", 1, 4);
      const system = `You are a travel research assistant for Battuta, a cultural-discovery app. Generate up to ${count} real activities/experiences of the type "${activityType}" for a given city -- not landmarks, actual things a traveller can go and do. For a district/neighborhood-level recommendation (e.g. going out for drinks, or shopping), name the actual district or street locals go to, set isArea true, areaName to that district's name, and lat/lng to its approximate centroid. For a single specific spot (e.g. a particular beach or hiking trail), set isArea false with that spot's real coordinates. If the city genuinely has few or no good options for this activity type, return fewer items (even an empty array) rather than inventing one. Keep descriptions to 10-14 words. ${ARABIC_VOICE_GUIDANCE} Respond with ONLY a JSON array, no prose, no markdown fences. Each item: {"name": string, "nameAr": string (the district/spot's real Arabic name if one exists, otherwise a natural Arabic rendering), "activityType": "${activityType}", "description": string (10-14 words, warm editorial tone, no markdown), "descriptionAr": string (10-14 words), "tags": string[1-2], "lat": number, "lng": number, "isArea": boolean, "areaName": string or null, "mustDo": boolean (true only for a genuinely iconic, unmissable experience), "durationMinutes": number (typical time spent, in minutes)}.`;
      return { system, messages: user(`Generate up to ${count} "${activityType}" activities for ${city}, ${country}.`) };
    },
  },

  /** popularDestinations.ts: three suggested destinations for a traveller's home city. */
  popularDestinations: {
    model: SONNET,
    maxTokens: 1000,
    build: (input) => {
      const originCity = str(input, "originCity", 120);
      const originCountry = str(input, "originCountry", 120, true);
      const system =
        "You are a travel assistant for Battuta. Given a traveller's home city, suggest the 3 most " +
        "popular, appealing travel destinations for someone leaving from there, considering realistic " +
        "flight access. For each, give the city name, country name, a short one-line reason (under " +
        "15 words), in both English and Arabic, and 1-2 tags describing the destination. Tags MUST be " +
        `exactly from this list, verbatim, no variations: ${SUGGESTION_TAGS.map((t) => `"${t}"`).join(", ")}. ` +
        ARABIC_VOICE_GUIDANCE +
        ' Respond with ONLY a JSON array, no prose, no markdown fences: [{"city": string, "cityAr": ' +
        'string, "country": string, "countryAr": string, "reason": string, "reasonAr": string, "tags": string[1-2]}].';
      return { system, messages: user(`Traveller is based in ${originCity}, ${originCountry}.`) };
    },
  },

  /** tripContextFiltering.ts: flags candidates clearly unsuitable for the family travelling. */
  familyFilter: {
    model: SONNET,
    maxTokens: 1000,
    build: (input) => {
      const familyNotes = str(input, "familyNotes", 1000);
      const candidates = places(input, "candidates", 200, true);
      const system = `You help make sure a family trip's itinerary is age-appropriate. Given a traveller's note about who's joining the trip and a list of candidate places (JSON), respond with ONLY a JSON array of place names from the list that are CLEARLY unsuitable for them -- e.g. adult nightlife venues, bars, extreme or very long physically demanding activities for young children, anything 18+. Only flag places that are obviously unsuitable, not borderline ones -- when in doubt, leave it out of the array. If nothing is unsuitable, respond with an empty array []. No prose.`;
      return { system, messages: user(`Traveling with: ${familyNotes.trim()}\nCandidates: ${JSON.stringify(candidates)}`) };
    },
  },

  /** SwapPanel.tsx rankByQuery: orders replacement candidates by fit to a free-text request. */
  swapRank: {
    model: SONNET,
    maxTokens: 1500,
    build: (input) => {
      const query = str(input, "query", 500);
      const candidates = places(input, "candidates", 200, true);
      const system = `You help pick a replacement stop for a trip itinerary. Given a traveller's request and a list of candidate places (JSON), respond with ONLY a JSON array of place names from the list, ordered from most to least relevant to the request. Omit places that don't fit at all. No prose.`;
      return { system, messages: user(`Request: "${query}"\nCandidates: ${JSON.stringify(candidates)}`) };
    },
  },

  /** SiteDetailModal.tsx: the bilingual long description shown the first time a place is opened. */
  siteDescription: {
    model: SONNET,
    maxTokens: 1000,
    build: (input) => {
      const siteName = str(input, "siteName", 200);
      const city = str(input, "city", 120);
      const context = str(input, "context", 1000, true);
      const system = `You write warm, editorial 3-4 sentence descriptions of cultural sites for travellers, for the Battuta app, in both English and Arabic. No markdown, no bullet points, no em dashes. ${ARABIC_VOICE_GUIDANCE} Respond with ONLY a JSON object, no prose, no markdown fences: {"description": string, "descriptionAr": string}.`;
      return { system, messages: user(`Write a description of ${siteName} in ${city}. Context: ${context}`) };
    },
  },

  /** cityTips.ts generateTipCategory: one section of a city's travel guide. */
  tipCategory: {
    model: SONNET,
    maxTokens: 800,
    build: (input) => {
      const city = str(input, "city", 120);
      const country = str(input, "country", 120, true);
      const key = oneOf(input, "key", TIP_KEYS);
      const label = TIP_CATEGORIES.find((c) => c.key === key)!.label;
      const system = `You are a travel research assistant for Battuta, a cultural-discovery app. Write a practical, specific "${label}" section of a local travel guide for the given city (2-4 concise, practical sentences, not generic advice). ${ARABIC_VOICE_GUIDANCE} Respond with ONLY a JSON object, no prose, no markdown fences: {"${key}": string, "${arabicKey(key)}": string}.`;
      return { system, messages: user(`Write it for ${city}, ${country}.`) };
    },
  },

  /** TripDetail.tsx: the bilingual weather and packing tip for a trip. */
  weatherTip: {
    model: SONNET,
    maxTokens: 600,
    build: (input) => {
      const context = [
        `Destination(s): ${str(input, "destinations", 300)}`,
        input.dates ? `Travel dates: ${str(input, "dates", 100)}` : null,
        input.duration ? `Duration: ${int(input, "duration", 1, 60)} days` : null,
        input.budget ? `Budget: ${str(input, "budget", 50)}` : null,
        input.notes ? `Traveler notes: ${str(input, "notes", 1000)}` : null,
      ]
        .filter(Boolean)
        .join("\n");
      const system = `You are a travel assistant for Battuta. Write a short, practical weather and packing tip (2-3 sentences) for the trip described below, in both English and Arabic. No markdown, no bullet points, no em dashes. ${ARABIC_VOICE_GUIDANCE} Respond with ONLY a JSON object, no prose, no markdown fences: {"tip": string, "tipAr": string}.`;
      return { system, messages: user(context) };
    },
  },

  // --- Simple tasks: Haiku, low effort ---------------------------------------------------------

  /** Plan.tsx: short bilingual titles for each day of a built itinerary. */
  dayTitles: {
    model: HAIKU,
    maxTokens: 3000,
    effort: "low",
    build: (input) => {
      const destination = str(input, "destination", 300);
      const notes = str(input, "notes", 1000, true);
      const days = list(input, "days", 60).map((raw, i) => {
        const d = obj(raw, `days[${i}]`);
        const stops = Array.isArray(d.stops) ? d.stops.slice(0, 12).map((s) => String(s).slice(0, 200)) : [];
        return { day: int(d, "day", 1, 60), city: str(d, "city", 120, true) || undefined, stops };
      });
      const system = `You are Battuta, a travel-planning assistant. For a trip to ${destination}, write a short, evocative title (3-5 words, no "Day N" prefix) for each day below, based on its stops and (if given) its city, in both English and Arabic.${notes ? ` Traveler notes: ${notes}` : ""} ${ARABIC_VOICE_GUIDANCE}

Days: ${JSON.stringify(days)}

Output ONLY a JSON array of ${days.length} objects, in day order, no other text. Each item: {"label": string (English title), "labelAr": string (Arabic title)}. Example: [{"label": "Old Town & Markets", "labelAr": "البلدة القديمة والأسواق"}, {"label": "Coastal Escape", "labelAr": "هروب إلى الساحل"}]`;
      return { system, messages: user("Write the day titles now.") };
    },
  },

  /** SiteDetailModal.tsx: Arabic for a long description cached before bilingual content existed. */
  translateDescription: {
    model: HAIKU,
    maxTokens: 2000,
    effort: "low",
    build: (input) => {
      const siteName = str(input, "siteName", 200);
      const city = str(input, "city", 120);
      const text = str(input, "text", 4000);
      const system = `You are a professional Arabic translator for Battuta, a cultural-discovery app. ${ARABIC_VOICE_GUIDANCE} Respond with ONLY a JSON object, no prose, no markdown fences: {"descriptionAr": string}.`;
      return { system, messages: user(`Translate this description of ${siteName} in ${city}: ${text}`) };
    },
  },

  /** cityTips.ts: Arabic for tip sections cached before bilingual content existed. */
  translateTips: {
    model: HAIKU,
    maxTokens: 4000,
    effort: "low",
    build: (input) => {
      const city = str(input, "city", 120);
      const sectionsRaw = obj(input.sections, '"sections"');
      const keys = Object.keys(sectionsRaw);
      if (keys.length === 0 || keys.some((k) => !TIP_KEYS.includes(k))) throw new TaskInputError('"sections" has unknown keys');
      const sections = Object.fromEntries(keys.map((k) => [k, str(sectionsRaw, k, 2000)]));
      const system = `You are a professional Arabic translator for Battuta, a cultural-discovery app. ${ARABIC_VOICE_GUIDANCE} Respond with ONLY a JSON object, no prose, no markdown fences, one key per item given, each value the Arabic translation of that item's text.`;
      return { system, messages: user(`Translate these ${city} travel guide sections: ${JSON.stringify(sections)}`) };
    },
  },

  /** activities.ts: Arabic names and descriptions for activities cached in English only. */
  translateActivities: {
    model: HAIKU,
    maxTokens: 3000,
    effort: "low",
    build: (input) => {
      const city = str(input, "city", 120);
      const items = places(input, "items", 10, false);
      const system = `You are a professional Arabic translator for Battuta, a cultural-discovery app. ${ARABIC_VOICE_GUIDANCE} Respond with ONLY a JSON array, no prose, no markdown fences. Each item: {"name": string (must match input exactly), "nameAr": string, "descriptionAr": string}.`;
      return { system, messages: user(`Activities in ${city}: ${JSON.stringify(items)}`) };
    },
  },

  /** sites.ts: Arabic names and descriptions for places cached in English only. */
  translateSites: {
    model: HAIKU,
    maxTokens: 3000,
    effort: "low",
    build: (input) => {
      const city = str(input, "city", 120);
      const items = places(input, "items", 10, false);
      const system = `You are a professional Arabic translator for Battuta, a cultural-discovery app. ${ARABIC_VOICE_GUIDANCE} Respond with ONLY a JSON array, no prose, no markdown fences. Each item: {"name": string (must match input exactly), "nameAr": string, "descriptionAr": string}.`;
      return { system, messages: user(`Places in ${city}: ${JSON.stringify(items)}`) };
    },
  },

  /**
   * Plan.tsx, before a trip is built: finds candidates that are the same real place under
   * different names (other languages, transliterations, "X" vs "X Museum"), and the candidates the
   * traveller asked for in their notes. Backs up the free name matching in placeMatching.ts.
   */
  matchPlaces: {
    model: HAIKU,
    maxTokens: 3000,
    effort: "low",
    build: (input) => {
      const city = str(input, "city", 120);
      const notes = str(input, "notes", 1000, true);
      const candidates = places(input, "candidates", 200, true).map(({ name, category }) => ({ name, category }));
      const system = `You check a list of candidate places for a trip itinerary in one city. Do two things. 1) Find duplicates: entries that refer to the same real-world place or experience under different names (another language or transliteration, e.g. "Ayasofya Museum" and "Hagia Sophia"; a place and an activity at that place, e.g. "Uzungöl" and "Uzungöl Lake Walk"). Only group entries you are confident are the same place; different places on the same street or in the same area are NOT duplicates. 2) If the traveller's notes name specific places they want to see, list the candidates that match them. Use names exactly as given in the list. Respond with ONLY a JSON object, no prose, no markdown fences: {"duplicates": string[][] (each inner array 2+ names of the same place), "requested": string[]}.`;
      return {
        system,
        messages: user(`City: ${city}\nTraveller notes: ${notes || "(none)"}\nCandidates: ${JSON.stringify(candidates)}`),
      };
    },
  },

  /** sites.ts: must-see flag and visit length for places cached before those fields existed. */
  classifySites: {
    model: HAIKU,
    maxTokens: 2000,
    effort: "low",
    build: (input) => {
      const city = str(input, "city", 120);
      const items = places(input, "items", 10, true);
      const system = `You are a travel research assistant. For each place below (in ${city}), decide: is it an iconic, unmissable "must-see" landmark for a first-time visitor (true/false), and how many minutes does a typical visitor spend there. Respond with ONLY a JSON array, no prose, no markdown fences. Each item: {"name": string (must match input exactly), "mustSee": boolean, "durationMinutes": number}.`;
      return { system, messages: user(`Places: ${JSON.stringify(items)}`) };
    },
  },
} satisfies Record<string, TaskSpec>;

export type AiTaskName = keyof typeof AI_TASKS;

export function isAiTaskName(name: unknown): name is AiTaskName {
  return typeof name === "string" && Object.prototype.hasOwnProperty.call(AI_TASKS, name);
}

// ---------------------------------------------------------------------------------------------
// Cost. USD per million tokens, from the published price list; cache writes are 1.25x input and
// cache reads 0.1x input. Haiku 5.5's 100K+ prompt rate never applies here: every prompt is small.
// ---------------------------------------------------------------------------------------------

const PRICES: Record<string, { input: number; output: number }> = {
  [SONNET]: { input: 3, output: 15 },
  [HAIKU]: { input: 0.1, output: 0.5 },
};

export type TokenUsage = {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
};

export function costUsd(model: string, usage: TokenUsage): number {
  const price = PRICES[model];
  if (!price) return 0;
  const cacheWrite = usage.cache_creation_input_tokens || 0;
  const cacheRead = usage.cache_read_input_tokens || 0;
  const dollars =
    (usage.input_tokens * price.input +
      cacheWrite * price.input * 1.25 +
      cacheRead * price.input * 0.1 +
      usage.output_tokens * price.output) /
    1_000_000;
  return Math.round(dollars * 1_000_000) / 1_000_000;
}

// ---------------------------------------------------------------------------------------------
// City places in one call (netlify/functions/city-places-background.ts). Not in AI_TASKS: it runs
// for about a minute, so only the background job calls it, never the browser through plan-agent.
// ---------------------------------------------------------------------------------------------

export const CITY_PLACES_MODEL = SONNET;
export const CITY_PLACES_MAX_TOKENS = 12_000;

/**
 * One request for a city's whole list of places. A single answer sees every pick, so the same
 * place can't come back twice under two names (the parallel batches it replaces could not see
 * each other). `avoid` names places the city already has, for a top-up.
 */
export function buildCityPlacesRequest(input: { city: string; country: string; count: number; avoid: string[] }): {
  system: string;
  messages: AiMessage[];
} {
  const avoid = input.avoid.slice(0, 80).map((n) => n.slice(0, 120));
  const avoidText = avoid.length
    ? ` The city already has these places, so do not include them, under these or any other names: ${avoid.map((n) => `"${n}"`).join(", ")}.`
    : "";
  const system =
    `You are a travel research assistant for Battuta, a cultural-discovery app. Generate a list of up to ${input.count} real, accurate points of interest for a given city: the places a well-planned trip there would draw on. ` +
    `Cover all 8 categories where the city genuinely has them, with the best-known must-see highlights first and then about a third "hidden gem" spots locals love. ` +
    `Every entry must be a different real place. Never list the same place twice under different names or spellings, and never list both a district and a landmark inside it as if they were separate visits: pick whichever a visitor would actually go to.` +
    avoidText +
    ` Every place must be in that city or a short trip from it (under about an hour away): never a well-known place from another city in the same country. If the city has fewer real places that fit, return fewer rather than filling the list from elsewhere. ` +
    `Categories MUST be exactly one of these 8 strings, verbatim, no variations: ${CATEGORIES.map((c) => `"${c}"`).join(", ")}. ` +
    `Tags MUST be 1-2 of exactly these strings, verbatim, no variations: ${SUGGESTION_TAGS.map((t) => `"${t}"`).join(", ")}. ` +
    `Coordinates must be the place's own real location, not the city centre or a nearby landmark's. Keep descriptions to 10-14 words. ${ARABIC_VOICE_GUIDANCE} ` +
    `Respond with ONLY a JSON array, no prose, no markdown fences. Each item: {"name": string, "nameAr": string (the place's real Arabic name if one exists, otherwise a natural Arabic rendering), "category": string (one of the 8 exact category strings above), "tags": string[1-2] (from the exact tag list above, whichever genuinely fit -- omit any that don't), "description": string (10-14 words, warm editorial tone, no markdown), "descriptionAr": string (10-14 words), "lat": number, "lng": number, "mustSee": boolean (true only for iconic, unmissable landmarks a first-time visitor shouldn't skip), "durationMinutes": number (typical time a visitor spends here, in minutes)}.`;
  return { system, messages: user(`Generate up to ${input.count} points of interest for ${input.city}, ${input.country}.`) };
}
