import { useEffect, useRef, useState, type FormEvent } from "react";
import Button from "./Button";
import { authApi } from "../lib/api";
import { useAuth } from "../lib/AuthContext";
import { track } from "../lib/analytics";
import { useTranslation } from "../lib/LanguageContext";
import { rememberPendingProfile } from "../lib/profile";

const RESEND_SECONDS = 30;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Email sign-in in two steps: email (plus an optional name and the marketing consent box), then the
 * 6-digit code from the email. The same email also carries a link, which signs in through
 * AuthContext's link handling instead. `source` says which prompt opened it (menu, chat, trip...).
 */
export default function SignInForm({ source, onSignedIn }: { source: string; onSignedIn?: () => void }) {
  const { t, language } = useTranslation();
  const { completeSignIn } = useAuth();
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
          {t("signIn.codeBody", { email: email.trim() })}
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
