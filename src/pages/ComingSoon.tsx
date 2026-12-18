import { useState, type FormEvent } from "react";
import BrandMark from "../components/BrandMark";
import { WAITLIST_COUNTRIES, normalizeEmail } from "../lib/beta";
import { joinWaitlist } from "../lib/betaApi";
import { useTranslation } from "../lib/LanguageContext";
import { LANGUAGES, LANGUAGE_NAMES } from "../lib/i18n/translate";
import { track } from "../lib/analytics";

/**
 * Holding page shown on the production domain until the first public version is ready
 * (see isComingSoonHost in lib/comingSoon.ts). Staging and local dev still get the full app.
 * Visitors can join the waitlist (M7); `inviteProblem` explains a beta invite that didn't work.
 */
export default function ComingSoon({ inviteProblem = null }: { inviteProblem?: string | null }) {
  const { language, setLanguage, t } = useTranslation();
  const [email, setEmail] = useState("");
  const [country, setCountry] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "joined" | "invalid" | "failed">("idle");

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (status === "sending") return;
    if (!normalizeEmail(email)) {
      setStatus("invalid");
      return;
    }
    setStatus("sending");
    try {
      await joinWaitlist(email, country || null, language);
      setStatus("joined");
      track("Waitlist Joined", { country: country || null, language });
    } catch (err) {
      setStatus((err as { code?: unknown }).code === "invalid_email" ? "invalid" : "failed");
    }
  }

  return (
    <div className="min-h-dvh bg-white flex flex-col">
      <header className="flex justify-end px-[20px] sm:px-[32px] pt-[20px] sm:pt-[28px]">
        <div role="group" aria-label={t("comingSoon.languageLabel")} className="flex gap-[6px]">
          {LANGUAGES.map((lang) => (
            <button
              key={lang}
              type="button"
              lang={lang}
              aria-pressed={language === lang}
              onClick={() => {
                setLanguage(lang);
                track("Setting Changed", { setting: "language", value: lang, page: "coming-soon" });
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
      </header>

      <main className="flex-1 flex flex-col items-center justify-center text-center px-[24px] pb-[48px]">
        <div className="relative mb-[28px]">
          <div className="coming-soon-bob">
            <BrandMark size={132} />
          </div>
          <div className="coming-soon-shadow mx-auto mt-[6px] h-[10px] w-[64px] rounded-full bg-secondary-purple/15" />
        </div>

        <p className="text-[12px] font-semibold uppercase tracking-[0.18em] text-primary-orange rtl:tracking-normal rtl:text-[14px]">
          {t("comingSoon.eyebrow")}
        </p>
        <h1 className="mt-[12px] font-heading rtl:font-body font-semibold text-[32px] sm:text-[44px] leading-tight text-text-primary">
          {t("comingSoon.title")}
        </h1>
        <p className="mt-[16px] max-w-[460px] text-[16px] sm:text-[18px] leading-relaxed text-text-secondary">
          {t("comingSoon.body")}
        </p>

        {inviteProblem && (
          <p role="status" className="mt-[20px] max-w-[460px] rounded-[12px] bg-[#FFF6E5] text-[#6B4600] text-[13px] px-[14px] py-[10px]">
            {t(inviteProblem === "offline" ? "waitlist.inviteOffline" : inviteProblem === "used" ? "waitlist.inviteUsed" : "waitlist.inviteInvalid")}
          </p>
        )}

        {status === "joined" ? (
          <p role="status" className="mt-[28px] max-w-[420px] text-[15px] font-semibold text-secondary-purple">{t("waitlist.joined")}</p>
        ) : (
          <form onSubmit={submit} className="mt-[28px] w-full max-w-[420px] flex flex-col gap-[10px]" noValidate>
            <label className="text-[14px] font-semibold text-text-primary" htmlFor="waitlist-email">
              {t("waitlist.title")}
            </label>
            <input
              id="waitlist-email"
              type="email"
              inputMode="email"
              autoComplete="email"
              dir="ltr"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (status === "invalid" || status === "failed") setStatus("idle");
              }}
              placeholder={t("waitlist.emailPlaceholder")}
              className="h-[48px] rounded-[14px] border border-text-primary/20 px-[14px] text-[15px] text-start focus:outline-none focus:border-secondary-purple"
            />
            <select
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              aria-label={t("waitlist.countryLabel")}
              className="h-[48px] rounded-[14px] border border-text-primary/20 px-[12px] text-[14px] text-text-secondary bg-white"
            >
              <option value="">{t("waitlist.countryLabel")}</option>
              {WAITLIST_COUNTRIES.map((c) => (
                <option key={c} value={c}>
                  {c === "OTHER" ? t("waitlist.countryOther") : new Intl.DisplayNames([language], { type: "region" }).of(c)}
                </option>
              ))}
            </select>
            <button
              type="submit"
              disabled={status === "sending"}
              className="h-[48px] rounded-[14px] bg-secondary-purple text-white font-bold text-[15px] disabled:opacity-60"
            >
              {status === "sending" ? t("waitlist.sending") : t("waitlist.submit")}
            </button>
            {status === "invalid" && <p className="text-[13px] text-primary-orange">{t("waitlist.invalidEmail")}</p>}
            {status === "failed" && <p className="text-[13px] text-primary-orange">{t("waitlist.failed")}</p>}
            <p className="text-[12px] text-text-secondary">{t("waitlist.privacy")}</p>
          </form>
        )}

        <div aria-hidden="true" className="mt-[36px] flex items-center gap-[8px]">
          <span className="size-[6px] rounded-full bg-secondary-purple/30" />
          <span className="size-[6px] rounded-full bg-secondary-purple/50" />
          <span className="size-[6px] rounded-full bg-secondary-purple/70" />
          <span className="size-[10px] rounded-full bg-primary-orange" />
        </div>
      </main>

      <footer className="pb-[28px] text-center text-[13px] text-text-secondary">{t("comingSoon.tagline")}</footer>
    </div>
  );
}
