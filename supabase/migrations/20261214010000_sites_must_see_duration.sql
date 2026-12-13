-- Must-see flag and visit length for places, used by the itinerary scheduler (itineraryPlanner.ts)
-- and written by place generation (sites.ts buildSiteRow) and saveSiteMeta.
--
-- These columns were added to staging by hand when the scheduler was built and never recorded, so
-- production rejected every new place from then on (last place saved there: 14 Aug 2026), while
-- the proxy reported success. Recorded here so both databases match.
-- Apply to staging first (no change there), then production.

alter table public.sites
  add column if not exists must_see boolean,
  add column if not exists duration_minutes integer;
