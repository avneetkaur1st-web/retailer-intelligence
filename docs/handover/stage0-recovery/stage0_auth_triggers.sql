-- =============================================================================
-- File: stage0_auth_triggers.sql
-- Stage 0 Part B (recovered): the two triggers on auth.users that keep
-- public.profiles in sync with Supabase Auth.
--
-- SOURCE
--   Trigger definitions copied verbatim from the schema-only dump of the live
--   project:
--     ~/.retailer-intelligence-schema-recovery/schema_public_auth_pg17_2026-12-17.sql
--     line 3304 (on_auth_user_contact_updated), line 3311 (on_auth_user_created)
--
-- INTENDED USE
--   ONLY in the separate Supabase TEST project, run as role postgres,
--   AFTER stage0_profiles_recovered.sql (Part A) and BEFORE migration 002.
--   NEVER run against the live project.
--
-- SCOPE
--   Creates exactly two triggers. Does not change auth.users columns, data,
--   grants, ownership or any existing trigger. Plain CREATE TRIGGER is used
--   (no OR REPLACE), so an existing trigger is never overwritten.
--
-- IF PERMISSION IS DENIED
--   The transaction rolls back and nothing is created. Stop and report.
--   Do not change grants or ownership in the auth schema as a workaround.
--
-- ADDITIONS NOT PRESENT IN THE DUMP (safety checks only; create nothing)
--   Section 0 guards and the Section 2 verification query.
-- =============================================================================
BEGIN;

-- -----------------------------------------------------------------------------
-- 0. Safety guards (added; not from the dump)
-- -----------------------------------------------------------------------------

-- 0a. Isolation: after Part A the public schema must contain exactly one table,
--     profiles. The live project has 5 public tables, so this fails there.
DO $$
DECLARE
  v_tables name[];
BEGIN
  SELECT pg_catalog.array_agg(t.tablename ORDER BY t.tablename)
  INTO v_tables
  FROM pg_catalog.pg_tables AS t
  WHERE t.schemaname = 'public';

  IF v_tables IS DISTINCT FROM ARRAY['profiles']::name[] THEN
    RAISE EXCEPTION 'Abort: public schema must contain only the profiles table (Part A only). Found: %', v_tables;
  END IF;
END;
$$;

-- 0b. Prerequisites: both trigger functions from Part A must exist.
DO $$
BEGIN
  IF pg_catalog.to_regprocedure('public.handle_new_user()') IS NULL
     OR pg_catalog.to_regprocedure('public.sync_profile_contact_from_auth()') IS NULL THEN
    RAISE EXCEPTION 'Abort: Part A functions are missing. Run stage0_profiles_recovered.sql first.';
  END IF;
END;
$$;

-- 0c. No overwrite: neither trigger may already exist on auth.users.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_trigger AS t
    WHERE t.tgrelid = 'auth.users'::regclass
      AND t.tgname IN ('on_auth_user_created', 'on_auth_user_contact_updated')
  ) THEN
    RAISE EXCEPTION 'Abort: one or both auth.users triggers already exist. Nothing was changed.';
  END IF;
END;
$$;

-- -----------------------------------------------------------------------------
-- 1. Triggers on auth.users (verbatim from the dump)
-- -----------------------------------------------------------------------------

-- 1a. New auth user -> create public.profiles row (dump line 3311)
CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- 1b. Email/phone change in auth.users -> copy to public.profiles (dump line 3304)
CREATE TRIGGER on_auth_user_contact_updated AFTER UPDATE OF email, phone ON auth.users FOR EACH ROW EXECUTE FUNCTION public.sync_profile_contact_from_auth();

COMMIT;

-- -----------------------------------------------------------------------------
-- 2. Verification (read-only; run after COMMIT)
--    Expected: exactly 2 rows, enabled = 'O' (fires normally), and
--    definitions identical to Section 1.
-- -----------------------------------------------------------------------------
SELECT
  t.tgname AS trigger_name,
  t.tgrelid::regclass AS table_name,
  t.tgfoid::regprocedure AS function_name,
  t.tgenabled AS enabled,
  pg_catalog.pg_get_triggerdef(t.oid) AS definition
FROM pg_catalog.pg_trigger AS t
WHERE t.tgrelid = 'auth.users'::regclass
  AND NOT t.tgisinternal
  AND t.tgname IN ('on_auth_user_created', 'on_auth_user_contact_updated')
ORDER BY t.tgname;
