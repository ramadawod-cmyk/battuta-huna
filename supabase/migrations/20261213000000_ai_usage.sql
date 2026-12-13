-- M1 Foundations: one row per AI call, for cost tracking and rate limits.
-- Written by the plan-agent Netlify function with the service role key; no browser access.
-- Apply to staging first, then production.

create table if not exists public.ai_usage (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  device_id text,
  ip_hash text,
  auth_user_id uuid,
  trip_id text,
  task text not null,
  model text not null,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  cache_read_tokens integer not null default 0,
  cache_write_tokens integer not null default 0,
  cost_usd numeric(12, 6) not null default 0,
  duration_ms integer,
  status text not null default 'ok' check (status in ('ok', 'error'))
);

comment on table public.ai_usage is 'One row per Claude call made by the plan-agent function (M1).';
comment on column public.ai_usage.ip_hash is 'Salted SHA-256 of the caller IP; the raw IP is never stored.';

create index if not exists ai_usage_device_created_idx on public.ai_usage (device_id, created_at desc);
create index if not exists ai_usage_ip_created_idx on public.ai_usage (ip_hash, created_at desc);
create index if not exists ai_usage_created_idx on public.ai_usage (created_at desc);

-- RLS on with no policies: only the service role (which bypasses RLS) can read or write.
alter table public.ai_usage enable row level security;
revoke all on public.ai_usage from anon, authenticated;

-- Call counts for the rate limiter, in one round trip.
create or replace function public.ai_usage_counts(p_device_id text, p_ip_hash text)
returns json
language sql
stable
security definer
set search_path = public
as $$
  select json_build_object(
    'device_hour', count(*) filter (where p_device_id is not null and device_id = p_device_id and created_at > now() - interval '1 hour'),
    'device_day',  count(*) filter (where p_device_id is not null and device_id = p_device_id),
    'ip_hour',     count(*) filter (where p_ip_hash is not null and ip_hash = p_ip_hash and created_at > now() - interval '1 hour'),
    'ip_day',      count(*) filter (where p_ip_hash is not null and ip_hash = p_ip_hash)
  )
  from public.ai_usage
  where created_at > now() - interval '24 hours'
    and (device_id = p_device_id or ip_hash = p_ip_hash);
$$;

revoke execute on function public.ai_usage_counts(text, text) from public, anon, authenticated;
grant execute on function public.ai_usage_counts(text, text) to service_role;
