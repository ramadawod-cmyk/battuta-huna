-- When a city's places / activities had their one AI generation pass. Without these, a city whose
-- pass came back short of the target count (24 places / 16 activities) was regenerated on every
-- later trip. Read and written by supabase-proxy.js (getCityGeneration / markCityGenerated).
-- Apply to staging first, then production.

alter table public.cities
  add column if not exists sites_generated_at timestamptz,
  add column if not exists activities_generated_at timestamptz;

comment on column public.cities.sites_generated_at is 'When AI place generation last ran for this city; set once, stops repeat top-ups.';
comment on column public.cities.activities_generated_at is 'When AI activity generation last ran for this city; set once, stops repeat top-ups.';

-- Cities that already went through a full generation pass count as generated. A city with only a
-- handful of places (the 3-place preview) still gets its full pass.
update public.cities c
set sites_generated_at = now()
where sites_generated_at is null
  and (select count(*) from public.sites s where s.city_id = c.id) >= 10;

update public.cities c
set activities_generated_at = now()
where activities_generated_at is null
  and (select count(*) from public.activities a where a.city_id = c.id) >= 8;
