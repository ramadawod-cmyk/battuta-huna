-- M6: beta users can flag a place that's wrong (closed, a duplicate, in the wrong spot...).
-- Reports go in the feedback table with context 'place_problem'; still server-only (RLS on,
-- no client grants), written by netlify/functions/beta.ts.
alter table public.feedback drop constraint if exists feedback_context_check;
alter table public.feedback add constraint feedback_context_check
  check (context in ('trip_built', 'general', 'place_problem'));
alter table public.feedback add column if not exists city_id text;
alter table public.feedback add column if not exists site_name text check (char_length(site_name) <= 200);
alter table public.feedback add column if not exists reason text
  check (reason in ('closed', 'wrong_location', 'duplicate', 'wrong_info', 'other'));
create index if not exists feedback_place_problems on public.feedback (city_id, site_name) where context = 'place_problem';
