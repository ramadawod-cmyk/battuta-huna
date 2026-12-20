import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import SignInForm from "../components/SignInForm";
import { track } from "./analytics";
import { useAuth } from "./AuthContext";
import { useTranslation } from "./LanguageContext";

type SignInContextValue = {
  /** Opens the sign-in sheet over the current page, so a chat or trip in progress stays as it is. */
  openSignIn: (source: string) => void;
};

const SignInContext = createContext<SignInContextValue>({ openSignIn: () => {} });

export function SignInProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const { t } = useTranslation();
  const [source, setSource] = useState<string | null>(null);

  const openSignIn = useCallback((from: string) => {
    track("Sign In Opened", { source: from });
    setSource(from);
  }, []);

  const close = useCallback(() => {
    setSource((current) => {
      if (current) track("Sign In Closed", { source: current });
      return null;
    });
  }, []);

  // Signed in by the email link in another tab, or by the code here: the sheet has done its job.
  useEffect(() => {
    if (session) setSource(null);
  }, [session]);

  useEffect(() => {
    if (!source) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [source, close]);

  return (
    <SignInContext.Provider value={{ openSignIn }}>
      {children}
      {source && (
        <div
          className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-text-primary/40 sm:p-4"
          onClick={close}
          role="presentation"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="sign-in-title"
            onClick={(e) => e.stopPropagation()}
            className="relative w-full sm:max-w-[420px] rounded-t-[28px] sm:rounded-[28px] bg-surface-white px-6 sm:px-8 pt-8 pb-[max(2rem,env(safe-area-inset-bottom))] shadow-[0px_20px_60px_0px_rgba(48,48,48,0.2)] max-h-[92dvh] overflow-y-auto"
          >
            <button
              type="button"
              onClick={close}
              aria-label={t("signIn.close")}
              className="absolute top-4 end-4 size-[36px] rounded-full flex items-center justify-center text-text-secondary hover:bg-surface-lavender"
            >
              <X className="size-[18px]" />
            </button>
            <h2 id="sign-in-title" className="text-center font-heading text-[20px] font-semibold text-text-primary">
              {t("signIn.title")}
            </h2>
            <p className="mt-2 mb-6 text-center text-[14px] leading-[1.5] text-text-secondary">{t("signIn.subtitle")}</p>
            <SignInForm source={source} />
          </div>
        </div>
      )}
    </SignInContext.Provider>
  );
}

export function useSignIn() {
  return useContext(SignInContext);
}
