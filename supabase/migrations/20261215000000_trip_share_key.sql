-- M3 family sharing: a separate share key per trip, and the planner's share settings.
-- Shared links used to carry the trip's own id. Now each shared trip has a random share_token
-- instead, so a link can be turned off (the token is cleared) and a new one made, without touching
-- the trip, and the trip id never leaves the planner's device.
-- Apply to staging first, then production.

alter table public.trips
  add column if not exists share_token text,
  add column if not exists share_show_dates boolean not null default false,
  add column if not exists share_planner_name text,
  add column if not exists share_language text;

alter table public.trips add constraint trips_share_token_key unique (share_token);
alter table public.trips add constraint trips_share_language_check check (share_language in ('en', 'ar'));
alter table public.trips add constraint trips_share_planner_name_length check (char_length(share_planner_name) <= 40);

-- Trips that are already shared get a key now. Their old links (with the trip id) stop working.
update public.trips set share_token = replace(gen_random_uuid()::text, '-', '')
where is_public and share_token is null;
