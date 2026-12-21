import { useEffect, useRef, useState, type FormEvent } from "react";
import Button from "./Button";
import { authApi } from "../lib/api";
import { useAuth } from "../lib/AuthContext";
import { track } from "../lib/analytics";
import { useTranslation } from "../lib/LanguageContext";
import { rememberPendingProfile } from "../lib/profile";
import { canUseGoogle, startGoogleSignIn } from "../lib/googleSignIn";

const RESEND_SECONDS = 30;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Email sign-in in two steps: email (plus an optional name and the marketing consent box), then the
 * 6-digit code from the email. The same email also carries a link, which signs in through
 * AuthContext's link handling instead. `source` says which prompt opened it (menu, chat, trip...).
 */
export default function SignInForm({ source, onSignedIn }: { source: string; onSignedIn?: () => void }) {
  const { t, language } = useTranslation();
  const { completeSignIn, expectGoogleSignIn, session } = useAuth();
  const [googleWaiting, setGoogleWaiting] = useState(false);
  const showGoogle = canUseGoogle();
  const [step, setStep] = useState<"email" | "code">("email");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [consent, setConsent] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resendIn, setResendIn] = useState(0);
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (resendIn <= 0) return;
    const timer = window.setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [resendIn]);

  useEffect(() => {
    if (step === "code") codeRef.current?.focus();
  }, [step]);

  async function sendCode() {
    const trimmed = email.trim();
    if (!EMAIL_PATTERN.test(trimmed)) {
      setError(t("signIn.invalidEmail"));
      return;
    }
    setBusy(true);
    setError(null);
    rememberPendingProfile({ name: name.trim() || undefined, marketingConsent: consent, language, signupSource: source });
    try {
      // The site language picks the email's language (netlify/functions/send-email.ts).
      await authApi("sendOtp", { email: trimmed, language });
      track("Sign In Code Requested", { source, success: true, marketing_consent: consent });
      setStep("code");
      setCode("");
      setResendIn(RESEND_SECONDS);
    } catch (err) {
      track("Sign In Code Requested", { source, success: false, reason: err instanceof Error ? err.message : "error" });
      setError(t("signIn.sendFailed"));
    } finally {
      setBusy(false);
    }
  }

  // The Google popup finishes the sign-in through AuthContext; this form only sees the session arrive.
  useEffect(() => {
    if (googleWaiting && session) {
      setGoogleWaiting(false);
      onSignedIn?.();
    }
  }, [googleWaiting, session, onSignedIn]);

  async function continueWithGoogle() {
    setError(null);
    rememberPendingProfile({ name: name.trim() || undefined, marketingConsent: consent, language, signupSource: source });
    expectGoogleSignIn(source);
    track("Google Sign In Started", { source });
    try {
      if ((await startGoogleSignIn()) === "popup") setGoogleWaiting(true);
    } catch {
      track("Google Sign In Failed", { source });
      setError(t("signIn.googleFailed"));
    }
  }

  async function submitEmail(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    await sendCode();
  }

  async function submitCode(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const digits = code.replace(/\D/g, "");
    if (digits.length < 6) {
      setError(t("signIn.wrongCode"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { session } = await authApi("verifyCode", { email: email.trim(), token: digits });
      await completeSignIn(
        { access_token: session.access_token, refresh_token: session.refresh_token, user: session.user },
        "email_code",
        source,
      );
      onSignedIn?.();
    } catch {
      track("Sign In Code Failed", { source });
      setError(t("signIn.wrongCode"));
    } finally {
      setBusy(false);
    }
  }

  const inputClass =
    "h-[52px] w-full rounded-[16px] bg-surface-lavender px-5 font-body text-[14px] text-text-primary placeholder:text-text-secondary outline-none focus:ring-2 focus:ring-secondary-purple";

  if (step === "code") {
    return (
      <form onSubmit={submitCode} className="flex w-full flex-col gap-3">
        <p className="text-center text-[14px] leading-[1.5] text-text-primary">
          {t("signIn.codeBody", { email: `\u2068${email.trim()}\u2069` })}
        </p>
        <input
          ref={codeRef}
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={10}
          dir="ltr"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/[^\d\s]/g, ""))}
          placeholder={t("signIn.codePlaceholder")}
          aria-label={t("signIn.codePlaceholder")}
          className={`${inputClass} text-center tracking-[0.3em] text-[18px]`}
        />
        {error && <p className="text-primary-orange text-[13px]">{error}</p>}
        <Button type="submit" variant="orange" disabled={busy} style={{ width: "100%", height: "52px" }}>
          {busy ? t("signIn.verifying") : t("signIn.verify")}
        </Button>
        <div className="flex items-center justify-between gap-3 text-[13px]">
          <button
            type="button"
            onClick={() => {
              setStep("email");
              setError(null);
            }}
            className="text-text-secondary underline"
          >
            {t("signIn.differentEmail")}
          </button>
          <button
            type="button"
            disabled={resendIn > 0 || busy}
            onClick={sendCode}
            className="font-medium text-secondary-purple disabled:text-text-secondary disabled:no-underline hover:underline"
          >
            {resendIn > 0 ? t("signIn.resendIn", { seconds: resendIn }) : t("signIn.resend")}
          </button>
        </div>
      </form>
    );
  }

  return (
    <form onSubmit={submitEmail} className="flex w-full flex-col gap-3">
      {showGoogle && (
        <>
          <button
            type="button"
            onClick={continueWithGoogle}
            className="flex h-[52px] w-full items-center justify-center gap-[10px] rounded-[16px] border border-border bg-surface-white font-body text-[15px] font-medium text-text-primary hover:bg-surface-lavender/40"
          >
            <GoogleMark />
            {t("signIn.google")}
          </button>
          {googleWaiting && <p className="text-center text-[13px] text-text-secondary">{t("signIn.googleWaiting")}</p>}
          <div className="flex items-center gap-3 text-[12px] text-text-secondary">
            <span className="h-px flex-1 bg-border" />
            {t("signIn.or")}
            <span className="h-px flex-1 bg-border" />
          </div>
        </>
      )}
      <input
        type="text"
        autoComplete="name"
        maxLength={120}
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder={t("signIn.namePlaceholder")}
        aria-label={t("signIn.namePlaceholder")}
        className={inputClass}
      />
      <input
        type="email"
        autoComplete="email"
        required
        dir="ltr"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder={t("signIn.emailPlaceholder")}
        aria-label={t("signIn.emailPlaceholder")}
        className={`${inputClass} text-start`}
      />
      <label className="flex items-start gap-[10px] px-[4px] text-[13px] leading-[1.45] text-text-secondary cursor-pointer">
        <input
          type="checkbox"
          checked={consent}
          onChange={(e) => setConsent(e.target.checked)}
          className="mt-[2px] size-[16px] shrink-0 accent-secondary-purple"
        />
        <span>{t("signIn.consent")}</span>
      </label>
      {error && <p className="text-primary-orange text-[13px]">{error}</p>}
      <Button type="submit" variant="orange" disabled={busy} style={{ width: "100%", height: "52px" }}>
        {busy ? t("signIn.sending") : t("signIn.continue")}
      </Button>
      <p className="text-center text-[12px] text-text-secondary">{t("signIn.privacy")}</p>
    </form>
  );
}

/** Google's "G", as its sign-in button guidelines require. */
function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2c-2 1.5-4.5 2.4-7.2 2.4-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}
