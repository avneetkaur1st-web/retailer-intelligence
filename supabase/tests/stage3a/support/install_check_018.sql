-- support/install_check_018.sql - PINNED. Runs twice in the transaction of install-018:
-- right after the locks (013 to 017 installed, 018 absent) and as its last step (all six
-- installed). Changes nothing. The counts are those of state.sql, state_3c.sql, state_017.sql and state_018.sql.
DO $check$
DECLARE
  v_actual text;
  v_expects text := pg_catalog.current_setting('rtguard.install018_expects', true);
  v_found integer;
  v_found_015 integer;
  v_found_016 integer;
  v_found_017 integer;
  v_found_018 integer;
BEGIN
  IF pg_catalog.current_setting('rtguard.install018_txid', true) IS DISTINCT FROM pg_catalog.txid_current()::text
     OR v_expects IS NULL OR v_expects NOT IN ('installed017', 'installed018') THEN
    RAISE EXCEPTION 'RTGRD install-018: the locks of install_gate_018.sql are not confirmed' USING ERRCODE = 'RTGRD';
  END IF;
  SELECT c.system_identifier::text INTO v_actual FROM pg_catalog.pg_control_system() AS c;
  IF v_actual IS DISTINCT FROM '7719508020808222182'
     OR v_actual IS DISTINCT FROM pg_catalog.current_setting('rtguard.expected_sysid', true)
     OR current_user <> 'postgres' OR pg_catalog.current_database() <> 'postgres' THEN
    RAISE EXCEPTION 'RTGRD install-018: connected server is NOT the pinned test project' USING ERRCODE = 'RTGRD';
  END IF;
  IF pg_catalog.to_regnamespace('rt_ref') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS c
       WHERE c.conname IN ('rt_s3a_refuse_cost', 'rt_s3b_refuse_received')) THEN
    RAISE EXCEPTION 'RTGRD install-018: test residue or a reference schema is present' USING ERRCODE = 'RTGRD';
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

  SELECT
    (SELECT pg_catalog.count(*) FROM pg_catalog.pg_class AS c
      WHERE c.relnamespace = 'public'::regnamespace
        AND c.relname IN ('product_recipes', 'product_recipe_materials', 'production_runs', 'production_run_materials',
                          'production_reversals', 'idx_inventory_movements_production_unique', 'idx_cost_change_production'))
    + (SELECT pg_catalog.count(*) FROM pg_catalog.pg_proc AS p
        WHERE p.pronamespace = 'public'::regnamespace
          AND p.proname IN ('save_product_recipe', 'record_production', 'reverse_production', 'production_run_result',
                            'production_reversal_result', 'check_production_movements', 'check_production_cost_history',
                            'prevent_production_line_mutation'))
    + (SELECT pg_catalog.count(*) FROM pg_catalog.pg_trigger AS t
        WHERE NOT t.tgisinternal
          AND t.tgname IN ('production_run_complete', 'production_reversal_complete', 'production_cost_history_matches'))
  INTO v_found_016;

  SELECT
    (SELECT pg_catalog.count(*) FROM pg_catalog.pg_class AS c
      WHERE c.relnamespace = 'public'::regnamespace
        AND c.relname IN ('production_run_wastage', 'idx_production_run_wastage_product'))
    + (SELECT pg_catalog.count(*) FROM pg_catalog.pg_attribute AS a
        WHERE a.attrelid = pg_catalog.to_regclass('public.production_runs')
          AND a.attname = 'wastage_cost' AND NOT a.attisdropped)
    + (SELECT pg_catalog.count(*) FROM pg_catalog.pg_proc AS p
        WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'record_production_v2')
    + (SELECT pg_catalog.count(*) FROM pg_catalog.pg_trigger AS t
        WHERE NOT t.tgisinternal
          AND t.tgname IN ('trg_prevent_run_wastage_mutation', 'trg_prevent_run_wastage_truncate'))
  INTO v_found_017;

  SELECT
    (SELECT pg_catalog.count(*) FROM pg_catalog.pg_class AS c
      WHERE c.relnamespace = 'public'::regnamespace
        AND c.relname IN ('production_corrections', 'production_correction_materials', 'idx_production_correction_materials_product',
                          'idx_inventory_movements_correction_unique', 'idx_cost_change_correction'))
    + (SELECT pg_catalog.count(*) FROM pg_catalog.pg_proc AS p
        WHERE p.pronamespace = 'public'::regnamespace
          AND p.proname IN ('correct_production', 'production_correction_result', 'check_production_correction'))
    + (SELECT pg_catalog.count(*) FROM pg_catalog.pg_trigger AS t
        WHERE NOT t.tgisinternal
          AND t.tgname IN ('trg_prevent_correction_mutation', 'trg_prevent_correction_truncate',
                           'trg_prevent_correction_material_mutation', 'trg_prevent_correction_material_truncate',
                           'production_correction_complete', 'production_correction_cost_matches'))
  INTO v_found_018;

  IF v_found <> 20 OR v_found_015 <> 25 OR v_found_016 <> 18 OR v_found_017 <> 6
     OR v_found_018 <> (CASE v_expects WHEN 'installed017' THEN 0 ELSE 14 END) THEN
    RAISE EXCEPTION 'RTGRD install-018: unexpected migration state (013/014: % of 20, 015: % of 25, 016: % of 18, 017: % of 6, 018: % of 14), wanted %',
      v_found, v_found_015, v_found_016, v_found_017, v_found_018, v_expects USING ERRCODE = 'RTGRD';
  END IF;
  RAISE NOTICE 'RT_INSTALL018_STATE_%', v_expects;
END
$check$;
