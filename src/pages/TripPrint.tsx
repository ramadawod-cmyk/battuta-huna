import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Printer } from "lucide-react";
import BrandMark from "../components/BrandMark";
import { db } from "../lib/api";
import { useAuth } from "../lib/AuthContext";
import { formatDuration } from "../lib/categories";
import { ensureCityTips, TIP_CATEGORIES, arabicKey, type CityTips } from "../lib/cityTips";
import { useCityHeroImage } from "../lib/cityHero";
import { GUIDE_META } from "../lib/guideMeta";
import { useTranslation } from "../lib/LanguageContext";
import { GROUP_LABEL_KEYS, PACE_LABEL_KEYS } from "../lib/planFlow";
import { slugify } from "../lib/geo";
import { isShareToken, localMonthYear, monthYearOnly, stripDayPrefix } from "../lib/tripSharing";
import { destinationsLabel, tripDestinations } from "../lib/trips";
import { track } from "../lib/analytics";
import type { Trip } from "../lib/types";

/*
 * The printable trip (M5): cover, every day with its times and notes, then the travel guide, in
 * the reader's language (right-to-left for Arabic). The browser's "Save as PDF" turns it into a
 * file on phones and laptops. Two routes use it: /trip/:tripId/print for the planner, and
 * /shared/:shareToken/print for family, which gets only what the shared page gets.
 */
export default function TripPrint({ mode }: { mode: "owner" | "shared" }) {
  const { tripId, shareToken } = useParams<{ tripId: string; shareToken: string }>();
  const { session, loading: authLoading } = useAuth();
  const { t, language, setLanguage } = useTranslation();
  const [trip, setTrip] = useState<Trip | null>(null);
  const [loading, setLoading] = useState(true);
  const [tipsByCity, setTipsByCity] = useState<Record<string, CityTips>>({});
  const primary = trip ? tripDestinations(trip)[0] : null;
  const hero = useCityHeroImage(primary?.cityId, primary?.city, primary?.country ? slugify(primary.country) : undefined, primary?.country);

  useEffect(() => {
    if (mode === "owner" && authLoading) return;
    setLoading(true);
    const load: Promise<Trip | null> =
      mode === "owner"
        ? db("getTrips").then((trips: Trip[]) => (trips || []).find((tr) => tr.id === tripId) || null)
        : isShareToken(shareToken)
          ? db("getPublicTrip", { shareToken }).then((found: Trip | null) => (found ? { ...found, id: shareToken } : null))
          : Promise.resolve(null);
    load
      .then((found) => {
        setTrip(found);
        if (!found) return;
        track("Trip Print Opened", { mode, language, day_count: found.days?.length || 0 });
        tripDestinations(found).forEach((dest) => {
          ensureCityTips(dest.cityId, dest.city)
            .then((tips) => tips && setTipsByCity((prev) => ({ ...prev, [dest.cityId]: tips })))
            .catch(() => {});
        });
      })
      .catch(() => setTrip(null))
      .finally(() => setLoading(false));
    // Language is only reported.
  }, [mode, tripId, shareToken, authLoading, session?.user?.id]);

  const backTo = mode === "owner" ? `/trip/${tripId}` : `/shared/${shareToken}`;
  const otherLanguage = language === "ar" ? "en" : "ar";

  if (loading) return <p className="p-8 text-text-secondary">{t("common.loading")}</p>;
  if (!trip) {
    return (
      <div className="p-8">
        <p className="text-text-primary">{t("trip.notFound")}</p>
        <Link to={backTo} className="text-secondary-purple text-[13px] mt-[12px] inline-block">
          {t("print.back")}
        </Link>
      </div>
    );
  }

  const showExactDates = mode === "owner" || trip.share_show_dates;
  const monthYear = monthYearOnly(trip.dates);
  const datesLabel = showExactDates ? trip.dates : monthYear ? localMonthYear(monthYear, language === "ar" ? "ar" : "en") : null;
  const meta = [
    trip.duration ? t(trip.duration === 1 ? "trip.dayUnitOne" : "trip.daysUnit", { count: trip.duration }) : null,
    datesLabel,
    trip.group_type ? (GROUP_LABEL_KEYS[trip.group_type] ? t(GROUP_LABEL_KEYS[trip.group_type]) : trip.group_type) : null,
    trip.pace ? (PACE_LABEL_KEYS[trip.pace] ? t(PACE_LABEL_KEYS[trip.pace]) : trip.pace) : null,
  ].filter(Boolean);
  const weatherTip = language === "ar" ? trip.weather_tip_ar || trip.weather_tip : trip.weather_tip;
  const destinations = tripDestinations(trip);
  const isMultiCity = destinations.length > 1;

  return (
    <div className="min-h-screen bg-white print:min-h-0">
      <div className="print:hidden sticky top-0 z-10 bg-white border-b border-text-primary/10 px-4 sm:px-8 py-[12px] flex items-center gap-[10px]">
        <Link to={backTo} className="text-[13px] font-medium text-text-secondary me-auto">
          {t("print.back")}
        </Link>
        <button
          type="button"
          onClick={() => setLanguage(otherLanguage)}
          lang={otherLanguage}
          className="h-[38px] px-[14px] rounded-[14px] border border-text-primary/20 text-[13px] font-semibold text-text-primary"
        >
          {otherLanguage === "ar" ? "العربية" : "English"}
        </button>
        <button
          type="button"
          onClick={() => {
            track("Trip Print Started", { mode, language });
            window.print();
          }}
          className="h-[38px] px-[16px] rounded-[14px] bg-secondary-purple text-white text-[13px] font-bold inline-flex items-center gap-[8px]"
        >
          <Printer className="size-[16px]" strokeWidth={2.2} />
          {t("print.printOrSave")}
        </button>
      </div>
      <p className="print:hidden px-4 sm:px-8 pt-[10px] text-[12px] text-text-secondary">{t("print.hint")}</p>

      <article className="max-w-[760px] mx-auto px-4 sm:px-8 py-[24px] print:p-0 print:max-w-none text-text-primary">
        <header className="flex items-center gap-[8px] text-text-secondary">
          <BrandMark className="text-secondary-purple shrink-0" size={20} />
          <span className="font-heading font-semibold text-[14px]">{t("brand.name")}</span>
        </header>

        <h1 className="font-heading font-semibold text-[30px] leading-tight mt-[18px]">{destinationsLabel(trip)}</h1>
        <p className="text-[13px] text-text-secondary mt-[6px]">{meta.join(" · ")}</p>
        {mode === "shared" && trip.share_planner_name && (
          <p className="text-[13px] text-text-secondary mt-[4px]" dir="auto">
            {t("sharedTrip.plannedBy", { name: trip.share_planner_name })}
          </p>
        )}

        {hero.displayedUrl && (
          <img src={hero.displayedUrl} alt="" onError={hero.onImgError} className="mt-[16px] w-full h-[220px] object-cover rounded-[16px]" />
        )}
        {weatherTip && <p className="text-[13px] leading-[1.55] text-text-secondary mt-[14px]">{weatherTip}</p>}

        {trip.days.map((day) => {
          const title = stripDayPrefix(language === "ar" ? day.labelAr || day.label : day.label);
          const slots = day.slots.filter((s) => !s._removed);
          return (
            <section key={day.day} className="mt-[28px] break-inside-avoid-page">
              <h2 className="font-heading font-semibold text-[19px] border-b-2 border-secondary-purple pb-[6px] break-after-avoid">
                {t("trip.dayLabel", { number: day.day })}
                {isMultiCity && day.city ? ` · ${day.city}` : ""}
                {title ? ` — ${title}` : ""}
              </h2>
              <ol className="mt-[6px]">
                {slots.map((slot, i) => (
                  <li key={`${slot.name}-${i}`} className="flex gap-[14px] py-[10px] border-b border-text-primary/10 break-inside-avoid">
                    <div className="w-[70px] shrink-0">
                      {/* "9:00 AM" keeps its order in right-to-left text. */}
                      <p className="text-[13px] font-semibold"><span dir="ltr">{slot.time}</span></p>
                      {slot.durationMinutes ? <p className="text-[11px] text-text-secondary">{formatDuration(slot.durationMinutes)}</p> : null}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="font-semibold text-[14px]">
                        {language === "ar" && slot.nameAr ? slot.nameAr : slot.name}
                        {slot.kind === "activity" && <span className="ms-[8px] text-[10px] font-bold text-secondary-purple">{t("plan.activityBadge")}</span>}
                      </p>
                      <p className="text-[12.5px] leading-[1.5] text-text-secondary mt-[3px]">
                        {language === "ar" && slot.descriptionAr ? slot.descriptionAr : slot.description}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            </section>
          );
        })}

        <section className="mt-[36px] break-before-page">
          <h2 className="font-heading font-semibold text-[22px]">{t("trip.guideTab")}</h2>
          {destinations.map((dest) => {
            const tips = tipsByCity[dest.cityId] || {};
            const entries = TIP_CATEGORIES.map((c) => {
              const value = (language === "ar" && tips[arabicKey(c.key)]) || tips[c.key];
              return value ? { key: c.key, value } : null;
            }).filter((e): e is { key: string; value: string } => e !== null);
            return (
              <div key={dest.cityId} className="mt-[14px]">
                {isMultiCity && <h3 className="font-heading font-semibold text-[17px] mt-[10px]">{dest.city}</h3>}
                {entries.length === 0 ? (
                  <p className="text-[13px] text-text-secondary">{t("tripContent.noTipsForCity", { city: dest.city })}</p>
                ) : (
                  entries.map((e) => (
                    <div key={e.key} className="mt-[12px] break-inside-avoid">
                      <h4 className="font-semibold text-[14px]">{GUIDE_META[e.key] ? t(GUIDE_META[e.key].labelKey) : e.key}</h4>
                      <p className="text-[12.5px] leading-[1.55] text-text-secondary mt-[3px]">{e.value}</p>
                    </div>
                  ))
                )}
              </div>
            );
          })}
        </section>

        <footer className="mt-[32px] pt-[10px] border-t border-text-primary/10 text-[11px] text-text-secondary">{t("print.footer")}</footer>
      </article>
    </div>
  );
}
