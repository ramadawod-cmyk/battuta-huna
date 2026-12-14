import { useEffect, useState } from "react";
import { db } from "../lib/api";
import { track } from "../lib/analytics";
import { useTranslation } from "../lib/LanguageContext";
import { shareMessage, sharePreviewText, shareUrl, whatsappShareUrl, type ShareLanguage } from "../lib/tripSharing";
import type { Trip, TripSharing } from "../lib/types";

export type ShareSource = "header" | "built" | "chat_edit";

/**
 * "Share with your family": WhatsApp first, then the phone's share sheet or the link itself. The
 * trip gets its share key as the panel opens (so the link can be shown), and sharing switches on
 * when the planner actually sends or copies the link. Turning sharing off clears the key, so the
 * old link stops working for good.
 */
export default function ShareTripPanel({
  trip,
  source,
  onSharingChange,
  onClose,
}: {
  trip: Trip;
  source: ShareSource;
  onSharingChange: (sharing: TripSharing) => void;
  onClose: () => void;
}) {
  const { t, language } = useTranslation();
  const shareLanguage: ShareLanguage = language === "ar" ? "ar" : "en";
  const [sharing, setSharing] = useState<TripSharing | null>(
    trip.share_token
      ? {
          share_token: trip.share_token,
          is_public: !!trip.is_public,
          share_show_dates: !!trip.share_show_dates,
          share_planner_name: trip.share_planner_name ?? null,
          share_language: trip.share_language ?? null,
        }
      : null,
  );
  const [plannerName, setPlannerName] = useState(trip.share_planner_name ?? "");
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<"copied" | "manual" | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    track("Share Panel Opened", { trip_id: trip.id, source, already_shared: !!trip.is_public });
    if (trip.share_token) return;
    db("updateSharing", { tripId: trip.id })
      .then((res: { sharing: TripSharing }) => apply(res.sharing))
      .catch(() => setError(t("share.prepareFailed")));
    // Once per opening.
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  function apply(next: TripSharing) {
    setSharing(next);
    onSharingChange(next);
  }

  async function update(patch: Record<string, unknown>) {
    setError(null);
    const res = (await db("updateSharing", { tripId: trip.id, ...patch })) as { sharing: TripSharing };
    apply(res.sharing);
    return res.sharing;
  }

  const url = sharing?.share_token ? shareUrl(window.location.origin, sharing.share_token) : null;
  const title = sharePreviewText({
    city: trip.city,
    duration: trip.duration,
    days: trip.days,
    plannerName: sharing?.share_planner_name,
    language: shareLanguage,
  }).title;
  const message = url ? shareMessage(title, url) : "";
  const canUseShareSheet = typeof navigator !== "undefined" && typeof navigator.share === "function";

  /** Sharing switches on when the link is sent or copied. Not awaited: the link must open now. */
  function markSent(channel: "whatsapp" | "share_sheet" | "copy") {
    track("Trip Share Sent", { trip_id: trip.id, channel, source, language: shareLanguage });
    if (!sharing?.is_public) track("Trip Shared", { trip_id: trip.id, channel, source });
    if (!sharing?.is_public || sharing.share_language !== shareLanguage) {
      update({ isPublic: true, language: shareLanguage }).catch(() => setError(t("share.updateFailed")));
    }
  }

  async function shareSheet() {
    if (!url) return;
    markSent("share_sheet");
    try {
      await navigator.share({ title, text: title, url });
    } catch {
      // Closed without sharing; nothing to do.
    }
  }

  async function copyLink() {
    if (!url) return;
    markSent("copy");
    try {
      await navigator.clipboard.writeText(url);
      setCopied("copied");
    } catch {
      // Clipboard access can be refused (permissions, some browsers); the link is shown below to copy by hand.
      setCopied("manual");
    }
    setTimeout(() => setCopied(null), 4000);
  }

  async function stopSharing() {
    if (busy) return;
    setBusy(true);
    try {
      await update({ isPublic: false });
      track("Trip Unshared", { trip_id: trip.id });
      onClose();
    } catch {
      setError(t("share.updateFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-text-primary/40 sm:p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="share-title"
        className="w-full sm:w-[440px] max-h-[calc(100dvh-32px)] overflow-y-auto rounded-t-[24px] sm:rounded-[20px] bg-white shadow-[0px_8px_32px_0px_rgba(48,48,48,0.12)] p-[24px] pb-[max(24px,env(safe-area-inset-bottom))] flex flex-col gap-[18px]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-[12px]">
          <div>
            <p id="share-title" className="font-heading font-semibold text-[20px] text-text-primary">
              {t("share.title")}
            </p>
            <p className="text-[13px] text-text-secondary mt-[4px] leading-[1.5]">{t("share.subtitle")}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("share.close")}
            className="size-[32px] shrink-0 rounded-full flex items-center justify-center text-text-secondary hover:bg-surface-lavender text-[20px] leading-none"
          >
            ×
          </button>
        </div>

        <div className="flex flex-col gap-[10px]">
          <a
            href={url ? whatsappShareUrl(message) : undefined}
            target="_blank"
            rel="noopener noreferrer"
            aria-disabled={!url}
            onClick={(e) => (url ? markSent("whatsapp") : e.preventDefault())}
            className={`h-[50px] rounded-[16px] bg-[#25D366] text-white font-bold text-[15px] flex items-center justify-center gap-[10px] transition-opacity hover:opacity-90 ${
              url ? "" : "opacity-50 pointer-events-none"
            }`}
          >
            <WhatsAppIcon />
            {t("share.whatsapp")}
          </a>
          <div className="flex gap-[10px]">
            {canUseShareSheet && (
              <button
                type="button"
                disabled={!url}
                onClick={shareSheet}
                className="flex-1 h-[44px] rounded-[14px] border-[1.5px] border-secondary-purple text-secondary-purple font-bold text-[13px] disabled:opacity-50"
              >
                {t("share.moreWays")}
              </button>
            )}
            <button
              type="button"
              disabled={!url}
              onClick={copyLink}
              className="flex-1 h-[44px] rounded-[14px] border-[1.5px] border-text-primary/30 text-text-primary font-bold text-[13px] disabled:opacity-50"
            >
              {copied === "copied" ? t("share.copied") : t("share.copyLink")}
            </button>
          </div>
          {copied === "manual" && url && <p className="text-[12px] text-secondary-purple break-all select-all">{url}</p>}
        </div>

        <div className="border-t border-text-primary/10 pt-[16px] flex flex-col gap-[14px]">
          <label className="flex items-start justify-between gap-[16px] cursor-pointer">
            <span>
              <span className="block text-[14px] font-medium text-text-primary">{t("share.showDates")}</span>
              <span className="block text-[12px] text-text-secondary mt-[2px]">{t("share.showDatesHint")}</span>
            </span>
            <input
              type="checkbox"
              className="mt-[4px] size-[18px] accent-secondary-purple shrink-0"
              checked={!!sharing?.share_show_dates}
              disabled={!sharing}
              onChange={(e) => {
                const showDates = e.target.checked;
                track("Share Dates Toggled", { trip_id: trip.id, show_dates: showDates });
                update({ showDates }).catch(() => setError(t("share.updateFailed")));
              }}
            />
          </label>

          <label className="flex flex-col gap-[6px]">
            <span className="text-[14px] font-medium text-text-primary">{t("share.plannedBy")}</span>
            <input
              type="text"
              value={plannerName}
              maxLength={40}
              disabled={!sharing}
              placeholder={t("share.plannedByPlaceholder")}
              onChange={(e) => setPlannerName(e.target.value)}
              onBlur={() => {
                const next = plannerName.trim();
                if (next === (sharing?.share_planner_name ?? "")) return;
                track("Share Planner Name Set", { trip_id: trip.id, has_name: next.length > 0 });
                update({ plannerName: next }).catch(() => setError(t("share.updateFailed")));
              }}
              className="h-[42px] rounded-[12px] border border-text-primary/20 px-[12px] text-[14px] text-text-primary focus:outline-none focus:border-secondary-purple"
            />
          </label>
        </div>

        {error && <p className="text-[13px] text-primary-orange">{error}</p>}

        {sharing?.is_public && (
          <p className="text-[12px] text-text-secondary">
            {t("share.liveNotice")}{" "}
            <button type="button" onClick={stopSharing} disabled={busy} className="underline hover:text-text-primary disabled:opacity-50">
              {t("share.stop")}
            </button>
          </p>
        )}
      </div>
    </div>
  );
}

function WhatsAppIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-[22px] fill-current" aria-hidden="true">
      <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38a9.9 9.9 0 0 0 4.74 1.21h.01c5.46 0 9.9-4.45 9.9-9.91 0-2.65-1.03-5.14-2.9-7.01A9.82 9.82 0 0 0 12.04 2Zm0 18.15h-.01a8.2 8.2 0 0 1-4.19-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.23 8.23 0 0 1-1.26-4.38c0-4.54 3.7-8.24 8.25-8.24 2.2 0 4.27.86 5.83 2.42a8.18 8.18 0 0 1 2.41 5.83c0 4.54-3.7 8.23-8.24 8.23Zm4.52-6.16c-.25-.12-1.47-.72-1.69-.81-.23-.08-.39-.12-.56.12-.16.25-.64.81-.79.98-.14.16-.29.18-.54.06-.25-.12-1.05-.39-1.99-1.23-.74-.66-1.23-1.47-1.38-1.72-.14-.25-.02-.38.11-.5.11-.11.25-.29.37-.43.12-.14.16-.25.25-.41.08-.17.04-.31-.02-.43-.06-.12-.56-1.34-.76-1.84-.2-.48-.41-.42-.56-.43h-.48c-.17 0-.43.06-.66.31-.23.25-.87.85-.87 2.07 0 1.22.89 2.4 1.01 2.56.12.17 1.75 2.67 4.23 3.74.59.26 1.05.41 1.41.52.59.19 1.13.16 1.56.1.48-.07 1.47-.6 1.67-1.18.21-.58.21-1.07.15-1.18-.06-.1-.23-.16-.48-.29Z" />
    </svg>
  );
}
