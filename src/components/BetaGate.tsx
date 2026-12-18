import { useEffect, useState, type ReactNode } from "react";
import BrandMark from "./BrandMark";
import { checkInvite } from "../lib/betaApi";
import { track } from "../lib/analytics";

/*
 * On the production domain, the coming-soon page stands in front of the app (lib/comingSoon.ts).
 * A beta invite link (battutahuna.com/?invite=CODE) lets the device past it and is remembered on
 * the device; the invite is checked again on each visit, so revoking it closes the door. Offline,
 * a remembered invite is trusted, so a saved trip still opens abroad.
 */

const INVITE_KEY = "bh_beta_invite";

export function pendingInvite(): string | null {
  const fromLink = new URLSearchParams(window.location.search).get("invite");
  if (fromLink) return fromLink;
  try {
    return localStorage.getItem(INVITE_KEY);
  } catch {
    return null;
  }
}

function dropInviteFromUrl() {
  const url = new URL(window.location.href);
  if (!url.searchParams.has("invite")) return;
  url.searchParams.delete("invite");
  window.history.replaceState(null, "", url.pathname + url.search + url.hash);
}

export default function BetaGate({ code, app, comingSoon }: { code: string; app: ReactNode; comingSoon: (inviteProblem: string | null) => ReactNode }) {
  const [state, setState] = useState<"checking" | "in" | string>("checking");

  useEffect(() => {
    let cancelled = false;
    const fromLink = new URLSearchParams(window.location.search).get("invite") === code;
    checkInvite(code).then((result) => {
      if (cancelled) return;
      const remembered = !fromLink;
      if (result === "valid" || (result === "offline" && remembered)) {
        try {
          localStorage.setItem(INVITE_KEY, code);
        } catch {
          // Not remembered: the link works again next time.
        }
        dropInviteFromUrl();
        if (fromLink) track("Beta Invite Used", { code });
        setState("in");
        return;
      }
      try {
        localStorage.removeItem(INVITE_KEY);
      } catch {
        // Nothing to forget.
      }
      dropInviteFromUrl();
      track("Beta Invite Refused", { code, reason: result });
      setState(result === "offline" ? "offline" : result);
    });
    return () => {
      cancelled = true;
    };
  }, [code]);

  if (state === "checking") {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-white">
        <BrandMark size={72} />
      </div>
    );
  }
  return <>{state === "in" ? app : comingSoon(state)}</>;
}
