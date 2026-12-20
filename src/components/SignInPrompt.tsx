import { useEffect } from "react";
import { track } from "../lib/analytics";
import { useSignIn } from "../lib/SignInContext";
import { useTranslation } from "../lib/LanguageContext";

/**
 * "Don't lose your trip" on a guest's trip page (M8): asks, never blocks, and stays until they
 * sign in. Opens the sign-in sheet over the page.
 */
export default function SignInPrompt() {
  const { t } = useTranslation();
  const { openSignIn } = useSignIn();

  useEffect(() => {
    track("Sign In Prompt Shown", { source: "trip" });
  }, []);

  return (
    <div className="mt-[16px] rounded-[20px] border border-secondary-purple/25 bg-white px-[18px] py-[16px] flex flex-col sm:flex-row sm:items-center gap-[12px]">
      <div className="flex-1 min-w-0">
        <p className="font-heading font-semibold text-[15px] text-text-primary">{t("signIn.tripBoxTitle")}</p>
        <p className="text-[13px] leading-[1.5] text-text-secondary mt-[2px]">{t("signIn.tripBoxBody")}</p>
      </div>
      <button
        type="button"
        onClick={() => openSignIn("trip")}
        className="h-[40px] px-[18px] rounded-[14px] bg-secondary-purple text-white font-bold text-[13px] whitespace-nowrap shrink-0 self-start sm:self-auto"
      >
        {t("signIn.tripBoxCta")}
      </button>
    </div>
  );
}
