-- M7 beta and go-live: the waitlist on the coming-soon page, beta invite links that let invited
-- people past it, and in-app feedback. Only the server functions (netlify/functions/beta.ts) read
-- or write these tables.

create table if not exists public.waitlist (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  country text,
  language text check (language in ('en', 'ar')),
  -- Where the person came from: utm_source / src in the link, or the referring site
  -- (instagram, tiktok, youtube ...), and the campaign or video id.
  source text,
  campaign text,
  device_id text,
  ip_hash text,
  created_at timestamptz not null default now()
);
create unique index if not exists waitlist_email on public.waitlist (lower(email));
create index if not exists waitlist_created_at on public.waitlist (created_at);

create table if not exists public.beta_invites (
  code text primary key check (code ~ '^[A-Za-z0-9_-]{6,64}$'),
  -- Who or which wave it's for ("wave 1", "Umm Khalid's family").
  label text,
  -- How many devices may use it; null for no limit (a link shared with a whole wave).
  max_devices int check (max_devices is null or max_devices > 0),
  expires_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.beta_invite_devices (
  code text not null references public.beta_invites (code) on delete cascade,
  device_id text not null,
  created_at timestamptz not null default now(),
  primary key (code, device_id)
);

create table if not exists public.feedback (
  id uuid primary key default gen_random_uuid(),
  context text not null check (context in ('trip_built', 'general')),
  trip_id uuid,
  rating int check (rating between 1 and 5),
  comment text check (char_length(comment) <= 1000),
  language text check (language in ('en', 'ar')),
  device_id text,
  ip_hash text,
  created_at timestamptz not null default now()
);
create index if not exists feedback_created_at on public.feedback (created_at);

alter table public.waitlist enable row level security;
alter table public.beta_invites enable row level security;
alter table public.beta_invite_devices enable row level security;
alter table public.feedback enable row level security;
revoke all on public.waitlist, public.beta_invites, public.beta_invite_devices, public.feedback from anon, authenticated;
