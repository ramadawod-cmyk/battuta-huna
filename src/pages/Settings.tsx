import { useState, type ReactNode } from "react";
import ToggleSwitch from "../components/ToggleSwitch";
import EmailSettings from "../components/EmailSettings";
import { useAuth } from "../lib/AuthContext";
import { useSignIn } from "../lib/SignInContext";
import { useCity } from "../lib/CityContext";
import { useTranslation } from "../lib/LanguageContext";
import { LANGUAGES, LANGUAGE_NAMES } from "../lib/i18n/translate";
import { getSettings, setSettings, getNotifiedIds, clearNotifiedIds } from "../lib/settings";
import { track } from "../lib/analytics";
import { useTrackScreen } from "../lib/useTrackScreen";

type StatBoxProps = {
  value: string | number;
  label: string;
};

function StatBox({ value, label }: StatBoxProps) {
  return (
    <div className="bg-surface-lavender rounded-[16px] w-[160px] sm:w-[220px] h-[90px] flex flex-col items-center justify-center text-center">
      <p className="font-heading font-semibold text-[24px] text-secondary-purple">{value}</p>
      <p className="text-[12px] text-text-secondary mt-[4px]">{label}</p>
    </div>
  );
}

function SectionLabel({ children }: { children: string }) {
  return (
    <p className="font-medium text-[11px] text-primary-orange tracking-[0.44px] uppercase">
      {children}
    </p>
  );
}

type RowProps = {
  title: string;
  description: string;
  control: ReactNode;
};

function Row({ title, description, control }: RowProps) {
  return (
    <div className="flex items-center justify-between gap-[24px]">
      <div>
        <p className="font-heading font-semibold text-[15px] text-text-primary">{title}</p>
        <p className="text-[13px] text-text-secondary mt-[2px]">{description}</p>
      </div>
      {control}
    </div>
  );
}

export default function Settings() {
  const { openSignIn } = useSignIn();
  const { session, signOut } = useAuth();
  const { city, sites } = useCity();
  const { language, setLanguage, t } = useTranslation();
  const initial = getSettings();
  const [notifications, setNotifications] = useState(initial.notif);
  const [inAppToasts, setInAppToasts] = useState(true);
  const [visitedCount, setVisitedCount] = useState(getNotifiedIds().size);

  useTrackScreen("settings");

  async function handleNotificationsToggle(checked: boolean) {
    if (checked && "Notification" in window && Notification.permission === "default") {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setNotifications(false);
        setSettings({ notif: false });
        track("Setting Changed", { setting: "notifications", value: false });
        return;
      }
    }
    setNotifications(checked);
    setSettings({ notif: checked });
    track("Setting Changed", { setting: "notifications", value: checked });
  }

  function handleReset() {
    clearNotifiedIds();
    setVisitedCount(0);
    setNotifications(true);
    setInAppToasts(true);
    setSettings({ notif: true });
    track("Discovery History Reset", { visited_count: visitedCount });
  }

  return (
    <div className="px-4 sm:px-6 md:px-10 lg:px-[48px] py-6 md:py-[40px] max-w-[1180px]">
      <h1 className="font-heading font-semibold text-[26px] text-text-primary">{t("settings.title")}</h1>

      <div className="flex flex-wrap gap-x-[60px] lg:gap-x-[100px] gap-y-[48px] mt-[40px] md:mt-[64px]">
        {/* Left column */}
        <div className="flex-1 min-w-[260px] max-w-[560px] flex flex-col gap-[36px]">
          <div className="flex flex-col gap-[16px]">
            <SectionLabel>{t("settings.account")}</SectionLabel>
            <Row
              title={session ? session.user.email || t("settings.signedIn") : t("settings.guest")}
              description={
                session ? t("settings.syncedDescription") : t("settings.signInDescription")
              }
              control={
                session ? (
                  <button
                    type="button"
                    onClick={() => signOut()}
                    className="h-[40px] w-[120px] rounded-[14px] border-[1.5px] border-text-primary text-[14px] font-bold tracking-[0.56px] text-text-secondary bg-transparent hover:opacity-80 transition-opacity shrink-0"
                  >
                    {t("settings.signOut")}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      openSignIn("settings");
                    }}
                    className="h-[40px] w-[120px] rounded-[14px] border-[1.5px] border-text-primary text-[14px] font-bold tracking-[0.56px] text-text-secondary bg-transparent hover:opacity-80 transition-opacity shrink-0"
                  >
                    {t("settings.signIn")}
                  </button>
                )
              }
            />
          </div>

          {session && (
            <div className="flex flex-col gap-[20px]">
              <SectionLabel>{t("settings.emails")}</SectionLabel>
              <EmailSettings key={session.user.id} row={Row} />
            </div>
          )}

          <div className="flex flex-col gap-[20px]">
            <SectionLabel>{t("settings.preferences")}</SectionLabel>
            <Row
              title={t("settings.language")}
              description={t("settings.languageDescription")}
              control={
                <div className="flex gap-[6px] shrink-0">
                  {LANGUAGES.map((lang) => (
                    <button
                      key={lang}
                      type="button"
                      onClick={() => {
                        setLanguage(lang);
                        track("Setting Changed", { setting: "language", value: lang });
                      }}
                      className={`h-[36px] px-[14px] rounded-[12px] text-[13px] font-medium transition-colors ${
                        language === lang
                          ? "bg-secondary-purple text-white"
                          : "border border-secondary-purple/40 text-text-secondary hover:bg-surface-lavender/60"
                      }`}
                    >
                      {LANGUAGE_NAMES[lang]}
                    </button>
                  ))}
                </div>
              }
            />
          </div>

          <div className="flex flex-col gap-[20px]">
            <SectionLabel>{t("settings.detection")}</SectionLabel>
            <Row
              title={t("settings.notifications")}
              description={t("settings.notificationsDescription")}
              control={<ToggleSwitch checked={notifications} onChange={handleNotificationsToggle} />}
            />
            <Row
              title={t("settings.inAppToasts")}
              description={t("settings.inAppToastsDescription")}
              control={
                <ToggleSwitch
                  checked={inAppToasts}
                  onChange={(checked) => {
                    setInAppToasts(checked);
                    track("Setting Changed", { setting: "toasts", value: checked });
                  }}
                />
              }
            />
          </div>
        </div>

        {/* Right column */}
        <div className="flex-1 min-w-[260px] max-w-[560px] flex flex-col gap-[36px]">
          <div className="flex flex-col gap-[16px]">
            <SectionLabel>{t("settings.yourJourney")}</SectionLabel>
            <div className="flex gap-[20px] flex-wrap">
              <StatBox value={visitedCount} label={t("settings.sitesVisited")} />
              <StatBox value={sites.length} label={city ? t("settings.sitesInCity", { city: city.name }) : t("settings.sitesNearby")} />
            </div>
          </div>

          <div className="flex flex-col gap-[16px]">
            <SectionLabel>{t("settings.data")}</SectionLabel>
            <button type="button" onClick={handleReset} className="text-start w-fit hover:opacity-80 transition-opacity">
              <p className="font-heading font-semibold text-[15px] text-text-primary">{t("settings.resetHistory")}</p>
              <p className="text-[13px] text-text-secondary mt-[2px]">{t("settings.resetHistoryDescription")}</p>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
