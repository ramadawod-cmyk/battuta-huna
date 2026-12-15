import { useState } from "react";
import { Map } from "lucide-react";
import swapIcon from "../assets/trip-detail/swap-icon.svg";
import { formatDuration } from "../lib/categories";
import { GUIDE_ACCENT_CLASSES, GUIDE_META } from "../lib/guideMeta";
import { useTranslation } from "../lib/LanguageContext";
import { useWikiThumbnail } from "../lib/useWikiThumbnail";
import ImagePlaceholder from "./ImagePlaceholder";
import { track } from "../lib/analytics";
import { legsFromDays, tripDestinations } from "../lib/trips";
import { arabicKey, TIP_CATEGORIES, type CityTips } from "../lib/cityTips";
import type { Trip, TripSlot } from "../lib/types";

function ItinerarySlotRow({
  slot,
  onViewDetails,
  onSwap,
}: {
  slot: TripSlot;
  onViewDetails: () => void;
  // Omitted entirely (not just disabled) in a read-only context like the public share page --
  // there's no trip to mutate there.
  onSwap?: () => void;
}) {
  const { t, language } = useTranslation();
  // Prefers whatever image was already resolved+cached elsewhere (see the note on TripSlot.imageUrl
  // in types.ts) -- only falls back to a fresh live lookup (passing null skips the fetch entirely,
  // see useWikiThumbnail) when the slot predates that or nothing was ever found for it.
  const liveImageUrl = useWikiThumbnail(slot.imageUrl ? null : slot.name);
  const imageUrl = slot.imageUrl || liveImageUrl;
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const name = language === "ar" && slot.nameAr ? slot.nameAr : slot.name;
  const description = language === "ar" && slot.descriptionAr ? slot.descriptionAr : slot.description;
  return (
    <div className="flex items-start gap-[16px] py-[10px]">
      <div className="w-[80px] shrink-0 mt-[2px]">
        <p className="text-[12px] font-medium text-text-secondary"><span dir="ltr">{slot.time}</span></p>
        {slot.durationMinutes && (
          <p className="text-[11px] text-text-secondary/70 mt-[2px]">{formatDuration(slot.durationMinutes)}</p>
        )}
      </div>
      <button onClick={onViewDetails} className="flex items-start gap-[16px] flex-1 min-w-0 text-start">
        <div className="size-[56px] shrink-0 rounded-[12px] bg-surface-lavender overflow-hidden">
          {imageUrl && imageUrl !== failedUrl ? (
            <img src={imageUrl} alt="" onError={() => setFailedUrl(imageUrl)} className="size-full object-cover" />
          ) : (
            <ImagePlaceholder category={slot.category} kind={slot.kind} />
          )}
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-[8px]">
            <p className="font-heading font-semibold text-[16px] text-text-primary">{name}</p>
            {slot.kind === "activity" && (
              <span className="shrink-0 rounded-[8px] bg-secondary-purple/15 text-secondary-purple text-[10px] font-bold tracking-[0.4px] px-[6px] py-[2px]">
                {t("plan.activityBadge")}
              </span>
            )}
          </div>
          <p className="text-[13px] leading-[1.4] text-text-secondary mt-[6px]">{description}</p>
        </div>
      </button>
      {onSwap && (
        <button onClick={onSwap} aria-label={t("tripContent.swapAria", { name })} className="shrink-0 size-[32px]">
          <img src={swapIcon} alt="" className="size-full" />
        </button>
      )}
    </div>
  );
}

function GuideCard({
  tipKey,
  value,
  expanded,
  onToggle,
}: {
  tipKey: string;
  value: string;
  expanded: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const meta = GUIDE_META[tipKey];
  const title = meta ? t(meta.labelKey) : tipKey;
  const Icon = meta?.icon;
  const accentClasses = GUIDE_ACCENT_CLASSES[meta?.accent || "purple"];
  const isLong = value.length > 100;
  return (
    <div className="bg-white border border-border rounded-[16px] p-[16px]">
      <div className="flex items-center gap-[10px]">
        <div className={`size-[36px] rounded-full flex items-center justify-center shrink-0 ${accentClasses.bg}`}>
          {Icon && <Icon className={`size-[18px] ${accentClasses.text}`} strokeWidth={2} />}
        </div>
        <p className="font-heading font-semibold text-[14px] text-text-primary">{title}</p>
      </div>
      <p className={`text-[12px] leading-[1.4] text-text-secondary mt-[10px] ${expanded ? "" : "line-clamp-2"}`}>
        {value}
      </p>
      {isLong && (
        <button onClick={onToggle} className="text-[12px] font-medium text-secondary-purple mt-[6px]">
          {expanded ? t("tripContent.showLess") : t("tripContent.readMore")}
        </button>
      )}
    </div>
  );
}

/**
 * The itinerary tab's rendering, shared between the owner's TripDetail (where it sits beside an
 * embedded day map) and the public /shared page. `onSwap`/`onViewMapForDay` are optional and
 * omitted entirely (not passed-but-disabled) on the public page, since neither works there:
 * swapping mutates a trip the viewer doesn't own, and the map is driven by TripDetail's own state.
 */
export function TripItinerary({
  trip,
  onViewDetails,
  onSwap,
  onViewMapForDay,
  activeDayForMap,
}: {
  trip: Trip;
  onViewDetails: (day: number, slot: TripSlot) => void;
  onSwap?: (day: number, slotName: string) => void;
  onViewMapForDay?: (day: number) => void;
  // Highlights whichever day's "Map view" pill matches what the embedded map is currently
  // showing, so the link between a day card and the map panel reads clearly.
  activeDayForMap?: number;
}) {
  const { t, language } = useTranslation();
  const destinations = tripDestinations(trip);
  const isMultiCity = destinations.length > 1;
  const visibleDays = trip.days.filter((day) => day.slots.some((s) => !s._removed));
  const itineraryLegs = legsFromDays(visibleDays);

  return (
    <div className="flex flex-col gap-[24px]">
      {itineraryLegs.map((leg, legIdx) => (
        <div key={leg.cityId || leg.city || legIdx} className="flex flex-col gap-[24px]">
          {isMultiCity && leg.city && (
            <p className="font-heading font-semibold text-[19px] text-text-primary">{leg.city}</p>
          )}
          {leg.days.map((day) => (
            <div
              key={day.day}
              className="bg-white rounded-[20px] shadow-[0px_8px_24px_0px_rgba(48,48,48,0.06)] p-[18px] sm:p-[22px]"
            >
              <div className="flex items-center gap-[8px]">
                <p className="font-bold text-[15px] text-secondary-purple tracking-[0.6px]">
                  {(language === "ar" && day.labelAr) || day.label || t("trip.dayFallback", { number: day.day })}
                </p>
                {onViewMapForDay && (
                  <button
                    type="button"
                    onClick={() => {
                      track("Map Link Clicked", { name: trip.city, source: "trip_detail", day: day.day });
                      onViewMapForDay(day.day);
                    }}
                    className={`flex items-center gap-[4px] rounded-full px-[10px] py-[3px] text-[12px] font-medium transition-colors ${
                      activeDayForMap === day.day
                        ? "bg-secondary-purple text-white"
                        : "text-secondary-purple underline hover:opacity-70"
                    }`}
                  >
                    <Map size={13} strokeWidth={2} />
                    {t("tripContent.mapView")}
                  </button>
                )}
              </div>
              <div className="flex flex-col mt-[12px] divide-y divide-border/60">
                {day.slots
                  .filter((slot) => !slot._removed)
                  .map((slot) => (
                    <ItinerarySlotRow
                      key={`${day.day}-${slot.name}`}
                      slot={slot}
                      onViewDetails={() => onViewDetails(day.day, slot)}
                      onSwap={onSwap ? () => onSwap(day.day, slot.name) : undefined}
                    />
                  ))}
              </div>
            </div>
          ))}
        </div>
      ))}
      {trip.days.length === 0 && (
        <p className="text-text-secondary text-[14px]">{t("tripContent.noItinerary")}</p>
      )}
    </div>
  );
}

/** The travel guide tab's rendering, shared between TripDetail and the public /shared page. */
export function TripGuide({
  trip,
  tipsByCity,
  expandedGuideKeys,
  onToggleGuideKey,
}: {
  trip: Trip;
  tipsByCity: Record<string, CityTips>;
  expandedGuideKeys: Set<string>;
  onToggleGuideKey: (guideKey: string) => void;
}) {
  const { t, language } = useTranslation();
  const destinations = tripDestinations(trip);
  const isMultiCity = destinations.length > 1;

  return (
    <div className="flex flex-col gap-[32px]">
      {destinations.map((dest) => {
        const tips = tipsByCity[dest.cityId] || {};
        // Iterate the fixed 8-category taxonomy, not the raw stored object -- CityTips stores
        // each Arabic translation as a sibling "<key>_ar" entry in the same flat object (see
        // cityTips.ts), so Object.entries() would double-render every category, once under its
        // real key and once under the untranslatable "<key>_ar" key with no matching GUIDE_META.
        const entries = TIP_CATEGORIES.map((c) => {
          const value = (language === "ar" && tips[arabicKey(c.key)]) || tips[c.key];
          return value ? ([c.key, value] as const) : null;
        }).filter((entry): entry is readonly [string, string] => entry !== null);
        return (
          <div key={dest.cityId}>
            {isMultiCity && (
              <p className="font-heading font-semibold text-[18px] text-text-primary mb-[16px]">{dest.city}</p>
            )}
            {entries.length === 0 ? (
              <p className="text-text-secondary text-[13px]">{t("tripContent.noTipsForCity", { city: dest.city })}</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-[20px]">
                {entries.map(([key, value]) => {
                  const guideKey = `${dest.cityId}:${key}`;
                  return (
                    <GuideCard
                      key={guideKey}
                      tipKey={key}
                      value={value}
                      expanded={expandedGuideKeys.has(guideKey)}
                      onToggle={() => onToggleGuideKey(guideKey)}
                    />
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
