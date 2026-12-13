import { db } from "./api";

export type GenerationKind = "sites" | "activities";

/**
 * Whether a city has already had its one AI generation pass for places or activities. Parallel
 * generation batches return overlapping places, so a pass often lands short of the target count;
 * without this check every later trip to that city re-ran the whole generation (20 calls, about
 * $0.14) and added more duplicates. Any failure reads as "not generated", the old behaviour.
 */
export async function cityAlreadyGenerated(cityId: string, kind: GenerationKind): Promise<boolean> {
  const row = await db("getCityGeneration", { cityId }).catch(() => null);
  return Boolean(kind === "sites" ? row?.sites_generated_at : row?.activities_generated_at);
}

/** Records a completed generation pass. Best-effort: a failure only means one more top-up later. */
export async function markCityGenerated(cityId: string, kind: GenerationKind): Promise<void> {
  await db("markCityGenerated", { cityId, kind }).catch(() => {});
}
