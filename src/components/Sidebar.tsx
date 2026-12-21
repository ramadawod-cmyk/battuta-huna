import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import BrandMark from "./BrandMark";
import { useTranslation } from "../lib/LanguageContext";
import { useAuth } from "../lib/AuthContext";
import { useSignIn } from "../lib/SignInContext";

// Sign-in is always one tap away (M8): a button in the side menu and the mobile top bar that becomes
// the person's initial once signed in, leading to Settings.
function AccountButton({ variant, collapsed = false, onNavigate }: { variant: "sidebar" | "header" | "menu"; collapsed?: boolean; onNavigate?: () => void }) {
  const { session } = useAuth();
  const { openSignIn } = useSignIn();
  const { t } = useTranslation();

  if (session) {
    const email = session.user.email || "";
    const initial = (email.trim()[0] || "?").toUpperCase();
    const avatar = (
      <span className="size-[32px] shrink-0 rounded-full bg-secondary-purple text-white font-bold text-[14px] flex items-center justify-center">{initial}</span>
    );
    if (variant === "header") {
      return (
        <Link to="/settings" onClick={onNavigate} aria-label={t("signIn.account")} className="flex items-center justify-center size-[40px]">
          {avatar}
        </Link>
      );
    }
    return (
      <Link
        to="/settings"
        onClick={onNavigate}
        title={collapsed ? email : undefined}
        className={`h-[48px] rounded-[12px] flex items-center gap-[10px] ${collapsed ? "justify-center px-0" : "px-[12px]"} hover:bg-surface-lavender/60`}
      >
        {avatar}
        {!collapsed && <span className="min-w-0 truncate text-[13px] text-text-secondary" dir="ltr">{email}</span>}
      </Link>
    );
  }

  const open = () => {
    onNavigate?.();
    openSignIn("menu");
  };
  if (variant === "header") {
    return (
      <button type="button" onClick={open} className="h-[36px] px-[14px] rounded-full bg-secondary-purple text-white text-[13px] font-bold">
        {t("signIn.menuButton")}
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={open}
      title={collapsed ? t("signIn.menuButton") : undefined}
      className={`h-[44px] w-full rounded-[12px] flex items-center justify-center gap-[8px] bg-secondary-purple text-white font-bold ${collapsed ? "px-0 text-[11px]" : "px-[16px] text-[14px]"}`}
    >
      {collapsed ? <UserIcon /> : t("signIn.menuButton")}
    </button>
  );
}

function UserIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c0-4 4-6 8-6s8 2 8 6" />
    </svg>
  );
}

function HomeIcon({ className }: { className?: string }) {
  return (
    <svg className={className} width="18" height="18" viewBox="0 0 22 22" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M2.75 8.25L11 1.83333L19.25 8.25V18.3333C19.25 18.8196 19.0568 19.2859 18.713 19.6297C18.3692 19.9735 17.9029 20.1667 17.4167 20.1667H4.58333C4.0971 20.1667 3.63079 19.9735 3.28697 19.6297C2.94315 19.2859 2.75 18.8196 2.75 18.3333V8.25Z" stroke="currentColor" strokeWidth="1.375" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M8.25 20.1667V11H13.75V20.1667" stroke="currentColor" strokeWidth="1.375" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function HeartIcon({ className }: { className?: string }) {
  return (
    <svg className={className} width="18" height="18" viewBox="0 0 22 22" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M19.0667 4.21667C18.5981 3.7455 18.0411 3.3716 17.4276 3.11645C16.814 2.86131 16.1561 2.72996 15.4917 2.72996C14.8272 2.72996 14.1693 2.86131 13.5558 3.11645C12.9422 3.3716 12.3852 3.7455 11.9167 4.21667L11 5.13333L10.0833 4.21667C9.13518 3.26852 7.84922 2.73585 6.50833 2.73585C5.16745 2.73585 3.88148 3.26852 2.93333 4.21667C1.98518 5.16482 1.45252 6.45078 1.45252 7.79167C1.45252 9.13255 1.98518 10.4185 2.93333 11.3667L3.85 12.2833L11 19.25L18.15 12.2833L19.0667 11.3667C19.5378 10.8981 19.9117 10.3411 20.1669 9.72757C20.422 9.11404 20.5534 8.45613 20.5534 7.79167C20.5534 7.1272 20.422 6.46929 20.1669 5.85576C19.9117 5.24223 19.5378 4.68519 19.0667 4.21667Z" stroke="currentColor" strokeWidth="1.375" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function BookingsIcon({ className }: { className?: string }) {
  return (
    <svg className={className} width="18" height="18" viewBox="0 0 22 22" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M18.3333 6.41667H3.66667C2.65414 6.41667 1.83333 7.23748 1.83333 8.25V17.4167C1.83333 18.4292 2.65414 19.25 3.66667 19.25H18.3333C19.3459 19.25 20.1667 18.4292 20.1667 17.4167V8.25C20.1667 7.23748 19.3459 6.41667 18.3333 6.41667Z" stroke="currentColor" strokeWidth="1.375" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M14.6667 19.25V4.58333C14.6667 4.0971 14.4735 3.63079 14.1297 3.28697C13.7859 2.94315 13.3196 2.75 12.8333 2.75H9.16667C8.68044 2.75 8.21412 2.94315 7.8703 3.28697C7.52649 3.63079 7.33333 4.0971 7.33333 4.58333V19.25" stroke="currentColor" strokeWidth="1.375" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// A gear, so Settings doesn't look like the person icon on the Sign in button.
function SettingsIcon({ className }: { className?: string }) {
  return (
    <svg className={className} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function InfoIcon({ className }: { className?: string }) {
  return (
    <svg className={className} width="18" height="18" viewBox="0 0 22 22" fill="none" xmlns="http://www.w3.org/2000/svg">
      <circle cx="11" cy="11" r="8.25" stroke="currentColor" strokeWidth="1.375" />
      <path d="M11 10.083V15.583" stroke="currentColor" strokeWidth="1.375" strokeLinecap="round" />
      <path d="M11 7.333H11.01" stroke="currentColor" strokeWidth="1.833" strokeLinecap="round" />
    </svg>
  );
}

function BlogIcon({ className }: { className?: string }) {
  return (
    <svg className={className} width="18" height="18" viewBox="0 0 22 22" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M4.583 2.75H14.667L18.333 6.417V19.25H4.583V2.75Z" stroke="currentColor" strokeWidth="1.375" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M8.25 10.083H14.667" stroke="currentColor" strokeWidth="1.375" strokeLinecap="round" />
      <path d="M8.25 13.75H14.667" stroke="currentColor" strokeWidth="1.375" strokeLinecap="round" />
      <path d="M8.25 17.417H11.917" stroke="currentColor" strokeWidth="1.375" strokeLinecap="round" />
    </svg>
  );
}

const NAV_ITEMS = [
  { labelKey: "sidebar.explore" as const, path: "/explore", Icon: HomeIcon },
  { labelKey: "sidebar.plan" as const, path: "/plan", Icon: HeartIcon },
  { labelKey: "sidebar.myTrips" as const, path: "/my-trips", Icon: BookingsIcon },
  { labelKey: "sidebar.about" as const, path: "/about", Icon: InfoIcon },
  { labelKey: "sidebar.blog" as const, path: "/blog", Icon: BlogIcon },
];

const SETTINGS_ITEM = { labelKey: "sidebar.settings" as const, path: "/settings", Icon: SettingsIcon };

const COLLAPSED_STORAGE_KEY = "bh_sidebar_collapsed";

function ChevronIcon({ className }: { className?: string }) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M15 18l-6-6 6-6" />
    </svg>
  );
}

function DesktopSidebar() {
  const { pathname } = useLocation();
  const { t, language } = useTranslation();
  // Persisted so the choice survives a reload, same pattern as the app's other small per-browser
  // preferences (e.g. CityContext's cached city) -- read once at mount, not re-read per render.
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(COLLAPSED_STORAGE_KEY) === "1");

  function toggleCollapsed() {
    setCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem(COLLAPSED_STORAGE_KEY, next ? "1" : "0");
      return next;
    });
  }

  // The itinerary page's two-column itinerary+map layout wants the extra width, so landing there
  // collapses the sidebar by default. This is a page-scoped nudge, not a permanent preference
  // change -- it doesn't touch localStorage, so a manual toggle (which does persist) still wins,
  // and visiting any other page leaves the user's own saved preference alone. Re-fires each time
  // the route changes back to this exact pattern, not just once, since Sidebar stays mounted
  // across client-side navigations.
  useEffect(() => {
    if (/^\/trip\/[^/]+$/.test(pathname)) setCollapsed(true);
  }, [pathname]);

  // The icon is drawn pointing left. In LTR, "expanded" already points toward the collapse
  // direction (left/start) with no rotation needed; collapsing flips it to point the other way
  // (expand direction). RTL mirrors the whole sidebar to the right edge, so both of those flip --
  // net effect is an XOR between the two independent flips rather than stacking two rotations
  // (which would cancel out wrong in the collapsed+RTL case).
  const isRtl = language === "ar";
  const chevronFlipped = collapsed !== isRtl;

  return (
    // border-e (logical, not border-r): the sidebar visually flips to the screen's right edge
    // under dir="rtl" (flexbox's "row" direction is direction-aware, no extra class needed for
    // that part) -- border-e keeps the border on the edge facing the main content in either
    // direction instead of staying pinned to the physical right and ending up on the outside.
    <aside
      className={`hidden md:flex ${
        collapsed ? "w-[76px]" : "w-[220px] lg:w-[260px]"
      } h-screen shrink-0 bg-white border-e border-text-primary/15 sticky top-0 flex-col relative transition-[width] duration-200`}
    >
      <button
        type="button"
        aria-label={t(collapsed ? "sidebar.expandMenu" : "sidebar.collapseMenu")}
        onClick={toggleCollapsed}
        className="absolute top-[28px] end-0 translate-x-1/2 rtl:-translate-x-1/2 size-[26px] rounded-full bg-white border border-text-primary/15 shadow-[0px_2px_6px_0px_rgba(48,48,48,0.12)] flex items-center justify-center text-text-secondary hover:text-secondary-purple transition-colors z-10"
      >
        <ChevronIcon className={chevronFlipped ? "rotate-180" : ""} />
      </button>

      <div className={`flex items-center gap-[8px] pt-[32px] ${collapsed ? "justify-center px-[16px]" : "px-[24px] lg:px-[32px]"}`}>
        <BrandMark className="text-text-primary shrink-0" />
        {!collapsed && <p className="font-heading font-semibold text-[20px] text-text-primary">{t("brand.name")}</p>}
      </div>

      <nav className={`${collapsed ? "px-[14px]" : "px-[16px] lg:px-[20px]"} mt-[48px] lg:mt-[68px] flex flex-col gap-[8px]`}>
        {NAV_ITEMS.map((item) => {
          const active = pathname === item.path;
          return (
            <Link
              key={item.path}
              to={item.path}
              title={collapsed ? t(item.labelKey) : undefined}
              className={`h-[44px] rounded-[12px] flex items-center gap-[12px] ${
                collapsed ? "justify-center px-0" : "px-[16px]"
              } ${active ? "bg-secondary-purple/10" : ""}`}
            >
              <item.Icon className={`shrink-0 ${active ? "text-secondary-purple" : "text-text-secondary"}`} />
              {!collapsed && (
                <span className={`text-[14px] ${active ? "font-medium text-text-primary" : "text-text-secondary"}`}>
                  {t(item.labelKey)}
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      <div className={`mt-auto ${collapsed ? "px-[14px]" : "px-[16px] lg:px-[20px]"} pb-[40px] flex flex-col gap-[8px]`}>
        <AccountButton variant="sidebar" collapsed={collapsed} />
        <Link
          to={SETTINGS_ITEM.path}
          title={collapsed ? t(SETTINGS_ITEM.labelKey) : undefined}
          className={`h-[44px] rounded-[12px] flex items-center gap-[12px] ${
            collapsed ? "justify-center px-0" : "px-[16px]"
          } ${pathname === SETTINGS_ITEM.path ? "bg-secondary-purple/10" : ""}`}
        >
          <SETTINGS_ITEM.Icon
            className={`shrink-0 ${pathname === SETTINGS_ITEM.path ? "text-secondary-purple" : "text-text-secondary"}`}
          />
          {!collapsed && (
            <span
              className={`text-[14px] ${
                pathname === SETTINGS_ITEM.path ? "font-medium text-text-primary" : "text-text-secondary"
              }`}
            >
              {t(SETTINGS_ITEM.labelKey)}
            </span>
          )}
        </Link>
      </div>
    </aside>
  );
}

function HamburgerIcon({ className }: { className?: string }) {
  return (
    <svg className={className} width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <line x1="4" y1="7" x2="20" y2="7" />
      <line x1="4" y1="12" x2="20" y2="12" />
      <line x1="4" y1="17" x2="20" y2="17" />
    </svg>
  );
}

function CloseIcon({ className }: { className?: string }) {
  return (
    <svg className={className} width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <line x1="5" y1="5" x2="19" y2="19" />
      <line x1="19" y1="5" x2="5" y2="19" />
    </svg>
  );
}

function MobileHeader() {
  const { pathname } = useLocation();
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  return (
    <>
      <header className="md:hidden fixed top-0 inset-x-0 z-40 h-[60px] bg-white border-b border-text-primary/15 flex items-center justify-between px-[20px]">
        <Link to="/explore" className="flex items-center gap-[8px]" onClick={() => setOpen(false)}>
          <BrandMark className="text-text-primary shrink-0" size={26} />
          <p className="font-heading font-semibold text-[18px] text-text-primary">{t("brand.name")}</p>
        </Link>
        <div className="flex items-center gap-[6px]">
        <AccountButton variant="header" onNavigate={() => setOpen(false)} />
        <button
          type="button"
          aria-label={open ? t("sidebar.closeMenu") : t("sidebar.openMenu")}
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="flex items-center justify-center size-[40px] rounded-full text-text-primary hover:bg-surface-lavender/60 transition-colors"
        >
          {open ? <CloseIcon /> : <HamburgerIcon />}
        </button>
        </div>
      </header>

      <div
        className={`md:hidden fixed inset-0 z-30 bg-white pt-[60px] transition-opacity duration-200 ${
          open ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
        }`}
      >
        <nav className="px-[20px] py-[24px] flex flex-col gap-[6px]">
          {[...NAV_ITEMS, SETTINGS_ITEM].map((item) => {
            const active = pathname === item.path;
            return (
              <Link
                key={item.path}
                to={item.path}
                onClick={() => setOpen(false)}
                className={`h-[52px] rounded-[12px] flex items-center gap-[14px] px-[16px] ${
                  active ? "bg-secondary-purple/10" : ""
                }`}
              >
                <item.Icon className={active ? "text-secondary-purple" : "text-text-secondary"} />
                <span className={`text-[16px] ${active ? "font-medium text-text-primary" : "text-text-secondary"}`}>
                  {t(item.labelKey)}
                </span>
              </Link>
            );
          })}
          <div className="mt-[16px]">
            <AccountButton variant="menu" onNavigate={() => setOpen(false)} />
          </div>
        </nav>
      </div>
    </>
  );
}

export default function Sidebar() {
  return (
    <>
      <DesktopSidebar />
      <MobileHeader />
    </>
  );
}
