import { useEffect, useRef, useState, type ReactNode } from "react";
import sendArrow from "../assets/plan/send-arrow.svg";
import BrandMark from "./BrandMark";
import ChatText from "./ChatText";
import ChatPlaceCards from "./ChatPlaceCards";
import { APIProvider } from "@vis.gl/react-google-maps";
import { splitPlaces } from "../lib/chatPlaces";
import { TripChatError, tripChat, type TripChatMessage } from "../lib/api";
import { track } from "../lib/analytics";
import { useTranslation } from "../lib/LanguageContext";

/*
 * The trip chat (M2): talk to Battuta about a built trip. A bottom sheet on phones and tablets; on
 * wide screens it takes the map's column. The conversation is saved on the server, so it is still
 * there when the traveller comes back.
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

export default function TripChat({ tripId, onClose }: { tripId: string; onClose: () => void }) {
  const { t, language } = useTranslation();
  const [messages, setMessages] = useState<TripChatMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    tripChat("history", tripId)
      .then((res) => !cancelled && setMessages(res.messages))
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
    track("Trip Chat Message Sent", { trip_id: tripId, length: text.length, from_suggestion: raw !== input });
    try {
      const res = await tripChat("send", tripId, { text, language: language === "ar" ? "ar" : "en" });
      setMessages((prev) => [...prev, ...res.messages]);
    } catch (err) {
      setInput(text);
      const code = err instanceof TripChatError ? err.code : null;
      setError(t(code === "rate_limited" ? "tripChat.errorLimit" : code === "ai_busy" ? "tripChat.errorBusy" : "tripChat.errorGeneric"));
    } finally {
      setSending(null);
      inputRef.current?.focus();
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
          <p className="text-[12px] text-text-secondary truncate">{t("tripChat.subtitle")}</p>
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
            <AssistantMessage key={m.id} content={m.content} time={time(m.created_at)} />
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

/** One reply from Battuta: its text, then a Google card for each place it named. */
function AssistantMessage({ content, time }: { content: string; time: string }) {
  const { language } = useTranslation();
  const { text, places } = splitPlaces(content);
  const mapsKey = import.meta.env.VITE_GOOGLE_MAPS_KEY;
  return (
    <BotRow>
      <div className="flex flex-col gap-[8px] max-w-[85%] min-w-0">
        <div className="rounded-[20px] rounded-es-[6px] px-[18px] py-[12px] text-[14px] leading-[1.55] bg-surface-lavender text-text-primary" dir="auto">
          <ChatText text={text} />
        </div>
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
