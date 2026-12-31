-- =============================================================================
-- Migration: 027_public_demo_read_only.sql
-- Purpose:   Public read-only demo for Supabase ANONYMOUS sessions.
--
-- Requires: migrations 002-021. 022-025 are handled whether present or not.
-- Not applied to any hosted database.
--
-- Rules this migration enforces:
--   * Demo access needs an authenticated anonymous user that still has no email
--     and no phone (checked in auth.users on every query, not only in the JWT).
--   * An anonymous session can read the one registered demo business, its own
--     profile and the unit reference list. Nothing else.
--   * An anonymous session cannot write anything, through four independent
--     layers: restrictive RLS, statement triggers, a read-only transaction set
--     by the API pre-request hook, and the existing ownership checks, which are
--     left unchanged (is_business_owner() is NOT modified).
--   * An anonymous session cannot attach an email, phone or password through
--     the Auth API, and cannot make Auth send an email-change message.
--
-- Rollback: supabase/demo/rollback_027.sql
-- =============================================================================
BEGIN;

SET LOCAL lock_timeout = '5s';

DO $pre$
DECLARE
  v_bad text;
BEGIN
  IF pg_catalog.to_regprocedure('public.get_report_watermark_v3(uuid)') IS NULL THEN
    RAISE EXCEPTION '027: migrations 002-021 must be applied first.';
  END IF;
  IF pg_catalog.to_regclass('demo_private.demo_business') IS NOT NULL THEN
    RAISE EXCEPTION '027: already applied; refusing to re-apply.';
  END IF;
  -- One pre-request hook per project: never overwrite somebody else's.
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_db_role_setting AS s
    JOIN pg_catalog.pg_roles AS r ON r.oid = s.setrole
    CROSS JOIN LATERAL pg_catalog.unnest(s.setconfig) AS c(setting)
    WHERE r.rolname = 'authenticator' AND c.setting LIKE 'pgrst.db_pre_request=%'
  ) THEN
    RAISE EXCEPTION '027: authenticator already has a pgrst.db_pre_request hook.';
  END IF;

  -- A view runs with its owner's rights unless it is security_invoker, so it
  -- would skip every demo policy. Follow each API view down to what it reads.
  -- Materialized views and foreign tables cannot apply row security at all, and
  -- a SECURITY DEFINER function called inside a view skips it too.
  WITH RECURSIVE reach(oid) AS (
    SELECT c.oid
    FROM pg_catalog.pg_class AS c
    JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
    WHERE n.nspname IN ('public', 'graphql_public') AND c.relkind IN ('v', 'm', 'f')
    UNION
    SELECT d.refobjid
    FROM reach AS r
    JOIN pg_catalog.pg_rewrite AS w ON w.ev_class = r.oid
    JOIN pg_catalog.pg_depend AS d
      ON d.classid = 'pg_catalog.pg_rewrite'::regclass AND d.objid = w.oid
     AND d.refclassid = 'pg_catalog.pg_class'::regclass
  )
  SELECT pg_catalog.string_agg(c.oid::regclass::text, ', ' ORDER BY c.oid::regclass::text)
  INTO v_bad
  FROM reach AS r
  JOIN pg_catalog.pg_class AS c ON c.oid = r.oid
  WHERE c.relkind IN ('m', 'f')
     OR (c.relkind = 'v' AND (
          NOT EXISTS (
            SELECT 1 FROM pg_catalog.pg_options_to_table(c.reloptions) AS o
            WHERE o.option_name = 'security_invoker' AND o.option_value::boolean)
          OR EXISTS (
            SELECT 1
            FROM pg_catalog.pg_rewrite AS w
            JOIN pg_catalog.pg_depend AS d
              ON d.classid = 'pg_catalog.pg_rewrite'::regclass AND d.objid = w.oid
             AND d.refclassid = 'pg_catalog.pg_proc'::regclass
            JOIN pg_catalog.pg_proc AS p ON p.oid = d.refobjid
            WHERE w.ev_class = c.oid AND p.prosecdef)));
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '027: these views can bypass row level security: %.', v_bad;
  END IF;
END
$pre$;

-- ---- 1. Registry of the demo business (not exposed by the API) --------------
CREATE SCHEMA demo_private;
REVOKE ALL ON SCHEMA demo_private FROM PUBLIC, anon, authenticated;

CREATE TABLE demo_private.demo_business (
  only_one boolean PRIMARY KEY DEFAULT true CHECK (only_one),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE
);
ALTER TABLE demo_private.demo_business ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON demo_private.demo_business FROM PUBLIC, anon, authenticated;

-- ---- 2. Who is asking ---------------------------------------------------------
CREATE FUNCTION public.is_anonymous_request()
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT COALESCE((auth.jwt() ->> 'is_anonymous')::boolean, false);
$$;

-- The demo business for this caller, or NULL. The auth.users check ends access
-- as soon as an email or phone is added, even while the old token still says
-- "anonymous".
CREATE FUNCTION public.demo_viewer_business_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT d.business_id
  FROM demo_private.demo_business AS d
  JOIN public.businesses AS b ON b.id = d.business_id
  WHERE b.is_active
    AND b.archived_at IS NULL
    AND public.is_anonymous_request()
    AND public.is_retailer()
    AND EXISTS (
      SELECT 1
      FROM auth.users AS u
      WHERE u.id = auth.uid()
        AND u.is_anonymous
        AND COALESCE(u.email, '') = ''
        AND COALESCE(u.email_change, '') = ''
        AND COALESCE(u.phone, '') = ''
        AND COALESCE(u.phone_change, '') = ''
    );
$$;
ALTER FUNCTION public.demo_viewer_business_id() OWNER TO postgres;

REVOKE ALL ON FUNCTION public.is_anonymous_request(), public.demo_viewer_business_id()
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_anonymous_request(), public.demo_viewer_business_id()
  TO authenticated, service_role;

-- ---- 3. Write blockers ---------------------------------------------------------
CREATE FUNCTION public.block_anonymous_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF public.is_anonymous_request() THEN
    RAISE EXCEPTION 'This is a read-only demo.'
      USING ERRCODE = '42501', HINT = 'demo_read_only';
  END IF;
  RETURN NULL;
END;
$$;

-- Other signed-in accounts (for example a real investor) cannot add to the
-- demo business either. The demo owner and database scripts still can.
CREATE FUNCTION public.block_outsider_demo_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1
    FROM demo_private.demo_business AS d
    JOIN public.businesses AS b ON b.id = d.business_id
    WHERE d.business_id = NEW.business_id
      AND b.owner_user_id IS DISTINCT FROM auth.uid()
  ) THEN
    RAISE EXCEPTION 'The demo business does not accept requests.'
      USING ERRCODE = '42501', HINT = 'demo_read_only';
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.block_outsider_demo_write() OWNER TO postgres;

REVOKE ALL ON FUNCTION public.block_anonymous_write(), public.block_outsider_demo_write()
  FROM PUBLIC, anon, authenticated, service_role;

-- ---- 4. Triggers and RLS on every public table ---------------------------------
DO $tables$
DECLARE
  t record;
  v_scope text;
BEGIN
  FOR t IN
    SELECT c.oid, c.relname, c.relrowsecurity,
      EXISTS (SELECT 1 FROM pg_catalog.pg_attribute AS a
              WHERE a.attrelid = c.oid AND a.attname = 'business_id' AND NOT a.attisdropped) AS has_business,
      pg_catalog.has_any_column_privilege('authenticated', c.oid, 'SELECT') AS readable
    FROM pg_catalog.pg_class AS c
    JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
    ORDER BY c.relname
  LOOP
    IF NOT t.relrowsecurity THEN
      RAISE EXCEPTION '027: public.% has no row level security.', t.relname;
    END IF;

    -- Fires even for writes made inside SECURITY DEFINER functions.
    EXECUTE pg_catalog.format(
      'CREATE TRIGGER trg_demo_read_only BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.%I '
      'FOR EACH STATEMENT EXECUTE FUNCTION public.block_anonymous_write()', t.relname);

    EXECUTE pg_catalog.format(
      'CREATE POLICY demo_anon_no_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated '
      'WITH CHECK (NOT (SELECT public.is_anonymous_request()))', t.relname);
    EXECUTE pg_catalog.format(
      'CREATE POLICY demo_anon_no_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated '
      'USING (NOT (SELECT public.is_anonymous_request()))', t.relname);
    EXECUTE pg_catalog.format(
      'CREATE POLICY demo_anon_no_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated '
      'USING (NOT (SELECT public.is_anonymous_request()))', t.relname);

    v_scope := CASE
      WHEN t.relname = 'businesses' THEN 'id = (SELECT public.demo_viewer_business_id())'
      WHEN t.relname = 'profiles' THEN 'id = (SELECT auth.uid())'
      WHEN t.relname = 'inventory_units' THEN 'true'
      WHEN t.has_business THEN 'business_id = (SELECT public.demo_viewer_business_id())'
    END;
    IF v_scope IS NULL THEN
      RAISE EXCEPTION '027: no demo scope rule for public.%.', t.relname;
    END IF;

    -- Ceiling: whatever other policies allow, an anonymous session sees no more.
    EXECUTE pg_catalog.format(
      'CREATE POLICY demo_anon_scope ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated '
      'USING (NOT (SELECT public.is_anonymous_request()) OR %s)', t.relname, v_scope);

    -- Grant: demo viewers may read the demo business rows of tables the app reads.
    IF t.readable AND (t.has_business OR t.relname = 'businesses') THEN
      EXECUTE pg_catalog.format(
        'CREATE POLICY demo_viewer_select ON public.%I FOR SELECT TO authenticated USING (%s)',
        t.relname, v_scope);
    END IF;
  END LOOP;
END
$tables$;

DO $outsiders$
BEGIN
  IF pg_catalog.to_regclass('public.investor_interest_requests') IS NOT NULL THEN
    CREATE TRIGGER trg_demo_outsider_write BEFORE INSERT ON public.investor_interest_requests
      FOR EACH ROW EXECUTE FUNCTION public.block_outsider_demo_write();
  END IF;
END
$outsiders$;

-- ---- 5. Let demo viewers run the read-only report functions --------------------
-- Each function checks "b.owner_user_id = auth.uid()" exactly once. Only that
-- predicate is widened; the rest of the body is kept byte for byte.
DO $reads$
DECLARE
  v_name text;
  v_oid oid;
  v_def text;
  v_old constant text := 'b.owner_user_id = auth.uid()';
  v_new constant text := '(b.owner_user_id = auth.uid() OR b.id = public.demo_viewer_business_id())';
BEGIN
  FOREACH v_name IN ARRAY ARRAY[
    'public.get_report_watermark(uuid)',
    'public.get_report_watermark_v2(uuid)',
    'public.get_report_watermark_v3(uuid)',
    'public.get_production_cost_breakdown(uuid,date,date,bigint,bigint)',
    'public.get_ml_weekly_sales_history(uuid,integer)'
  ] LOOP
    v_oid := pg_catalog.to_regprocedure(v_name);
    IF v_oid IS NULL THEN
      IF v_name LIKE '%get_ml_weekly_sales_history%' THEN
        CONTINUE; -- migration 024 is optional
      END IF;
      RAISE EXCEPTION '027: % not found.', v_name;
    END IF;

    SELECT pg_catalog.pg_get_functiondef(v_oid) INTO v_def;
    IF (pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_old, '')))
       <> pg_catalog.length(v_old) THEN
      RAISE EXCEPTION '027: expected exactly one ownership check in %.', v_name;
    END IF;
    IF (SELECT p.provolatile FROM pg_catalog.pg_proc AS p WHERE p.oid = v_oid) = 'v' THEN
      RAISE EXCEPTION '027: % is not a read-only function.', v_name;
    END IF;

    EXECUTE pg_catalog.replace(v_def, v_old, v_new);
  END LOOP;
END
$reads$;

-- ---- 6. API requests from anonymous sessions run read-only ---------------------
-- Covers tables, views and functions added later, too.
CREATE FUNCTION public.demo_pre_request()
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF COALESCE((auth.jwt() ->> 'is_anonymous')::boolean, false) THEN
    PERFORM pg_catalog.set_config('transaction_read_only', 'on', true);
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.demo_pre_request() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.demo_pre_request() TO anon, authenticated, service_role;

ALTER ROLE authenticator SET pgrst.db_pre_request = 'public.demo_pre_request';

-- ---- 7. Anonymous users cannot use the Auth API to add contact details ----------
-- Auth sends the email-change message BEFORE it saves the change, so rejecting
-- the save alone would still send it. Two steps are needed:
--   * at sign-in, email_change_sent_at is set far in the future, so Auth's own
--     "sent too recently" check refuses before anything is sent;
--   * Auth clears that value first when a password is sent along, and that
--     write is refused here, again before anything is sent.
-- Both rely on how Supabase Auth behaves (checked with GoTrue v2.200.0), so
-- repeat the attempt on the hosted project after applying. Only Auth's own role
-- is restricted; database administrators and normal accounts are not.
CREATE FUNCTION public.block_anonymous_contact_change()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.is_anonymous THEN
      NEW.email_change_sent_at := TIMESTAMPTZ '9999-01-01 00:00:00+00';
    END IF;
  ELSIF OLD.is_anonymous AND current_user = 'supabase_auth_admin' AND (
       NEW.is_anonymous IS DISTINCT FROM OLD.is_anonymous
    OR NEW.encrypted_password IS DISTINCT FROM OLD.encrypted_password
    OR NEW.email_change_sent_at IS DISTINCT FROM OLD.email_change_sent_at
    OR COALESCE(NEW.email, '') <> ''
    OR COALESCE(NEW.email_change, '') <> ''
    OR COALESCE(NEW.phone, '') <> ''
    OR COALESCE(NEW.phone_change, '') <> ''
  ) THEN
    RAISE EXCEPTION 'Demo visitors cannot add an email, phone or password.'
      USING ERRCODE = '42501', HINT = 'demo_read_only';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.block_anonymous_contact_change()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_demo_no_anon_contact BEFORE INSERT OR UPDATE ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.block_anonymous_contact_change();

COMMIT;

NOTIFY pgrst, 'reload config';
NOTIFY pgrst, 'reload schema';
