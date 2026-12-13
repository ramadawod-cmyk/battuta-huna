-- Applied to staging and production on 11 Dec 2026 (recorded in Supabase as
-- lock_down_rls_service_role_only); added to the repo afterwards so the history is complete.
--
-- All app access now goes through Netlify functions using the service role key, which bypasses RLS.
-- Remove every permissive policy and enable RLS on every public table, so the public anon /
-- authenticated keys can no longer read or write anything directly.
drop policy if exists "Allow all" on public.cities;
drop policy if exists "Allow all" on public.countries;
drop policy if exists "Allow all" on public.sites;
drop policy if exists "Allow all" on public.trips;
drop policy if exists "Allow all deletes" on public.trips;
drop policy if exists "Allow all inserts" on public.trips;
drop policy if exists "Allow all reads" on public.trips;
drop policy if exists "Allow all updates" on public.trips;

alter table public.cities enable row level security;
alter table public.countries enable row level security;
alter table public.sites enable row level security;
alter table public.trips enable row level security;
alter table public.activities enable row level security;
alter table public.popular_destinations_cache enable row level security;
