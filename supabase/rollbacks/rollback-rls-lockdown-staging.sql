-- ROLLBACK for the staging RLS lockdown (project dyqdofkvhgkozsfejmqz).
-- Restores exactly the policies/RLS state that existed before 2026-12-11.
create policy "Allow all" on public.cities for all using (true) with check (true);
create policy "Allow all" on public.countries for all using (true) with check (true);
create policy "Allow all" on public.sites for all using (true) with check (true);
create policy "Allow all" on public.trips for all using (true) with check (true);
create policy "Users delete own" on public.trips for delete
  using (user_id = ((current_setting('request.headers'::text))::json ->> 'x-device-id'::text));
create policy "Users insert own" on public.trips for insert
  with check (user_id = ((current_setting('request.headers'::text))::json ->> 'x-device-id'::text));
create policy "Users read own" on public.trips for select
  using (user_id = ((current_setting('request.headers'::text))::json ->> 'x-device-id'::text));
alter table public.activities disable row level security;
alter table public.popular_destinations_cache disable row level security;
