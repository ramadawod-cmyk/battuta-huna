// Raw localStorage access for the signed-in session, kept in its own module (no imports) so both
// api.ts (which attaches the access token to requests) and session.ts (which calls api.ts) can use
// it without a circular import.

export const SESSION_KEY = "bh_session";

export type BhUser = { id: string; email?: string; [key: string]: unknown };
export type BhSession = { access_token: string; refresh_token: string; user: BhUser };

export function getSession(): BhSession | null {
  const raw = localStorage.getItem(SESSION_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as BhSession;
  } catch {
    return null;
  }
}

export function setSession(session: BhSession): void {
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

export function clearSession(): void {
  localStorage.removeItem(SESSION_KEY);
}
