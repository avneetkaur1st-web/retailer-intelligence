-- G04_receipt_failures | a receipt that cannot be completed saves nothing at all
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
BEGIN
  v_id := (public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', 5, NULL)->>'id')::uuid;
  PERFORM public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'queued', 'ordered');
  PERFORM set_config('rtest.reorder', v_id::text, true);
  v_id := (public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000302', 5, NULL)->>'id')::uuid;
  PERFORM public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'queued', 'ordered');
  PERFORM set_config('rtest.reorder2', v_id::text, true);
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  UPDATE public.products SET current_stock = 999999999 WHERE id = '9a1e5000-0000-4000-8000-000000000301';
  UPDATE public.products SET is_active = false WHERE id = '9a1e5000-0000-4000-8000-000000000302';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $t$
DECLARE
  v_before text;
  v_after text;
  v_state text;
  v_msg text;
  v_hint text;
BEGIN
  v_before := md5(jsonb_build_object(
    'products', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.products AS p WHERE p.business_id = '9a1e5000-0000-4000-8000-000000000201'),
    'movements', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.inventory_movements AS m WHERE m.business_id = '9a1e5000-0000-4000-8000-000000000201'),
    'receipts', (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.id) FROM public.stock_receipts AS s WHERE s.business_id = '9a1e5000-0000-4000-8000-000000000201'),
    'reorders', (SELECT jsonb_agg(to_jsonb(q) ORDER BY q.id) FROM public.reorder_queue_items AS q WHERE q.business_id = '9a1e5000-0000-4000-8000-000000000201')
  )::text);
  BEGIN
    PERFORM public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a01', current_setting('rtest.reorder')::uuid, 1, NULL);
    ASSERT false, 'too much stock: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Resulting stock must be between%', 'too much stock: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_stock_receipt('9a1e5000-0000-4000-8000-000000000a01', '9a1e5000-0000-4000-8000-000000000301', 1, NULL);
    ASSERT false, 'too much stock, no reorder: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Resulting stock must be between%', 'too much stock, no reorder: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a01', current_setting('rtest.reorder2')::uuid, 1, NULL);
    ASSERT false, 'archived product: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Cannot receive stock for an archived product.%', 'archived product: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a01', current_setting('rtest.reorder')::uuid, 6, NULL);
    ASSERT false, 'more than ordered: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Only 5.000 of this reorder is still expected.', 'more than ordered: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a01', '9a1e5000-0000-4000-8000-000000000b01', 1, NULL);
    ASSERT false, 'unknown reorder: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Reorder item not found or access denied.', 'unknown reorder: got ' || v_state || ' ' || v_msg;
  END;
  v_after := md5(jsonb_build_object(
    'products', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.products AS p WHERE p.business_id = '9a1e5000-0000-4000-8000-000000000201'),
    'movements', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.inventory_movements AS m WHERE m.business_id = '9a1e5000-0000-4000-8000-000000000201'),
    'receipts', (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.id) FROM public.stock_receipts AS s WHERE s.business_id = '9a1e5000-0000-4000-8000-000000000201'),
    'reorders', (SELECT jsonb_agg(to_jsonb(q) ORDER BY q.id) FROM public.reorder_queue_items AS q WHERE q.business_id = '9a1e5000-0000-4000-8000-000000000201')
  )::text);
  ASSERT v_after = v_before, 'a refused receipt kept something';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;

DO $t$
DECLARE v_unit uuid; v_stock numeric; v_rev bigint; v_result jsonb;
BEGIN
  SELECT current_stock,cost_revision INTO v_stock,v_rev FROM public.products WHERE id='9a1e5000-0000-4000-8000-000000000301';
  BEGIN
    PERFORM public.define_product_purchase_unit('9a1e5000-0000-4000-8000-000000000301','L','L',1);
    ASSERT false,'dimensionally invalid conversion';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  v_unit := public.define_product_purchase_unit('9a1e5000-0000-4000-8000-000000000301','g','g',0.001);
  BEGIN
    PERFORM public.record_stock_receipt('9a1e5000-0000-4000-8000-000000000a91','9a1e5000-0000-4000-8000-000000000301',0.001,NULL,v_unit,1);
    ASSERT false,'converted quantity below 0.001 must be rejected, not rounded';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  BEGIN
    PERFORM public.record_stock_receipt('9a1e5000-0000-4000-8000-000000000a91','9a1e5000-0000-4000-8000-000000000301',1,NULL,NULL,NULL);
    ASSERT false,'cost-aware receipt requires purchase price';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  ASSERT (SELECT current_stock=v_stock AND cost_revision=v_rev FROM public.products WHERE id='9a1e5000-0000-4000-8000-000000000301'),
    'invalid cost or conversion leaves quantity and revision unchanged';
  v_result := public.record_stock_receipt('9a1e5000-0000-4000-8000-000000000a91','9a1e5000-0000-4000-8000-000000000305',2,NULL,NULL,0);
  ASSERT (SELECT current_stock=2 AND unit_cost=0 AND cost_revision=2 FROM public.products WHERE id='9a1e5000-0000-4000-8000-000000000305'),
    'zero-stock free delivery sets zero cost and advances revision';
END
$t$;


RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  UPDATE public.businesses SET is_active = false, archived_at = now() WHERE id = '9a1e5000-0000-4000-8000-000000000201';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $t$
DECLARE
  v_state text;
  v_msg text;
  v_hint text;
BEGIN
  BEGIN
    PERFORM public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a10', current_setting('rtest.reorder')::uuid, 1, NULL);
    ASSERT false, 'archived shop reorder: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Reorder item not found or access denied.', 'archived shop reorder: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_stock_receipt('9a1e5000-0000-4000-8000-000000000a10', '9a1e5000-0000-4000-8000-000000000301', 1, NULL);
    ASSERT false, 'archived shop product: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Product not found or access denied.', 'archived shop product: got ' || v_state || ' ' || v_msg;
  END;
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE G04_receipt_failures';
END
$t$;
