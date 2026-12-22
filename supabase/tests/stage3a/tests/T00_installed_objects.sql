-- T00_installed_objects | objects, owners, settings and grants of 013, 014 and 015 (runs first)
DO $t$
BEGIN
  IF current_setting('plpgsql.check_asserts') IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'plpgsql.check_asserts is off, so ASSERT would check nothing' USING ERRCODE = 'P0004';
  END IF;
  ASSERT current_setting('rtest.harness_txid', true) = txid_current()::text
    AND now() < statement_timestamp() AND current_user = 'postgres', 'run this file through run_tests.sh';
END
$t$;

DO $t$
DECLARE
  c_rpcs constant text[] := ARRAY[
    'public.adjust_inventory_stock(uuid,numeric,text,text)',
    'public.receive_reorder_item(uuid,numeric,text)',
    'public.adjust_inventory_stock_v2(uuid,uuid,numeric,text,text)',
    'public.import_inventory_batch_v2(uuid,uuid,jsonb,text,boolean)',
    'public.queue_reorder_item(uuid,uuid,numeric,text)',
    'public.amend_reorder_item(uuid,uuid,text,numeric,text)',
    'public.transition_reorder_item(uuid,uuid,text,text)',
    'public.update_product_unit_cost(uuid,uuid,numeric,text)',
    'public.record_stock_receipt(uuid,uuid,numeric,text)',
    'public.receive_reorder_item_v2(uuid,uuid,numeric,text)',
    'public.record_stock_receipt(uuid,uuid,numeric,text,uuid,numeric)',
    'public.receive_reorder_item_v2(uuid,uuid,numeric,text,uuid,numeric)',
    'public.set_business_model(uuid,text)',
    'public.configure_inventory_product(uuid,text,text)',
    'public.define_product_purchase_unit(uuid,text,text,numeric)'
  ];
  c_triggers constant text[] := ARRAY[
    'products.trg_track_product_cost_revision',
    'products.products_cost_transition_logged',
    'inventory_movements.inventory_import_movement_batch_exists',
    'inventory_movements.trg_prevent_movement_mutation',
    'inventory_movements.trg_prevent_movement_truncate',
    'inventory_movements.trg_guard_inventory_movement_insert',
    'inventory_import_batches.trg_prevent_import_batch_mutation',
    'inventory_import_batches.trg_prevent_import_batch_truncate',
    'product_cost_changes.trg_prevent_cost_change_mutation',
    'product_cost_changes.trg_prevent_cost_change_truncate',
    'product_cost_changes.product_cost_changes_revision_reached',
    'stock_receipts.trg_prevent_stock_receipt_mutation',
    'stock_receipts.trg_prevent_stock_receipt_truncate',
    'stock_receipts.receipt_cost_history_matches',
    'product_cost_changes.cost_history_receipt_matches',
    'products.trg_stage3b_product_classification',
    'sale_items.trg_sale_product_classification',
    'product_purchase_units.trg_prevent_purchase_unit_mutation',
    'product_purchase_units.trg_prevent_purchase_unit_truncate',
    'reorder_queue_items.trg_protect_reorder_queue_columns'
  ];
  v_name text;
  v_role text;
BEGIN
  FOREACH v_name IN ARRAY c_rpcs LOOP
    ASSERT to_regprocedure(v_name) IS NOT NULL, v_name || ' is missing';
    ASSERT (SELECT p.prosecdef AND pg_get_userbyid(p.proowner) = 'postgres'
              AND p.proconfig @> ARRAY['search_path=""', 'lock_timeout=5s']
            FROM pg_proc AS p WHERE p.oid = to_regprocedure(v_name)), v_name || ': owner or settings';
    ASSERT has_function_privilege('authenticated', v_name, 'EXECUTE')
      AND NOT has_function_privilege('anon', v_name, 'EXECUTE'), v_name || ': grants';
  END LOOP;
  FOREACH v_name IN ARRAY c_rpcs LOOP
    ASSERT NOT has_function_privilege('service_role', v_name, 'EXECUTE'), v_name || ': service_role may not run it';
  END LOOP;
  FOREACH v_name IN ARRAY c_triggers LOOP
    ASSERT (SELECT count(*) = 1 FROM pg_trigger AS t
            WHERE t.tgrelid = to_regclass('public.' || split_part(v_name, '.', 1))
              AND t.tgname = split_part(v_name, '.', 2) AND t.tgenabled = 'O'), v_name || ' is missing or disabled';
  END LOOP;
  ASSERT (SELECT count(*) = 2 AND bool_and(t.tgdeferrable AND t.tginitdeferred)
          FROM pg_trigger AS t WHERE t.tgname IN ('product_cost_changes_revision_reached','products_cost_transition_logged')),
    'both revision checks must run at COMMIT';
  ASSERT (SELECT t.tgdeferrable AND NOT t.tginitdeferred FROM pg_trigger AS t WHERE t.tgrelid = 'public.inventory_movements'::regclass AND t.tgname = 'inventory_import_movement_batch_exists'), 'import movement check defaults immediate, V2 defers explicitly';
  ASSERT (SELECT p.prosecdef AND pg_get_userbyid(p.proowner) = 'postgres' AND p.proconfig @> ARRAY['search_path=""']
          FROM pg_proc AS p WHERE p.oid = to_regprocedure('public.check_cost_change_revision_reached()')), 'revision check: owner or settings';
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    ASSERT NOT has_function_privilege(v_role, 'public.check_cost_change_revision_reached()', 'EXECUTE'), 'revision check: ' || v_role || ' may not run it';
  END LOOP;
  FOREACH v_role IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    ASSERT NOT has_column_privilege(v_role, 'public.products', 'unit_cost', 'UPDATE, INSERT'), v_role || ': direct cost';
    ASSERT NOT has_column_privilege(v_role, 'public.products', 'cost_revision', 'UPDATE, INSERT'), v_role || ': direct revision';
    ASSERT NOT has_column_privilege(v_role, 'public.products', 'cost_updated_at', 'UPDATE, INSERT'), v_role || ': direct timestamp';
    ASSERT NOT has_table_privilege(v_role, 'public.reorder_queue_items', 'INSERT, UPDATE, DELETE, TRIGGER, TRUNCATE')
      AND NOT has_any_column_privilege(v_role, 'public.reorder_queue_items', 'INSERT, UPDATE'), v_role || ': direct reorder';
    ASSERT NOT has_table_privilege(v_role, 'public.products', 'TRIGGER'), v_role || ': product trigger grant';
    ASSERT NOT has_table_privilege(v_role, 'public.inventory_movements', 'INSERT, UPDATE, DELETE, TRIGGER, TRUNCATE'), v_role || ': direct movement';
    ASSERT NOT EXISTS (SELECT 1 FROM pg_proc AS p WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname IN ('import_inventory_batch','write_product_cost_change','check_product_cost_transition','check_import_movement_batch')
      AND has_function_privilege(v_role, p.oid, 'EXECUTE')), v_role || ': private mutation helper';
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['businesses', 'products', 'reorder_queue_items', 'inventory_movements'] LOOP
    ASSERT NOT has_table_privilege('service_role', 'public.' || v_name, 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER'),
      v_name || ': service_role has unexpected write privileges';
  END LOOP;
  ASSERT (SELECT count(*) = 4 AND bool_and(pg_get_userbyid(p.proowner) = 'postgres' AND p.proconfig @> ARRAY['search_path=""'])
    FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname IN ('import_inventory_batch','write_product_cost_change','check_product_cost_transition','check_import_movement_batch')), 'private helpers owner/search path';
  ASSERT (SELECT count(*) = 2 AND bool_and(pg_get_userbyid(p.proowner) = 'postgres' AND p.proconfig @> ARRAY['search_path=""'])
          FROM pg_proc AS p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('save_stock_receipt', 'stock_receipt_result')),
    'receipt helpers: missing, owner or settings';
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    ASSERT NOT EXISTS (SELECT 1 FROM pg_proc AS p WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname IN ('save_stock_receipt', 'stock_receipt_result','receipt_stock_quantity','record_stock_receipt_internal','receive_reorder_item_v2_internal','guard_sale_product_classification','guard_product_classification_unit','check_receipt_cost_history') AND has_function_privilege(v_role, p.oid, 'EXECUTE')),
      'receipt helpers: ' || v_role || ' may not run them';
  END LOOP;
  ASSERT (SELECT c.condeferrable AND c.condeferred FROM pg_constraint AS c
          WHERE c.conrelid = 'public.stock_receipts'::regclass AND c.conname = 'stock_receipts_movement_fk'),
    'the link from a receipt to its movement must be checked at COMMIT';
  ASSERT (SELECT NOT c.condeferrable AND c.convalidated FROM pg_constraint AS c
          WHERE c.conrelid = 'public.inventory_movements'::regclass AND c.conname = 'inventory_movements_stock_receipt_fk'),
    'the link from a movement to its receipt must be checked at once';
  ASSERT NOT has_column_privilege('authenticated', 'public.reorder_queue_items', 'received_quantity', 'INSERT, UPDATE'),
    'the app may not write received_quantity';
  ASSERT (SELECT a.attidentity = 'a' AND a.attnotnull FROM pg_attribute AS a
          WHERE a.attrelid = 'public.inventory_movements'::regclass AND a.attname = 'movement_seq'),
    'movement_seq must be GENERATED ALWAYS AS IDENTITY';
  FOREACH v_name IN ARRAY ARRAY['inventory_import_batches', 'product_cost_changes', 'stock_receipts', 'product_purchase_units', 'inventory_units'] LOOP
    ASSERT (SELECT c.relrowsecurity FROM pg_class AS c WHERE c.oid = to_regclass('public.' || v_name)), v_name || ': RLS is off';
    FOREACH v_role IN ARRAY ARRAY['authenticated', 'service_role'] LOOP
      ASSERT has_table_privilege(v_role, 'public.' || v_name, 'SELECT')
        AND NOT has_table_privilege(v_role, 'public.' || v_name, 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER'),
        v_name || ': ' || v_role || ' must only read';
    END LOOP;
    ASSERT NOT has_table_privilege('anon', 'public.' || v_name, 'SELECT, INSERT, UPDATE, DELETE'), v_name || ': anon has access';
  END LOOP;
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE T00_installed_objects';
END
$t$;
