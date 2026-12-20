import { useEffect, useRef, useState } from "react";
import { Loader2, Check } from "lucide-react";
import BrandMark from "./BrandMark";
import SignInForm from "./SignInForm";
import { track } from "../lib/analytics";
import { useAuth } from "../lib/AuthContext";
import { useTranslation } from "../lib/LanguageContext";

// Shown to a guest while their trip is built ("auto") or their places load ("browse"): the wait
// is the moment to offer sign-up, since nothing is interrupted (M8). Stays at least this long so a
// quick build doesn't flash the offer past unread.
export const WAIT_MIN_MS = 5000;

type Props = {
  mode: "auto" | "browse";
  destination: string;
  /** The trip is saved (auto) or the places have loaded (browse). */
  ready: boolean;
  onContinue: () => void;
};

/**
 * Never pulls someone out of the form: once they start signing in, a finished build waits for
 * them ("Your trip is ready") until they finish or skip. Untouched, it moves on by itself.
 */
export default function PlanWaitScreen({ mode, destination, ready, onContinue }: Props) {
  const { t } = useTranslation();
  const { session } = useAuth();
  const source = mode === "auto" ? "wait_build" : "wait_browse";
  const [minElapsed, setMinElapsed] = useState(false);
  const [engaged, setEngaged] = useState(false);
  const [formHidden, setFormHidden] = useState(false);
  const continued = useRef(false);

  useEffect(() => {
    track("Sign In Prompt Shown", { source });
    const timer = window.setTimeout(() => setMinElapsed(true), WAIT_MIN_MS);
    return () => window.clearTimeout(timer);
  }, [source]);

  const go = (how: string) => {
    if (continued.current) return;
    continued.current = true;
    track("Plan Wait Finished", { source, how, signed_in: !!session });
    onContinue();
  };

  // Signed in (here, or in another tab by the email link): move on as soon as the work is done.
  // Untouched form: move on once done and the offer has been up long enough to read.
  useEffect(() => {
    if (!ready) return;
    if (session) go("signed_in");
    else if (!engaged && minElapsed) go("auto");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, session, engaged, minElapsed]);

  const showForm = !session && !formHidden;
  const doneTitle = t(mode === "auto" ? "planWait.autoReady" : "planWait.browseReady");

  return (
    <div className="min-h-[calc(100dvh-60px)] md:min-h-[100dvh] flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-[440px] flex flex-col items-center text-center">
        <div className="size-[64px] rounded-full bg-secondary-purple flex items-center justify-center">
          <BrandMark className="text-white" size={34} variant="mono" />
        </div>

        <div className="mt-6 flex items-center gap-[10px]">
          {ready ? (
            <Check className="size-[20px] text-secondary-purple" strokeWidth={2.5} />
          ) : (
            <Loader2 className="size-[20px] text-secondary-purple animate-spin" />
          )}
          <h1 className="font-heading font-semibold text-[22px] text-text-primary">
            {ready ? doneTitle : t(mode === "auto" ? "planWait.autoTitle" : "planWait.browseTitle", { destination })}
          </h1>
        </div>
        <p className="mt-2 text-[14px] leading-[1.5] text-text-secondary">
          {session
            ? t("planWait.signedIn")
            : ready
              ? t("planWait.readyBody")
              : t(mode === "auto" ? "planWait.autoBody" : "planWait.browseBody")}
        </p>

        {showForm && (
          <div
            className="mt-6 w-full rounded-[24px] border border-secondary-purple/20 bg-white px-6 py-6 text-start shadow-[0px_16px_40px_0px_rgba(48,48,48,0.06)]"
            onFocusCapture={() => setEngaged(true)}
          >
            <p className="font-heading font-semibold text-[16px] text-text-primary text-center">{t("planWait.formTitle")}</p>
            <p className="mt-1 mb-5 text-[13px] text-text-secondary text-center">{t("planWait.formBody")}</p>
            <SignInForm source={source} />
          </div>
        )}

        {!session && (
          <button
            type="button"
            onClick={() => {
              if (ready) go("skipped");
              else {
                track("Sign In Prompt Dismissed", { source });
                setFormHidden(true);
                setEngaged(false);
              }
            }}
            className={`mt-5 text-[14px] underline ${ready ? "font-bold text-secondary-purple" : "text-text-secondary"} ${
              !ready && formHidden ? "invisible" : ""
            }`}
          >
            {ready ? t(mode === "auto" ? "planWait.skipToTrip" : "planWait.skipToPlaces") : t("signIn.maybeLater")}
          </button>
        )}
      </div>
    </div>
  );
}
