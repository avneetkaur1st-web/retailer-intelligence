-- support/install_gate_3c.sql - PINNED. The first step of install-3c, inside the
-- transaction that then installs 016. Any failure here undoes everything.
-- install_check_3c.sql must follow: it checks identity and state again under the locks.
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
    RAISE EXCEPTION 'RTGRD install-3c: connected server is NOT the pinned test project' USING ERRCODE = 'RTGRD';
  END IF;
  IF current_user <> 'postgres' OR pg_catalog.current_database() <> 'postgres' THEN
    RAISE EXCEPTION 'RTGRD install-3c: must run as postgres in the database postgres' USING ERRCODE = 'RTGRD';
  END IF;
  IF pg_catalog.current_setting('transaction_read_only') <> 'off'
     OR pg_catalog.now() >= pg_catalog.statement_timestamp() THEN
    RAISE EXCEPTION 'RTGRD install-3c: requires one explicit read-write transaction' USING ERRCODE = 'RTGRD';
  END IF;
END
$gate$;

-- The locks of rollback_ddl_gate_3c.sql, and the tables that the reference copy of
-- 013 to 016 (attestation_3c.py) points to with a foreign key. Each lock may wait up
-- to lock_timeout. They are held until the transaction ends.
LOCK TABLE ONLY public.profiles IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE ONLY public.businesses IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE ONLY public.reorder_queue_items IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE ONLY public.products IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE ONLY public.inventory_movements IN ACCESS EXCLUSIVE MODE;
LOCK TABLE ONLY public.product_cost_changes IN ACCESS EXCLUSIVE MODE;
LOCK TABLE ONLY public.stock_receipts IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE ONLY public.product_purchase_units IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE ONLY public.inventory_units IN SHARE ROW EXCLUSIVE MODE;

DO $locked$
BEGIN
  -- Transaction-local markers. They only order the steps of this transaction;
  -- the checks themselves always read the catalog.
  PERFORM pg_catalog.set_config('rtguard.install3c_txid', pg_catalog.txid_current()::text, true);
  PERFORM pg_catalog.set_config('rtguard.install3c_expects', 'installed', true);
  RAISE NOTICE 'RT_INSTALL3C_LOCKED';
END
$locked$;
