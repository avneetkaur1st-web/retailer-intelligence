-- =============================================================================
-- lib/preamble.sql  -  RUNNER-OWNED, SHA-256 PINNED in run_tests.sh.
-- Not a test file; never include from a test.
--
-- Opens the ONE transaction that every Stage 9 test runs in, and arms the guards
-- that make an accidental commit impossible. run_tests.sh runs, in a single
-- psql session (ON_ERROR_STOP=1):
--   preamble.sql -> fixtures.sql -> <test>.sql -> epilogue.sql
-- and then lib/residue_check.sql in a SEPARATE read-only session.
--
-- Required psql variable:  -v rt_expected_sysid=<pinned system identifier>
-- (if it is missing, psql cannot substitute it and the next statement fails).
--
-- Guard 0  Server identity: the connected cluster's system_identifier must equal
--          the pinned test-project value. Checked BEFORE the transaction opens.
-- Guard 1  Session default is read-only. If anything ends this transaction early
--          (stray COMMIT/ROLLBACK), every later statement runs in a READ ONLY
--          transaction and any write fails with SQLSTATE 25006.
-- Guard 2  Commit tripwire. A deferred foreign key on two TEMP tables is violated
--          on purpose. Deferred constraints are checked only at COMMIT (and
--          PREPARE TRANSACTION), so any commit attempt raises 23503 on
--          rt_trip_fk and the whole transaction is rolled back.
-- Guard 3  The transaction id is recorded (rtguard.txid for the epilogue,
--          rtest.harness_txid for the fixtures gate).
-- Guard 4  Start-state checks: running as postgres with BYPASSRLS, no JWT
--          claims, auth.uid() NULL, and no leftover synthetic rows.
-- Guard failures use SQLSTATE RTGRD; run_tests.sh stops the whole run on them.
-- =============================================================================

SET SESSION default_transaction_read_only = on;
SET SESSION client_min_messages = notice;

-- Load the pinned identity (psql substitutes the variable; read-only statement).
SELECT pg_catalog.set_config('rtguard.expected_sysid', :'rt_expected_sysid', false) AS rt_expected_sysid_loaded;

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
  RAISE NOTICE 'RT_IDENTITY_OK';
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
BEGIN
  PERFORM pg_catalog.set_config('rtguard.txid', pg_catalog.txid_current()::text, true);
  PERFORM pg_catalog.set_config('rtest.harness_txid', pg_catalog.txid_current()::text, true);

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

  -- Same namespace predicates as lib/residue_check.sql.
  SELECT
      (SELECT pg_catalog.count(*) FROM auth.users AS u
        WHERE u.id::text LIKE '9a1e5000-%' OR u.email LIKE '%@ri-stage9.example.test')
    + (SELECT pg_catalog.count(*) FROM public.profiles AS p
        WHERE p.id::text LIKE '9a1e5000-%' OR p.email LIKE '%@ri-stage9.example.test')
    + (SELECT pg_catalog.count(*) FROM public.businesses AS b
        WHERE b.id::text LIKE '9a1e5000-%' OR b.owner_user_id::text LIKE '9a1e5000-%')
    + (SELECT pg_catalog.count(*) FROM public.products AS pr
        WHERE pr.id::text LIKE '9a1e5000-%' OR pr.business_id::text LIKE '9a1e5000-%')
    + (SELECT pg_catalog.count(*) FROM public.inventory_movements AS m
        WHERE m.id::text LIKE '9a1e5000-%' OR m.business_id::text LIKE '9a1e5000-%'
           OR m.product_id::text LIKE '9a1e5000-%' OR m.created_by::text LIKE '9a1e5000-%')
    + (SELECT pg_catalog.count(*) FROM public.sales AS s
        WHERE s.id::text LIKE '9a1e5000-%' OR s.business_id::text LIKE '9a1e5000-%'
           OR s.created_by::text LIKE '9a1e5000-%' OR s.idempotency_key::text LIKE '9a1e5000-%')
    + (SELECT pg_catalog.count(*) FROM public.sale_items AS si
        WHERE si.business_id::text LIKE '9a1e5000-%' OR si.product_id::text LIKE '9a1e5000-%')
    + (SELECT pg_catalog.count(*) FROM public.business_invoice_counters AS ic
        WHERE ic.business_id::text LIKE '9a1e5000-%')
    + (SELECT pg_catalog.count(*) FROM public.reorder_queue_items AS q
        WHERE q.business_id::text LIKE '9a1e5000-%' OR q.product_id::text LIKE '9a1e5000-%')
  INTO v_leftover;

  IF v_leftover <> 0 THEN
    RAISE EXCEPTION 'RTGRD preamble: % leftover synthetic row(s) found; a previous run was not rolled back', v_leftover
      USING ERRCODE = 'RTGRD';
  END IF;

  RAISE NOTICE 'RT_PREAMBLE_OK txid=%', pg_catalog.current_setting('rtguard.txid');
END
$rt_pre$;
