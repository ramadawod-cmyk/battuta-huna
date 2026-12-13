-- No two places with the same name in the same city. Staging has had this constraint since before
-- migrations were kept here; production only gets it now, after its 18 duplicate pairs (Dubai and
-- Rome) were removed on 13 Dec 2026. Place generation already skips names a city has
-- (placeMatching.ts newPlacesOnly), so this only stops a duplicate that slips past it.
-- Apply to staging (no change there) and production.
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'sites_name_city_unique' and conrelid = 'public.sites'::regclass) then
    alter table public.sites add constraint sites_name_city_unique unique (name, city_id);
  end if;
end $$;
