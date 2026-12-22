-- S04_append_only | history cannot be changed, deleted or truncated, even by postgres
DO $t$
BEGIN
  IF current_setting('plpgsql.check_asserts') IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'plpgsql.check_asserts is off, so ASSERT would check nothing' USING ERRCODE = 'P0004';
  END IF;
  ASSERT current_setting('rtest.harness_txid', true) = txid_current()::text
    AND now() < statement_timestamp() AND current_user = 'postgres', 'run this file through run_tests.sh';
END
$t$;

-- TRUNCATE comes first: PostgreSQL refuses it with another error while a table has rows
-- waiting for a check at COMMIT. CASCADE because movements and receipts name each other.
DO $t$
DECLARE
  v_state text;
  v_msg text;
  v_hint text;
BEGIN
  BEGIN
    TRUNCATE public.inventory_movements CASCADE;
    ASSERT false, 'inventory_movements truncate: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'inventory_movements is strictly append-only; updates, deletes and truncation are forbidden.', 'inventory_movements truncate: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    TRUNCATE public.stock_receipts CASCADE;
    ASSERT false, 'stock_receipts truncate: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE '% is strictly append-only; updates, deletes and truncation are forbidden.', 'stock_receipts truncate: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    TRUNCATE public.product_cost_changes;
    ASSERT false, 'product_cost_changes truncate: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'product_cost_changes is strictly append-only; updates, deletes and truncation are forbidden.', 'product_cost_changes truncate: got ' || v_state || ' ' || v_msg;
  END;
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

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
DECLARE
  v_state text;
  v_msg text;
  v_hint text;
BEGIN
  BEGIN
    UPDATE public.inventory_movements SET note = 'tampered' WHERE idempotency_key = '9a1e5000-0000-4000-8000-000000000a01';
    ASSERT false, 'inventory_movements update: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'inventory_movements is strictly append-only; updates, deletes and truncation are forbidden.', 'inventory_movements update: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    DELETE FROM public.inventory_movements WHERE idempotency_key = '9a1e5000-0000-4000-8000-000000000a01';
    ASSERT false, 'inventory_movements delete: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'inventory_movements is strictly append-only; updates, deletes and truncation are forbidden.', 'inventory_movements delete: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.inventory_movements SET created_by = NULL, created_at = now() - interval '1 day' WHERE idempotency_key = '9a1e5000-0000-4000-8000-000000000a01';
    ASSERT false, 'inventory_movements clears more than created_by: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'inventory_movements is strictly append-only; updates, deletes and truncation are forbidden.', 'inventory_movements clears more than created_by: got ' || v_state || ' ' || v_msg;
  END;
  UPDATE public.inventory_movements SET created_by = NULL WHERE idempotency_key = '9a1e5000-0000-4000-8000-000000000a01';
  ASSERT FOUND, 'inventory_movements: clearing created_by alone must work';
  BEGIN
    UPDATE public.inventory_movements SET created_by = '9a1e5000-0000-4000-8000-000000000101' WHERE idempotency_key = '9a1e5000-0000-4000-8000-000000000a01';
    ASSERT false, 'inventory_movements restores created_by: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'inventory_movements is strictly append-only; updates, deletes and truncation are forbidden.', 'inventory_movements restores created_by: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.product_cost_changes SET reason = 'tampered' WHERE idempotency_key = '9a1e5000-0000-4000-8000-000000000a02';
    ASSERT false, 'product_cost_changes update: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'product_cost_changes is strictly append-only; updates, deletes and truncation are forbidden.', 'product_cost_changes update: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    DELETE FROM public.product_cost_changes WHERE idempotency_key = '9a1e5000-0000-4000-8000-000000000a02';
    ASSERT false, 'product_cost_changes delete: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'product_cost_changes is strictly append-only; updates, deletes and truncation are forbidden.', 'product_cost_changes delete: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.product_cost_changes SET created_by = NULL, created_at = now() - interval '1 day' WHERE idempotency_key = '9a1e5000-0000-4000-8000-000000000a02';
    ASSERT false, 'product_cost_changes clears more than created_by: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'product_cost_changes is strictly append-only; updates, deletes and truncation are forbidden.', 'product_cost_changes clears more than created_by: got ' || v_state || ' ' || v_msg;
  END;
  UPDATE public.product_cost_changes SET created_by = NULL WHERE idempotency_key = '9a1e5000-0000-4000-8000-000000000a02';
  ASSERT FOUND, 'product_cost_changes: clearing created_by alone must work';
  BEGIN
    UPDATE public.product_cost_changes SET created_by = '9a1e5000-0000-4000-8000-000000000101' WHERE idempotency_key = '9a1e5000-0000-4000-8000-000000000a02';
    ASSERT false, 'product_cost_changes restores created_by: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'product_cost_changes is strictly append-only; updates, deletes and truncation are forbidden.', 'product_cost_changes restores created_by: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.inventory_import_batches SET added_count = added_count WHERE idempotency_key = '9a1e5000-0000-4000-8000-000000000a03';
    ASSERT false, 'inventory_import_batches update: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'inventory_import_batches is strictly append-only; updates, deletes and truncation are forbidden.', 'inventory_import_batches update: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    DELETE FROM public.inventory_import_batches WHERE idempotency_key = '9a1e5000-0000-4000-8000-000000000a03';
    ASSERT false, 'inventory_import_batches delete: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'inventory_import_batches is strictly append-only; updates, deletes and truncation are forbidden.', 'inventory_import_batches delete: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    TRUNCATE public.inventory_import_batches;
    ASSERT false, 'inventory_import_batches truncate: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'inventory_import_batches is strictly append-only; updates, deletes and truncation are forbidden.', 'inventory_import_batches truncate: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.inventory_import_batches SET created_by = NULL, created_at = now() - interval '1 day' WHERE idempotency_key = '9a1e5000-0000-4000-8000-000000000a03';
    ASSERT false, 'inventory_import_batches clears more than created_by: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'inventory_import_batches is strictly append-only; updates, deletes and truncation are forbidden.', 'inventory_import_batches clears more than created_by: got ' || v_state || ' ' || v_msg;
  END;
  UPDATE public.inventory_import_batches SET created_by = NULL WHERE idempotency_key = '9a1e5000-0000-4000-8000-000000000a03';
  ASSERT FOUND, 'inventory_import_batches: clearing created_by alone must work';
  BEGIN
    UPDATE public.inventory_import_batches SET created_by = '9a1e5000-0000-4000-8000-000000000101' WHERE idempotency_key = '9a1e5000-0000-4000-8000-000000000a03';
    ASSERT false, 'inventory_import_batches restores created_by: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'inventory_import_batches is strictly append-only; updates, deletes and truncation are forbidden.', 'inventory_import_batches restores created_by: got ' || v_state || ' ' || v_msg;
  END;
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE S04_append_only';
END
$t$;
