import { Component, useEffect, useRef, useState, type DetailedHTMLProps, type HTMLAttributes, type ReactNode } from "react";
import {
  APIProvider,
  Map as GoogleMap,
  AdvancedMarker,
  InfoWindow,
  Pin,
  useMap,
  useMapsLibrary,
  useAdvancedMarkerRef,
} from "@vis.gl/react-google-maps";
import ImagePlaceholder from "./ImagePlaceholder";
import { useTranslation } from "../lib/LanguageContext";
import { useWikiThumbnail } from "../lib/useWikiThumbnail";
import type { TripSlot } from "../lib/types";

// Google's Places UI Kit elements (see GooglePlaceCard), which React renders as custom elements.
type CustomElement = DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & Record<string, unknown>;
declare module "react" {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace JSX {
    interface IntrinsicElements {
      "gmp-place-details-compact": CustomElement;
      "gmp-place-details-place-request": CustomElement;
      "gmp-place-standard-content": CustomElement;
    }
  }
}

/** One stop's pin: Google Maps' own red pin, carrying the stop's number so the day's order shows. */
function MapPin({ index, selected }: { index: number; selected: boolean }) {
  return (
    <Pin
      background="#EA4335"
      borderColor="#B31412"
      glyphColor="#ffffff"
      glyphText={String(index + 1)}
      scale={selected ? 1.35 : 1.1}
    />
  );
}

/**
 * Lives inside <GoogleMap> so it can call useMap() for imperative camera control. Fits the whole
 * stop list into view only when the list itself changes (new day), and just pans (no re-fit) when
 * the selection changes -- re-fitting on every tap is what made selecting a stop feel like the
 * whole map resetting.
 */
function MapCamera({ slots, selectedSlot }: { slots: TripSlot[]; selectedSlot: TripSlot | null }) {
  const map = useMap();
  const slotsKey = slots.map((s) => s.name).join("|");

  useEffect(() => {
    if (!map || slots.length === 0) return;
    const bounds = new google.maps.LatLngBounds();
    slots.forEach((s) => bounds.extend({ lat: s.lat, lng: s.lng }));
    map.fitBounds(bounds, 40);
    // A single-stop day collapses the bounds to a point, which Google zooms in uncomfortably
    // close on -- clamp it back once the fit settles.
    const listener = google.maps.event.addListenerOnce(map, "idle", () => {
      if ((map.getZoom() ?? 0) > 16) map.setZoom(16);
    });
    return () => listener.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, slotsKey]);

  useEffect(() => {
    if (!map || !selectedSlot) return;
    map.panTo({ lat: selectedSlot.lat, lng: selectedSlot.lng });
  }, [map, selectedSlot]);

  return null;
}

/**
 * Anything the Google card throws while rendering (a rejected property, say) shows our own card
 * instead of unmounting the whole trip page.
 */
class PlaceCardBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    console.warn("[TripDayMap] Google place card failed", error);
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/**
 * Google's own compact place card (photo, rating, type, opening status) for a stop that has a
 * Google place ID, from the Places UI Kit -- billed per card shown (Essentials: 10,000 free a
 * month). If the key can't use the UI Kit, the element fires gmp-error and the stop falls back to
 * our own mini card. It sits in the map's shadow DOM, so its styling has to be inline.
 */
function GooglePlaceCard({ placeId, mapUrl, onError }: { placeId: string; mapUrl: string; onError: () => void }) {
  const { t } = useTranslation();
  const places = useMapsLibrary("places");
  const ref = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.addEventListener("gmp-error", onError);
    return () => el.removeEventListener("gmp-error", onError);
  }, [places, onError]);

  if (!places) return null;
  return (
    <div style={{ width: 260 }}>
      {/* Vertical is the default orientation; the element rejects "vertical" as a value. */}
      <gmp-place-details-compact
        ref={ref}
        style={{ width: "100%", padding: 0, margin: 0, border: "none", backgroundColor: "transparent", colorScheme: "light" }}
      >
        <gmp-place-details-place-request place={placeId}></gmp-place-details-place-request>
        <gmp-place-standard-content></gmp-place-standard-content>
      </gmp-place-details-compact>
      <a
        href={mapUrl}
        target="_blank"
        rel="noopener noreferrer"
        style={{ display: "block", marginTop: 6, fontSize: 13, fontWeight: 600, color: "#1a73e8" }}
      >
        {t("tripMap.openInGoogleMaps")}
      </a>
    </div>
  );
}

/**
 * One marker plus the mini thumbnail+name popup shown while it's selected. The popup closing
 * itself (close button, Escape, tapping elsewhere) calls onSelect(null) so the parent's selection
 * state and the open InfoWindow never drift apart -- there's exactly one source of truth
 * (selected), not a separate local "is this window open" flag.
 */
function TripMapMarker({
  slot,
  index,
  selected,
  onSelect,
}: {
  slot: TripSlot;
  index: number;
  selected: boolean;
  onSelect: (slot: TripSlot | null) => void;
}) {
  const { language } = useTranslation();
  const [markerRef, marker] = useAdvancedMarkerRef();
  const [cardFailed, setCardFailed] = useState(false);
  // Same cached-image-first pattern as ItinerarySlotRow -- see the note on TripSlot.imageUrl.
  const liveImageUrl = useWikiThumbnail(slot.imageUrl ? null : slot.name);
  const imageUrl = slot.imageUrl || liveImageUrl;
  const name = language === "ar" && slot.nameAr ? slot.nameAr : slot.name;
  const ownCard = (
    <div className="flex items-center gap-[10px] p-[2px]">
      <div className="bg-surface-lavender rounded-[10px] size-[48px] shrink-0 overflow-hidden">
        {imageUrl ? <img src={imageUrl} alt="" className="size-full object-cover" /> : <ImagePlaceholder />}
      </div>
      <p className="font-heading font-semibold text-[13px] text-text-primary max-w-[140px] leading-tight">
        {name}
      </p>
    </div>
  );

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={{ lat: slot.lat, lng: slot.lng }}
        zIndex={selected ? 10 : index}
        onClick={() => onSelect(slot)}
      >
        <MapPin index={index} selected={selected} />
      </AdvancedMarker>
      {selected && marker && (
        <InfoWindow anchor={marker} onClose={() => onSelect(null)}>
          {slot.placeId && !cardFailed ? (
            <PlaceCardBoundary fallback={ownCard}>
              <GooglePlaceCard placeId={slot.placeId} mapUrl={slot.mapUrl} onError={() => setCardFailed(true)} />
            </PlaceCardBoundary>
          ) : (
            ownCard
          )}
        </InfoWindow>
      )}
    </>
  );
}

/**
 * The Google Maps panel for one day's stops -- used by TripDetail's persistent split-view map
 * pane. Fills its container; carries zero styling of its own (no radius, no shadow) since the
 * host fully controls framing via `className` -- TripDetail currently wants it edge-to-edge, not
 * boxed in a card.
 */
export default function TripDayMap({
  slots,
  selectedSlot,
  onSelectSlot,
  className = "",
}: {
  slots: TripSlot[];
  selectedSlot: TripSlot | null;
  onSelectSlot: (slot: TripSlot | null) => void;
  className?: string;
}) {
  const { t, language } = useTranslation();
  const googleMapsKey = import.meta.env.VITE_GOOGLE_MAPS_KEY;
  // Google's own shared testing ID -- fine for local dev with no key configured yet, but a real
  // Map ID (Google Cloud Console > Map Management) is required before this goes live, since
  // Advanced Markers refuse to render without one.
  const googleMapsMapId = import.meta.env.VITE_GOOGLE_MAPS_ID || "DEMO_MAP_ID";

  if (!googleMapsKey) {
    return (
      <div className={`bg-surface-lavender/40 flex items-center justify-center text-text-secondary text-[13px] text-center p-[24px] ${className}`}>
        {t("tripMap.mapUnavailable")}
      </div>
    );
  }

  return (
    <APIProvider apiKey={googleMapsKey} language={language}>
      <GoogleMap
        mapId={googleMapsMapId}
        defaultCenter={{ lat: 20, lng: 0 }}
        defaultZoom={2}
        gestureHandling="greedy"
        disableDefaultUI
        zoomControl
        className={className}
      >
        <MapCamera slots={slots} selectedSlot={selectedSlot} />
        {slots.map((slot, i) => (
          <TripMapMarker
            key={slot.name}
            slot={slot}
            index={i}
            selected={selectedSlot?.name === slot.name}
            onSelect={onSelectSlot}
          />
        ))}
      </GoogleMap>
    </APIProvider>
  );
}
