-- M4 trip pass: one row per purchase attempt for a trip. A pass counts only once the payment
-- provider's webhook has confirmed it (status 'paid'); the browser's word is never enough.
-- Reached only through the Netlify functions (service role): RLS on, no policies.
-- Rows stay if the trip is deleted (trip_id is cleared), for receipts and refunds.
-- Apply to staging first, then production.

create table if not exists public.trip_passes (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid references public.trips(id) on delete set null,
  buyer_user_id uuid,
  buyer_device_id text,
  -- In the smallest unit (halalas, fils), VAT included.
  price_minor integer not null check (price_minor > 0),
  currency text not null check (currency in ('SAR', 'AED', 'USD')),
  price_variant text,
  provider text not null,
  provider_payment_id text,
  status text not null default 'pending' check (status in ('pending', 'paid', 'failed', 'refunded')),
  -- The pass lasts until shortly after the trip ends; null when the trip has no dates to go by.
  valid_until date,
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  refunded_at timestamptz,
  unique (provider, provider_payment_id)
);
create index if not exists trip_passes_trip_paid_idx on public.trip_passes (trip_id) where status = 'paid';

alter table public.trip_passes enable row level security;
revoke all on public.trip_passes from anon, authenticated;
