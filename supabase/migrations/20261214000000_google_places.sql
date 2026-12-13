-- Google Places for generated places: each place keeps its Google place ID, and its lat/lng come
-- from Google with the date they were fetched. Google's terms allow keeping place IDs
-- indefinitely but cached coordinates for at most 30 consecutive days, so the daily
-- refresh-place-locations function re-fetches coordinates older than 25 days and then copies them
-- into saved trips (sync_trip_slot_locations), whose stops snapshot coordinates.
-- Apply to staging first, then production.

alter table public.sites
  add column if not exists google_place_id text,
  add column if not exists google_location_at timestamptz;

alter table public.activities
  add column if not exists google_place_id text,
  add column if not exists google_location_at timestamptz;

comment on column public.sites.google_place_id is 'Google Places ID; may be kept indefinitely.';
comment on column public.sites.google_location_at is 'When lat/lng were fetched from Google; must be refreshed within 30 days.';
comment on column public.activities.google_place_id is 'Google Places ID; may be kept indefinitely.';
comment on column public.activities.google_location_at is 'When lat/lng were fetched from Google; must be refreshed within 30 days.';

create index if not exists sites_google_location_at_idx on public.sites (google_location_at) where google_place_id is not null;
create index if not exists activities_google_location_at_idx on public.activities (google_location_at) where google_place_id is not null;

-- Copies current Google coordinates into every saved trip stop that carries a placeId. Returns the
-- number of trips updated. Run by refresh-place-locations after it refreshes coordinates.
create or replace function public.sync_trip_slot_locations()
returns integer
language sql
security definer
set search_path = public
as $$
  with places as (
    select distinct on (pid) pid, lat, lng from (
      select google_place_id pid, lat, lng, google_location_at at from public.sites where google_place_id is not null
      union all
      select google_place_id, lat, lng, google_location_at from public.activities where google_place_id is not null
    ) p
    order by pid, at desc nulls last
  ),
  rewritten as (
    select t.id, (
      select jsonb_agg(
        case when jsonb_typeof(d->'slots') = 'array' then jsonb_set(d, '{slots}', (
          select coalesce(jsonb_agg(
            case when pl.pid is not null then s || jsonb_build_object('lat', pl.lat, 'lng', pl.lng) else s end
            order by ord), '[]'::jsonb)
          from jsonb_array_elements(d->'slots') with ordinality as x(s, ord)
          left join places pl on pl.pid = s->>'placeId'))
        else d end
        order by dord)
      from jsonb_array_elements(t.days) with ordinality as y(d, dord)
    ) as days
    from public.trips t
    where jsonb_typeof(t.days) = 'array' and t.days::text like '%"placeId"%'
  ),
  updated as (
    update public.trips t set days = r.days
    from rewritten r
    where t.id = r.id and r.days is not null and t.days is distinct from r.days
    returning 1
  )
  select count(*)::integer from updated;
$$;

revoke execute on function public.sync_trip_slot_locations() from public, anon, authenticated;
grant execute on function public.sync_trip_slot_locations() to service_role;

-- Google lookups made in the last 24 hours, for the places-lookup function's daily limits. Each
-- lookup request is one ai_usage row (task 'placesLookup') with the number of places looked up in
-- input_tokens.
create or replace function public.places_lookup_counts(p_device_id text, p_ip_hash text)
returns json
language sql
stable
security definer
set search_path = public
as $$
  select json_build_object(
    'device_day', coalesce(sum(input_tokens) filter (where p_device_id is not null and device_id = p_device_id), 0),
    'ip_day',     coalesce(sum(input_tokens) filter (where p_ip_hash is not null and ip_hash = p_ip_hash), 0)
  )
  from public.ai_usage
  where task = 'placesLookup'
    and created_at > now() - interval '24 hours'
    and (device_id = p_device_id or ip_hash = p_ip_hash);
$$;

revoke execute on function public.places_lookup_counts(text, text) from public, anon, authenticated;
grant execute on function public.places_lookup_counts(text, text) to service_role;

-- The AI limits (plan-agent) count Claude calls only, not Google lookups logged in the same table.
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
    and task <> 'placesLookup'
    and (device_id = p_device_id or ip_hash = p_ip_hash);
$$;

revoke execute on function public.ai_usage_counts(text, text) from public, anon, authenticated;
grant execute on function public.ai_usage_counts(text, text) to service_role;
