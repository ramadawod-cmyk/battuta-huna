import { supabaseRest } from "./supabase";

/*
 * How much a trip has used its chat, for the free allowance in M4: the questions the traveller
 * sent and the edits they applied. Counted from trip_messages, where every answered question and
 * every applied edit is already recorded, rather than from ai_usage, whose rows are AI calls
 * (several per question) and drive the rate limits. An applied edit still counts after an undo,
 * so undoing can't be used to get edits back.
 */

export type ChatCounts = { questions: number; edits: number };

/** The total in a PostgREST Content-Range header ("0-24/57" or "*\/0"), or null. */
export function totalFromContentRange(header: string | null): number | null {
  const m = header ? /\/(\d+)\s*$/.exec(header) : null;
  return m ? Number(m[1]) : null;
}

async function count(query: string): Promise<number> {
  const res = await supabaseRest(`trip_messages?${query}&select=id`, { method: "HEAD", prefer: "count=exact" });
  if (!res || !res.ok) throw new Error(`Counting messages failed: ${res?.status}`);
  const total = totalFromContentRange(res.headers.get("content-range"));
  if (total === null) throw new Error("Counting messages: no total in the response");
  return total;
}

export async function loadChatCounts(tripId: string): Promise<ChatCounts> {
  const [questions, edits] = await Promise.all([
    count(`trip_id=eq.${tripId}&role=eq.user`),
    count(`trip_id=eq.${tripId}&role=eq.assistant&edit_status=eq.applied`),
  ]);
  return { questions, edits };
}
