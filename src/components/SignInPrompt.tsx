import { useEffect } from "react";
import { track } from "../lib/analytics";
import { useSignIn } from "../lib/SignInContext";
import { useTranslation } from "../lib/LanguageContext";

// After this many of the traveller's own messages in the planning chat, the chat asks them to sign
// up: by then they have seen what Battuta can do (M8). Tune here.
export const SIGN_IN_AFTER_MESSAGES = 3;

const CHAT_DISMISSED_KEY = "bh_signin_chat_dismissed";

export function chatPromptDismissed(): boolean {
  try {
    return sessionStorage.getItem(CHAT_DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * A sign-up ask that never blocks: in the planning chat (with "Maybe later") or on a guest's trip
 * (stays until they sign in). Both open the sign-in sheet over the page.
 */
export default function SignInPrompt({ source, onDismiss }: { source: "chat" | "trip"; onDismiss?: () => void }) {
  const { t } = useTranslation();
  const { openSignIn } = useSignIn();

  useEffect(() => {
    track("Sign In Prompt Shown", { source });
  }, [source]);

  const title = t(source === "chat" ? "signIn.chatCardTitle" : "signIn.tripBoxTitle");
  const body = t(source === "chat" ? "signIn.chatCardBody" : "signIn.tripBoxBody");
  const cta = t(source === "chat" ? "signIn.chatCardCta" : "signIn.tripBoxCta");

  const dismiss = () => {
    track("Sign In Prompt Dismissed", { source });
    if (source === "chat") {
      try {
        sessionStorage.setItem(CHAT_DISMISSED_KEY, "1");
      } catch {
        // Storage blocked: the card simply comes back on the next visit.
      }
    }
    onDismiss?.();
  };

  return (
    <div
      className={`rounded-[20px] border border-secondary-purple/25 bg-white px-[18px] py-[16px] flex flex-col gap-[12px] ${
        source === "chat" ? "max-w-[85%] sm:max-w-[480px]" : "mt-[16px] sm:flex-row sm:items-center"
      }`}
    >
      <div className="flex-1 min-w-0">
        <p className="font-heading font-semibold text-[15px] text-text-primary">{title}</p>
        <p className="text-[13px] leading-[1.5] text-text-secondary mt-[2px]">{body}</p>
      </div>
      <div className="flex items-center gap-[12px] shrink-0">
        <button
          type="button"
          onClick={() => openSignIn(source)}
          className="h-[40px] px-[18px] rounded-[14px] bg-secondary-purple text-white font-bold text-[13px] whitespace-nowrap"
        >
          {cta}
        </button>
        {source === "chat" && (
          <button type="button" onClick={dismiss} className="text-[13px] text-text-secondary underline">
            {t("signIn.maybeLater")}
          </button>
        )}
      </div>
    </div>
  );
}
