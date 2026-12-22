-- G02_stock_receipt | record_stock_receipt: stock that was not on the reorder list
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
  r jsonb;
  v_state text;
  v_msg text;
  v_hint text;
BEGIN
  -- An empty product: its aging starts again, as with any restock from zero.
  r := public.record_stock_receipt('9a1e5000-0000-4000-8000-000000000a01', '9a1e5000-0000-4000-8000-000000000305', 6.25, ' Market ');
  ASSERT (r->>'stock_before')::numeric = 0 AND (r->>'stock_after')::numeric = 6.25 AND (r->>'unit_cost')::numeric = 5 AND r->>'cost_revision' = '1'
    AND r->'reorder_id' = 'null'::jsonb AND r->'status' = 'null'::jsonb AND r->'replayed' = 'false'::jsonb, 'result: ' || r::text;
  ASSERT (SELECT s.reorder_id IS NULL AND s.reorder_received_after IS NULL AND s.note = 'Market' AND m.note = 'Stock receipt: Market' AND m.stock_receipt_id = s.id
          FROM public.stock_receipts AS s JOIN public.inventory_movements AS m ON m.id = s.inventory_movement_id
          WHERE s.id = (r->>'receipt_id')::uuid), 'receipt and movement';
  ASSERT (SELECT p.current_stock = 6.25 AND p.baseline_stock_at = now() AND p.imported_unsold_days IS NULL
          FROM public.products AS p WHERE p.id = '9a1e5000-0000-4000-8000-000000000305'), 'stock and aging';

  r := public.record_stock_receipt('9a1e5000-0000-4000-8000-000000000a01', '9a1e5000-0000-4000-8000-000000000305', 6.25, 'Market');
  ASSERT r->'replayed' = 'true'::jsonb AND (SELECT count(*) = 1 FROM public.stock_receipts), 'replay: ' || r::text;
  BEGIN
    PERFORM public.record_stock_receipt('9a1e5000-0000-4000-8000-000000000a01', '9a1e5000-0000-4000-8000-000000000301', 6.25, 'Market');
    ASSERT false, 'same key, other product: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'This idempotency key was already used%' AND v_hint = 'idempotency_key_conflict', 'same key, other product: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_stock_receipt('9a1e5000-0000-4000-8000-000000000a01', '9a1e5000-0000-4000-8000-000000000305', 6, 'Market');
    ASSERT false, 'same key, other quantity: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'This idempotency key was already used%' AND v_hint = 'idempotency_key_conflict', 'same key, other quantity: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_stock_receipt(NULL, '9a1e5000-0000-4000-8000-000000000301', 1, NULL);
    ASSERT false, 'no key: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_idempotency_key is required.', 'no key: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_stock_receipt('9a1e5000-0000-4000-8000-000000000a02', NULL, 1, NULL);
    ASSERT false, 'no product: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_product_id is required.', 'no product: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_stock_receipt('9a1e5000-0000-4000-8000-000000000a02', '9a1e5000-0000-4000-8000-000000000301', NULL, NULL);
    ASSERT false, 'no quantity: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_received_quantity must be%', 'no quantity: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_stock_receipt('9a1e5000-0000-4000-8000-000000000a02', '9a1e5000-0000-4000-8000-000000000301', 0, NULL);
    ASSERT false, 'zero: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_received_quantity must be%', 'zero: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_stock_receipt('9a1e5000-0000-4000-8000-000000000a02', '9a1e5000-0000-4000-8000-000000000301', -1, NULL);
    ASSERT false, 'negative: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_received_quantity must be%', 'negative: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_stock_receipt('9a1e5000-0000-4000-8000-000000000a02', '9a1e5000-0000-4000-8000-000000000301', 'NaN'::numeric, NULL);
    ASSERT false, 'NaN: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_received_quantity must be%', 'NaN: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_stock_receipt('9a1e5000-0000-4000-8000-000000000a02', '9a1e5000-0000-4000-8000-000000000301', 1000000000, NULL);
    ASSERT false, 'too large: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_received_quantity must be%', 'too large: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_stock_receipt('9a1e5000-0000-4000-8000-000000000a02', '9a1e5000-0000-4000-8000-000000000301', 1.2345, NULL);
    ASSERT false, '4 decimals: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_received_quantity supports at most 3%', '4 decimals: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_stock_receipt('9a1e5000-0000-4000-8000-000000000a02', '9a1e5000-0000-4000-8000-000000000301', 1, repeat('x', 301));
    ASSERT false, 'long note: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Receiving note must be%', 'long note: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_stock_receipt('9a1e5000-0000-4000-8000-000000000a02', '9a1e5000-0000-4000-8000-000000000304', 1, NULL);
    ASSERT false, 'archived product: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Cannot receive stock for an archived product.%', 'archived product: got ' || v_state || ' ' || v_msg;
  END;
  -- An equal receipt with a new key is a new delivery.
  r := public.record_stock_receipt('9a1e5000-0000-4000-8000-000000000a02', '9a1e5000-0000-4000-8000-000000000305', 6.25, 'Market');
  ASSERT (r->>'stock_after')::numeric = 12.5, 'second delivery: ' || r::text;
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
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

-- Cost-aware receipt, exact conversion, immutable snapshots and one cost history row.
DO $t$
DECLARE
  v_unit uuid;
  v_receipt jsonb;
  v_replay jsonb;
  v_id uuid;
  v_stock numeric;
  v_cost numeric;
  v_revision bigint;
  v_expected numeric;
BEGIN
  SELECT current_stock,unit_cost,cost_revision INTO v_stock,v_cost,v_revision FROM public.products
    WHERE id='9a1e5000-0000-4000-8000-000000000301';
  v_unit := public.define_product_purchase_unit('9a1e5000-0000-4000-8000-000000000301','Sack',NULL,2);
  v_expected := round((v_stock*v_cost+2.5*120)/(v_stock+5),2);
  v_receipt := public.record_stock_receipt('9a1e5000-0000-4000-8000-000000000a90','9a1e5000-0000-4000-8000-000000000301',2.5,'Costed delivery',v_unit,120);
  v_id := (v_receipt->>'receipt_id')::uuid;
  ASSERT (SELECT current_stock=v_stock+5 AND unit_cost=v_expected AND cost_revision=v_revision+1 FROM public.products
    WHERE id='9a1e5000-0000-4000-8000-000000000301'), 'converted stock and rounded MWAC';
  ASSERT (SELECT s.purchase_quantity=2.5 AND s.conversion_factor=2 AND s.quantity=5 AND s.purchase_unit_cost=120
      AND s.unit_cost_before=v_cost AND s.unit_cost_after=v_expected AND s.cost_revision_before=v_revision
      AND s.cost_revision_snapshot=v_revision+1 AND s.unit_cost_snapshot=60 AND m.reference_type='stock_receipt'
      AND m.reference_id=s.id AND m.unit_cost_snapshot=60
    FROM public.stock_receipts s JOIN public.inventory_movements m ON m.id=s.inventory_movement_id WHERE s.id=v_id),
    'immutable conversion, acquisition cost and pre/post MWAC snapshots';
  ASSERT (SELECT count(*)=1 FROM public.product_cost_changes h WHERE h.change_source='stock_receipt' AND h.source_reference_id=v_id
    AND h.unit_cost_before=v_cost AND h.unit_cost_after=v_expected AND h.cost_revision_after=v_revision+1), 'exactly one linked history entry';
  v_replay := public.record_stock_receipt('9a1e5000-0000-4000-8000-000000000a90','9a1e5000-0000-4000-8000-000000000301',2.5,'Costed delivery',v_unit,120);
  ASSERT v_replay->>'replayed'='true' AND v_replay->>'receipt_id'=v_receipt->>'receipt_id', 'retry preserves receipt';
  BEGIN
    PERFORM public.record_stock_receipt('9a1e5000-0000-4000-8000-000000000a90','9a1e5000-0000-4000-8000-000000000301',2.5,'Costed delivery',v_unit,121);
    ASSERT false,'different cost with same key must fail';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  ASSERT (SELECT current_stock=v_stock+5 AND cost_revision=v_revision+1 FROM public.products WHERE id='9a1e5000-0000-4000-8000-000000000301'),
      'retry or conflict must not mutate stock or cost';
  -- New stock with unchanged cost must not create another history row.
  v_receipt := public.record_stock_receipt('9a1e5000-0000-4000-8000-000000000a91','9a1e5000-0000-4000-8000-000000000301',1,NULL,NULL,v_expected);
  ASSERT (v_receipt->>'cost_revision')::bigint=v_revision+1, 'unchanged stored cost revision';
  ASSERT NOT EXISTS (SELECT 1 FROM public.product_cost_changes h WHERE h.source_reference_id=(v_receipt->>'receipt_id')::uuid),
    'unchanged cost must not create history';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE G02_stock_receipt';
END
$t$;
