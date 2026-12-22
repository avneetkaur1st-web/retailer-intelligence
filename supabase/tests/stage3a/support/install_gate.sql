-- support/install_gate.sql - PINNED. The first step of install-3a, inside the
-- transaction that then installs 013 and 014. Any failure here undoes everything.
SELECT pg_catalog.set_config('rtguard.expected_sysid', :'rt_expected_sysid', true) AS rt_expected_sysid_loaded;

SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '120s';
SET LOCAL idle_in_transaction_session_timeout = '300s';

DO $gate$
DECLARE
  v_actual text;
BEGIN
  SELECT c.system_identifier::text INTO v_actual FROM pg_catalog.pg_control_system() AS c;
  IF v_actual IS DISTINCT FROM pg_catalog.current_setting('rtguard.expected_sysid') THEN
    RAISE EXCEPTION 'RTGRD install: connected server is NOT the pinned test project' USING ERRCODE = 'RTGRD';
  END IF;
  IF current_user <> 'postgres' OR pg_catalog.current_database() <> 'postgres' THEN
    RAISE EXCEPTION 'RTGRD install: must run as postgres in the database postgres' USING ERRCODE = 'RTGRD';
  END IF;
  IF pg_catalog.current_setting('transaction_read_only') <> 'off'
     OR pg_catalog.now() >= pg_catalog.statement_timestamp() THEN
    RAISE EXCEPTION 'RTGRD install: requires one explicit read-write transaction' USING ERRCODE = 'RTGRD';
  END IF;
END
$gate$;

-- Quiet, disposable target only. Serialize competing installers and hold the
-- existing parent/stock relations until COMMIT, following the lock hierarchy.
LOCK TABLE public.profiles, public.businesses, public.reorder_queue_items,
  public.products, public.inventory_movements IN ACCESS EXCLUSIVE MODE;

DO $absent$
BEGIN
  -- Recheck the state inside this transaction, after taking the locks, rather
  -- than trusting only the runner's earlier read-only connection.
  IF pg_catalog.to_regnamespace('rt_ref') IS NOT NULL
     OR pg_catalog.to_regclass('public.inventory_import_batches') IS NOT NULL
     OR pg_catalog.to_regclass('public.product_cost_changes') IS NOT NULL
     OR pg_catalog.to_regclass('public.stock_receipts') IS NOT NULL
     OR pg_catalog.to_regclass('public.inventory_movements_movement_seq_seq') IS NOT NULL
     OR EXISTS (
       SELECT 1 FROM pg_catalog.pg_attribute AS a
       WHERE NOT a.attisdropped AND (
         (a.attrelid = 'public.products'::regclass AND a.attname IN ('cost_revision', 'cost_updated_at'))
         OR (a.attrelid = 'public.inventory_movements'::regclass AND a.attname IN
           ('movement_seq', 'idempotency_key', 'reference_type', 'reverses_movement_id', 'stock_receipt_id'))
         OR (a.attrelid = 'public.reorder_queue_items'::regclass AND a.attname = 'received_quantity')))
     OR EXISTS (
       SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.pronamespace = 'public'::regnamespace
         AND p.proname IN ('track_product_cost_revision', 'guard_inventory_movement_insert', 'write_product_cost_change',
           'check_product_cost_transition', 'check_import_movement_batch', 'check_cost_change_revision_reached',
           'adjust_inventory_stock_v2', 'import_inventory_batch_v2', 'update_product_unit_cost',
           'queue_reorder_item', 'amend_reorder_item', 'transition_reorder_item',
           'stock_receipt_result', 'save_stock_receipt', 'record_stock_receipt', 'receive_reorder_item_v2'))
     OR EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS c
       WHERE c.conname IN ('rt_s3a_refuse_cost', 'rt_s3b_refuse_received')) THEN
    RAISE EXCEPTION 'RTGRD install: Stage 3 objects or test residue present; refusing to install' USING ERRCODE = 'RTGRD';
  END IF;
  -- Distinct from the rollback-test gate. Only the installer can use its own
  -- attestation/cleanup path; ordinary test fixtures are not loaded here.
  PERFORM pg_catalog.set_config('rtguard.install_txid', pg_catalog.txid_current()::text, true);
  RAISE NOTICE 'RT_INSTALL_GATE_OK';
END
$absent$;
