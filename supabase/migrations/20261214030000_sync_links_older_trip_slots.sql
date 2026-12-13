-- Trips copy each place into their days when they are planned. Slots planned before a place was
-- linked to Google (or before Google linking existed) have no placeId, so the daily sync never
-- touched them and the map showed our own card instead of Google's.
--
-- sync_trip_slot_locations() now also links those slots: a slot with no placeId whose name matches
-- (case-insensitively) a linked place or activity in the trip's city (cities.name = trips.city, or
-- any of the cities of a multi-city trip such as "Lisbon, Sintra, Cascais")
-- gets that placeId and Google's coordinates. Places win over activities of the same name.
-- Slots with no exact name match are left as they are. Runs daily from refresh-place-locations.
-- Apply to staging first, then production.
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
  named as (
    select distinct on (city_id, lname) city_id, lname, pid from (
      select city_id, lower(name) lname, google_place_id pid, 1 pri from public.sites where google_place_id is not null
      union all
      select city_id, lower(name), google_place_id, 2 from public.activities where google_place_id is not null
    ) n
    order by city_id, lname, pri
  ),
  trip_city as (
    select t.id, array(
      select c.id from public.cities c
      where lower(c.name) = lower(t.city)
         or lower(c.name) in (select lower(trim(part)) from unnest(string_to_array(t.city, ',')) part)
    ) city_ids
    from public.trips t
    where jsonb_typeof(t.days) = 'array'
  ),
  rewritten as (
    select t.id, (
      select jsonb_agg(
        case when jsonb_typeof(d->'slots') = 'array' then jsonb_set(d, '{slots}', (
          select coalesce(jsonb_agg(
            case when pl.pid is not null
              then s || jsonb_build_object('placeId', pl.pid, 'lat', pl.lat, 'lng', pl.lng)
              else s end
            order by ord), '[]'::jsonb)
          from jsonb_array_elements(d->'slots') with ordinality as x(s, ord)
          -- lateral + limit 1: a name found in two of a multi-city trip's cities must not duplicate the slot
          left join lateral (
            select n.pid from named n
            where s->>'placeId' is null and n.city_id = any(tc.city_ids) and n.lname = lower(s->>'name')
            limit 1
          ) nm on true
          left join places pl on pl.pid = coalesce(s->>'placeId', nm.pid)))
        else d end
        order by dord)
      from jsonb_array_elements(t.days) with ordinality as y(d, dord)
    ) as days
    from public.trips t
    join trip_city tc on tc.id = t.id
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
