-- M2 trip chat: the conversation about a trip, and the trip's earlier versions for undo.
-- Both are reached only through the Netlify functions (service role); RLS is on with no policies,
-- so the public keys can't read or write them. Rows go when their trip is deleted.
-- Apply to staging first, then production.

-- One row per chat message. A message from the assistant can carry a proposed edit to the trip;
-- the edit is applied only after the traveller confirms it (edit_status 'pending' -> 'applied' or
-- 'cancelled'), never automatically.
create table if not exists public.trip_messages (
  id bigint generated always as identity primary key,
  trip_id uuid not null references public.trips(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  edit jsonb,
  edit_status text check (edit_status in ('pending', 'applied', 'cancelled')),
  created_at timestamptz not null default now(),
  check ((edit is null) = (edit_status is null))
);
create index if not exists trip_messages_trip_created_idx on public.trip_messages (trip_id, created_at);

-- The trip's days as they were before each applied change. Undo restores the newest one and
-- removes it, so several changes can be undone in a row, also after reopening the trip.
create table if not exists public.trip_versions (
  id bigint generated always as identity primary key,
  trip_id uuid not null references public.trips(id) on delete cascade,
  days jsonb not null,
  reason text not null,
  message_id bigint references public.trip_messages(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists trip_versions_trip_created_idx on public.trip_versions (trip_id, created_at desc);

alter table public.trip_messages enable row level security;
alter table public.trip_versions enable row level security;
revoke all on public.trip_messages, public.trip_versions from anon, authenticated;
