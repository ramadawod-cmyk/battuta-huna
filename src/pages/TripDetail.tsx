import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { CloudDownload, Pencil, Printer, Share2 } from "lucide-react";
import { isOffline, isSavedOffline, loadOfflineTrip, refreshOfflineTrip, removeOfflineTrip } from "../lib/offlineTrips";
import { saveTripForOffline } from "../lib/saveTripOffline";
import FeedbackCard, { feedbackGiven } from "../components/FeedbackCard";
import SignInPrompt from "../components/SignInPrompt";
import BackLink from "../components/BackLink";
import SiteDetailModal from "../components/SiteDetailModal";
import ShareTripPanel, { type ShareSource } from "../components/ShareTripPanel";
import SwapPanel from "../components/SwapPanel";
import TripChat from "../components/TripChat";
import TripDayMap from "../components/TripDayMap";
import { TripGuide, TripItinerary } from "../components/TripContent";
import { aiTask, db } from "../lib/api";
import { useAuth } from "../lib/AuthContext";
import { useTranslation } from "../lib/LanguageContext";
import { BUDGET_LABEL_KEYS, GROUP_LABEL_KEYS, PACE_LABEL_KEYS } from "../lib/planFlow";
import { slugify } from "../lib/geo";
import { ensureCityTips, type CityTips } from "../lib/cityTips";
import { useCityHeroImage } from "../lib/cityHero";
import UnsplashCredit from "../components/UnsplashCredit";
import { track } from "../lib/analytics";
import { useTrackScreen } from "../lib/useTrackScreen";
import { destinationsLabel, tripDestinations } from "../lib/trips";
import type { Trip, TripDay, TripSlot } from "../lib/types";

export default function TripDetail() {
  const { tripId } = useParams<{ tripId: string }>();
  const { session, loading: authLoading } = useAuth();
  const { t, language } = useTranslation();
  const [trip, setTrip] = useState<Trip | null>(null);
  const [loading, setLoading] = useState(true);
  const [tipsByCity, setTipsByCity] = useState<Record<string, CityTips>>({});
  const [error, setError] = useState<string | null>(null);
  const [generatingWeatherTip, setGeneratingWeatherTip] = useState(false);
  const primaryDestination = trip ? tripDestinations(trip)[0] : null;
  const hero = useCityHeroImage(
    primaryDestination?.cityId,
    primaryDestination?.city,
    primaryDestination?.country ? slugify(primaryDestination.country) : undefined,
    primaryDestination?.country,
  );
  const [activeTab, setActiveTab] = useState<"itinerary" | "guide">("itinerary");
  const [expandedGuideKeys, setExpandedGuideKeys] = useState<Set<string>>(new Set());
  const [swapTarget, setSwapTarget] = useState<{ day: number; slotName: string } | null>(null);
  const [selectedSite, setSelectedSite] = useState<{ day: number; slot: TripSlot } | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  // Where the share panel was opened from, while it's open.
  const [shareSource, setShareSource] = useState<ShareSource | null>(null);
  // Offline (M5): when this trip was saved on the device, and whether the page shows that copy.
  const [offlineSavedAt, setOfflineSavedAt] = useState<string | null>(() =>
    tripId && isSavedOffline(tripId) ? loadOfflineTrip(tripId)?.savedAt ?? null : null,
  );
  const [showingOfflineCopy, setShowingOfflineCopy] = useState(false);
  const [savingOffline, setSavingOffline] = useState<"saving" | "failed" | null>(null);
  const location = useLocation();
  const navigate = useNavigate();
  // Plan.tsx arrives here with justBuilt after building the trip: offer sharing once, right then.
  const [builtOffer, setBuiltOffer] = useState(Boolean((location.state as { justBuilt?: boolean } | null)?.justBuilt));
  // "How was planning?" (M7): once per trip, after it was just built and the share offer is done.
  const [askFeedback, setAskFeedback] = useState(
    () => Boolean((location.state as { justBuilt?: boolean } | null)?.justBuilt) && !!tripId && !feedbackGiven(tripId),
  );
  function dismissBuiltOffer() {
    setBuiltOffer(false);
    // Clears the flag from history too, so a reload doesn't offer again.
    navigate(location.pathname, { replace: true, state: null });
  }
  // Which day's stops the embedded map (right column) is currently showing -- defaults to the
  // trip's first day once it loads (see the load effect below). null only before that.
  const [activeMapDay, setActiveMapDay] = useState<number | null>(null);
  const [selectedMapSlot, setSelectedMapSlot] = useState<TripSlot | null>(null);
  const activeMapDayData = trip?.days.find((d) => d.day === activeMapDay) || trip?.days[0];
  const mapSlots = useMemo(
    () => (activeMapDayData?.slots || []).filter((s) => !s._removed && s.lat && s.lng),
    [activeMapDayData],
  );

  useTrackScreen("trip_detail");

  useEffect(() => {
    if (authLoading) return;
    setLoading(true);
    setError(null);
    db("getTrips")
      .then((trips: Trip[]) => {
        const found = (trips || []).find((tr) => tr.id === tripId) || null;
        setTrip(found);
        if (!found) {
          setError(t("trip.notFound"));
          return;
        }
        setActiveMapDay(found.days[0]?.day ?? null);
        setSelectedMapSlot(null);
        const destinations = tripDestinations(found);
        track("Trip Detail Viewed", {
          trip_id: found.id,
          city: found.city,
          leg_count: destinations.length,
          status: found.status,
          day_count: found.days?.length || 0,
        });
        setTipsByCity({});
        destinations.forEach((dest) => {
          ensureCityTips(dest.cityId, dest.city)
            .then((cityTips) => {
              if (cityTips) setTipsByCity((prev) => ({ ...prev, [dest.cityId]: cityTips }));
            })
            .catch(() => {});
        });
      })
      .catch((err) => {
        // Without a connection, open the copy saved on this device, if there is one.
        const saved = tripId && isOffline() ? loadOfflineTrip(tripId) : null;
        if (!saved) {
          setError(err instanceof Error ? err.message : t("trip.loadFailed"));
          return;
        }
        setShowingOfflineCopy(true);
        setTrip(saved.trip);
        setActiveMapDay(saved.trip.days[0]?.day ?? null);
        setTipsByCity(saved.tips);
        track("Trip Opened Offline", { trip_id: saved.trip.id });
      })
      .finally(() => setLoading(false));
  }, [authLoading, session?.user?.id, tripId]);

  // A saved copy follows the plan as it changes (chat edits, swaps), while online.
  useEffect(() => {
    if (trip && !showingOfflineCopy && offlineSavedAt) refreshOfflineTrip(trip);
  }, [trip, showingOfflineCopy, offlineSavedAt]);

  async function saveOffline() {
    if (!trip || savingOffline === "saving") return;
    setSavingOffline("saving");
    try {
      const record = await saveTripForOffline(trip);
      setOfflineSavedAt(record.savedAt);
      setSavingOffline(null);
      track("Trip Saved Offline", { trip_id: trip.id, places: Object.keys(record.sites).length });
    } catch {
      setSavingOffline("failed");
    }
  }

  // Finishes a feature that's existed in the schema since trip sharing shipped but never had
  // anything call it: lazily generates a bilingual weather/packing tip the first time a trip with
  // none is viewed, the same "generate once, cache on the row" shape as SiteDetailModal's long
  // description. Informed by whatever context Plan.tsx captured (budget, traveler notes) when the
  // trip was built -- absent on any trip created before this existed, which is fine, it just means
  // a shorter prompt.
  useEffect(() => {
    if (!trip || trip.weather_tip || generatingWeatherTip || showingOfflineCopy) return;
    setGeneratingWeatherTip(true);
    aiTask(
      "weatherTip",
      {
        destinations: destinationsLabel(trip).slice(0, 300),
        dates: trip.dates?.slice(0, 100) || null,
        duration: trip.duration ? Math.min(Math.max(Math.round(trip.duration), 1), 60) : null,
        budget: trip.budget?.slice(0, 50) || null,
        notes: trip.traveler_notes?.slice(0, 1000) || null,
      },
      { tripId: trip.id },
    )
      .then(async (text) => {
        const start = text.indexOf("{");
        const end = text.lastIndexOf("}");
        if (start === -1 || end === -1) return;
        const parsed = JSON.parse(text.slice(start, end + 1));
        const tip = typeof parsed.tip === "string" ? parsed.tip.trim() : "";
        const tipAr = typeof parsed.tipAr === "string" ? parsed.tipAr.trim() : null;
        if (!tip) return;
        setTrip((prev) => (prev ? { ...prev, weather_tip: tip, weather_tip_ar: tipAr } : prev));
        await db("saveWeatherTip", { tripId: trip.id, weatherTip: tip, weatherTipAr: tipAr });
      })
      .catch(() => {
        // Best-effort, same tolerance as every other on-demand generation in this app -- the trip
        // just keeps showing no weather tip until a later visit tries again.
      })
      .finally(() => setGeneratingWeatherTip(false));
  }, [trip, generatingWeatherTip]);

  if (loading) {
    return <div className="px-4 sm:px-6 md:px-10 lg:px-[48px] py-6 md:py-[40px] text-text-secondary">{t("tripDetail.loading")}</div>;
  }

  if (error || !trip) {
    return (
      <div className="px-4 sm:px-6 md:px-10 lg:px-[48px] py-6 md:py-[40px]">
        <p className="text-text-primary">{error || t("trip.notFound")}</p>
        <BackLink to="/my-trips" labelKey="common.backToMyTrips" className="text-[13px] font-medium text-text-secondary mt-[16px]" />
      </div>
    );
  }

  const metaParts = [
    trip.duration ? t(trip.duration === 1 ? "trip.dayUnitOne" : "trip.daysUnit", { count: trip.duration }) : null,
    trip.group_type ? (GROUP_LABEL_KEYS[trip.group_type] ? t(GROUP_LABEL_KEYS[trip.group_type]) : trip.group_type).toUpperCase() : null,
    trip.pace ? (PACE_LABEL_KEYS[trip.pace] ? t(PACE_LABEL_KEYS[trip.pace]) : trip.pace).toUpperCase() : null,
    trip.budget ? (BUDGET_LABEL_KEYS[trip.budget] ? t(BUDGET_LABEL_KEYS[trip.budget]) : trip.budget).toUpperCase() : null,
  ].filter(Boolean);
  const isMultiCity = tripDestinations(trip).length > 1;

  const selectedSiteDay = selectedSite ? trip.days.find((d) => d.day === selectedSite.day) : null;
  const selectedSiteCityName = selectedSiteDay?.city || trip.city;
  const selectedSiteCityId = selectedSiteDay?.cityId || slugify(selectedSiteCityName);

  return (
    // Persistent split view (see mindtrip.ai/explore for the reference) instead of a map embedded
    // partway down a normal scrollable page: left pane scrolls independently, right pane is a
    // full-height, edge-to-edge map that never moves. md:h-[100dvh] on desktop (no mobile header to
    // clear); h-[calc(100dvh-60px)] on mobile matches MobileHeader's fixed 60px bar, same formula
    // Plan.tsx's chat phase already uses for the same reason.
    <div className="flex h-[calc(100dvh-60px)] md:h-[100dvh]">
    <div className="flex-1 min-w-0 h-full overflow-y-auto px-4 sm:px-6 md:px-10 lg:px-[48px] py-6 md:py-[32px]">
      <BackLink to="/my-trips" labelKey="common.backToMyTrips" className="text-[13px] font-medium text-text-secondary" />

      <div className="flex items-start justify-between gap-[16px] mt-[24px] sm:mt-[32px]">
        <div className="min-w-0">
          <p className="font-heading font-semibold text-[20px] sm:text-[24px] text-text-primary truncate">
            {destinationsLabel(trip)}
          </p>
          <p className="font-medium text-[11px] text-text-secondary tracking-[1px] mt-[4px]">{metaParts.join(" · ")}</p>
        </div>
        <div className="flex gap-[8px] sm:gap-[16px] shrink-0 items-start">
          <button
            type="button"
            onClick={() => setShareSource("header")}
            aria-label={t("tripDetail.share")}
            title={t("tripDetail.share")}
            className="h-[36px] sm:h-[44px] w-[36px] sm:w-[44px] rounded-[14px] border-[1.5px] border-secondary-purple flex items-center justify-center text-secondary-purple hover:opacity-90"
          >
            <Share2 className="size-[16px] sm:size-[18px]" strokeWidth={2} />
          </button>
          <Link
            to={`/trip/${tripId}/print`}
            aria-label={t("print.printOrSave")}
            title={t("print.printOrSave")}
            className="h-[36px] sm:h-[44px] w-[36px] sm:w-[44px] rounded-[14px] border-[1.5px] border-text-primary/30 flex items-center justify-center text-text-secondary hover:opacity-90"
          >
            <Printer className="size-[16px] sm:size-[18px]" strokeWidth={2} />
          </Link>
          {/* Editing happens in the trip chat (Ask Battuta); not available on an offline copy. */}
          {!showingOfflineCopy && (
            <button
              type="button"
              onClick={() => {
                track("Trip Edit Started", { trip_id: trip.id, city: trip.city, via: "chat" });
                if (!chatOpen) track("Trip Chat Opened", { trip_id: trip.id, from: "edit_button" });
                setChatOpen(true);
              }}
              aria-label={t("tripDetail.editTrip")}
              title={t("tripDetail.editTrip")}
              className="h-[36px] sm:h-[44px] w-[36px] sm:w-[44px] rounded-[14px] border-[1.5px] border-text-primary/30 flex items-center justify-center text-text-secondary hover:opacity-90"
            >
              <Pencil className="size-[16px] sm:size-[18px]" strokeWidth={2} />
            </button>
          )}
        </div>
      </div>

      {trip.is_public && (
        <p className="text-[11px] text-text-secondary mt-[8px]">
          {t("tripDetail.shareableNotice")}{" "}
          <button onClick={() => setShareSource("header")} className="underline hover:text-text-primary">
            {t("tripDetail.manageSharing")}
          </button>
        </p>
      )}

      {showingOfflineCopy && offlineSavedAt && (
        <p className="mt-[12px] rounded-[12px] bg-[#FFF6E5] text-[#6B4600] text-[12px] px-[12px] py-[8px]">
          {t("offline.showingCopy", { date: new Date(offlineSavedAt).toLocaleDateString(language === "ar" ? "ar-u-nu-latn" : "en", { day: "numeric", month: "short" }) })}
        </p>
      )}

      {!showingOfflineCopy && (
        <div className="mt-[10px] flex items-center gap-[10px] text-[12px] text-text-secondary">
          <CloudDownload className="size-[15px] shrink-0" strokeWidth={2} />
          {savingOffline === "saving" ? (
            <span>{t("offline.saving")}</span>
          ) : offlineSavedAt ? (
            <>
              <span>{t("offline.available")}</span>
              <button
                type="button"
                onClick={() => {
                  removeOfflineTrip(trip.id);
                  setOfflineSavedAt(null);
                  track("Trip Offline Copy Removed", { trip_id: trip.id });
                }}
                className="underline hover:text-text-primary"
              >
                {t("offline.remove")}
              </button>
            </>
          ) : (
            <button type="button" onClick={saveOffline} className="font-medium text-secondary-purple hover:underline">
              {t("offline.save")}
            </button>
          )}
          {savingOffline === "failed" && <span className="text-primary-orange">{t("offline.saveFailed")}</span>}
        </div>
      )}

      {/* A guest's trip lives only on this device until they sign in (M8): ask, never block. */}
      {!authLoading && !session && !showingOfflineCopy && <SignInPrompt />}

      {!builtOffer && askFeedback && trip && <FeedbackCard tripId={trip.id} onClose={() => setAskFeedback(false)} />}

      {builtOffer && (
        <div className="mt-[16px] rounded-[20px] bg-surface-lavender px-[18px] py-[16px] flex flex-col sm:flex-row sm:items-center gap-[12px]">
          <div className="flex-1 min-w-0">
            <p className="font-heading font-semibold text-[15px] text-text-primary">{t("share.builtTitle")}</p>
            <p className="text-[13px] text-text-secondary mt-[2px]">{t("share.builtBody")}</p>
          </div>
          <div className="flex items-center gap-[12px] shrink-0">
            <button
              type="button"
              onClick={() => {
                dismissBuiltOffer();
                setShareSource("built");
              }}
              className="h-[40px] px-[18px] rounded-[14px] bg-secondary-purple text-white font-bold text-[13px] whitespace-nowrap"
            >
              {t("share.cta")}
            </button>
            <button type="button" onClick={dismissBuiltOffer} className="text-[13px] text-text-secondary underline">
              {t("share.notNow")}
            </button>
          </div>
        </div>
      )}

      <div className="relative mt-[16px] bg-secondary-purple rounded-[24px] w-full h-[200px] sm:h-[240px] overflow-hidden">
        {hero.displayedUrl && (
          <img
            src={hero.displayedUrl}
            alt={trip.city}
            onError={hero.onImgError}
            className="absolute inset-0 size-full object-cover"
          />
        )}
        {hero.credit && <UnsplashCredit name={hero.credit.name} profileUrl={hero.credit.profileUrl} />}
      </div>

      {(language === "ar" ? trip.weather_tip_ar || trip.weather_tip : trip.weather_tip) && (
        <p className="text-[13px] text-text-secondary mt-[16px]">
          {language === "ar" ? trip.weather_tip_ar || trip.weather_tip : trip.weather_tip}
        </p>
      )}

      <div className="flex items-center justify-between gap-[16px] mt-[32px] flex-wrap">
        <div className="flex gap-[12px]">
          <button
            onClick={() => setActiveTab("itinerary")}
            className={`rounded-[20px] px-[16px] py-[8px] text-[14px] font-semibold transition-colors ${
              activeTab === "itinerary" ? "bg-surface-lavender text-text-primary" : "text-text-secondary hover:text-text-primary"
            }`}
          >
            {t("trip.itineraryTab")}
          </button>
          <button
            onClick={() => setActiveTab("guide")}
            className={`rounded-[20px] px-[16px] py-[8px] text-[14px] font-semibold transition-colors ${
              activeTab === "guide" ? "bg-surface-lavender text-text-primary" : "text-text-secondary hover:text-text-primary"
            }`}
          >
            {t("trip.guideTab")}
          </button>
        </div>

        {/* Day filter for the embedded map, raised to the same row as Itinerary/Travel Guide
            (rather than sitting inside the map column below) so it reads as one tab bar. Hidden
            below lg since the map panel itself is lg+ only. */}
        {activeTab === "itinerary" && trip.days.length > 1 && (
          <div className="hidden lg:flex gap-[8px] flex-wrap">
            {trip.days.map((day) => (
              <button
                key={day.day}
                type="button"
                onClick={() => {
                  setActiveMapDay(day.day);
                  setSelectedMapSlot(null);
                }}
                className={`rounded-[16px] px-[14px] py-[7px] text-[12px] font-medium transition-colors ${
                  activeMapDay === day.day
                    ? "bg-secondary-purple text-white"
                    : "bg-white border border-secondary-purple text-text-primary"
                }`}
              >
                {t("trip.dayLabel", { number: day.day })}
                {isMultiCity && day.city ? ` · ${day.city}` : ""}
              </button>
            ))}
          </div>
        )}
      </div>

      {activeTab === "itinerary" && (
        <div className="mt-[32px]">
          <TripItinerary
            trip={trip}
            onViewDetails={(day, slot) => setSelectedSite({ day, slot })}
            onSwap={(day, slotName) => setSwapTarget({ day, slotName })}
            onViewMapForDay={(day) => {
              setActiveMapDay(day);
              setSelectedMapSlot(null);
            }}
            activeDayForMap={activeMapDay ?? undefined}
          />
        </div>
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

      {swapTarget && (
        <SwapPanel
          trip={trip}
          tripId={trip.id}
          day={swapTarget.day}
          slotName={swapTarget.slotName}
          onClose={() => setSwapTarget(null)}
          onSwapped={(updatedDays: TripDay[]) => {
            setTrip({ ...trip, days: updatedDays });
            setSwapTarget(null);
          }}
        />
      )}

      {shareSource && (
        <ShareTripPanel
          trip={trip}
          source={shareSource}
          onSharingChange={(sharing) => setTrip((prev) => (prev ? { ...prev, ...sharing } : prev))}
          onClose={() => setShareSource(null)}
        />
      )}

      {selectedSite && (
        <SiteDetailModal
          siteName={selectedSite.slot.name}
          cityId={selectedSiteCityId}
          cityName={selectedSiteCityName}
          source="trip_detail"
          fallbackSlot={selectedSite.slot}
          onClose={() => setSelectedSite(null)}
        />
      )}
    </div>

    {/* Persistent map pane -- stays visible across both tabs (not just itinerary), same "map
        never moves" feel as the mindtrip reference, but with a white margin around the map
        itself (flush-to-edge read as too harsh/heavy) rather than true edge-to-edge. */}
    <div className="hidden lg:block w-[40%] shrink-0 h-full border-s border-text-primary/15 bg-white p-[16px]">
      {showingOfflineCopy ? (
        <div className="size-full rounded-[20px] bg-surface-lavender/40 flex items-center justify-center text-text-secondary text-[13px] text-center p-[24px]">
          {t("offline.mapNeedsConnection")}
        </div>
      ) : mapSlots.length === 0 ? (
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

    {showingOfflineCopy ? null : chatOpen ? (
      <TripChat
        tripId={trip.id}
        onClose={() => setChatOpen(false)}
        onDaysChange={(days) => setTrip((prev) => (prev ? { ...prev, days } : prev))}
        onShare={() => setShareSource("chat_edit")}
      />
    ) : (
      <button
        type="button"
        onClick={() => {
          setChatOpen(true);
          track("Trip Chat Opened", { trip_id: trip.id });
        }}
        className="fixed z-30 bottom-[20px] end-[20px] h-[52px] px-[22px] rounded-full bg-primary-orange text-white font-bold text-[14px] tracking-[0.5px] shadow-[0px_12px_32px_0px_rgba(48,48,48,0.25)] transition-opacity hover:opacity-90"
      >
        {t("tripChat.open")}
      </button>
    )}
    </div>
  );
}
