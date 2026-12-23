-- support/install_gate_019.sql - PINNED. The first step of install-019, inside the
-- transaction that then installs 005 to 012 and 019. Any failure here undoes everything.
-- install_check_019.sql must follow: it checks identity and state again under the locks.
SELECT pg_catalog.set_config('rtguard.expected_sysid', :'rt_expected_sysid', true) AS rt_expected_sysid_loaded;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';
SET LOCAL idle_in_transaction_session_timeout = '60s';

DO $gate$
DECLARE
  v_actual text;
BEGIN
  -- Before any lock is taken. The literal is the system identifier of the test
  -- project wpqhaudrhvbulfejmvkk; the runner's own value must be the same.
  SELECT c.system_identifier::text INTO v_actual FROM pg_catalog.pg_control_system() AS c;
  IF v_actual IS DISTINCT FROM '7719508020808222182'
     OR v_actual IS DISTINCT FROM pg_catalog.current_setting('rtguard.expected_sysid') THEN
    RAISE EXCEPTION 'RTGRD install-019: connected server is NOT the pinned test project' USING ERRCODE = 'RTGRD';
  END IF;
  IF current_user <> 'postgres' OR pg_catalog.current_database() <> 'postgres' THEN
    RAISE EXCEPTION 'RTGRD install-019: must run as postgres in the database postgres' USING ERRCODE = 'RTGRD';
  END IF;
  IF pg_catalog.current_setting('transaction_read_only') <> 'off'
     OR pg_catalog.now() >= pg_catalog.statement_timestamp() THEN
    RAISE EXCEPTION 'RTGRD install-019: requires one explicit read-write transaction' USING ERRCODE = 'RTGRD';
  END IF;
END
$gate$;

-- The locks of rollback_ddl_gate_019.sql: every older table that 005 to 012 and 019, or the reference
-- copy of attestation_019.py, point to with a foreign key or give a trigger. Each lock may wait up
-- to lock_timeout. They are held until the transaction ends. Reading stays possible until install_finish_019.sql.
LOCK TABLE ONLY public.profiles IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE ONLY public.businesses IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE ONLY public.production_runs IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE ONLY public.production_corrections IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE ONLY public.production_reversals IN SHARE ROW EXCLUSIVE MODE;

DO $locked$
BEGIN
  -- Transaction-local markers. They only order the steps of this transaction;
  -- the checks themselves always read the catalog.
  PERFORM pg_catalog.set_config('rtguard.install019_txid', pg_catalog.txid_current()::text, true);
  PERFORM pg_catalog.set_config('rtguard.install019_expects', 'installed018', true);
  RAISE NOTICE 'RT_INSTALL019_LOCKED';
END
$locked$;
