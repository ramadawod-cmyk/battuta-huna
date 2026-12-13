import { useEffect, useRef, useState } from "react";
import GooglePlaceCard, { PlaceCardBoundary } from "./GooglePlaceCard";
import { googleMapsUrl } from "../lib/googlePlaces";
import type { ChatPlace } from "../lib/chatPlaces";

/**
 * The Google cards under a chat reply, side by side and scrolling sideways. Google bills each card
 * shown, so a card loads only once it scrolls into view: reopening a long chat doesn't load the
 * cards of replies far up. A card that fails falls back to a plain Google Maps link.
 */
export default function ChatPlaceCards({ places }: { places: ChatPlace[] }) {
  if (places.length === 0) return null;
  return (
    <div className="flex gap-[10px] overflow-x-auto pb-[4px] -mx-[2px] px-[2px]">
      {places.map((p) => (
        <LazyCard key={p.placeId} place={p} />
      ))}
    </div>
  );
}

function LazyCard({ place }: { place: ChatPlace }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);
  const [failed, setFailed] = useState(false);
  const mapUrl = googleMapsUrl(place.name, place.placeId);

  useEffect(() => {
    const el = ref.current;
    if (!el || visible) return;
    if (typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "100px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [visible]);

  const link = (
    <a
      href={mapUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="block text-[13px] font-semibold text-text-primary underline decoration-secondary-purple/40"
      dir="auto"
    >
      {place.name}
    </a>
  );

  return (
    <div ref={ref} className="shrink-0 w-[260px] min-h-[120px] bg-white border border-[#ECEAF5] rounded-[16px] p-[10px]">
      {failed ? (
        link
      ) : visible ? (
        <PlaceCardBoundary fallback={link}>
          <GooglePlaceCard placeId={place.placeId} mapUrl={mapUrl} onError={() => setFailed(true)} />
        </PlaceCardBoundary>
      ) : null}
    </div>
  );
}
