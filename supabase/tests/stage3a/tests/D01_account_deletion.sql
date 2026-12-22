-- D01_account_deletion | deleting an account keeps all history and clears only the user reference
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
  v_id uuid;
BEGIN
  PERFORM public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', NULL, NULL);
  v_id := (public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000302', NULL, NULL)->>'id')::uuid;
  PERFORM public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'queued', 'cancelled');
  v_id := (public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000303', 5, NULL)->>'id')::uuid;
  PERFORM public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'queued', 'ordered');
  PERFORM public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a04', v_id, 2, 'First part');
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  PERFORM set_config('rtest.before', md5(jsonb_build_object(
    'movements', (SELECT jsonb_agg(to_jsonb(m) - 'created_by' ORDER BY m.id) FROM public.inventory_movements AS m),
    'costs', (SELECT jsonb_agg(to_jsonb(c) - 'created_by' ORDER BY c.id) FROM public.product_cost_changes AS c),
    'imports', (SELECT jsonb_agg(to_jsonb(b) - 'created_by' ORDER BY b.id) FROM public.inventory_import_batches AS b),
    'receipts', (SELECT jsonb_agg(to_jsonb(s) - 'created_by' ORDER BY s.id) FROM public.stock_receipts AS s),
    'reorders', (SELECT jsonb_agg(to_jsonb(q) - 'queued_by' ORDER BY q.id) FROM public.reorder_queue_items AS q),
    'products', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.products AS p)
  )::text), true);
  DELETE FROM auth.users WHERE id = '9a1e5000-0000-4000-8000-000000000101';
  ASSERT FOUND, 'the account must be deleted';
  ASSERT NOT EXISTS (SELECT 1 FROM public.profiles AS p WHERE p.id = '9a1e5000-0000-4000-8000-000000000101'), 'the profile must be gone';
  ASSERT (SELECT b.owner_user_id IS NULL AND NOT b.is_active AND b.archived_at IS NOT NULL FROM public.businesses AS b WHERE b.id = '9a1e5000-0000-4000-8000-000000000201'), 'the shop must be archived';
  ASSERT current_setting('rtest.before') = md5(jsonb_build_object(
    'movements', (SELECT jsonb_agg(to_jsonb(m) - 'created_by' ORDER BY m.id) FROM public.inventory_movements AS m),
    'costs', (SELECT jsonb_agg(to_jsonb(c) - 'created_by' ORDER BY c.id) FROM public.product_cost_changes AS c),
    'imports', (SELECT jsonb_agg(to_jsonb(b) - 'created_by' ORDER BY b.id) FROM public.inventory_import_batches AS b),
    'receipts', (SELECT jsonb_agg(to_jsonb(s) - 'created_by' ORDER BY s.id) FROM public.stock_receipts AS s),
    'reorders', (SELECT jsonb_agg(to_jsonb(q) - 'queued_by' ORDER BY q.id) FROM public.reorder_queue_items AS q),
    'products', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.products AS p)
  )::text), 'something other than the user references changed';
  ASSERT (SELECT count(*) >= 7 AND bool_and(m.created_by IS NULL) FROM public.inventory_movements AS m WHERE m.business_id = '9a1e5000-0000-4000-8000-000000000201'), 'movements';
  ASSERT (SELECT count(*) = 2 AND bool_and(c.created_by IS NULL) FROM public.product_cost_changes AS c WHERE c.business_id = '9a1e5000-0000-4000-8000-000000000201'), 'cost changes';
  ASSERT (SELECT count(*) = 1 AND bool_and(b.created_by IS NULL) FROM public.inventory_import_batches AS b
          WHERE b.idempotency_key = '9a1e5000-0000-4000-8000-000000000a03'), 'operation batch survives anonymisation exactly once';
  ASSERT (SELECT count(*) >= 1 AND bool_and(b.created_by IS NULL) FROM public.inventory_import_batches AS b WHERE b.business_id = '9a1e5000-0000-4000-8000-000000000201'), 'imports';
  ASSERT (SELECT count(*) = 1 AND bool_and(s.created_by IS NULL) FROM public.stock_receipts AS s WHERE s.business_id = '9a1e5000-0000-4000-8000-000000000201'), 'receipts';
  ASSERT (SELECT count(*) = 3 AND bool_and(q.queued_by IS NULL) FROM public.reorder_queue_items AS q WHERE q.business_id = '9a1e5000-0000-4000-8000-000000000201'), 'reorders, also a finished and a partly received one';
  ASSERT (SELECT bool_and(m.created_by = '9a1e5000-0000-4000-8000-000000000102') FROM public.inventory_movements AS m WHERE m.business_id = '9a1e5000-0000-4000-8000-000000000202'), 'the other owner keeps their reference';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE D01_account_deletion';
END
$t$;
