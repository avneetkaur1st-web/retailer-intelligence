-- =============================================================================
-- T00  Mechanism probe (runs first; if it does not PASS, the run stops)
--
-- Proves, inside the runner's rolled-back transaction:
--   T00.1  fixtures loaded: auth.users insert worked and handle_new_user created
--          the 3 profiles with the right roles and emails;
--   T00.2  SET LOCAL request.jwt.claims + SET LOCAL ROLE authenticated give
--          current_user = authenticated and auth.uid() = U1; helper functions
--          see U1 as retailer and owner of BA only;
--   T00.3  empty claims give auth.uid() NULL;
--   T00.4  claims for U3 give an investor (not a retailer);
--   T00.5  SET LOCAL ROLE anon / service_role switch current_user;
--   T00.6  RESET ROLE returns to postgres with no JWT identity.
-- Cleanup: automatic (runner ROLLBACK).
-- =============================================================================

DO $t$
DECLARE
  chk record;
BEGIN
  FOR chk IN SELECT * FROM (VALUES
    ('T00.1 current_user is postgres', current_user = 'postgres', current_user::text),
    ('T00.1 auth.uid() is NULL', auth.uid() IS NULL, auth.uid()::text),
    ('T00.1 3 test profiles exist',
      (SELECT count(*) FROM public.profiles AS pf WHERE pf.id::text LIKE '9a1e5000-%') = 3,
      (SELECT count(*) FROM public.profiles AS pf WHERE pf.id::text LIKE '9a1e5000-%')::text),
    ('T00.1 U1 role retailer',
      (SELECT pf.role FROM public.profiles AS pf WHERE pf.id = '9a1e5000-0000-4000-8000-000000000101') = 'retailer',
      (SELECT pf.role FROM public.profiles AS pf WHERE pf.id = '9a1e5000-0000-4000-8000-000000000101')),
    ('T00.1 U2 role retailer',
      (SELECT pf.role FROM public.profiles AS pf WHERE pf.id = '9a1e5000-0000-4000-8000-000000000102') = 'retailer',
      (SELECT pf.role FROM public.profiles AS pf WHERE pf.id = '9a1e5000-0000-4000-8000-000000000102')),
    ('T00.1 U3 role investor',
      (SELECT pf.role FROM public.profiles AS pf WHERE pf.id = '9a1e5000-0000-4000-8000-000000000103') = 'investor',
      (SELECT pf.role FROM public.profiles AS pf WHERE pf.id = '9a1e5000-0000-4000-8000-000000000103')),
    ('T00.1 U1 email copied to profile',
      (SELECT pf.email FROM public.profiles AS pf WHERE pf.id = '9a1e5000-0000-4000-8000-000000000101')
        = 'retailer-a@ri-stage9.example.test',
      (SELECT pf.email FROM public.profiles AS pf WHERE pf.id = '9a1e5000-0000-4000-8000-000000000101')),
    ('T00.1 3 test businesses exist',
      (SELECT count(*) FROM public.businesses AS b WHERE b.id::text LIKE '9a1e5000-%') = 3,
      (SELECT count(*) FROM public.businesses AS b WHERE b.id::text LIKE '9a1e5000-%')::text),
    ('T00.1 8 test products exist',
      (SELECT count(*) FROM public.products AS p WHERE p.id::text LIKE '9a1e5000-%') = 8,
      (SELECT count(*) FROM public.products AS p WHERE p.id::text LIKE '9a1e5000-%')::text)
  ) AS c(label, ok, got)
  LOOP
    IF chk.ok IS NOT TRUE THEN
      RAISE EXCEPTION 'FAIL %: (got %)', chk.label, COALESCE(chk.got, 'NULL') USING ERRCODE = 'P0004';
    END IF;
  END LOOP;
  RAISE NOTICE 'PASS T00.1: fixtures loaded; signup trigger created 3 profiles';
END
$t$;

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;

DO $t$
DECLARE
  chk record;
BEGIN
  FOR chk IN SELECT * FROM (VALUES
    ('T00.2 current_user is authenticated', current_user = 'authenticated', current_user::text),
    ('T00.2 auth.uid() is U1', auth.uid() = '9a1e5000-0000-4000-8000-000000000101'::uuid, auth.uid()::text),
    ('T00.2 is_retailer() true', public.is_retailer() = true, public.is_retailer()::text),
    ('T00.2 owns BA', public.is_business_owner('9a1e5000-0000-4000-8000-000000000201') = true,
      public.is_business_owner('9a1e5000-0000-4000-8000-000000000201')::text),
    ('T00.2 does not own BB', public.is_business_owner('9a1e5000-0000-4000-8000-000000000202') = false,
      public.is_business_owner('9a1e5000-0000-4000-8000-000000000202')::text),
    ('T00.2 archived BX not owned (inactive)', public.is_business_owner('9a1e5000-0000-4000-8000-000000000203') = false,
      public.is_business_owner('9a1e5000-0000-4000-8000-000000000203')::text)
  ) AS c(label, ok, got)
  LOOP
    IF chk.ok IS NOT TRUE THEN
      RAISE EXCEPTION 'FAIL %: (got %)', chk.label, COALESCE(chk.got, 'NULL') USING ERRCODE = 'P0004';
    END IF;
  END LOOP;
  RAISE NOTICE 'PASS T00.2: claims + SET LOCAL ROLE give auth.uid() = U1 as authenticated';
END
$t$;

SET LOCAL request.jwt.claims = '';

DO $t$
BEGIN
  IF current_user <> 'authenticated' OR auth.uid() IS NOT NULL OR public.is_retailer() THEN
    RAISE EXCEPTION 'FAIL T00.3: expected authenticated / NULL uid / not retailer, got % / % / %',
      current_user, auth.uid(), public.is_retailer() USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS T00.3: empty claims give auth.uid() NULL';
END
$t$;

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000103","role":"authenticated"}';

DO $t$
BEGIN
  IF auth.uid() IS DISTINCT FROM '9a1e5000-0000-4000-8000-000000000103'::uuid
     OR public.current_user_role() IS DISTINCT FROM 'investor'
     OR public.is_retailer() THEN
    RAISE EXCEPTION 'FAIL T00.4: expected U3 investor, got % / % / retailer=%',
      auth.uid(), public.current_user_role(), public.is_retailer() USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS T00.4: claims for U3 give an investor';
END
$t$;

SET LOCAL ROLE anon;

DO $t$
BEGIN
  IF current_user <> 'anon' THEN
    RAISE EXCEPTION 'FAIL T00.5: expected anon, got %', current_user USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS T00.5a: SET LOCAL ROLE anon';
END
$t$;

SET LOCAL ROLE service_role;

DO $t$
BEGIN
  IF current_user <> 'service_role' THEN
    RAISE EXCEPTION 'FAIL T00.5: expected service_role, got %', current_user USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS T00.5b: SET LOCAL ROLE service_role';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';

DO $t$
BEGIN
  IF current_user <> 'postgres' OR auth.uid() IS NOT NULL
     OR COALESCE(current_setting('request.jwt.claim.sub', true), '') <> '' THEN
    RAISE EXCEPTION 'FAIL T00.6: expected postgres / NULL uid, got % / %', current_user, auth.uid()
      USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS T00.6: RESET ROLE returns to postgres';
  RAISE NOTICE 'PASS FILE T00_mechanism_probe';
END
$t$;
