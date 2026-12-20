-- M8 sign-up and login: one profile per account, with what we need to bring a traveller back
-- (name, country, language, how they found us) and their marketing consent, stored with the time it
-- was given or withdrawn. Only the server function (netlify/functions/auth-proxy.js) reads or writes it.

create table if not exists public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  email text,
  name text check (name is null or char_length(name) <= 120),
  country text check (country is null or char_length(country) <= 8),
  language text check (language in ('en', 'ar')),
  -- First visit's source and campaign (instagram, tiktok ...), from analytics' first_source.
  first_source text,
  first_campaign text,
  -- Which prompt led to the sign-up: menu, chat, trip, settings, auth_page.
  signup_source text,
  marketing_consent boolean not null default false,
  marketing_consent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists profiles_created_at on public.profiles (created_at);
create index if not exists profiles_marketing on public.profiles (marketing_consent) where marketing_consent;

alter table public.profiles enable row level security;
revoke all on public.profiles from anon, authenticated;
