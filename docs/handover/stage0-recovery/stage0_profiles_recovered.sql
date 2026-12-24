-- =============================================================================
-- File: stage0_profiles_recovered.sql
-- Stage 0 (recovered): public.profiles and its supporting functions, trigger,
-- RLS policies and privileges.
--
-- SOURCE
--   Every definition below is copied verbatim from the schema-only dump of the
--   live project:
--     ~/.retailer-intelligence-schema-recovery/schema_public_auth_pg17_2026-12-17.sql
--   (pg_dump 17.12, server PostgreSQL 17.12). Line references point to that dump.
--   This reflects the CURRENT live state, not necessarily the original Stage 0
--   script.
--
-- INTENDED USE
--   ONLY for a separate, empty Supabase TEST project (PostgreSQL 17), run as
--   role postgres, BEFORE 002_stage7b_business_inventory.sql.
--   NEVER run against the live project.
--
-- DELIBERATELY EXCLUDED
--   - The two triggers on auth.users (on_auth_user_created,
--     on_auth_user_contact_updated). They are applied in a separate step.
--   - trg_archive_business_on_profile_delete (created by migration 002).
--   - Anything in the Supabase-managed auth schema.
--
-- ADDITIONS NOT PRESENT IN THE DUMP (safety only; they create no objects)
--   - Section 0 isolation guard.
--   - Section 6 REVOKE statements for anon, authenticated and service_role,
--     so the resulting privileges equal the live ACLs regardless of the test
--     project's default privileges.
-- =============================================================================
BEGIN;

-- -----------------------------------------------------------------------------
-- 0. Isolation guard (added; not from the dump)
--    Aborts the whole transaction unless the public schema contains no tables.
--    The live project has 5 public tables, so this cannot succeed there.
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_tables
    WHERE schemaname = 'public'
  ) THEN
    RAISE EXCEPTION 'Abort: public schema is not empty. Run this only in a fresh, separate test project.';
  END IF;
END;
$$;

-- -----------------------------------------------------------------------------
-- 1. Table public.profiles
--    Source: dump lines 2257-2275
-- -----------------------------------------------------------------------------
CREATE TABLE public.profiles (
    id uuid NOT NULL,
    role text NOT NULL,
    full_name text DEFAULT ''::text NOT NULL,
    organization_name text DEFAULT ''::text NOT NULL,
    email text,
    phone text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT profiles_full_name_len CHECK ((char_length(full_name) <= 200)),
    CONSTRAINT profiles_org_name_len CHECK ((char_length(organization_name) <= 200)),
    CONSTRAINT profiles_role_check CHECK ((role = ANY (ARRAY['retailer'::text, 'investor'::text])))
);

ALTER TABLE public.profiles OWNER TO postgres;

-- -----------------------------------------------------------------------------
-- 2. Primary key, foreign key to auth.users, and index
--    Source: dump lines 2690-2694 (PK), 3589-3593 (FK), 3294-3297 (index)
-- -----------------------------------------------------------------------------
ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;

CREATE INDEX profiles_role_idx ON public.profiles USING btree (role);

-- -----------------------------------------------------------------------------
-- 3. Functions (all SECURITY DEFINER, owned by postgres, empty search_path)
-- -----------------------------------------------------------------------------

-- 3a. current_user_role(): returns the caller's profile role.
--     Source: dump lines 434-447. Migration 002 later replaces it with an
--     identical definition (CREATE OR REPLACE).
CREATE FUNCTION public.current_user_role() RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT p.role
  FROM public.profiles AS p
  WHERE p.id = auth.uid();
$$;

ALTER FUNCTION public.current_user_role() OWNER TO postgres;

-- 3b. handle_new_user(): creates a profile row for a new auth.users row.
--     Called by trigger on_auth_user_created (applied separately).
--     Source: dump lines 450-500.
CREATE FUNCTION public.handle_new_user() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_role text;
  v_full_name text;
  v_org_name text;
BEGIN
  v_role := NULLIF(pg_catalog.btrim(NEW.raw_user_meta_data ->> 'role'), '');

  IF v_role IS NULL OR v_role NOT IN ('retailer', 'investor') THEN
    RAISE EXCEPTION 'Invalid or missing profile role: must be ''retailer'' or ''investor''.'
      USING ERRCODE = '22023';
  END IF;

  v_full_name := pg_catalog.left(
    COALESCE(pg_catalog.btrim(NEW.raw_user_meta_data ->> 'full_name'), ''),
    200
  );
  v_org_name := pg_catalog.left(
    COALESCE(pg_catalog.btrim(NEW.raw_user_meta_data ->> 'organization_name'), ''),
    200
  );

  INSERT INTO public.profiles (
    id,
    role,
    full_name,
    organization_name,
    email,
    phone
  )
  VALUES (
    NEW.id,
    v_role,
    v_full_name,
    v_org_name,
    NEW.email,
    NEW.phone
  );

  RETURN NEW;
END;
$$;

ALTER FUNCTION public.handle_new_user() OWNER TO postgres;

-- 3c. protect_profile_immutable_columns(): blocks API users from changing
--     id, role, email, phone and created_at; maintains updated_at.
--     Source: dump lines 1089-1134.
CREATE FUNCTION public.protect_profile_immutable_columns() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_pg_role text := NULLIF(pg_catalog.current_setting('role', true), '');
  v_jwt_role text := NULLIF(pg_catalog.current_setting('request.jwt.claim.role', true), '');
BEGIN
  IF v_pg_role IN ('authenticated', 'anon')
     OR v_jwt_role IN ('authenticated', 'anon') THEN
    IF NEW.id IS DISTINCT FROM OLD.id THEN
      RAISE EXCEPTION 'Profile user ID cannot be modified.'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.role IS DISTINCT FROM OLD.role THEN
      RAISE EXCEPTION 'Profile role cannot be changed by the user.'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.email IS DISTINCT FROM OLD.email THEN
      RAISE EXCEPTION 'Profile email cannot be modified directly.'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.phone IS DISTINCT FROM OLD.phone THEN
      RAISE EXCEPTION 'Profile phone cannot be modified directly.'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Profile created_at timestamp cannot be modified.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  NEW.updated_at := pg_catalog.now();
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.protect_profile_immutable_columns() OWNER TO postgres;

-- 3d. sync_profile_contact_from_auth(): copies email/phone changes from
--     auth.users into profiles. Called by trigger on_auth_user_contact_updated
--     (applied separately).
--     Source: dump lines 1339-1357.
CREATE FUNCTION public.sync_profile_contact_from_auth() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
  IF NEW.email IS DISTINCT FROM OLD.email OR NEW.phone IS DISTINCT FROM OLD.phone THEN
    UPDATE public.profiles
    SET
      email = NEW.email,
      phone = NEW.phone,
      updated_at = pg_catalog.now()
    WHERE id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.sync_profile_contact_from_auth() OWNER TO postgres;

-- -----------------------------------------------------------------------------
-- 4. Profile update trigger
--    Source: dump lines 3315-3318
-- -----------------------------------------------------------------------------
CREATE TRIGGER on_profile_before_update BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.protect_profile_immutable_columns();

-- -----------------------------------------------------------------------------
-- 5. Row Level Security and policies
--    Source: dump lines 3717-3727 (policies), 3798-3801 (RLS enabled).
--    FORCE ROW LEVEL SECURITY is not used in the live project.
-- -----------------------------------------------------------------------------
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can update their own permitted profile fields" ON public.profiles FOR UPDATE TO authenticated USING ((( SELECT auth.uid() AS uid) = id)) WITH CHECK ((( SELECT auth.uid() AS uid) = id));

CREATE POLICY "Users can view their own profile" ON public.profiles FOR SELECT TO authenticated USING ((( SELECT auth.uid() AS uid) = id));

-- -----------------------------------------------------------------------------
-- 6. Privileges
--    Target state = live ACLs (dump lines 3895-3982 for functions,
--    4437-4455 for the table and columns):
--      profiles: owner postgres; service_role ALL; authenticated SELECT,
--                UPDATE(full_name), UPDATE(organization_name); anon none.
--      current_user_role(): EXECUTE for authenticated only.
--      handle_new_user(), protect_profile_immutable_columns(),
--      sync_profile_contact_from_auth(): no EXECUTE for PUBLIC or API roles.
--    The REVOKE ... FROM anon, authenticated, service_role lines are added so
--    the result matches live even if the test project's default privileges
--    grant more.
-- -----------------------------------------------------------------------------

-- 6a. Table and column privileges
REVOKE ALL ON TABLE public.profiles FROM PUBLIC, anon, authenticated, service_role;
GRANT ALL ON TABLE public.profiles TO service_role;
GRANT SELECT ON TABLE public.profiles TO authenticated;
GRANT UPDATE(full_name) ON TABLE public.profiles TO authenticated;
GRANT UPDATE(organization_name) ON TABLE public.profiles TO authenticated;

-- 6b. Function privileges
REVOKE ALL ON FUNCTION public.current_user_role() FROM PUBLIC, anon, authenticated, service_role;
GRANT ALL ON FUNCTION public.current_user_role() TO authenticated;

REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.protect_profile_immutable_columns() FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.sync_profile_contact_from_auth() FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
