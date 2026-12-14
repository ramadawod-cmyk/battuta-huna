import { useEffect, useState } from "react";
import { wikiImageByTitle, wikiImagesBySearch } from "./api";
import { isOffline, offlineImage } from "./offlineTrips";

const cache = new Map<string, string | null>();
const RETRY_DELAYS_MS = [4000, 12000];

/**
 * Lazily resolves a thumbnail for a title, cached across the session. Tries an exact Wikipedia
 * article match first (fast), then falls back to a fuzzy Commons search — the same fallback
 * SiteDetail's photo gallery uses — since many AI-generated place names (a specific market, a
 * neighbourhood) have no exact Wikipedia article but do turn up in a Commons image search.
 */
export function useWikiThumbnail(title: string | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(title ? cache.get(title) ?? null : null);

  useEffect(() => {
    if (!title) return;
    if (cache.has(title)) {
      setUrl(cache.get(title) ?? null);
      return;
    }
    // Without a connection, a trip saved for offline knows its pictures (see offlineTrips.ts).
    if (isOffline()) {
      const saved = offlineImage(title);
      if (saved !== undefined) setUrl(saved);
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const attempt = (n: number) => {
      wikiImageByTitle(title)
        .then((result) => result?.url ?? wikiImagesBySearch(title).then((images) => images[0]?.url ?? null))
        .then((resolved) => {
          cache.set(title, resolved);
          if (!cancelled) setUrl(resolved);
        })
        .catch(() => {
          // Wikimedia was busy: not the same as "no picture". Try again a little later, and
          // leave nothing cached so the next visit tries afresh.
          if (!cancelled && n < RETRY_DELAYS_MS.length) timer = setTimeout(() => attempt(n + 1), RETRY_DELAYS_MS[n]);
        });
    };
    attempt(0);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [title]);

  return url;
}

/** The same lookup as useWikiThumbnail, for saving a trip offline. Rejects when Wikimedia is busy. */
export async function resolveWikiThumbnail(title: string): Promise<string | null> {
  if (cache.has(title)) return cache.get(title) ?? null;
  const result = await wikiImageByTitle(title);
  const resolved = result?.url ?? (await wikiImagesBySearch(title))[0]?.url ?? null;
  cache.set(title, resolved);
  return resolved;
}
