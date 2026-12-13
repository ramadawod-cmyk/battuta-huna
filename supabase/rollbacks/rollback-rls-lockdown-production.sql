-- ROLLBACK for the production RLS lockdown of 2026-12-11 (Supabase project swwxqojdumtfhonamyev).
-- Restores exactly the policies/RLS state that existed before. Only run this to undo the lockdown in
-- an emergency: it makes every table fully readable and writable with the public anon key again.
create policy "Allow all" on public.cities for all using (true) with check (true);
create policy "Allow all" on public.countries for all using (true) with check (true);
create policy "Allow all" on public.sites for all using (true) with check (true);
create policy "Allow all" on public.trips for all using (true) with check (true);
create policy "Allow all deletes" on public.trips for delete using (true);
create policy "Allow all inserts" on public.trips for insert with check (true);
create policy "Allow all reads" on public.trips for select using (true);
create policy "Allow all updates" on public.trips for update using (true);
alter table public.activities disable row level security;
alter table public.popular_destinations_cache disable row level security;
