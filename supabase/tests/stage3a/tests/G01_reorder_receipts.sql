-- G01_reorder_receipts | full, partial and repeated partial receipts of a reorder; nothing beyond its quantity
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
  v_other uuid;
  r jsonb;
  r1 jsonb;
  v_state text;
  v_msg text;
  v_hint text;
BEGIN
  v_id := (public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', 10, NULL)->>'id')::uuid;
  PERFORM public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'queued', 'ordered');

  -- Three deliveries for one order of 10. The cost changes in between.
  r1 := public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a01', v_id, 4, '  First box ');
  ASSERT r1->>'status' = 'ordered' AND (r1->>'ordered_quantity')::numeric = 10 AND (r1->>'received_quantity')::numeric = 4
    AND (r1->>'remaining_quantity')::numeric = 6 AND (r1->>'quantity')::numeric = 4
    AND (r1->>'stock_before')::numeric = 10 AND (r1->>'stock_after')::numeric = 14
    AND (r1->>'unit_cost')::numeric = 40 AND r1->>'cost_revision' = '1' AND r1->'replayed' = 'false'::jsonb, 'first: ' || r1::text;
  ASSERT (SELECT q.status = 'ordered' AND q.received_quantity = 4 AND q.suggested_quantity = 10
          FROM public.reorder_queue_items AS q WHERE q.id = v_id), 'the reorder stays open';
  ASSERT (SELECT s.note = 'First box' AND s.reorder_id = v_id AND s.created_by = '9a1e5000-0000-4000-8000-000000000101' AND m.note = 'Reorder receipt: First box'
            AND m.id = (r1->>'movement_id')::uuid AND m.stock_receipt_id = s.id AND m.created_by = '9a1e5000-0000-4000-8000-000000000101'
          FROM public.stock_receipts AS s JOIN public.inventory_movements AS m ON m.id = s.inventory_movement_id
          WHERE s.id = (r1->>'receipt_id')::uuid), 'first receipt and its movement';

  PERFORM public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000a02', 45, 'Supplier raised price');
  r := public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a03', v_id, 2.5, NULL);
  ASSERT r->>'status' = 'ordered' AND (r->>'received_quantity')::numeric = 6.5 AND (r->>'remaining_quantity')::numeric = 3.5
    AND (r->>'unit_cost')::numeric = 45 AND r->>'cost_revision' = '2', 'second: ' || r::text;

  BEGIN
    PERFORM public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a04', v_id, 3.501, NULL);
    ASSERT false, 'more than the rest: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Only 3.500 of this reorder is still expected.', 'more than the rest: got ' || v_state || ' ' || v_msg;
  END;
  ASSERT (SELECT q.received_quantity = 6.5 AND q.status = 'ordered' FROM public.reorder_queue_items AS q WHERE q.id = v_id)
    AND (SELECT p.current_stock = 16.5 FROM public.products AS p WHERE p.id = '9a1e5000-0000-4000-8000-000000000301'), 'the refused receipt saved nothing';

  -- The refused request used up nothing, not even its key.
  r := public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a04', v_id, 3.5, NULL);
  ASSERT r->>'status' = 'received' AND (r->>'remaining_quantity')::numeric = 0 AND (r->>'stock_after')::numeric = 20, 'last: ' || r::text;
  ASSERT (SELECT q.status = 'received' AND q.received_quantity = 10 FROM public.reorder_queue_items AS q WHERE q.id = v_id), 'complete';
  BEGIN
    PERFORM public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a05', v_id, 1, NULL);
    ASSERT false, 'after completion: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Only ordered reorder items can be received (current status: received).', 'after completion: got ' || v_state || ' ' || v_msg;
  END;

  -- A receipt keeps the cost of its own day and never changes the product's cost.
  ASSERT (SELECT string_agg(s.unit_cost_snapshot || '/' || s.cost_revision_snapshot, ', ' ORDER BY s.reorder_received_after) = '40.00/1, 45.00/2, 45.00/2'
          FROM public.stock_receipts AS s WHERE s.reorder_id = v_id), 'cost snapshots';
  ASSERT (SELECT p.unit_cost = 45 AND p.cost_revision = 2 FROM public.products AS p WHERE p.id = '9a1e5000-0000-4000-8000-000000000301'), 'the cost must stay';

  -- A late retry of the first request gets the first answer, although the reorder
  -- is complete by now. Spaces and trailing zeros do not make a different request.
  r := public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a01', v_id, 4.000, 'First box');
  ASSERT r->'replayed' = 'true'::jsonb AND r - 'replayed' = r1 - 'replayed', 'replay: ' || r::text;
  BEGIN
    PERFORM public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a01', v_id, 3, 'First box');
    ASSERT false, 'same key, other quantity: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'This idempotency key was already used%' AND v_hint = 'idempotency_key_conflict', 'same key, other quantity: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a01', v_id, 4, 'Second box');
    ASSERT false, 'same key, other note: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'This idempotency key was already used%' AND v_hint = 'idempotency_key_conflict', 'same key, other note: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_stock_receipt('9a1e5000-0000-4000-8000-000000000a01', '9a1e5000-0000-4000-8000-000000000301', 4, 'First box');
    ASSERT false, 'same key, stock without a reorder: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'This idempotency key was already used%' AND v_hint = 'idempotency_key_conflict', 'same key, stock without a reorder: got ' || v_state || ' ' || v_msg;
  END;
  v_other := (public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000302', 5, NULL)->>'id')::uuid;
  PERFORM public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_other, 'queued', 'ordered');
  BEGIN
    PERFORM public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a01', v_other, 4, 'First box');
    ASSERT false, 'same key, other reorder: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'This idempotency key was already used%' AND v_hint = 'idempotency_key_conflict', 'same key, other reorder: got ' || v_state || ' ' || v_msg;
  END;
  ASSERT (SELECT count(*) = 3 FROM public.stock_receipts) AND (SELECT p.current_stock = 20 FROM public.products AS p WHERE p.id = '9a1e5000-0000-4000-8000-000000000301'),
    'retries and conflicts add nothing';

  -- Everything at once.
  r := public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a06', v_other, 5, NULL);
  ASSERT r->>'status' = 'received' AND (r->>'received_quantity')::numeric = 5 AND (r->>'remaining_quantity')::numeric = 0, 'full: ' || r::text;
END
$t$;

DO $t$
DECLARE
  v_id uuid;
  v_other uuid;
  r jsonb;
  v_state text;
  v_msg text;
  v_hint text;
BEGIN
  -- A reorder without a quantity: its first receipt completes it.
  v_id := (public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000303', NULL, NULL)->>'id')::uuid;
  PERFORM public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'queued', 'ordered');
  r := public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a07', v_id, 7, NULL);
  ASSERT r->>'status' = 'received' AND r->'ordered_quantity' = 'null'::jsonb AND (r->>'received_quantity')::numeric = 7
    AND (r->>'remaining_quantity')::numeric = 0, 'no quantity: ' || r::text;

  -- What a request must contain, and which reorders can be received.
  v_id := (public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000305', 6, NULL)->>'id')::uuid;
  PERFORM public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'queued', 'ordered');
  BEGIN
    PERFORM public.receive_reorder_item_v2(NULL, v_id, 1, NULL);
    ASSERT false, 'no key: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_idempotency_key is required.', 'no key: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a08', NULL, 1, NULL);
    ASSERT false, 'no reorder: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_reorder_id is required.', 'no reorder: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a08', v_id, NULL, NULL);
    ASSERT false, 'no quantity: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_received_quantity must be%', 'no quantity: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a08', v_id, 0, NULL);
    ASSERT false, 'zero: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_received_quantity must be%', 'zero: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a08', v_id, -1, NULL);
    ASSERT false, 'negative: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_received_quantity must be%', 'negative: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a08', v_id, 'NaN'::numeric, NULL);
    ASSERT false, 'NaN: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_received_quantity must be%', 'NaN: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a08', v_id, 1000000000, NULL);
    ASSERT false, 'too large: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_received_quantity must be%', 'too large: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a08', v_id, 1.2345, NULL);
    ASSERT false, '4 decimals: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_received_quantity supports at most 3%', '4 decimals: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a08', v_id, 1, repeat('x', 301));
    ASSERT false, 'long note: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Receiving note must be%', 'long note: got ' || v_state || ' ' || v_msg;
  END;
  v_other := (public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000303', 3, NULL)->>'id')::uuid;
  BEGIN
    PERFORM public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a08', v_other, 1, NULL);
    ASSERT false, 'not ordered yet: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Only ordered reorder items can be received (current status: queued).', 'not ordered yet: got ' || v_state || ' ' || v_msg;
  END;

  -- Part of the order arrives, then the rest is cancelled. In between, the quantity
  -- is fixed but the note is not.
  r := public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a08', v_id, 2, NULL);
  ASSERT r->>'status' = 'ordered', 'part: ' || r::text;
  BEGIN
    PERFORM public.amend_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'ordered', 8, NULL);
    ASSERT false, 'higher quantity: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'The quantity cannot be changed after stock has been received.%', 'higher quantity: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.amend_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'ordered', NULL, NULL);
    ASSERT false, 'no quantity any more: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'The quantity cannot be changed after stock has been received.%', 'no quantity any more: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.reorder_queue_items SET received_quantity = 6 WHERE id = v_id;
    ASSERT false, 'owner sets received_quantity: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'owner sets received_quantity: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'ordered', 'received');
    ASSERT false, 'owner sets received: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Reorder items can only be marked received through receive_reorder_item.', 'owner sets received: got ' || v_state || ' ' || v_msg;
  END;
  ASSERT public.amend_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'ordered', 6, 'Rest delayed')->>'note' = 'Rest delayed', 'the note can still change';
  PERFORM public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'ordered', 'cancelled');
  ASSERT (SELECT q.status = 'cancelled' AND q.received_quantity = 2 FROM public.reorder_queue_items AS q WHERE q.id = v_id), 'what arrived stays recorded';
  BEGIN
    PERFORM public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a09', v_id, 1, NULL);
    ASSERT false, 'cancelled: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Only ordered reorder items can be received (current status: cancelled).', 'cancelled: got ' || v_state || ' ' || v_msg;
  END;
  r := public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a08', v_id, 2, NULL);
  ASSERT r->'replayed' = 'true'::jsonb AND r->>'status' = 'ordered', 'replay after cancelling: ' || r::text;
END
$t$;

DO $t$
DECLARE
  v_id uuid;
  r jsonb;
  v_state text;
  v_msg text;
  v_hint text;
BEGIN
  -- The old function follows the same rules and leaves a receipt too.
  v_id := (public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000302', 4, NULL)->>'id')::uuid;
  PERFORM public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'queued', 'ordered');
  r := public.receive_reorder_item(v_id, 1, 'Old app');
  ASSERT r->>'status' = 'ordered' AND r->>'reorder_id' = v_id::text AND (SELECT count(*) = 6 FROM jsonb_object_keys(r)), 'old function: ' || r::text;
  BEGIN
    PERFORM public.receive_reorder_item(v_id, 3.5, NULL);
    ASSERT false, 'old function, too much: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Only 3.000 of this reorder is still expected.', 'old function, too much: got ' || v_state || ' ' || v_msg;
  END;
  r := public.receive_reorder_item(v_id, 3, NULL);
  ASSERT r->>'status' = 'received' AND (SELECT count(*) = 2 FROM public.stock_receipts AS s WHERE s.reorder_id = v_id), 'old function, rest: ' || r::text;
  v_id := (public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', 4, NULL)->>'id')::uuid;
  PERFORM public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'queued', 'ordered');
  PERFORM set_config('rtest.reorder', v_id::text, true);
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
    UPDATE public.reorder_queue_items SET received_quantity = 1 WHERE id = current_setting('rtest.reorder')::uuid;
    ASSERT false, 'service_role sets received_quantity: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'service_role sets received_quantity: got ' || v_state || ' ' || v_msg;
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
  -- Even postgres cannot count downwards or close a reorder that is not complete.
  BEGIN
    UPDATE public.reorder_queue_items SET received_quantity = -1 WHERE id = current_setting('rtest.reorder')::uuid;
    ASSERT false, 'downwards: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'The received quantity can only%', 'downwards: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.reorder_queue_items SET status = 'received' WHERE id = current_setting('rtest.reorder')::uuid;
    ASSERT false, 'closed too early: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'A reorder item is received only when%', 'closed too early: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.reorder_queue_items SET received_quantity = 5 WHERE id = current_setting('rtest.reorder')::uuid;
    ASSERT false, 'more than ordered: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23514' AND v_msg LIKE '%reorder_queue_items_received_quantity_check%', 'more than ordered: got ' || v_state || ' ' || v_msg;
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
DECLARE v_reorder uuid; v_unit uuid; v_result jsonb;
BEGIN
  v_unit := public.define_product_purchase_unit('9a1e5000-0000-4000-8000-000000000302','Box',NULL,2);
  v_reorder := (public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201','9a1e5000-0000-4000-8000-000000000302',5,NULL)->>'id')::uuid;
  PERFORM public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201',v_reorder,'queued','ordered');
  v_result := public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a91',v_reorder,1,NULL,v_unit,40);
  ASSERT v_result->>'status'='ordered' AND (v_result->>'remaining_quantity')::numeric=3 AND (v_result->>'quantity')::numeric=2,
    'receipt applies converted stock quantity to reorder';
  BEGIN
    PERFORM public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a92',v_reorder,2,NULL,v_unit,40);
    ASSERT false,'converted over-receipt must fail';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  v_result := public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a92',v_reorder,1.5,NULL,v_unit,40);
  ASSERT v_result->>'status'='received' AND (v_result->>'remaining_quantity')::numeric=0, 'converted final delivery closes reorder';
  ASSERT (SELECT received_quantity=5 AND received_quantity_known FROM public.reorder_queue_items WHERE id=v_reorder),
    'exact reorder receipt progress';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE G01_reorder_receipts';
END
$t$;
