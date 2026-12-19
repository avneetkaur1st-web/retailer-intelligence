-- =============================================================================
-- T00  Stage 10 mechanism probe (runs first; if it does not PASS, the run stops)
--
-- Proves, inside the runner's rolled-back transaction:
--   T00.1  fixtures loaded: auth.users insert worked and handle_new_user created
--          the 4 Stage 10 profiles with the right roles and emails; 3 businesses;
--   T00.2  the DDL rollback probe created by the preamble is visible here (the
--          separate residue session must then NOT see it: that check is in
--          lib/residue_check.sql and gates PASS);
--   T00.3  the recorded mode matches the database: baseline = none of the 15
--          Stage 10 tables exist; draft = all 15 exist (from the 005 draft body);
--   T00.4  SET LOCAL request.jwt.claims + SET LOCAL ROLE authenticated give
--          auth.uid() = U1; is_business_owner: BA true, BB false, BX (archived)
--          false;
--   T00.5  empty claims give auth.uid() NULL;
--   T00.6  claims for U3 give an investor; claims for U4 give a retailer who
--          owns none of BA, BB, BX;
--   T00.7  SET LOCAL ROLE anon / service_role switch current_user;
--   T00.8  RESET ROLE returns to postgres with no JWT identity.
-- Cleanup: automatic (runner ROLLBACK).
-- =============================================================================

DO $t$
DECLARE
  chk record;
BEGIN
  FOR chk IN SELECT * FROM (VALUES
    ('T00.1 current_user is postgres', current_user = 'postgres', current_user::text),
    ('T00.1 auth.uid() is NULL', auth.uid() IS NULL, auth.uid()::text),
    ('T00.1 4 Stage 10 profiles exist',
      (SELECT count(*) FROM public.profiles AS pf WHERE pf.id::text LIKE '9a1e5100-%') = 4,
      (SELECT count(*) FROM public.profiles AS pf WHERE pf.id::text LIKE '9a1e5100-%')::text),
    ('T00.1 U1 role retailer',
      (SELECT pf.role FROM public.profiles AS pf WHERE pf.id = '9a1e5100-0000-4000-8000-000000000101') = 'retailer',
      (SELECT pf.role FROM public.profiles AS pf WHERE pf.id = '9a1e5100-0000-4000-8000-000000000101')),
    ('T00.1 U2 role retailer',
      (SELECT pf.role FROM public.profiles AS pf WHERE pf.id = '9a1e5100-0000-4000-8000-000000000102') = 'retailer',
      (SELECT pf.role FROM public.profiles AS pf WHERE pf.id = '9a1e5100-0000-4000-8000-000000000102')),
    ('T00.1 U3 role investor',
      (SELECT pf.role FROM public.profiles AS pf WHERE pf.id = '9a1e5100-0000-4000-8000-000000000103') = 'investor',
      (SELECT pf.role FROM public.profiles AS pf WHERE pf.id = '9a1e5100-0000-4000-8000-000000000103')),
    ('T00.1 U4 role retailer',
      (SELECT pf.role FROM public.profiles AS pf WHERE pf.id = '9a1e5100-0000-4000-8000-000000000104') = 'retailer',
      (SELECT pf.role FROM public.profiles AS pf WHERE pf.id = '9a1e5100-0000-4000-8000-000000000104')),
    ('T00.1 U1 email copied to profile',
      (SELECT pf.email FROM public.profiles AS pf WHERE pf.id = '9a1e5100-0000-4000-8000-000000000101')
        = 'retailer-a@ri-stage10.example.test',
      (SELECT pf.email FROM public.profiles AS pf WHERE pf.id = '9a1e5100-0000-4000-8000-000000000101')),
    ('T00.1 3 Stage 10 businesses exist',
      (SELECT count(*) FROM public.businesses AS b WHERE b.id::text LIKE '9a1e5100-%') = 3,
      (SELECT count(*) FROM public.businesses AS b WHERE b.id::text LIKE '9a1e5100-%')::text),
    ('T00.2 DDL rollback probe visible in this transaction',
      to_regclass('public.rt10_ddl_probe') IS NOT NULL,
      COALESCE(to_regclass('public.rt10_ddl_probe')::text, 'missing'))
  ) AS c(label, ok, got)
  LOOP
    IF chk.ok IS NOT TRUE THEN
      RAISE EXCEPTION 'FAIL %: (got %)', chk.label, COALESCE(chk.got, 'NULL') USING ERRCODE = 'P0004';
    END IF;
  END LOOP;
  RAISE NOTICE 'PASS T00.1: fixtures loaded; signup trigger created 4 profiles';
  RAISE NOTICE 'PASS T00.2: DDL rollback probe visible inside the test transaction';
END
$t$;

DO $t$
DECLARE
  v_mode text := COALESCE(current_setting('rtest.stage10_mode', true), '');
  v_present integer;
BEGIN
  SELECT count(*) INTO v_present
  FROM unnest(ARRAY[
    'business_staff_counters', 'employees', 'employee_compensation',
    'attendance_entries', 'attendance_day_marks', 'payroll_runs', 'payroll_lines',
    'payroll_line_segments', 'payroll_adjustments', 'salary_payments',
    'salary_payment_reversals', 'staff_expenses', 'business_expense_refunds',
    'reimbursement_payments', 'reimbursement_payment_reversals'
  ]) AS t(name)
  WHERE to_regclass('public.' || t.name) IS NOT NULL;

  IF v_mode = 'baseline' AND v_present <> 0 THEN
    RAISE EXCEPTION 'FAIL T00.3: baseline mode but % Stage 10 table(s) exist', v_present USING ERRCODE = 'P0004';
  ELSIF v_mode = 'draft' AND v_present <> 15 THEN
    RAISE EXCEPTION 'FAIL T00.3: draft mode but only % of 15 Stage 10 tables exist', v_present USING ERRCODE = 'P0004';
  ELSIF v_mode NOT IN ('baseline', 'draft') THEN
    RAISE EXCEPTION 'FAIL T00.3: unknown mode %', v_mode USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS T00.3: mode % matches the database (% of 15 Stage 10 tables)', v_mode, v_present;
END
$t$;

SET LOCAL request.jwt.claims = '{"sub":"9a1e5100-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;

DO $t$
DECLARE
  chk record;
BEGIN
  FOR chk IN SELECT * FROM (VALUES
    ('T00.4 current_user is authenticated', current_user = 'authenticated', current_user::text),
    ('T00.4 auth.uid() is U1', auth.uid() = '9a1e5100-0000-4000-8000-000000000101'::uuid, auth.uid()::text),
    ('T00.4 is_retailer() true', public.is_retailer() = true, public.is_retailer()::text),
    ('T00.4 owns BA', public.is_business_owner('9a1e5100-0000-4000-8000-000000000201') = true,
      public.is_business_owner('9a1e5100-0000-4000-8000-000000000201')::text),
    ('T00.4 does not own BB', public.is_business_owner('9a1e5100-0000-4000-8000-000000000202') = false,
      public.is_business_owner('9a1e5100-0000-4000-8000-000000000202')::text),
    ('T00.4 archived BX not owned (inactive)', public.is_business_owner('9a1e5100-0000-4000-8000-000000000203') = false,
      public.is_business_owner('9a1e5100-0000-4000-8000-000000000203')::text)
  ) AS c(label, ok, got)
  LOOP
    IF chk.ok IS NOT TRUE THEN
      RAISE EXCEPTION 'FAIL %: (got %)', chk.label, COALESCE(chk.got, 'NULL') USING ERRCODE = 'P0004';
    END IF;
  END LOOP;
  RAISE NOTICE 'PASS T00.4: claims + SET LOCAL ROLE give auth.uid() = U1 as authenticated';
END
$t$;

SET LOCAL request.jwt.claims = '';

DO $t$
BEGIN
  IF current_user <> 'authenticated' OR auth.uid() IS NOT NULL OR public.is_retailer() THEN
    RAISE EXCEPTION 'FAIL T00.5: expected authenticated / NULL uid / not retailer, got % / % / %',
      current_user, auth.uid(), public.is_retailer() USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS T00.5: empty claims give auth.uid() NULL';
END
$t$;

SET LOCAL request.jwt.claims = '{"sub":"9a1e5100-0000-4000-8000-000000000103","role":"authenticated"}';

DO $t$
BEGIN
  IF auth.uid() IS DISTINCT FROM '9a1e5100-0000-4000-8000-000000000103'::uuid
     OR public.current_user_role() IS DISTINCT FROM 'investor'
     OR public.is_retailer() THEN
    RAISE EXCEPTION 'FAIL T00.6: expected U3 investor, got % / % / retailer=%',
      auth.uid(), public.current_user_role(), public.is_retailer() USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS T00.6a: claims for U3 give an investor';
END
$t$;

SET LOCAL request.jwt.claims = '{"sub":"9a1e5100-0000-4000-8000-000000000104","role":"authenticated"}';

DO $t$
BEGIN
  IF auth.uid() IS DISTINCT FROM '9a1e5100-0000-4000-8000-000000000104'::uuid
     OR NOT public.is_retailer()
     OR public.is_business_owner('9a1e5100-0000-4000-8000-000000000201')
     OR public.is_business_owner('9a1e5100-0000-4000-8000-000000000202')
     OR public.is_business_owner('9a1e5100-0000-4000-8000-000000000203') THEN
    RAISE EXCEPTION 'FAIL T00.6: expected U4 retailer owning nothing, got % / retailer=%',
      auth.uid(), public.is_retailer() USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS T00.6b: claims for U4 give a retailer who owns no business';
END
$t$;

SET LOCAL ROLE anon;

DO $t$
BEGIN
  IF current_user <> 'anon' THEN
    RAISE EXCEPTION 'FAIL T00.7: expected anon, got %', current_user USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS T00.7a: SET LOCAL ROLE anon';
END
$t$;

SET LOCAL ROLE service_role;

DO $t$
BEGIN
  IF current_user <> 'service_role' THEN
    RAISE EXCEPTION 'FAIL T00.7: expected service_role, got %', current_user USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS T00.7b: SET LOCAL ROLE service_role';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';

DO $t$
BEGIN
  IF current_user <> 'postgres' OR auth.uid() IS NOT NULL
     OR COALESCE(current_setting('request.jwt.claim.sub', true), '') <> '' THEN
    RAISE EXCEPTION 'FAIL T00.8: expected postgres / NULL uid, got % / %', current_user, auth.uid()
      USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS T00.8: RESET ROLE returns to postgres';
  RAISE NOTICE 'PASS FILE T00_mechanism_probe';
END
$t$;
