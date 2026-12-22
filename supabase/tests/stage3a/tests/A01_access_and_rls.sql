-- A01_access_and_rls | each owner reads only their own history; nobody writes it directly
DO $t$
BEGIN
  IF current_setting('plpgsql.check_asserts') IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'plpgsql.check_asserts is off, so ASSERT would check nothing' USING ERRCODE = 'P0004';
  END IF;
  ASSERT current_setting('rtest.harness_txid', true) = txid_current()::text
    AND now() < statement_timestamp() AND current_user = 'postgres', 'run this file through run_tests.sh';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $t$
BEGIN
  PERFORM public.adjust_inventory_stock_v2('9a1e5000-0000-4000-8000-000000000a01', '9a1e5000-0000-4000-8000-000000000301', 5, 'restock', 'Before');
  PERFORM public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000a02', 42, 'Supplier raised price');
  PERFORM public.import_inventory_batch_v2('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000a03', '[{"sku":"TEST-SOAP","productName":"Test","category":"Test Grocery","unitLabel":"units","unitCost":"19","sellingPrice":"25","currentStock":"8"}]'::jsonb, 'overwrite', false);
END
$t$;

DO $t$
DECLARE
  v_state text;
  v_msg text;
  v_hint text;
BEGIN
  ASSERT (SELECT count(*) = 2 AND bool_and(c.business_id = '9a1e5000-0000-4000-8000-000000000201') FROM public.product_cost_changes AS c), 'the owner reads both cost changes';
  ASSERT (SELECT count(*) = 1 FROM public.inventory_import_batches WHERE idempotency_key = '9a1e5000-0000-4000-8000-000000000a03'), 'the owner reads the import';
  BEGIN
    INSERT INTO public.product_cost_changes (business_id, product_id, cost_revision_before, cost_revision_after, unit_cost_before, unit_cost_after, change_source, source_reference_id) VALUES ('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', 8, 9, 1, 2, 'inventory_import', '9a1e5000-0000-4000-8000-000000000a09');
    ASSERT false, 'INSERT product_cost_changes: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'INSERT product_cost_changes: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.product_cost_changes SET reason = NULL;
    ASSERT false, 'UPDATE product_cost_changes: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'UPDATE product_cost_changes: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    DELETE FROM public.product_cost_changes;
    ASSERT false, 'DELETE product_cost_changes: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'DELETE product_cost_changes: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    TRUNCATE public.product_cost_changes;
    ASSERT false, 'TRUNCATE product_cost_changes: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'TRUNCATE product_cost_changes: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.inventory_import_batches SET added_count = 0;
    ASSERT false, 'UPDATE inventory_import_batches: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'UPDATE inventory_import_batches: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    DELETE FROM public.inventory_import_batches;
    ASSERT false, 'DELETE inventory_import_batches: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'DELETE inventory_import_batches: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    TRUNCATE public.inventory_import_batches;
    ASSERT false, 'TRUNCATE inventory_import_batches: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'TRUNCATE inventory_import_batches: got ' || v_state || ' ' || v_msg;
  END;
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000102","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $t$
DECLARE
  v_state text;
  v_msg text;
  v_hint text;
BEGIN
  ASSERT (SELECT count(*) = 0 FROM public.product_cost_changes), 'another owner: product_cost_changes';
  ASSERT (SELECT count(*) = 0 FROM public.inventory_import_batches WHERE idempotency_key = '9a1e5000-0000-4000-8000-000000000a03'), 'another owner: inventory_import_batches';
  BEGIN
    PERFORM public.adjust_inventory_stock_v2('9a1e5000-0000-4000-8000-000000000a05', '9a1e5000-0000-4000-8000-000000000301', 1, 'restock', NULL);
    ASSERT false, 'stock of another owner: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Product not found or access denied.', 'stock of another owner: got ' || v_state || ' ' || v_msg;
  END;
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000103","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $t$
DECLARE
  v_state text;
  v_msg text;
  v_hint text;
BEGIN
  ASSERT (SELECT count(*) = 0 FROM public.product_cost_changes), 'investor: product_cost_changes';
  ASSERT (SELECT count(*) = 0 FROM public.inventory_import_batches WHERE idempotency_key = '9a1e5000-0000-4000-8000-000000000a03'), 'investor: inventory_import_batches';
  BEGIN
    PERFORM public.adjust_inventory_stock_v2('9a1e5000-0000-4000-8000-000000000a05', '9a1e5000-0000-4000-8000-000000000301', 1, 'restock', NULL);
    ASSERT false, 'investor adjusts: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Authenticated retailer account required.', 'investor adjusts: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.import_inventory_batch_v2('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000a05', '[]'::jsonb);
    ASSERT false, 'investor imports: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Authenticated retailer account required.', 'investor imports: got ' || v_state || ' ' || v_msg;
  END;
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
SET LOCAL ROLE anon;
DO $t$
DECLARE
  v_state text;
  v_msg text;
  v_hint text;
BEGIN
  BEGIN
    PERFORM 1 FROM public.product_cost_changes;
    ASSERT false, 'anon reads costs: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'anon reads costs: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM 1 FROM public.inventory_import_batches;
    ASSERT false, 'anon reads imports: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'anon reads imports: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.adjust_inventory_stock_v2('9a1e5000-0000-4000-8000-000000000a05', '9a1e5000-0000-4000-8000-000000000301', 1, 'restock', NULL);
    ASSERT false, 'anon adjusts: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'anon adjusts: got ' || v_state || ' ' || v_msg;
  END;
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
SET LOCAL ROLE service_role;
DO $t$
DECLARE
  v_state text;
  v_msg text;
  v_hint text;
BEGIN
  BEGIN
    INSERT INTO public.product_cost_changes (business_id, product_id, cost_revision_before, cost_revision_after, unit_cost_before, unit_cost_after, change_source, source_reference_id) VALUES ('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', 8, 9, 1, 2, 'inventory_import', '9a1e5000-0000-4000-8000-000000000a09');
    ASSERT false, 'INSERT product_cost_changes: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'INSERT product_cost_changes: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.product_cost_changes SET reason = NULL;
    ASSERT false, 'UPDATE product_cost_changes: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'UPDATE product_cost_changes: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    DELETE FROM public.product_cost_changes;
    ASSERT false, 'DELETE product_cost_changes: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'DELETE product_cost_changes: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    TRUNCATE public.product_cost_changes;
    ASSERT false, 'TRUNCATE product_cost_changes: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'TRUNCATE product_cost_changes: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.inventory_import_batches SET added_count = 0;
    ASSERT false, 'UPDATE inventory_import_batches: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'UPDATE inventory_import_batches: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    DELETE FROM public.inventory_import_batches;
    ASSERT false, 'DELETE inventory_import_batches: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'DELETE inventory_import_batches: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    TRUNCATE public.inventory_import_batches;
    ASSERT false, 'TRUNCATE inventory_import_batches: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'TRUNCATE inventory_import_batches: got ' || v_state || ' ' || v_msg;
  END;
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE A01_access_and_rls';
END
$t$;
