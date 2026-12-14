import { Component, useEffect, useRef, type DetailedHTMLProps, type HTMLAttributes, type ReactNode } from "react";
import { useMapsLibrary } from "@vis.gl/react-google-maps";
import { useTranslation } from "../lib/LanguageContext";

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

/**
 * Anything the Google card throws while rendering (a rejected property, say) shows our own card
 * instead of unmounting the whole page.
 */
export class PlaceCardBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    console.warn("[GooglePlaceCard] Google place card failed", error);
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/**
 * Google's own compact place card (photo, rating, type, opening status) for a stop that has a
 * Google place ID, from the Places UI Kit -- billed per card shown (Essentials: 10,000 free a
 * month). If the key can't use the UI Kit, the element fires gmp-error and the stop falls back to
 * our own mini card. Used in the map's info window (where styling has to be inline) and under trip
 * chat replies; it needs an APIProvider above it.
 */
export default function GooglePlaceCard({ placeId, mapUrl, onError }: { placeId: string; mapUrl: string; onError: () => void }) {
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
