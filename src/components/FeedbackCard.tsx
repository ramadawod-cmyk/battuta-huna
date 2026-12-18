import { useState } from "react";
import { X } from "lucide-react";
import { sendFeedback } from "../lib/betaApi";
import { useTranslation } from "../lib/LanguageContext";
import { track } from "../lib/analytics";

/*
 * "How was planning?" (M7), shown once per trip after it's built: a 1-5 rating and an optional
 * note, saved in the feedback table. VITE_SUPPORT_WHATSAPP (digits only) and VITE_SUPPORT_EMAIL, when
 * set, add a way to reach the team directly.
 */

const doneKey = (tripId: string) => `bh_feedback_${tripId}`;

export function feedbackGiven(tripId: string): boolean {
  try {
    return localStorage.getItem(doneKey(tripId)) !== null;
  } catch {
    return true;
  }
}

function markGiven(tripId: string) {
  try {
    localStorage.setItem(doneKey(tripId), new Date().toISOString());
  } catch {
    // Not remembered: the card may show again on this trip.
  }
}

const FACES = ["😞", "🙁", "😐", "🙂", "😍"];

export default function FeedbackCard({ tripId, onClose }: { tripId: string; onClose: () => void }) {
  const { t, language } = useTranslation();
  const [rating, setRating] = useState<number | null>(null);
  const [comment, setComment] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "failed">("idle");
  const whatsapp = (import.meta.env.VITE_SUPPORT_WHATSAPP as string | undefined)?.replace(/\D/g, "");
  const email = import.meta.env.VITE_SUPPORT_EMAIL as string | undefined;

  function close(reason: "dismissed" | "sent") {
    markGiven(tripId);
    if (reason === "dismissed") track("Feedback Dismissed", { trip_id: tripId });
    onClose();
  }

  async function send() {
    if (rating === null || state === "sending") return;
    setState("sending");
    try {
      await sendFeedback({ context: "trip_built", tripId, rating, comment: comment.trim() || undefined, language });
      track("Feedback Sent", { trip_id: tripId, rating, has_comment: comment.trim().length > 0 });
      markGiven(tripId);
      setState("sent");
    } catch {
      setState("failed");
    }
  }

  return (
    <div className="mt-[16px] rounded-[20px] border border-secondary-purple/20 px-[18px] py-[16px]">
      <div className="flex items-start gap-[10px]">
        <p className="flex-1 font-heading font-semibold text-[15px] text-text-primary">
          {state === "sent" ? t("feedback.thanks") : t("feedback.title")}
        </p>
        <button type="button" onClick={() => close(state === "sent" ? "sent" : "dismissed")} aria-label={t("feedback.close")} className="text-text-secondary">
          <X className="size-[18px]" />
        </button>
      </div>
      {state !== "sent" && (
        <>
          <div role="radiogroup" aria-label={t("feedback.title")} className="mt-[10px] flex gap-[8px]">
            {FACES.map((face, i) => (
              <button
                key={face}
                type="button"
                role="radio"
                aria-checked={rating === i + 1}
                aria-label={t("feedback.ratingLabel", { rating: i + 1 })}
                onClick={() => setRating(i + 1)}
                className={`size-[44px] rounded-[14px] text-[22px] border ${rating === i + 1 ? "border-secondary-purple bg-surface-lavender" : "border-text-primary/15"}`}
              >
                {face}
              </button>
            ))}
          </div>
          {rating !== null && (
            <>
              <textarea
                value={comment}
                onChange={(e) => setComment(e.target.value.slice(0, 1000))}
                rows={2}
                dir="auto"
                placeholder={t("feedback.commentPlaceholder")}
                className="mt-[10px] w-full rounded-[14px] border border-text-primary/20 px-[12px] py-[10px] text-[14px] focus:outline-none focus:border-secondary-purple"
              />
              <div className="mt-[8px] flex items-center gap-[12px]">
                <button
                  type="button"
                  onClick={send}
                  disabled={state === "sending"}
                  className="h-[40px] px-[18px] rounded-[14px] bg-secondary-purple text-white font-bold text-[13px] disabled:opacity-60"
                >
                  {state === "sending" ? t("feedback.sending") : t("feedback.send")}
                </button>
                {state === "failed" && <span className="text-[12px] text-primary-orange">{t("feedback.failed")}</span>}
              </div>
            </>
          )}
        </>
      )}
      {(whatsapp || email) && (
        <p className="mt-[10px] text-[12px] text-text-secondary">
          {t("feedback.contact")}{" "}
          {whatsapp && (
            <a href={`https://wa.me/${whatsapp}`} target="_blank" rel="noreferrer" className="text-secondary-purple underline">
              WhatsApp
            </a>
          )}
          {whatsapp && email && " · "}
          {email && (
            <a href={`mailto:${email}`} className="text-secondary-purple underline">
              {email}
            </a>
          )}
        </p>
      )}
    </div>
  );
}
