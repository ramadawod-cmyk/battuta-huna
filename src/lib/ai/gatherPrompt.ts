import BATTUTA_CHAT_AGENT_TEMPLATE from "../agent-rules/battuta-chat-agent";
import { ARABIC_VOICE_GUIDANCE } from "../arabicVoice";
import type { Language } from "../i18n/translate";

// agent-rules/battuta-chat-agent.ts IS the system prompt (edit it directly, not this file, to
// change the agent's wording/rules); this file only fills in the two placeholders it documents.
// Kept apart from planFlow.ts so the plan-agent Netlify function can build it without bundling the
// itinerary planner.

function formatToday(today: Date): string {
  return today.toLocaleDateString("en-US", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}

/**
 * Takes today's date so the agent can reason about relative time ("next month", "this winter") and
 * seasonal fit without ever needing to ask the traveller for it, and can suggest actual
 * destinations instead of only accepting ones the traveller already named.
 */
export function buildGatherSystemPrompt(today: Date, language: Language = "en"): string {
  const languageInstruction = language === "ar" ? `Reply to the traveller in Arabic. ${ARABIC_VOICE_GUIDANCE} ` : "";
  return BATTUTA_CHAT_AGENT_TEMPLATE.replace("{{TODAY}}", formatToday(today)).replace(
    "{{LANGUAGE_INSTRUCTION}}",
    languageInstruction,
  );
}
