-- =============================================================================
-- lib/preamble.sql  -  RUNNER-OWNED, SHA-256 PINNED in ../run_tests.sh.
-- Not a test file; never include from a test.
--
-- Opens the ONE transaction that every Stage 10 test runs in and arms the
-- guards that make an accidental commit impossible. run_tests.sh runs, in a
-- single psql session (ON_ERROR_STOP=1):
--   preamble.sql -> [migration 005 draft body] -> fixtures.sql -> <test>.sql
--   -> epilogue.sql
-- and then lib/residue_check.sql in a SEPARATE read-only session.
--
-- Required psql variables:
--   -v rt_expected_sysid=<pinned system identifier>
--   -v rt10_mode=baseline|draft
-- (if one is missing, psql cannot substitute it and the statement fails).
--
-- Guard 0  Server identity: system_identifier must equal the pinned value.
--          Checked BEFORE the transaction opens.
-- Guard 1  Session default is read-only. If anything ends this transaction
--          early, every later write fails with SQLSTATE 25006.
-- Guard 2  Commit tripwire: a deliberately violated DEFERRED foreign key on two
--          TEMP tables. Any COMMIT (including one hidden in a migration draft)
--          raises 23503 on rt_trip_fk and rolls the whole transaction back.
-- Guard 3  The transaction id is recorded (rtguard.txid for the epilogue,
--          rtest.harness_txid for the fixtures gate).
-- Guard 4  Start-state checks: postgres with BYPASSRLS, no JWT claims,
--          auth.uid() NULL, no Stage 10 object already installed, no leftover
--          9a1e5100-... synthetic rows.
-- Guard 5  DDL rollback probe: public.rt10_ddl_probe is created here, inside
--          the transaction. T00 sees it; the separate residue session must
--          NOT see it afterwards. That proves table creation is rolled back,
--          which is what lets a migration 005 draft run without persisting.
-- Guard failures use SQLSTATE RTGRD; run_tests.sh stops the whole run on them.
-- =============================================================================

SET SESSION default_transaction_read_only = on;
SET SESSION client_min_messages = notice;

SELECT pg_catalog.set_config('rtguard.expected_sysid', :'rt_expected_sysid', false) AS rt_expected_sysid_loaded;
SELECT pg_catalog.set_config('rtguard.mode', :'rt10_mode', false) AS rt10_mode_loaded;

DO $rt_id$
DECLARE
  v_expected text := COALESCE(pg_catalog.current_setting('rtguard.expected_sysid', true), '');
  v_actual text;
BEGIN
  IF v_expected !~ '^[0-9]{10,20}$' THEN
    RAISE EXCEPTION 'RTGRD identity: no valid pinned system identifier was supplied'
      USING ERRCODE = 'RTGRD';
  END IF;
  BEGIN
    SELECT c.system_identifier::text INTO v_actual FROM pg_catalog.pg_control_system() AS c;
  EXCEPTION WHEN others THEN
    RAISE EXCEPTION 'RTGRD identity: cannot read pg_control_system() (%); refusing to continue', SQLERRM
      USING ERRCODE = 'RTGRD';
  END;
  IF v_actual IS DISTINCT FROM v_expected THEN
    RAISE EXCEPTION 'RTGRD identity: connected server is NOT the pinned test project'
      USING ERRCODE = 'RTGRD';
  END IF;
  IF pg_catalog.current_database() <> 'postgres' THEN
    RAISE EXCEPTION 'RTGRD identity: unexpected database %', pg_catalog.current_database()
      USING ERRCODE = 'RTGRD';
  END IF;
  IF COALESCE(pg_catalog.current_setting('rtguard.mode', true), '') NOT IN ('baseline', 'draft') THEN
    RAISE EXCEPTION 'RTGRD identity: rt10_mode must be baseline or draft'
      USING ERRCODE = 'RTGRD';
  END IF;
  RAISE NOTICE 'RT10_IDENTITY_OK';
END
$rt_id$;

BEGIN READ WRITE;

SET LOCAL statement_timeout = '120s';
SET LOCAL lock_timeout = '10s';
SET LOCAL idle_in_transaction_session_timeout = '300s';

CREATE TEMP TABLE rt_trip_parent (
  id integer PRIMARY KEY
);

CREATE TEMP TABLE rt_trip_child (
  parent_id integer NOT NULL,
  CONSTRAINT rt_trip_fk
    FOREIGN KEY (parent_id) REFERENCES rt_trip_parent (id)
    DEFERRABLE INITIALLY DEFERRED
);

-- Deliberately violates rt_trip_fk. The check is queued until COMMIT.
INSERT INTO rt_trip_child (parent_id) VALUES (1);

DO $rt_pre$
DECLARE
  v_leftover bigint;
  v_name text;
  v_stage10_objects constant text[] := ARRAY[
    'business_staff_counters', 'employees', 'employee_compensation',
    'attendance_entries', 'attendance_day_marks', 'payroll_runs', 'payroll_lines',
    'payroll_line_segments', 'payroll_adjustments', 'salary_payments',
    'salary_payment_reversals', 'staff_expenses', 'business_expense_refunds',
    'reimbursement_payments', 'reimbursement_payment_reversals',
    'v_employee_compensation_effective', 'v_payroll_employee_balances',
    'v_staff_expense_balances', 'v_attendance_day_conflicts',
    'rt10_ddl_probe'
  ];
BEGIN
  PERFORM pg_catalog.set_config('rtguard.txid', pg_catalog.txid_current()::text, true);
  PERFORM pg_catalog.set_config('rtest.harness_txid', pg_catalog.txid_current()::text, true);
  PERFORM pg_catalog.set_config('rtest.stage10_mode', pg_catalog.current_setting('rtguard.mode'), true);

  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION 'RTGRD preamble: must run as postgres, got %', current_user
      USING ERRCODE = 'RTGRD';
  END IF;

  IF NOT COALESCE((SELECT r.rolbypassrls FROM pg_catalog.pg_roles AS r WHERE r.rolname = current_user), false) THEN
    RAISE EXCEPTION 'RTGRD preamble: postgres lacks BYPASSRLS; leftover checks would be unreliable'
      USING ERRCODE = 'RTGRD';
  END IF;

  IF pg_catalog.current_setting('transaction_read_only') <> 'off' THEN
    RAISE EXCEPTION 'RTGRD preamble: test transaction is not READ WRITE'
      USING ERRCODE = 'RTGRD';
  END IF;

  IF COALESCE(pg_catalog.current_setting('request.jwt.claim.sub', true), '') <> ''
     OR COALESCE(pg_catalog.current_setting('request.jwt.claims', true), '') <> '' THEN
    RAISE EXCEPTION 'RTGRD preamble: JWT claim settings must be empty at start'
      USING ERRCODE = 'RTGRD';
  END IF;

  IF auth.uid() IS NOT NULL THEN
    RAISE EXCEPTION 'RTGRD preamble: auth.uid() must be NULL at start'
      USING ERRCODE = 'RTGRD';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint AS c
    WHERE c.conname = 'rt_trip_fk'
      AND c.condeferrable
      AND c.condeferred
      AND c.connamespace = pg_catalog.pg_my_temp_schema()
  ) OR (SELECT pg_catalog.count(*) FROM rt_trip_child) <> 1 THEN
    RAISE EXCEPTION 'RTGRD preamble: commit tripwire is not armed'
      USING ERRCODE = 'RTGRD';
  END IF;

  -- No Stage 10 table, view or probe may exist before the test starts:
  -- baseline and draft modes both require a database without migration 005.
  FOREACH v_name IN ARRAY v_stage10_objects LOOP
    IF pg_catalog.to_regclass('public.' || v_name) IS NOT NULL THEN
      RAISE EXCEPTION 'RTGRD preamble: public.% already exists; a Stage 10 object is installed or was left behind', v_name
        USING ERRCODE = 'RTGRD';
    END IF;
  END LOOP;

  -- Same namespace predicates as lib/residue_check.sql (Stage 10 namespace only).
  SELECT
      (SELECT pg_catalog.count(*) FROM auth.users AS u
        WHERE u.id::text LIKE '9a1e5100-%' OR u.email LIKE '%@ri-stage10.example.test')
    + (SELECT pg_catalog.count(*) FROM public.profiles AS p
        WHERE p.id::text LIKE '9a1e5100-%' OR p.email LIKE '%@ri-stage10.example.test')
    + (SELECT pg_catalog.count(*) FROM public.businesses AS b
        WHERE b.id::text LIKE '9a1e5100-%' OR b.owner_user_id::text LIKE '9a1e5100-%')
    + (SELECT pg_catalog.count(*) FROM public.products AS pr
        WHERE pr.id::text LIKE '9a1e5100-%' OR pr.business_id::text LIKE '9a1e5100-%')
    + (SELECT pg_catalog.count(*) FROM public.inventory_movements AS m
        WHERE m.id::text LIKE '9a1e5100-%' OR m.business_id::text LIKE '9a1e5100-%'
           OR m.product_id::text LIKE '9a1e5100-%' OR m.created_by::text LIKE '9a1e5100-%')
    + (SELECT pg_catalog.count(*) FROM public.sales AS s
        WHERE s.id::text LIKE '9a1e5100-%' OR s.business_id::text LIKE '9a1e5100-%'
           OR s.created_by::text LIKE '9a1e5100-%' OR s.idempotency_key::text LIKE '9a1e5100-%')
    + (SELECT pg_catalog.count(*) FROM public.sale_items AS si
        WHERE si.business_id::text LIKE '9a1e5100-%' OR si.product_id::text LIKE '9a1e5100-%')
    + (SELECT pg_catalog.count(*) FROM public.business_invoice_counters AS ic
        WHERE ic.business_id::text LIKE '9a1e5100-%')
    + (SELECT pg_catalog.count(*) FROM public.reorder_queue_items AS q
        WHERE q.business_id::text LIKE '9a1e5100-%' OR q.product_id::text LIKE '9a1e5100-%')
  INTO v_leftover;

  IF v_leftover <> 0 THEN
    RAISE EXCEPTION 'RTGRD preamble: % leftover Stage 10 synthetic row(s) found; a previous run was not rolled back', v_leftover
      USING ERRCODE = 'RTGRD';
  END IF;

  RAISE NOTICE 'RT10_PREAMBLE_OK txid=% mode=%', pg_catalog.current_setting('rtguard.txid'),
    pg_catalog.current_setting('rtguard.mode');
END
$rt_pre$;

-- Guard 5: DDL rollback probe (rolled back with everything else).
CREATE TABLE public.rt10_ddl_probe (
  id integer PRIMARY KEY
);
