import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import {
  type BhSession,
  getSession,
  handleMagicLinkCallback,
  migrateDeviceTrips,
  setSession as persistSession,
  signOut as signOutSession,
} from "./session";
import { identifyUser, resetAnalytics, track } from "./analytics";
import { flushPendingProfile } from "./profile";
import { SESSION_EXPIRED_EVENT } from "./api";
import { SESSION_KEY } from "./sessionStore";
import { isGooglePopupReturn, takeGoogleReturnMarker } from "./googleSignIn";

type AuthContextValue = {
  session: BhSession | null;
  loading: boolean;
  signOut: () => Promise<void>;
  setSession: (session: BhSession) => void;
  /** Finishes a sign-in made inside the app (email code): stores the session, moves this device's guest trips to the account, and identifies the person in analytics. */
  completeSignIn: (session: BhSession, method: string, source: string) => Promise<void>;
  /** Google sign-in finishes in a popup; this page then sees the session arrive in shared storage and completes it for `source`. */
  expectGoogleSignIn: (source: string) => void;
};

const AuthContext = createContext<AuthContextValue>({
  session: null,
  loading: true,
  signOut: async () => {},
  setSession: () => {},
  completeSignIn: async () => {},
  expectGoogleSignIn: () => {},
});

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSessionState] = useState<BhSession | null>(() => getSession());
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (session) identifyUser(session.user);

    handleMagicLinkCallback()
      .then((s) => {
        // The Google popup: the session is saved, and the page that opened it finishes the sign-in
        // (profile included). The popup only carries on as the app if the browser refuses to close it;
        // finishing here at once would take the waiting profile and then cut its save off on closing.
        if (isGooglePopupReturn()) {
          window.close();
          if (!s) return;
          window.setTimeout(() => {
            if (window.closed) return;
            setSessionState(s);
            identifyUser(s.user);
            flushPendingProfile(s.access_token);
          }, 1500);
          return;
        }
        if (s) {
          setSessionState(s);
          identifyUser(s.user);
          track("Signed In", { method: takeGoogleReturnMarker() ? "google" : "magic_link" });
          flushPendingProfile(s.access_token);
        }
      })
      .catch((err) => console.error("Magic link callback failed:", err))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // api.ts clears a dead session (refresh token rejected) from storage; mirror that here so the UI
  // shows signed-out instead of a stale "signed in" while requests quietly run as a guest.
  useEffect(() => {
    const onExpired = () => {
      setSessionState(null);
      track("Session Expired");
      resetAnalytics();
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
  }, []);

  // A sign-in or sign-out in another window of the app (such as the Google popup) shows up here.
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const googleSource = useRef<string | null>(null);
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== SESSION_KEY) return;
      const next = getSession();
      if (!next) {
        if (sessionRef.current) setSessionState(null);
        return;
      }
      if (next.access_token === sessionRef.current?.access_token) return;
      const source = googleSource.current;
      googleSource.current = null;
      if (source) completeSignIn(next, "google", source);
      else {
        setSessionState(next);
        identifyUser(next.user);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const expectGoogleSignIn = (source: string) => {
    googleSource.current = source;
  };

  const completeSignIn = async (next: BhSession, method: string, source: string) => {
    persistSession(next);
    if (next.user?.id) await migrateDeviceTrips(next.access_token);
    setSessionState(next);
    identifyUser(next.user);
    track("Signed In", { method, source });
    flushPendingProfile(next.access_token);
  };

  const signOut = async () => {
    await signOutSession();
    setSessionState(null);
    track("Signed Out");
    resetAnalytics();
  };

  return (
    <AuthContext.Provider value={{ session, loading, signOut, setSession: setSessionState, completeSignIn, expectGoogleSignIn }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
