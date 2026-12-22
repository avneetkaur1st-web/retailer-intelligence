-- support/install_check_3b.sql - PINNED. Runs twice in the transaction of install-3b:
-- right after the locks (013 and 014 installed, 015 absent) and as its last step
-- (all three installed). Changes nothing. The two counts are those of state.sql.
DO $check$
DECLARE
  v_actual text;
  v_expects text := pg_catalog.current_setting('rtguard.install3b_expects', true);
  v_found integer;
  v_found_015 integer;
BEGIN
  IF pg_catalog.current_setting('rtguard.install3b_txid', true) IS DISTINCT FROM pg_catalog.txid_current()::text
     OR v_expects IS NULL OR v_expects NOT IN ('only3a', 'installed') THEN
    RAISE EXCEPTION 'RTGRD install-3b: the locks of install_gate_3b.sql are not confirmed' USING ERRCODE = 'RTGRD';
  END IF;
  SELECT c.system_identifier::text INTO v_actual FROM pg_catalog.pg_control_system() AS c;
  IF v_actual IS DISTINCT FROM '7719508020808222182'
     OR v_actual IS DISTINCT FROM pg_catalog.current_setting('rtguard.expected_sysid', true)
     OR current_user <> 'postgres' OR pg_catalog.current_database() <> 'postgres' THEN
    RAISE EXCEPTION 'RTGRD install-3b: connected server is NOT the pinned test project' USING ERRCODE = 'RTGRD';
  END IF;
  IF pg_catalog.to_regnamespace('rt_ref') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS c
       WHERE c.conname IN ('rt_s3a_refuse_cost', 'rt_s3b_refuse_received')) THEN
    RAISE EXCEPTION 'RTGRD install-3b: test residue or a reference schema is present' USING ERRCODE = 'RTGRD';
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

  IF v_found <> 20 OR v_found_015 <> (CASE v_expects WHEN 'only3a' THEN 0 ELSE 25 END) THEN
    RAISE EXCEPTION 'RTGRD install-3b: unexpected migration state (013/014: % of 20, 015: % of 25), wanted %',
      v_found, v_found_015, v_expects USING ERRCODE = 'RTGRD';
  END IF;
  RAISE NOTICE 'RT_INSTALL3B_STATE_%', v_expects;
END
$check$;
