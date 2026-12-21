import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import BrandMark from "../components/BrandMark";
import SiteDetailModal from "../components/SiteDetailModal";
import TripDayMap from "../components/TripDayMap";
import UnsplashCredit from "../components/UnsplashCredit";
import { TripGuide, TripItinerary } from "../components/TripContent";
import { db } from "../lib/api";
import { ensureCityTips, type CityTips } from "../lib/cityTips";
import { useCityHeroImage } from "../lib/cityHero";
import { useTranslation } from "../lib/LanguageContext";
import { BUDGET_LABEL_KEYS, GROUP_LABEL_KEYS, PACE_LABEL_KEYS } from "../lib/planFlow";
import { slugify } from "../lib/geo";
import { isShareToken, localMonthYear, monthYearOnly, rememberSharedVisit } from "../lib/tripSharing";
import { destinationsLabel, tripDestinations } from "../lib/trips";
import { track } from "../lib/analytics";
import { useTrackScreen } from "../lib/useTrackScreen";
import type { Trip, TripSlot } from "../lib/types";

function localMonthYearOf(dates: string | null | undefined, language: string): string | null {
  const monthYear = monthYearOnly(dates);
  return monthYear ? localMonthYear(monthYear, language === "ar" ? "ar" : "en") : null;
}

// How often an open shared page checks for the planner's changes (also on returning to the tab).
const REFRESH_MS = 60_000;

// A standalone public page (no <Layout> sidebar, same pattern as "/" and "/auth") -- a family member
// opening a share link should land on something that reads like a shareable web page, not an app
// screen with "My Trips" in a nav they have no account for. Reuses TripDetail's itinerary/guide
// rendering (TripContent.tsx) with every owner-only action omitted. The link carries the trip's
// share key, never its id; getPublicTrip answers null alike for an unshared, private or unknown
// trip, sends only public fields, and sends the exact dates only if the planner chose to show them.
export default function SharedTrip() {
  const { shareToken } = useParams<{ shareToken: string }>();
  const { t, language, setLanguage } = useTranslation();
  const [trip, setTrip] = useState<Trip | null>(null);
  const [loading, setLoading] = useState(true);
  const [tipsByCity, setTipsByCity] = useState<Record<string, CityTips>>({});
  const [activeTab, setActiveTab] = useState<"itinerary" | "guide">("itinerary");
  const [expandedGuideKeys, setExpandedGuideKeys] = useState<Set<string>>(new Set());
  const [selectedSite, setSelectedSite] = useState<{ day: number; slot: TripSlot } | null>(null);
  const [activeMapDay, setActiveMapDay] = useState<number | null>(null);
  const [selectedMapSlot, setSelectedMapSlot] = useState<TripSlot | null>(null);
  const primaryDestination = trip ? tripDestinations(trip)[0] : null;
  const hero = useCityHeroImage(
    primaryDestination?.cityId,
    primaryDestination?.city,
    primaryDestination?.country ? slugify(primaryDestination.country) : undefined,
    primaryDestination?.country,
  );
  const activeMapDayData = trip?.days.find((d) => d.day === activeMapDay) || trip?.days[0];
  const mapSlots = useMemo(
    () => (activeMapDayData?.slots || []).filter((s) => !s._removed && s.lat && s.lng),
    [activeMapDayData],
  );

  useTrackScreen("shared_trip");

  async function load(): Promise<Trip | null> {
    if (!isShareToken(shareToken)) return null;
    const found = (await db("getPublicTrip", { shareToken })) as Trip | null;
    // The share key stands in for the trip id, which the page never gets.
    return found ? { ...found, id: shareToken } : null;
  }

  useEffect(() => {
    setLoading(true);
    load()
      .then((found) => {
        setTrip(found);
        if (!found) return;
        setActiveMapDay(found.days[0]?.day ?? null);
        rememberSharedVisit();
        track("Shared Trip Viewed", {
          viewer_language: language,
          share_language: found.share_language ?? null,
          day_count: found.days?.length || 0,
          show_dates: !!found.share_show_dates,
          has_planner_name: !!found.share_planner_name,
        });
        const destinations = tripDestinations(found);
        setTipsByCity({});
        destinations.forEach((dest) => {
          ensureCityTips(dest.cityId, dest.city)
            .then((cityTips) => {
              if (cityTips) setTipsByCity((prev) => ({ ...prev, [dest.cityId]: cityTips }));
            })
            .catch(() => {});
        });
      })
      .catch(() => setTrip(null))
      .finally(() => setLoading(false));
    // Language is only reported, not a reason to reload.
  }, [shareToken]);

  // The live plan: picks up the planner's changes while the page is open, and notices if sharing
  // was turned off. A failed check keeps what is shown.
  useEffect(() => {
    if (!trip) return;
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      load()
        .then((fresh) => setTrip(fresh))
        .catch(() => {});
    };
    const timer = window.setInterval(refresh, REFRESH_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
    // Starts once a trip has loaded; refreshes replace it in place.
  }, [Boolean(trip), shareToken]);

  const selectedSiteDay = selectedSite && trip ? trip.days.find((d) => d.day === selectedSite.day) : null;
  const selectedSiteCityName = selectedSiteDay?.city || trip?.city || "";
  const selectedSiteCityId = selectedSiteDay?.cityId || slugify(selectedSiteCityName);
  const isMultiCity = trip ? tripDestinations(trip).length > 1 : false;

  const metaParts = trip
    ? [
        trip.duration ? t(trip.duration === 1 ? "trip.dayUnitOne" : "trip.daysUnit", { count: trip.duration }) : null,
        // Exact dates only if the planner shows them; the server sends just the month otherwise.
        (trip.share_show_dates ? trip.dates : localMonthYearOf(trip.dates, language))?.toUpperCase() || null,
        trip.group_type ? (GROUP_LABEL_KEYS[trip.group_type] ? t(GROUP_LABEL_KEYS[trip.group_type]) : trip.group_type).toUpperCase() : null,
        trip.pace ? (PACE_LABEL_KEYS[trip.pace] ? t(PACE_LABEL_KEYS[trip.pace]) : trip.pace).toUpperCase() : null,
        trip.budget ? (BUDGET_LABEL_KEYS[trip.budget] ? t(BUDGET_LABEL_KEYS[trip.budget]) : trip.budget).toUpperCase() : null,
      ].filter(Boolean)
    : [];

  const otherLanguage = language === "ar" ? "en" : "ar";

  return (
    <div className="min-h-screen bg-white">
      <header className="flex items-center justify-between gap-[12px] px-4 sm:px-10 md:px-16 py-[18px] border-b border-text-primary/10">
        <Link to="/" className="flex items-center gap-[8px]">
          <BrandMark className="text-text-primary shrink-0" size={26} />
          <p className="font-heading font-semibold text-[18px] text-text-primary">{t("brand.name")}</p>
        </Link>
        <div className="flex items-center gap-[10px]">
          <button
            type="button"
            onClick={() => {
              track("Shared Trip Language Changed", { to: otherLanguage });
              setLanguage(otherLanguage);
            }}
            lang={otherLanguage}
            className="h-[38px] px-[14px] rounded-[14px] border border-text-primary/20 text-[13px] font-semibold text-text-primary hover:bg-surface-lavender"
          >
            {otherLanguage === "ar" ? "العربية" : "English"}
          </button>
          <Link
            to="/plan"
            onClick={() => track("Plan Your Own Trip Clicked", { source: "shared_trip_header" })}
            className="hidden sm:inline-flex bg-primary-orange text-white text-[13px] font-bold tracking-[0.5px] rounded-[14px] px-[18px] py-[10px] whitespace-nowrap"
          >
            {t("sharedTrip.planYourOwnCta")}
          </Link>
        </div>
      </header>

      <div className="px-4 sm:px-10 md:px-16 py-6 md:py-[32px] max-w-[900px] mx-auto">
        {loading && <p className="text-text-secondary">{t("common.loading")}</p>}

        {!loading && !trip && (
          <div>
            <p className="font-heading font-semibold text-[20px] text-text-primary">{t("sharedTrip.unavailableTitle")}</p>
            <p className="text-text-secondary text-[13px] mt-[8px]">{t("sharedTrip.unavailableBody")}</p>
            <Link
              to="/plan"
              onClick={() => track("Plan Your Own Trip Clicked", { source: "shared_trip_unavailable" })}
              className="text-secondary-purple text-[13px] font-medium mt-[16px] inline-block"
            >
              {t("sharedTrip.planYourOwnLink")}
            </Link>
          </div>
        )}

        {!loading && trip && (
          <>
            <p className="font-heading font-semibold text-[24px] sm:text-[28px] text-text-primary">{destinationsLabel(trip)}</p>
            <p className="font-medium text-[11px] text-text-secondary tracking-[1px] mt-[4px]">{metaParts.join(" · ")}</p>
            {trip.share_planner_name && (
              <p className="text-[13px] text-text-secondary mt-[6px]" dir="auto">
                {t("sharedTrip.plannedBy", { name: trip.share_planner_name })}
              </p>
            )}
            <Link to={`/shared/${shareToken}/print`} className="text-[13px] font-medium text-secondary-purple mt-[6px] inline-block">
              {t("print.printOrSave")}
            </Link>

            <div className="relative mt-[16px] bg-secondary-purple rounded-[24px] w-full h-[200px] sm:h-[240px] overflow-hidden">
              {hero.displayedUrl && (
                <img src={hero.displayedUrl} alt={trip.city} onError={hero.onImgError} className="absolute inset-0 size-full object-cover" />
              )}
              {hero.credit && <UnsplashCredit name={hero.credit.name} profileUrl={hero.credit.profileUrl} />}
            </div>

            {/* Display-only -- unlike TripDetail, a viewer never generates this itself. */}
            {(language === "ar" ? trip.weather_tip_ar || trip.weather_tip : trip.weather_tip) && (
              <p className="text-[13px] text-text-secondary mt-[16px]">
                {language === "ar" ? trip.weather_tip_ar || trip.weather_tip : trip.weather_tip}
              </p>
            )}

            <div className="flex gap-[12px] mt-[32px]">
              {(["itinerary", "guide"] as const).map((tab) => (
                <button
                  key={tab}
                  onClick={() => setActiveTab(tab)}
                  className={`rounded-[20px] px-[16px] py-[8px] text-[14px] font-semibold transition-colors ${
                    activeTab === tab ? "bg-surface-lavender text-text-primary" : "text-text-secondary hover:text-text-primary"
                  }`}
                >
                  {t(tab === "itinerary" ? "trip.itineraryTab" : "trip.guideTab")}
                </button>
              ))}
            </div>

            {activeTab === "itinerary" && (
              <>
                {trip.days.length > 1 && (
                  <div className="flex gap-[8px] flex-wrap mt-[24px]">
                    {trip.days.map((day) => (
                      <button
                        key={day.day}
                        type="button"
                        onClick={() => {
                          setActiveMapDay(day.day);
                          setSelectedMapSlot(null);
                        }}
                        className={`rounded-[16px] px-[14px] py-[7px] text-[12px] font-medium transition-colors ${
                          activeMapDay === day.day ? "bg-secondary-purple text-white" : "bg-white border border-secondary-purple text-text-primary"
                        }`}
                      >
                        {t("trip.dayLabel", { number: day.day })}
                        {isMultiCity && day.city ? ` · ${day.city}` : ""}
                      </button>
                    ))}
                  </div>
                )}
                <div className="mt-[16px] h-[280px] sm:h-[340px]">
                  {mapSlots.length === 0 ? (
                    <div className="size-full rounded-[20px] bg-surface-lavender/40 flex items-center justify-center text-text-secondary text-[13px] text-center p-[24px]">
                      {t("tripMap.noLocatedStops")}
                    </div>
                  ) : (
                    <TripDayMap
                      slots={mapSlots}
                      selectedSlot={selectedMapSlot}
                      onSelectSlot={setSelectedMapSlot}
                      className="size-full rounded-[20px] overflow-hidden"
                    />
                  )}
                </div>
                <div className="mt-[32px]">
                  <TripItinerary
                    trip={trip}
                    onViewDetails={(day, slot) => setSelectedSite({ day, slot })}
                    onViewMapForDay={(day) => {
                      setActiveMapDay(day);
                      setSelectedMapSlot(null);
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }}
                    activeDayForMap={activeMapDay ?? undefined}
                  />
                </div>
              </>
            )}

            {activeTab === "guide" && (
              <div className="mt-[32px]">
                <TripGuide
                  trip={trip}
                  tipsByCity={tipsByCity}
                  expandedGuideKeys={expandedGuideKeys}
                  onToggleGuideKey={(guideKey) =>
                    setExpandedGuideKeys((prev) => {
                      const next = new Set(prev);
                      if (next.has(guideKey)) next.delete(guideKey);
                      else next.add(guideKey);
                      return next;
                    })
                  }
                />
              </div>
            )}

            <div className="mt-[48px] rounded-[20px] bg-surface-lavender px-[20px] py-[18px] flex flex-col sm:flex-row sm:items-center gap-[12px]">
              <p className="flex-1 text-[14px] text-text-primary">{t("sharedTrip.planYourOwnInvite")}</p>
              <Link
                to="/plan"
                onClick={() => track("Plan Your Own Trip Clicked", { source: "shared_trip_footer" })}
                className="self-start sm:self-auto h-[40px] inline-flex items-center px-[18px] rounded-[14px] bg-primary-orange text-white font-bold text-[13px] whitespace-nowrap"
              >
                {t("sharedTrip.planYourOwnCta")}
              </Link>
            </div>

            {selectedSite && (
              <SiteDetailModal
                siteName={selectedSite.slot.name}
                cityId={selectedSiteCityId}
                cityName={selectedSiteCityName}
                source="shared_trip"
                fallbackSlot={selectedSite.slot}
                onClose={() => setSelectedSite(null)}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}
