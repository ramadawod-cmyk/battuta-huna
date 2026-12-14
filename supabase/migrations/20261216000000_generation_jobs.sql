-- Long AI work runs as a background job the app checks on, instead of inside one request (which
-- Netlify cuts off after 10 seconds). First use: generating a city's places in one AI call, so the
-- list has no repeats (netlify/functions/city-places.ts and city-places-background.ts).
create table if not exists public.generation_jobs (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('city_sites')),
  -- What the job is about (a city id): one active job per subject, so two travellers planning the
  -- same new city share one generation.
  subject text not null,
  input jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending', 'running', 'completed', 'failed')),
  progress text,
  result jsonb,
  error text,
  -- Who started it, to limit how many new cities one device or network can start an hour.
  device_id text,
  ip_hash text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);

create unique index if not exists generation_jobs_one_active
  on public.generation_jobs (kind, subject)
  where status in ('pending', 'running');

create index if not exists generation_jobs_created_at on public.generation_jobs (created_at);

-- Only the Netlify functions (service role) read and write jobs.
alter table public.generation_jobs enable row level security;
revoke all on public.generation_jobs from anon, authenticated;
