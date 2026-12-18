import { useState } from "react";
import { sendFeedback, type PlaceProblem } from "../lib/betaApi";
import { useTranslation } from "../lib/LanguageContext";
import { track } from "../lib/analytics";

/* "Something wrong with this place?" (M6): a closed, misplaced or duplicate place, sent to the feedback table. */

const PROBLEMS: PlaceProblem[] = ["closed", "wrong_location", "duplicate", "wrong_info", "other"];

export default function ReportPlaceProblem({ cityId, siteName }: { cityId: string; siteName: string }) {
  const { t, language } = useTranslation();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<PlaceProblem | null>(null);
  const [note, setNote] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "failed">("idle");

  if (state === "sent") return <p role="status" className="mt-[20px] text-[13px] text-text-secondary text-center">{t("placeReport.sent")}</p>;

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="mt-[20px] mx-auto block text-[13px] text-text-secondary underline">
        {t("placeReport.link")}
      </button>
    );
  }

  async function send() {
    if (!reason || state === "sending") return;
    setState("sending");
    try {
      await sendFeedback({ context: "place_problem", cityId, siteName, reason, comment: note.trim() || undefined, language });
      track("Place Problem Reported", { name: siteName, city_id: cityId, reason });
      setState("sent");
    } catch {
      setState("failed");
    }
  }

  return (
    <div className="mt-[20px] rounded-[16px] border border-text-primary/15 p-[14px]">
      <p className="text-[14px] font-semibold text-text-primary">{t("placeReport.title")}</p>
      <div role="radiogroup" aria-label={t("placeReport.title")} className="mt-[10px] flex flex-wrap gap-[8px]">
        {PROBLEMS.map((p) => (
          <button
            key={p}
            type="button"
            role="radio"
            aria-checked={reason === p}
            onClick={() => setReason(p)}
            className={`h-[34px] px-[12px] rounded-full text-[13px] border ${reason === p ? "border-secondary-purple bg-surface-lavender text-secondary-purple" : "border-text-primary/15 text-text-primary"}`}
          >
            {t(`placeReport.${p}`)}
          </button>
        ))}
      </div>
      <textarea
        value={note}
        onChange={(e) => setNote(e.target.value.slice(0, 1000))}
        rows={2}
        dir="auto"
        placeholder={t("placeReport.notePlaceholder")}
        className="mt-[10px] w-full rounded-[12px] border border-text-primary/20 px-[12px] py-[8px] text-[14px] focus:outline-none focus:border-secondary-purple"
      />
      <div className="mt-[8px] flex items-center gap-[12px]">
        <button
          type="button"
          onClick={send}
          disabled={!reason || state === "sending"}
          className="h-[38px] px-[16px] rounded-[12px] bg-secondary-purple text-white font-bold text-[13px] disabled:opacity-50"
        >
          {state === "sending" ? t("placeReport.sending") : t("placeReport.send")}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="text-[13px] text-text-secondary">
          {t("placeReport.cancel")}
        </button>
        {state === "failed" && <span className="text-[12px] text-primary-orange">{t("placeReport.failed")}</span>}
      </div>
    </div>
  );
}
