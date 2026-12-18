import { useEffect, useRef, useState, type ReactNode } from "react";
import { reportError } from "../lib/errorReporting";
import { canApplyEdit, type EditAllowance } from "../lib/editAllowance";
import sendArrow from "../assets/plan/send-arrow.svg";
import BrandMark from "./BrandMark";
import ChatText from "./ChatText";
import ChatPlaceCards from "./ChatPlaceCards";
import { APIProvider } from "@vis.gl/react-google-maps";
import { splitPlaces } from "../lib/chatPlaces";
import { TripChatError, tripChat, type TripChatEdit, type TripChatMessage } from "../lib/api";
import type { DayWarning, EditPreviewItem } from "../lib/tripEdits";
import type { TripDay } from "../lib/types";
import { formatDuration } from "../lib/categories";
import { track } from "../lib/analytics";
import { useTranslation } from "../lib/LanguageContext";
import type en from "../lib/i18n/en";

/*
 * The trip chat (M2): talk to Battuta about a built trip. A bottom sheet on phones and tablets; on
 * wide screens it takes the map's column. The conversation is saved on the server, so it is still
 * there when the traveller comes back.
 *
 * A change Battuta proposes shows as a preview under its reply; the trip changes only when the
 * traveller taps Apply (checked again on the server), and each applied change can be undone, newest
 * first. After an apply or undo the trip page gets the new plan through onDaysChange.
 */

const SUGGESTION_KEYS = ["tripChat.suggestion1", "tripChat.suggestion2", "tripChat.suggestion3"] as const;

function BotRow({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-start gap-[10px]">
      <div className="size-[30px] rounded-full bg-secondary-purple flex items-center justify-center shrink-0">
        <BrandMark className="text-white" size={17} variant="mono" />
      </div>
      {children}
    </div>
  );
}

export default function TripChat({
  tripId,
  onClose,
  onDaysChange,
  onShare,
}: {
  tripId: string;
  onClose: () => void;
  onDaysChange: (days: TripDay[]) => void;
  /** Opens "Share with your family"; offered after an applied change. */
  onShare?: () => void;
}) {
  const { t, language } = useTranslation();
  const [messages, setMessages] = useState<TripChatMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  // Message ids of applied edits that can still be undone, newest first.
  const [versions, setVersions] = useState<(number | null)[]>([]);
  const [busyId, setBusyId] = useState<number | null>(null);
  // After a change is applied: offer to share the new plan, until the next message or a dismiss.
  const [offerShare, setOfferShare] = useState(false);
  // The trip's free changes (M4); null until known, or when the server couldn't work it out.
  const [allowance, setAllowance] = useState<EditAllowance | null>(null);
  const [showLimit, setShowLimit] = useState(false);
  const locked = allowance ? !canApplyEdit(allowance) : false;
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    tripChat("history", tripId)
      .then((res) => {
        if (cancelled) return;
        setMessages(res.messages ?? []);
        setVersions(res.versions ?? []);
        if (res.allowance !== undefined) setAllowance(res.allowance);
      })
      .catch(() => !cancelled && setError(t("tripChat.loadFailed")))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [tripId]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, sending]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function send(raw: string) {
    const text = raw.trim();
    if (!text || sending) return;
    setSending(text);
    setInput("");
    setError(null);
    setOfferShare(false);
    track("Trip Chat Message Sent", { trip_id: tripId, length: text.length, from_suggestion: raw !== input });
    try {
      const res = await tripChat("send", tripId, { text, language: language === "ar" ? "ar" : "en" });
      const added = res.messages ?? [];
      // A new suggestion replaces any older one still waiting for an answer (as on the server).
      setMessages((prev) => [
        ...(added.some((m) => m.edit_status === "pending")
          ? prev.map((m) => (m.edit_status === "pending" ? { ...m, edit_status: "cancelled" as const } : m))
          : prev),
        ...added,
      ]);
      if (res.versions) setVersions(res.versions);
      if (res.allowance !== undefined) setAllowance(res.allowance);
      if (added.some((m) => m.edit_status === "pending")) track("Trip Chat Edit Proposed", { trip_id: tripId });
    } catch (err) {
      setInput(text);
      const code = err instanceof TripChatError ? err.code : null;
      track("Trip Chat Failed", { trip_id: tripId, code: code ?? "error" });
      // A rate limit or a busy AI is expected; anything else is a fault to look at.
      if (code !== "rate_limited" && code !== "ai_busy") reportError(err, { where: "tripChat", trip_id: tripId });
      setError(t(code === "rate_limited" ? "tripChat.errorLimit" : code === "ai_busy" ? "tripChat.errorBusy" : "tripChat.errorGeneric"));
    } finally {
      setSending(null);
      inputRef.current?.focus();
    }
  }

  async function act(action: "apply" | "cancel" | "undo", messageId: number) {
    if (busyId !== null) return;
    setBusyId(messageId);
    setError(null);
    track(`Trip Chat Edit ${action === "apply" ? "Applied" : action === "cancel" ? "Cancelled" : "Undone"}`, { trip_id: tripId });
    try {
      const res = await tripChat(action, tripId, action === "undo" ? {} : { messageId });
      const updated = res.message;
      if (updated) setMessages((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      if (res.versions) setVersions(res.versions);
      if (res.allowance !== undefined) setAllowance(res.allowance);
      if (res.days) onDaysChange(res.days);
      setOfferShare(action === "apply" && Boolean(onShare));
    } catch (err) {
      const code = err instanceof TripChatError ? err.code : null;
      if (code === "edit_limit") {
        setAllowance((prev) => (prev ? { ...prev, editsLeft: 0, hasPass: false } : prev));
        setShowLimit(true);
        track("Edit Limit Reached", { trip_id: tripId });
      } else if (code === "plan_changed") {
        setError(t(action === "undo" ? "tripChat.undoBlocked" : "tripChat.planChanged"));
        if (action === "apply") setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, edit_status: "cancelled" } : m)));
      } else {
        setError(t("tripChat.actionFailed"));
      }
    } finally {
      setBusyId(null);
    }
  }

  const time = (iso: string) =>
    new Date(iso).toLocaleTimeString(language === "ar" ? "ar" : "en", { hour: "numeric", minute: "2-digit" });

  return (
    <div
      role="dialog"
      aria-label={t("tripChat.open")}
      className="fixed z-40 inset-x-0 bottom-0 h-[85dvh] rounded-t-[24px] lg:rounded-none lg:inset-x-auto lg:end-0 lg:top-0 lg:h-[100dvh] lg:w-[40%] bg-white border-t lg:border-t-0 lg:border-s border-text-primary/15 shadow-[0px_-12px_40px_0px_rgba(48,48,48,0.12)] lg:shadow-none flex flex-col"
    >
      <div className="flex items-center gap-[12px] px-[20px] h-[64px] shrink-0 border-b border-text-primary/10">
        <div className="size-[36px] rounded-full bg-secondary-purple flex items-center justify-center shrink-0">
          <BrandMark className="text-white" size={20} variant="mono" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="font-heading font-semibold text-[15px] text-text-primary leading-tight">{language === "ar" ? "بطوطة" : "Battuta"}</p>
          <p className="text-[12px] text-text-secondary truncate">
            {allowance
              ? allowance.hasPass
                ? t("allowance.pass")
                : t("allowance.left", { left: allowance.editsLeft ?? 0, total: allowance.freeEdits })
              : t("tripChat.subtitle")}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t("tripChat.close")}
          className="size-[36px] rounded-full flex items-center justify-center text-text-secondary hover:bg-surface-lavender text-[20px] leading-none"
        >
          ×
        </button>
      </div>

      <div ref={scrollRef} className="flex flex-col gap-[14px] flex-1 min-h-0 overflow-y-auto px-[20px] py-[20px]">
        {loading && <p className="text-[13px] text-text-secondary">…</p>}

        {!loading && messages.length === 0 && !sending && (
          <>
            <BotRow>
              <div className="rounded-[20px] rounded-es-[6px] px-[18px] py-[12px] text-[14px] leading-[1.55] bg-surface-lavender text-text-primary max-w-[85%]">
                {t("tripChat.empty")}
              </div>
            </BotRow>
            <div className="flex gap-[8px] flex-wrap ps-[40px]">
              {SUGGESTION_KEYS.map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => send(t(key))}
                  className="bg-white border border-secondary-purple rounded-[18px] px-[14px] py-[8px] text-[13px] font-medium text-text-primary text-start"
                >
                  {t(key)}
                </button>
              ))}
            </div>
          </>
        )}

        {messages.map((m) =>
          m.role === "assistant" ? (
            <AssistantMessage
              key={m.id}
              message={m}
              time={time(m.created_at)}
              undoable={versions[0] === m.id}
              stillApplied={versions.includes(m.id)}
              busy={busyId === m.id}
              locked={locked}
              onLocked={() => {
                setShowLimit(true);
                track("Unlock Prompt Shown", { trip_id: tripId, from: "edit_card" });
              }}
              onAct={(action) => act(action, m.id)}
            />
          ) : (
            <div key={m.id} className="self-end flex flex-col items-end gap-[4px] max-w-[85%]">
              <div className="rounded-[20px] rounded-ee-[6px] px-[18px] py-[12px] text-[14px] leading-[1.55] bg-secondary-purple text-white whitespace-pre-line" dir="auto">
                {m.content}
              </div>
              <span className="text-[11px] text-text-secondary pe-[4px]">{time(m.created_at)}</span>
            </div>
          ),
        )}

        {sending && (
          <>
            <div className="self-end max-w-[85%] rounded-[20px] rounded-ee-[6px] px-[18px] py-[12px] text-[14px] leading-[1.55] bg-secondary-purple text-white whitespace-pre-line" dir="auto">
              {sending}
            </div>
            <BotRow>
              <div className="rounded-[20px] rounded-es-[6px] px-[18px] py-[15px] bg-surface-lavender flex items-center gap-[5px]">
                <span className="size-[6px] rounded-full bg-secondary-purple/50 animate-bounce [animation-delay:-0.3s]" />
                <span className="size-[6px] rounded-full bg-secondary-purple/50 animate-bounce [animation-delay:-0.15s]" />
                <span className="size-[6px] rounded-full bg-secondary-purple/50 animate-bounce" />
              </div>
            </BotRow>
          </>
        )}

        {error && <p className="text-[13px] text-primary-orange">{error}</p>}
      </div>

      {showLimit && allowance && !allowance.hasPass && (
        <div className="shrink-0 border-t border-text-primary/10 px-[16px] py-[12px] flex items-start gap-[10px] bg-[#FFF6E5]">
          <div className="flex-1 min-w-0">
            <p className="text-[13px] font-semibold text-text-primary">{t("allowance.limitTitle", { total: allowance.freeEdits })}</p>
            <p className="text-[12px] text-text-secondary mt-[2px] leading-[1.45]">{t("allowance.limitBody")}</p>
          </div>
          <button type="button" onClick={() => setShowLimit(false)} aria-label={t("share.close")} className="text-text-secondary text-[18px] leading-none px-[4px]">
            ×
          </button>
        </div>
      )}

      {offerShare && onShare && (
        <div className="shrink-0 border-t border-text-primary/10 px-[16px] py-[10px] flex items-center gap-[10px] bg-surface-lavender/60">
          <p className="flex-1 min-w-0 text-[13px] text-text-primary">{t("share.afterEdit")}</p>
          <button
            type="button"
            onClick={() => {
              setOfferShare(false);
              onShare();
            }}
            className="h-[34px] px-[14px] rounded-[12px] bg-secondary-purple text-white font-bold text-[12px] whitespace-nowrap"
          >
            {t("share.cta")}
          </button>
          <button type="button" onClick={() => setOfferShare(false)} aria-label={t("share.close")} className="text-text-secondary text-[18px] leading-none px-[4px]">
            ×
          </button>
        </div>
      )}

      <form
        className="shrink-0 border-t border-text-primary/10 p-[12px] pb-[max(12px,env(safe-area-inset-bottom))] flex items-end gap-[8px]"
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
      >
        <textarea
          ref={inputRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send(input);
            }
          }}
          rows={1}
          dir="auto"
          maxLength={2000}
          placeholder={t("tripChat.placeholder")}
          className="flex-1 min-h-[46px] max-h-[140px] resize-none rounded-[20px] border-[1.5px] border-secondary-purple px-[16px] py-[11px] text-[15px] text-text-primary placeholder:text-text-secondary outline-none"
        />
        <button
          type="submit"
          disabled={!input.trim() || !!sending}
          aria-label={t("tripChat.send")}
          className="size-[46px] shrink-0 rounded-full bg-primary-orange flex items-center justify-center disabled:opacity-40"
        >
          <img src={sendArrow} alt="" className="size-[11px] rtl:-scale-x-100" />
        </button>
      </form>
    </div>
  );
}

/** One reply from Battuta: its text, a proposed change if it made one, then a Google card for each place it named. */
function AssistantMessage({
  message,
  time,
  undoable,
  stillApplied,
  busy,
  locked,
  onLocked,
  onAct,
}: {
  message: TripChatMessage;
  time: string;
  undoable: boolean;
  stillApplied: boolean;
  busy: boolean;
  locked: boolean;
  onLocked: () => void;
  onAct: (action: "apply" | "cancel" | "undo") => void;
}) {
  const { language } = useTranslation();
  const { text, places } = splitPlaces(message.content);
  const mapsKey = import.meta.env.VITE_GOOGLE_MAPS_KEY;
  return (
    <BotRow>
      <div className="flex flex-col gap-[8px] max-w-[85%] min-w-0">
        <div className="rounded-[20px] rounded-es-[6px] px-[18px] py-[12px] text-[14px] leading-[1.55] bg-surface-lavender text-text-primary" dir="auto">
          <ChatText text={text} />
        </div>
        {message.edit && message.edit_status && (
          <EditCard
            edit={message.edit}
            status={message.edit_status}
            undoable={undoable}
            stillApplied={stillApplied}
            busy={busy}
            locked={locked}
            onLocked={onLocked}
            onAct={onAct}
          />
        )}
        {places.length > 0 && mapsKey && (
          <APIProvider apiKey={mapsKey} language={language}>
            <ChatPlaceCards places={places} />
          </APIProvider>
        )}
        <span className="text-[11px] text-text-secondary ps-[4px]">{time}</span>
      </div>
    </BotRow>
  );
}

/** One line of a proposed change, worded in the app's language. */
function previewLine(item: EditPreviewItem, language: string, t: (key: keyof typeof en, vars?: Record<string, string | number>) => string): string {
  const pick = (en: string | undefined, ar: string | null | undefined) => (language === "ar" && ar ? ar : en || "");
  const vars = {
    day: item.day,
    toDay: item.toDay ?? "",
    time: item.time ?? "",
    name: pick(item.name, item.nameAr),
    newName: pick(item.newName, item.newNameAr),
    duration: item.durationMinutes ? formatDuration(item.durationMinutes) : "",
  };
  if (item.action === "retime" && item.durationMinutes) return t("tripChat.editRetimeFor", vars);
  const key = ({
    remove: "tripChat.editRemove",
    move: "tripChat.editMove",
    retime: "tripChat.editRetime",
    add: "tripChat.editAdd",
    replace: "tripChat.editReplace",
  } as const)[item.action];
  return t(key, vars);
}

/** One way the changed plan no longer works, worded in the app's language. */
function warningLine(w: DayWarning, t: (key: keyof typeof en, vars?: Record<string, string | number>) => string): string {
  if (w.kind === "overlap") return t("tripChat.warnOverlap", { day: w.day, name: w.name, nextName: w.nextName, endTime: w.endTime });
  if (w.kind === "travel") {
    return t("tripChat.warnTravel", { day: w.day, name: w.name, nextName: w.nextName, travelMinutes: w.travelMinutes, gapMinutes: w.gapMinutes });
  }
  return t("tripChat.warnLate", { day: w.day, endTime: w.endTime });
}

/**
 * The preview of a change Battuta proposed: exactly what will change, then Apply and Cancel while it
 * waits for an answer, or what happened to it. Only the newest applied change can be undone.
 */
function EditCard({
  edit,
  status,
  undoable,
  stillApplied,
  busy,
  locked,
  onLocked,
  onAct,
}: {
  edit: TripChatEdit;
  status: "pending" | "applied" | "cancelled";
  undoable: boolean;
  stillApplied: boolean;
  busy: boolean;
  /** No free changes left and no pass: Apply leads to the trip pass instead. */
  locked: boolean;
  onLocked: () => void;
  onAct: (action: "apply" | "cancel" | "undo") => void;
}) {
  const { t, language } = useTranslation();
  const outcome =
    status === "cancelled" ? t("tripChat.cancelled") : status === "applied" ? (stillApplied ? t("tripChat.applied") : t("tripChat.undone")) : null;
  return (
    <div className="bg-white border border-secondary-purple/40 rounded-[16px] px-[16px] py-[14px] flex flex-col gap-[10px]" dir="auto">
      <p className="font-heading font-semibold text-[13px] text-secondary-purple">{t("tripChat.editTitle")}</p>
      <ul className="flex flex-col gap-[6px] list-disc ps-[18px] text-[13px] leading-[1.5] text-text-primary marker:text-secondary-purple">
        {edit.preview.map((item, i) => (
          <li key={i}>{previewLine(item, language, t)}</li>
        ))}
      </ul>
      {edit.warnings && edit.warnings.length > 0 && (
        <div className="bg-[#FFF6E5] rounded-[12px] px-[12px] py-[10px] flex flex-col gap-[4px]">
          <p className="text-[12px] font-semibold text-[#8A5A00]">{t("tripChat.headsUp")}</p>
          <ul className="flex flex-col gap-[4px] list-disc ps-[16px] text-[12px] leading-[1.45] text-[#6B4600]">
            {edit.warnings.map((w, i) => (
              <li key={i}>{warningLine(w, t)}</li>
            ))}
          </ul>
        </div>
      )}
      {status === "pending" ? (
        <div className="flex gap-[8px]">
          <button
            type="button"
            disabled={busy}
            onClick={() => (locked ? onLocked() : onAct("apply"))}
            className="bg-secondary-purple text-white rounded-[18px] px-[18px] py-[8px] text-[13px] font-semibold disabled:opacity-50"
          >
            {locked ? t("allowance.unlockToApply") : t("tripChat.apply")}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onAct("cancel")}
            className="border border-text-primary/25 text-text-primary rounded-[18px] px-[18px] py-[8px] text-[13px] font-medium disabled:opacity-50"
          >
            {t("tripChat.cancel")}
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-[10px]">
          <span className="text-[12px] text-text-secondary">{outcome}</span>
          {status === "applied" && undoable && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onAct("undo")}
              className="text-[13px] font-semibold text-secondary-purple underline disabled:opacity-50"
            >
              {t("tripChat.undo")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
