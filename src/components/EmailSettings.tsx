import { useEffect, useState } from "react";
import ToggleSwitch from "./ToggleSwitch";
import { accountApi } from "../lib/api";
import { track } from "../lib/analytics";
import { useTranslation } from "../lib/LanguageContext";

type Choice = { tripEmails: boolean; offerEmails: boolean };

/**
 * M9: the signed-in traveller's email choices on the Settings page. Trip emails (trip ready, travel
 * reminders) are on unless turned off here or through an email's unsubscribe link; ideas and offers
 * only with consent. Sign-in codes are always sent.
 */
export default function EmailSettings({ row: Row }: { row: (props: { title: string; description: string; control: React.ReactNode }) => React.ReactNode }) {
  const { t } = useTranslation();
  const [choice, setChoice] = useState<Choice | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    accountApi("getEmailSettings")
      .then((value: Choice) => !cancelled && setChoice(value))
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, []);

  const change = (key: keyof Choice, value: boolean) => {
    if (!choice) return;
    const before = choice;
    setChoice({ ...choice, [key]: value });
    setFailed(false);
    track("Setting Changed", { setting: key === "tripEmails" ? "trip_emails" : "offer_emails", value });
    accountApi("saveEmailSettings", { [key]: value })
      .then((saved: Choice) => setChoice(saved))
      .catch(() => {
        setChoice(before);
        setFailed(true);
      });
  };

  return (
    <>
      {Row({
        title: t("settings.tripEmails"),
        description: t("settings.tripEmailsDescription"),
        control: <ToggleSwitch checked={choice?.tripEmails ?? true} disabled={!choice} onChange={(v) => change("tripEmails", v)} />,
      })}
      {Row({
        title: t("settings.offerEmails"),
        description: t("settings.offerEmailsDescription"),
        control: <ToggleSwitch checked={choice?.offerEmails ?? false} disabled={!choice} onChange={(v) => change("offerEmails", v)} />,
      })}
      {failed && <p role="alert" className="text-[13px] text-red-600">{t("settings.emailsSaveFailed")}</p>}
    </>
  );
}
