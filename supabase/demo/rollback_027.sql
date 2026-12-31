-- Removes everything 027 and seed_demo.sql added to the database structure.
-- The demo business and its data stay, as do all real accounts and data.
--
-- Without 027 an anonymous user is an ordinary signed-in user that could create
-- and edit its own business. So, in this order:
--   1. Turn "Allow anonymous sign-ins" OFF. A script cannot check this setting.
--   2. Run remove_all_anonymous_users.sql.
--   3. Wait for the access token lifetime (1 hour unless changed).
--   4. Run this script. It refuses while any anonymous user exists.
BEGIN;

DO $guard$
BEGIN
  IF EXISTS (SELECT 1 FROM auth.users WHERE is_anonymous) THEN
    RAISE EXCEPTION 'Rollback refused: anonymous users still exist.'
      USING HINT = 'Turn anonymous sign-ins off, then run remove_all_anonymous_users.sql.';
  END IF;
END
$guard$;

ALTER ROLE authenticator RESET pgrst.db_pre_request;
DROP FUNCTION public.demo_pre_request();

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT schemaname, tablename, policyname FROM pg_catalog.pg_policies
           WHERE schemaname = 'public' AND policyname LIKE 'demo\_%'
  LOOP
    EXECUTE pg_catalog.format('DROP POLICY %I ON %I.%I', r.policyname, r.schemaname, r.tablename);
  END LOOP;
  FOR r IN SELECT c.relname, t.tgname FROM pg_catalog.pg_trigger AS t
           JOIN pg_catalog.pg_class AS c ON c.oid = t.tgrelid
           WHERE t.tgname IN ('trg_demo_read_only', 'trg_demo_outsider_write')
  LOOP
    EXECUTE pg_catalog.format('DROP TRIGGER %I ON public.%I', r.tgname, r.relname);
  END LOOP;
  FOR r IN SELECT p.oid, pg_catalog.pg_get_functiondef(p.oid) AS def FROM pg_catalog.pg_proc AS p
           WHERE p.pronamespace = 'public'::regnamespace
             AND p.prosrc LIKE '%OR b.id = public.demo_viewer_business_id())%'
  LOOP
    EXECUTE pg_catalog.replace(r.def,
      '(b.owner_user_id = auth.uid() OR b.id = public.demo_viewer_business_id())',
      'b.owner_user_id = auth.uid()');
  END LOOP;
END
$$;

DROP TRIGGER IF EXISTS trg_demo_no_anon_contact ON auth.users;
DROP FUNCTION IF EXISTS public.block_anonymous_contact_change();
DROP FUNCTION public.block_anonymous_write();
DROP FUNCTION public.block_outsider_demo_write();
DROP FUNCTION public.demo_viewer_business_id();
DROP FUNCTION public.is_anonymous_request();
DROP FUNCTION IF EXISTS demo_private.add_sales(uuid, uuid, date, date);
DROP FUNCTION IF EXISTS demo_private.set_low_stock(uuid, uuid);
DROP TABLE demo_private.demo_business;
DROP SCHEMA demo_private;

COMMIT;

NOTIFY pgrst, 'reload config';
NOTIFY pgrst, 'reload schema';
