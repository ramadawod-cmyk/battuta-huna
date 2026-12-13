# Database

Two Supabase projects, both with the same schema:

| Environment | Project ref | Used by |
|---|---|---|
| Staging | `dyqdofkvhgkozsfejmqz` | staging.battutahuna.com (`staging` branch) |
| Production | `swwxqojdumtfhonamyev` | battutahuna.com (`main` branch) |

The app never talks to the database directly. Every read and write goes through the Netlify
functions (`supabase-proxy`, `plan-agent`, `places-lookup`, `refresh-place-locations`) using the
server-only service role key, and row-level security denies the public keys everything.

## Every schema change is a migration

`migrations/` holds every change to the schema, in order. **Never change a table in the Supabase
dashboard**: a column added by hand to staging (`sites.must_see`, `sites.duration_minutes`) never
reached production, and production silently stopped saving new places for four months.

To change the schema:

1. Add `migrations/<yyyymmddhhmmss>_<what_it_does>.sql`. Make it safe to run twice
   (`if not exists`, `create or replace`), and say at the top what uses the change.
2. Apply it to **staging**, check it, then merge the code that needs it.
3. Apply it to **production** before the code that needs it reaches `main`.
4. Production changes need the owner's yes first.

Supabase records each applied migration (Database → Migrations). Its version is the time it was
applied, so it won't match the file name; the name does.

`20261201000000_baseline.sql` is the schema from before migrations were kept here. It is only for
building a fresh database; both existing databases already have it.

## Known difference

Staging has a unique constraint `sites_name_city_unique (name, city_id)` that production doesn't.
Production has 18 duplicate name-and-city pairs, so adding it there needs a clean-up first. Nothing
in the app depends on it.

## Rollbacks

`rollbacks/` holds emergency undo scripts for the 11 Dec 2026 security lockdown. Running one makes
every table readable and writable with the public key again, so it's a last resort only.

## Checking the two databases match

Run the same schema fingerprint query on both projects and compare the results. Use the query in
`schema-fingerprint.sql`: it lists columns, constraints, indexes, functions, row-level security and
public grants, and gives a single hash.
