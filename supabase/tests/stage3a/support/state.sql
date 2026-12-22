-- support/state.sql - PINNED, READ-ONLY. Run in its own session before the first test,
-- after every test and on exit. Checks the server identity, then reports whether
-- the object NAMES of migrations 013 to 015 are absent, installed, only3a (013 and 014 without 015) or partial.
-- The definitions behind the names are compared by T01 (attestation.py).
SET SESSION default_transaction_read_only = on;
SELECT pg_catalog.set_config('rtguard.expected_sysid', :'rt_expected_sysid', false) AS rt_expected_sysid_loaded;

DO $s3a$
DECLARE
  v_actual text;
  v_found integer;
  v_found_015 integer;
  v_table text;
  v_residue bigint;
BEGIN
  IF pg_catalog.current_setting('transaction_read_only') <> 'on' OR current_user <> 'postgres' THEN
    RAISE EXCEPTION 'RTGRD state: must run read-only as postgres' USING ERRCODE = 'RTGRD';
  END IF;
  SELECT c.system_identifier::text INTO v_actual FROM pg_catalog.pg_control_system() AS c;
  IF v_actual IS DISTINCT FROM pg_catalog.current_setting('rtguard.expected_sysid') THEN
    RAISE EXCEPTION 'RTGRD state: connected server is NOT the pinned test project' USING ERRCODE = 'RTGRD';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS c WHERE c.conname IN ('rt_s3a_refuse_cost', 'rt_s3b_refuse_received')) THEN
    RAISE EXCEPTION 'RTGRD state: a test constraint was left behind' USING ERRCODE = 'RTGRD';
  END IF;
  IF pg_catalog.to_regnamespace('rt_ref') IS NOT NULL THEN
    RAISE EXCEPTION 'RTGRD state: the reference schema of the attestation was left behind' USING ERRCODE = 'RTGRD';
  END IF;

  SELECT
    (SELECT pg_catalog.count(*) FROM pg_catalog.pg_attribute AS a
      WHERE NOT a.attisdropped
        AND ((a.attrelid = 'public.products'::regclass AND a.attname IN ('cost_revision', 'cost_updated_at'))
          OR (a.attrelid = 'public.inventory_movements'::regclass
              AND a.attname IN ('movement_seq', 'idempotency_key', 'reference_type', 'reverses_movement_id'))))
    + (SELECT pg_catalog.count(*) FROM pg_catalog.pg_class AS c
        WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
          AND c.relname IN ('inventory_import_batches', 'product_cost_changes'))
    + (SELECT pg_catalog.count(*) FROM pg_catalog.pg_proc AS p
        WHERE p.pronamespace = 'public'::regnamespace
          AND p.proname IN ('track_product_cost_revision', 'guard_inventory_movement_insert', 'write_product_cost_change',
                            'check_product_cost_transition', 'check_import_movement_batch', 'check_cost_change_revision_reached',
                            'adjust_inventory_stock_v2', 'import_inventory_batch_v2', 'update_product_unit_cost',
                            'queue_reorder_item', 'amend_reorder_item', 'transition_reorder_item'))
  INTO v_found;

  SELECT
    (SELECT pg_catalog.count(*) FROM pg_catalog.pg_attribute AS a
      WHERE NOT a.attisdropped
        AND ((a.attrelid = 'public.reorder_queue_items'::regclass AND a.attname IN ('received_quantity','received_quantity_known'))
          OR (a.attrelid = 'public.businesses'::regclass AND a.attname = 'business_model')
          OR (a.attrelid = 'public.products'::regclass AND a.attname IN ('product_classification','stock_unit_code','pos_eligible'))
          OR (a.attrelid = 'public.inventory_movements'::regclass AND a.attname = 'stock_receipt_id')))
    + (SELECT pg_catalog.count(*) FROM pg_catalog.pg_class AS c
        WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relname IN ('stock_receipts','inventory_units','product_purchase_units'))
    + (SELECT pg_catalog.count(*) FROM pg_catalog.pg_proc AS p
        WHERE p.pronamespace = 'public'::regnamespace
          AND p.proname IN ('stock_receipt_result', 'save_stock_receipt', 'record_stock_receipt', 'receive_reorder_item_v2',
            'receipt_stock_quantity','record_stock_receipt_internal','receive_reorder_item_v2_internal',
            'guard_product_classification_unit','set_business_model','configure_inventory_product',
            'define_product_purchase_unit','guard_sale_product_classification','check_receipt_cost_history'))
  INTO v_found_015;

  -- Additional residue checks for Stage 3A/3B append-only objects. Dynamic
  -- queries only run for existing relations; test namespace is the same as
  -- the pinned Stage 9 residue checker.
  FOREACH v_table IN ARRAY ARRAY['inventory_import_batches','product_cost_changes','stock_receipts','product_purchase_units'] LOOP
    IF pg_catalog.to_regclass('public.' || v_table) IS NOT NULL THEN
      EXECUTE pg_catalog.format(
        'SELECT count(*) FROM public.%I WHERE id::text LIKE ''9a1e5000-%%'' OR business_id::text LIKE ''9a1e5000-%%'' OR created_by::text LIKE ''9a1e5000-%%''',
        v_table) INTO v_residue;
      IF v_residue <> 0 THEN
        RAISE EXCEPTION 'RTGRD state: residue in % (% rows)', v_table, v_residue USING ERRCODE='RTGRD';
      END IF;
    END IF;
  END LOOP;

  RAISE NOTICE 'S3A_STATE=%', CASE
    WHEN v_found = 0 AND v_found_015 = 0 THEN 'absent'
    WHEN v_found = 20 AND v_found_015 = 0 THEN 'only3a'
    WHEN v_found = 20 AND v_found_015 = 25 THEN 'installed'
    ELSE 'partial'
  END;
END
$s3a$;
