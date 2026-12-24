-- =============================================================================
-- Migration: 022_profile_and_business_address.sql
-- Profile & Account Settings:
--   1. Allow authenticated users to update their own `profiles.phone`
--      (trimmed length <= 24) while keeping `id`, `role`, `email`, and
--      `created_at` immutable.
--   2. Add optional `businesses.address` text column (1..300 trimmed chars).
--
-- Preserves all existing data, RLS policies, ownership restrictions, and
-- SECURITY DEFINER hardening.
-- =============================================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

DO $pre$
BEGIN
  IF pg_catalog.to_regclass('public.profiles') IS NULL
     OR pg_catalog.to_regclass('public.businesses') IS NULL
     OR pg_catalog.to_regprocedure('public.protect_profile_immutable_columns()') IS NULL THEN
    RAISE EXCEPTION '022: required Stage 0/002 profile and business objects are missing.'
      USING ERRCODE = 'P0001';
  END IF;
END
$pre$;

-- 1. Update protect_profile_immutable_columns() to allow validated phone edits
CREATE OR REPLACE FUNCTION public.protect_profile_immutable_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_pg_role text := NULLIF(pg_catalog.current_setting('role', true), '');
  v_jwt_role text := NULLIF(pg_catalog.current_setting('request.jwt.claim.role', true), '');
  v_trimmed_phone text;
BEGIN
  IF NEW.phone IS NOT NULL THEN
    v_trimmed_phone := NULLIF(pg_catalog.btrim(NEW.phone), '');
    IF v_trimmed_phone IS NOT NULL AND pg_catalog.char_length(v_trimmed_phone) > 24 THEN
      RAISE EXCEPTION 'Profile phone must be 24 characters or fewer.'
        USING ERRCODE = '22023';
    END IF;
    NEW.phone := v_trimmed_phone;
  END IF;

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

    IF NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Profile created_at timestamp cannot be modified.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  NEW.updated_at := pg_catalog.now();
  RETURN NEW;
END;
$fn$;

ALTER FUNCTION public.protect_profile_immutable_columns() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.protect_profile_immutable_columns()
  FROM PUBLIC, anon, authenticated, service_role;

-- 2. Add optional address column to public.businesses
ALTER TABLE public.businesses
  ADD COLUMN IF NOT EXISTS address text;

DO $chk$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.businesses'::regclass
      AND conname = 'businesses_address_len_check'
  ) THEN
    ALTER TABLE public.businesses
      ADD CONSTRAINT businesses_address_len_check
      CHECK (
        address IS NULL
        OR pg_catalog.char_length(pg_catalog.btrim(address)) BETWEEN 1 AND 300
      );
  END IF;
END
$chk$;

-- 3. Column-level UPDATE grants for authenticated users/owners (RLS still enforces row ownership)
GRANT UPDATE (phone) ON public.profiles TO authenticated;
GRANT UPDATE (address) ON public.businesses TO authenticated;

COMMIT;
