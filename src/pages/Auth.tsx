import { useEffect } from "react";
import { useNavigate, Link } from "react-router-dom";
import SignInForm from "../components/SignInForm";
import { useAuth } from "../lib/AuthContext";
import { useTrackScreen } from "../lib/useTrackScreen";
import { useTranslation } from "../lib/LanguageContext";

// The full-page sign-in, for links straight to /auth. Inside the app, prompts open the same form as
// a sheet over the current page instead (SignInContext), so nothing in progress is lost.
export default function Auth() {
  const navigate = useNavigate();
  const { session } = useAuth();
  const { t } = useTranslation();

  useTrackScreen("auth");

  useEffect(() => {
    if (session) navigate("/plan");
  }, [session, navigate]);

  return (
    <div className="min-h-screen w-full flex items-center justify-center bg-text-primary p-6">
      <div className="w-full max-w-[440px] rounded-[28px] bg-surface-white shadow-[0px_20px_60px_0px_rgba(48,48,48,0.2)] overflow-hidden px-8 sm:px-10 py-12 flex flex-col items-center">
        <Link
          to="/plan"
          aria-label={t("auth.backToApp")}
          className="mb-2 flex size-[56px] items-center justify-center rounded-full bg-secondary-purple transition-opacity hover:opacity-90"
        />
        <h1 className="mt-6 text-center font-heading text-[22px] font-semibold text-text-primary">{t("signIn.title")}</h1>
        <p className="mt-2 mb-8 text-center font-body text-[14px] leading-[1.5] text-text-secondary">
          {t("signIn.subtitle")}
        </p>
        <SignInForm source="auth_page" onSignedIn={() => navigate("/plan")} />
      </div>
    </div>
  );
}
