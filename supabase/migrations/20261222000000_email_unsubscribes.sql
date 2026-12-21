-- M9: who opted out of which emails, by address (so it covers waitlist people without an account).
-- Lists: trips (trip ready, travel reminders), updates (news, beta invites), offers (ideas and
-- offers, also needs profiles.marketing_consent). Sign-in emails are never stopped.
-- Server-only: written by netlify/functions/unsubscribe.ts and auth-proxy.js, read before sending.
create table if not exists public.email_unsubscribes (
  email text not null check (char_length(email) <= 320 and email = lower(email)),
  list text not null check (list in ('trips', 'updates', 'offers')),
  created_at timestamptz not null default now(),
  primary key (email, list)
);

alter table public.email_unsubscribes enable row level security;
revoke all on public.email_unsubscribes from anon, authenticated;
