# Stage 0 Recovery Baseline (Documentation Only)

> [!CAUTION]
> **DO NOT EXECUTE** these scripts against any database without a separate approved migration plan. They are preserved here as documented recovery material, **not** as an active `supabase/migrations/` entry.

## Provenance and Recovery Details

- **Recovery date:** 17 December 2026
- **Source dump:** `schema_public_auth_pg17_2026-12-17.sql` (PostgreSQL 17.12 schema-only `pg_dump` of the live project, 147,336 bytes; not copied into the repository)
- **Source dump SHA-256:** `9d1b64d4075da58361bc4ee77c8cb85016266c2bad64d003e88fd719f4f5b21d`
- **Important distinction:** This is a **recovered baseline** extracted verbatim from the 17 December 2026 live-project schema dump (after migrations `002` and `003` were already installed), **not** the original pre-`002` Stage 0 source script.

## Recovered Files and Checksums

| Part | File | SHA-256 | Purpose |
|---|---|---|---|
| **Part A** | [`stage0_profiles_recovered.sql`](stage0_profiles_recovered.sql) | `9569b01b7a026181a4c930e3af9d5e9b05e1bb83dbbf047f7700783c1e16cba8` | `public.profiles`, constraints, index, 4 `SECURITY DEFINER` functions (`SET search_path TO ''`), `on_profile_before_update` trigger, RLS policies, and explicit table/column/function ACLs |
| **Part B** | [`stage0_auth_triggers.sql`](stage0_auth_triggers.sql) | `65285bc7dadc0af1a71ec6add8b97713a62056dd085197e8b33c26e8cbfb1a8b` | Two `auth.users` triggers (`on_auth_user_created`, `on_auth_user_contact_updated`) and a post-commit read-only verification query |

## Ordering and Safety Guards

1. **Part A (`stage0_profiles_recovered.sql`)** runs first, before `002_stage7b_business_inventory.sql`.
   - **Test-only isolation guard (Section 0):** Aborts the transaction unless the `public` schema contains **zero** tables. This prevents accidental execution on the live database or any partially migrated database.
2. **Part B (`stage0_auth_triggers.sql`)** runs second, after Part A and before `002_stage7b_business_inventory.sql`.
   - **Test-only isolation guards (Section 0):** Aborts unless the `public` schema contains **only** `profiles` (`ARRAY['profiles']`), both Part A trigger functions exist, and neither trigger already exists on `auth.users`.

## Compatibility Audit Summary

- **Migration `002` compatibility:** **PASS.** All `002_stage7b_business_inventory.sql` Stage 0 prerequisites (`public.profiles`, immutable `role` `'retailer' | 'investor'`, `public.current_user_role()`, `auth.users` triggers, and `BEFORE DELETE` profile-archival trigger compatibility) are satisfied.
- **Unresolved fresh-project question:** Whether a brand-new Supabase project grants the `postgres` role permission to execute `CREATE TRIGGER` on `auth.users` (owned by `supabase_auth_admin`) cannot be verified offline. Part B is wrapped in a transaction and will roll back cleanly if permission is denied.
