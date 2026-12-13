-- Baseline: the app's tables as they stood before migrations were kept in this folder, rebuilt from
-- production's schema (Dec 2026) minus the columns that later migrations add. Both existing
-- databases already have all of this: it is for building a fresh database (a new environment or a
-- Supabase branch), never to be applied to staging or production.

create table if not exists public.countries (
  id text primary key,
  name text not null,
  continent text,
  flag_emoji text,
  created_at timestamptz default now()
);

create table if not exists public.cities (
  id text primary key,
  name text not null,
  country text,
  lat double precision,
  lng double precision,
  wiki text,
  hero_image_url text,
  created_at timestamptz default now(),
  tips jsonb,
  country_id text references public.countries(id),
  hero_image_credit_name text,
  hero_image_credit_url text
);

create table if not exists public.sites (
  id text primary key,
  city_id text references public.cities(id) on delete cascade,
  name text not null,
  category text,
  tags text[],
  description text,
  lat double precision,
  lng double precision,
  map_url text,
  wiki text,
  image_url text,
  best_time text,
  source text default 'seed',
  created_at timestamptz default now(),
  long_description text,
  review_status text default 'pending',
  name_ar text,
  description_ar text,
  long_description_ar text
);

create table if not exists public.activities (
  id text primary key,
  city_id text not null references public.cities(id),
  name text not null,
  activity_type text not null,
  description text,
  long_description text,
  tags text[],
  lat double precision not null,
  lng double precision not null,
  is_area boolean not null default false,
  area_name text,
  map_url text,
  image_url text,
  must_do boolean default false,
  duration_minutes integer,
  review_status text,
  source text,
  name_ar text,
  description_ar text
);
create index if not exists activities_city_id_idx on public.activities (city_id);

create table if not exists public.trips (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  city text,
  dates text,
  duration integer,
  group_type text,
  pace text,
  days jsonb,
  created_at timestamptz default now(),
  weather_tip text,
  status text default 'planning',
  auth_user_id uuid references auth.users(id),
  is_public boolean not null default false,
  budget text,
  origin_city text,
  traveler_notes text,
  weather_tip_ar text
);
create index if not exists trips_auth_user_id_idx on public.trips (auth_user_id);

create table if not exists public.popular_destinations_cache (
  origin_city_id text primary key,
  destinations jsonb not null,
  created_at timestamptz not null default now()
);
