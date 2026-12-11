import BrandMark from "../components/BrandMark";
import { useTranslation } from "../lib/LanguageContext";
import { LANGUAGES, LANGUAGE_NAMES } from "../lib/i18n/translate";
import { track } from "../lib/analytics";

/**
 * Holding page shown on the production domain until the first public version is ready
 * (see isComingSoonHost in lib/comingSoon.ts). Staging and local dev still get the full app.
 */
export default function ComingSoon() {
  const { language, setLanguage, t } = useTranslation();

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
