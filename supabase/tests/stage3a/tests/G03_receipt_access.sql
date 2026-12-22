-- G03_receipt_access | receipts belong to one shop, only trusted functions write them, and nobody changes them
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
DECLARE
  v_id uuid;
  v_state text;
  v_msg text;
  v_hint text;
BEGIN
  v_id := (public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', 5, NULL)->>'id')::uuid;
  PERFORM public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'queued', 'ordered');
  PERFORM set_config('rtest.reorder', v_id::text, true);
  PERFORM public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a01', v_id, 2, NULL);
  ASSERT (SELECT count(*) = 1 FROM public.stock_receipts), 'the owner sees the receipt';
  BEGIN
    INSERT INTO public.stock_receipts (id, business_id, product_id, inventory_movement_id, quantity, unit_cost_snapshot, cost_revision_snapshot, purchase_unit_label, stock_unit_label, purchase_quantity, conversion_factor, unit_cost_before, unit_cost_after, cost_revision_before, cost_input_kind, idempotency_key, request_fingerprint) VALUES ('9a1e5000-0000-4000-8000-000000000b01', '9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000b02', 1, 40, 1, 'kg', 'kg', 1, 1, 40, 40, 1, 'legacy_unknown', '9a1e5000-0000-4000-8000-000000000a20', repeat('a', 64));
    ASSERT false, 'owner insert: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied for table stock_receipts', 'owner insert: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.stock_receipts SET quantity = 1;
    ASSERT false, 'owner update: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied for table stock_receipts', 'owner update: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    DELETE FROM public.stock_receipts;
    ASSERT false, 'owner delete: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied for table stock_receipts', 'owner delete: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.inventory_movements SET stock_receipt_id = NULL;
    ASSERT false, 'owner changes a link: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'owner changes a link: got ' || v_state || ' ' || v_msg;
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
  -- Another shop owner: sees nothing and can receive nothing, whatever ids they send.
  ASSERT NOT EXISTS (SELECT 1 FROM public.stock_receipts), 'another owner sees a receipt';
  BEGIN
    PERFORM public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a10', current_setting('rtest.reorder')::uuid, 1, NULL);
    ASSERT false, 'another owner reorder: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Reorder item not found or access denied.', 'another owner reorder: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_stock_receipt('9a1e5000-0000-4000-8000-000000000a10', '9a1e5000-0000-4000-8000-000000000301', 1, NULL);
    ASSERT false, 'another owner product: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Product not found or access denied.', 'another owner product: got ' || v_state || ' ' || v_msg;
  END;
  -- The same key in another shop is a separate request.
  PERFORM public.record_stock_receipt('9a1e5000-0000-4000-8000-000000000a01', '9a1e5000-0000-4000-8000-000000000306', 1, NULL);
  ASSERT (SELECT count(*) = 1 FROM public.stock_receipts), 'the other owner sees only their own';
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
  ASSERT NOT EXISTS (SELECT 1 FROM public.stock_receipts), 'an investor sees a receipt';
  BEGIN
    PERFORM public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a10', current_setting('rtest.reorder')::uuid, 1, NULL);
    ASSERT false, 'investor reorder: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Authenticated retailer account required.', 'investor reorder: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_stock_receipt('9a1e5000-0000-4000-8000-000000000a10', '9a1e5000-0000-4000-8000-000000000301', 1, NULL);
    ASSERT false, 'investor product: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Authenticated retailer account required.', 'investor product: got ' || v_state || ' ' || v_msg;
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
  ASSERT (SELECT count(*) = 2 AND count(DISTINCT s.business_id) = 2 FROM public.stock_receipts AS s WHERE s.business_id IN ('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000202')), 'service_role may read';
  BEGIN
    INSERT INTO public.stock_receipts (id, business_id, product_id, inventory_movement_id, quantity, unit_cost_snapshot, cost_revision_snapshot, purchase_unit_label, stock_unit_label, purchase_quantity, conversion_factor, unit_cost_before, unit_cost_after, cost_revision_before, cost_input_kind, idempotency_key, request_fingerprint) VALUES ('9a1e5000-0000-4000-8000-000000000b01', '9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000b02', 1, 40, 1, 'kg', 'kg', 1, 1, 40, 40, 1, 'legacy_unknown', '9a1e5000-0000-4000-8000-000000000a20', repeat('a', 64));
    ASSERT false, 'service_role insert: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied for table stock_receipts', 'service_role insert: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.stock_receipts SET quantity = 1;
    ASSERT false, 'service_role update: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied for table stock_receipts', 'service_role update: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    DELETE FROM public.stock_receipts;
    ASSERT false, 'service_role delete: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied for table stock_receipts', 'service_role delete: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a10', current_setting('rtest.reorder')::uuid, 1, NULL);
    ASSERT false, 'service_role reorder: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied for function receive_reorder_item_v2', 'service_role reorder: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_stock_receipt('9a1e5000-0000-4000-8000-000000000a10', '9a1e5000-0000-4000-8000-000000000301', 1, NULL);
    ASSERT false, 'service_role product: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied for function record_stock_receipt', 'service_role product: got ' || v_state || ' ' || v_msg;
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
    PERFORM 1 FROM public.stock_receipts;
    ASSERT false, 'anon reads: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied for table stock_receipts', 'anon reads: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a10', current_setting('rtest.reorder')::uuid, 1, NULL);
    ASSERT false, 'anon reorder: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied for function receive_reorder_item_v2', 'anon reorder: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_stock_receipt('9a1e5000-0000-4000-8000-000000000a10', '9a1e5000-0000-4000-8000-000000000301', 1, NULL);
    ASSERT false, 'anon product: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied for function record_stock_receipt', 'anon product: got ' || v_state || ' ' || v_msg;
  END;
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
  -- Append-only, also for postgres.
  BEGIN
    UPDATE public.stock_receipts SET quantity = quantity + 1;
    ASSERT false, 'postgres update: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'stock_receipts is strictly append-only%', 'postgres update: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    DELETE FROM public.stock_receipts;
    ASSERT false, 'postgres delete: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'stock_receipts is strictly append-only%', 'postgres delete: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.inventory_movements SET stock_receipt_id = NULL WHERE stock_receipt_id IS NOT NULL;
    ASSERT false, 'postgres unlinks a movement: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'inventory_movements is strictly append-only%', 'postgres unlinks a movement: got ' || v_state || ' ' || v_msg;
  END;

  -- A receipt cannot name a reorder of another product or shop.
  BEGIN
    INSERT INTO public.stock_receipts (id, business_id, product_id, inventory_movement_id, reorder_id, reorder_received_after, quantity, unit_cost_snapshot, cost_revision_snapshot, purchase_unit_label, stock_unit_label, purchase_quantity, conversion_factor, unit_cost_before, unit_cost_after, cost_revision_before, cost_input_kind, idempotency_key, request_fingerprint) VALUES ('9a1e5000-0000-4000-8000-000000000b01', '9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000302', '9a1e5000-0000-4000-8000-000000000b02', current_setting('rtest.reorder')::uuid, 1, 1, 40, 1, 'kg', 'kg', 1, 1, 40, 40, 1, 'legacy_unknown', '9a1e5000-0000-4000-8000-000000000a20', repeat('a', 64));
    ASSERT false, 'reorder of another product: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23503' AND v_msg LIKE '%stock_receipts_reorder_fk%', 'reorder of another product: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.stock_receipts (id, business_id, product_id, inventory_movement_id, quantity, unit_cost_snapshot, cost_revision_snapshot, purchase_unit_label, stock_unit_label, purchase_quantity, conversion_factor, unit_cost_before, unit_cost_after, cost_revision_before, cost_input_kind, idempotency_key, request_fingerprint) VALUES ('9a1e5000-0000-4000-8000-000000000b01', '9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000306', '9a1e5000-0000-4000-8000-000000000b02', 1, 40, 1, 'kg', 'kg', 1, 1, 40, 40, 1, 'legacy_unknown', '9a1e5000-0000-4000-8000-000000000a20', repeat('a', 64));
    ASSERT false, 'product of another shop: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23503' AND v_msg LIKE '%stock_receipts_product_business_fk%', 'product of another shop: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    DELETE FROM public.reorder_queue_items WHERE id = current_setting('rtest.reorder')::uuid;
    ASSERT false, 'reorder with a receipt is deleted: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23503' AND v_msg LIKE '%stock_receipts_reorder_fk%', 'reorder with a receipt is deleted: got ' || v_state || ' ' || v_msg;
  END;

  -- Every receipt and its movement name each other and agree; every reorder counts
  -- exactly its receipts; the product shows the stock of its last movement.
  ASSERT NOT EXISTS (
    SELECT 1 FROM public.stock_receipts AS s
    LEFT JOIN public.inventory_movements AS m ON m.id = s.inventory_movement_id
    WHERE m.stock_receipt_id IS DISTINCT FROM s.id OR m.reference_type IS DISTINCT FROM 'stock_receipt' OR m.reference_id IS DISTINCT FROM s.id OR m.business_id <> s.business_id OR m.product_id <> s.product_id
      OR m.quantity_delta <> s.quantity OR m.unit_cost_snapshot <> s.unit_cost_snapshot OR m.movement_type <> 'restock'
      OR m.stock_after - m.stock_before <> s.quantity
  ), 'a receipt and its movement do not agree';
  ASSERT (SELECT count(*) FROM public.stock_receipts) = (SELECT count(*) FROM public.inventory_movements AS m WHERE m.stock_receipt_id IS NOT NULL),
    'one movement for each receipt';
  ASSERT NOT EXISTS (
    SELECT 1 FROM public.reorder_queue_items AS q
    WHERE q.received_quantity <> (SELECT COALESCE(sum(s.quantity), 0) FROM public.stock_receipts AS s WHERE s.reorder_id = q.id)
  ), 'received_quantity must be the sum of the receipts';
  ASSERT NOT EXISTS (
    SELECT 1 FROM public.stock_receipts AS s
    JOIN public.products AS p ON p.id = s.product_id
    WHERE p.current_stock <> (SELECT m.stock_after FROM public.inventory_movements AS m WHERE m.product_id = p.id ORDER BY m.movement_seq DESC LIMIT 1)
  ), 'stock must match the last movement';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;

DO $t$
DECLARE v_raw uuid; v_good uuid; v_sale jsonb; v_before numeric;
BEGIN
  BEGIN
    PERFORM public.import_inventory_batch_v2('9a1e5000-0000-4000-8000-000000000201','9a1e5000-0000-4000-8000-000000000a91',
      '[{"sku":"RAW-3B","productName":"Material","category":"Test","unitLabel":"kg","unitCost":10,"sellingPrice":50,"currentStock":2,"productClassification":"raw_material"}]'::jsonb);
    ASSERT false,'trading business must reject raw material';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  PERFORM public.set_business_model('9a1e5000-0000-4000-8000-000000000201','manufacturing');
  PERFORM public.import_inventory_batch_v2('9a1e5000-0000-4000-8000-000000000201','9a1e5000-0000-4000-8000-000000000a91',
      '[{"sku":"RAW-3B","productName":"Material","category":"Test","unitLabel":"kg","unitCost":10,"sellingPrice":50,"currentStock":2,"productClassification":"raw_material"},{"sku":"FG-3B","productName":"Goods","category":"Test","unitLabel":"units","unitCost":20,"sellingPrice":30,"currentStock":2,"productClassification":"finished_good"}]'::jsonb);
  SELECT id,current_stock INTO v_raw,v_before FROM public.products WHERE business_id='9a1e5000-0000-4000-8000-000000000201' AND sku='RAW-3B';
  SELECT id INTO v_good FROM public.products WHERE business_id='9a1e5000-0000-4000-8000-000000000201' AND sku='FG-3B';
  ASSERT (SELECT NOT pos_eligible AND stock_unit_code='kg' FROM public.products WHERE id=v_raw), 'raw material is not sellable even with positive selling price';
  BEGIN
    PERFORM public.record_sale('9a1e5000-0000-4000-8000-000000000201','9a1e5000-0000-4000-8000-000000000a91','cash',
      jsonb_build_array(jsonb_build_object('product_id',v_raw,'quantity',1)));
    ASSERT false,'raw material sale must fail';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    ASSERT SQLERRM LIKE 'Raw materials cannot be sold%', 'must reach classification guard, not unrelated validation';
  END;
  ASSERT (SELECT current_stock=v_before FROM public.products WHERE id=v_raw), 'failed sale must not consume material';
  BEGIN
    PERFORM public.configure_inventory_product(v_raw,'trading_product','kg');
    ASSERT false,'used SKU cannot be reclassified';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  BEGIN
    PERFORM public.configure_inventory_product(v_raw,'raw_material','g');
    ASSERT false,'used stock unit cannot be reinterpreted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  v_sale := public.record_sale('9a1e5000-0000-4000-8000-000000000201','9a1e5000-0000-4000-8000-000000000a91','cash',
      jsonb_build_array(jsonb_build_object('product_id',v_good,'quantity',1)));
  ASSERT (SELECT unit_cost=20 AND quantity=1 FROM public.sale_items WHERE sale_id=(v_sale->>'sale_id')::uuid), 'finished goods preserve Stage 9 COGS';
  ASSERT (SELECT product_classification='trading_product' FROM public.products WHERE id='9a1e5000-0000-4000-8000-000000000301'), 'legacy SKU classification unchanged';
  ASSERT (SELECT stock_unit_code IS NULL AND unit_label='litre' FROM public.products WHERE id='9a1e5000-0000-4000-8000-000000000303'), 'ambiguous legacy unit preserved';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE G03_receipt_access';
END
$t$;
