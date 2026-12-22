-- G05_receipt_links | a receipt and its movement are saved together and agree, or nothing is saved
DO $t$
BEGIN
  IF current_setting('plpgsql.check_asserts') IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'plpgsql.check_asserts is off, so ASSERT would check nothing' USING ERRCODE = 'P0004';
  END IF;
  ASSERT current_setting('rtest.harness_txid', true) = txid_current()::text
    AND now() < statement_timestamp() AND current_user = 'postgres', 'run this file through run_tests.sh';
END
$t$;

-- PINNED, runner-owned: SET CONSTRAINTS runs the COMMIT check of 015 early, because
-- these tests never commit. Only that one is named: ALL would also set off the
-- harness's own guard. Part 4 adds a temporary constraint. No transaction control.

DO $t$
DECLARE
  v_id uuid;
  v_step text;
  v_state text;
  v_constraint text;
  v_before text;
  v_after text;
BEGIN
  v_before := md5(jsonb_build_object(
    'products', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.products AS p WHERE p.business_id = '9a1e5000-0000-4000-8000-000000000201'),
    'movements', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.inventory_movements AS m WHERE m.business_id = '9a1e5000-0000-4000-8000-000000000201'),
    'receipts', (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.id) FROM public.stock_receipts AS s WHERE s.business_id = '9a1e5000-0000-4000-8000-000000000201'),
    'reorders', (SELECT jsonb_agg(to_jsonb(q) ORDER BY q.id) FROM public.reorder_queue_items AS q WHERE q.business_id = '9a1e5000-0000-4000-8000-000000000201')
  )::text);

  -- 1. Rows that do not belong together, as postgres.
  v_step := 'writing';
  BEGIN
    INSERT INTO public.stock_receipts (id, business_id, product_id, inventory_movement_id, quantity, unit_cost_snapshot, cost_revision_snapshot, purchase_unit_label, stock_unit_label, purchase_quantity, conversion_factor, unit_cost_before, unit_cost_after, cost_revision_before, cost_input_kind, idempotency_key, request_fingerprint) VALUES ('9a1e5000-0000-4000-8000-000000000b01', '9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000b02', 5, 40, 1, 'kg', 'kg', 5, 1, 40, 40, 1, 'legacy_unknown', '9a1e5000-0000-4000-8000-000000000a20', repeat('a', 64));
    v_step := 'check';
    SET CONSTRAINTS public.stock_receipts_movement_fk IMMEDIATE;
    ASSERT false, 'receipt without a movement: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_constraint = CONSTRAINT_NAME;
    ASSERT v_step = 'check' AND v_state = '23503' AND v_constraint = 'stock_receipts_movement_fk', 'receipt without a movement: ' || v_step || ' ' || v_state || ' ' || v_constraint;
  END;
  v_step := 'writing';
  BEGIN
    INSERT INTO public.inventory_movements (id, business_id, product_id, movement_type, quantity_delta, stock_before, stock_after, unit_cost_snapshot, stock_receipt_id, reference_type, reference_id) VALUES ('9a1e5000-0000-4000-8000-000000000b02', '9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', 'restock', 5, 10, 10 + 5, 40, '9a1e5000-0000-4000-8000-000000000b01', 'stock_receipt', '9a1e5000-0000-4000-8000-000000000b01');
    v_step := 'check';
    SET CONSTRAINTS public.stock_receipts_movement_fk IMMEDIATE;
    ASSERT false, 'movement without a receipt: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_constraint = CONSTRAINT_NAME;
    ASSERT v_step = 'writing' AND v_state = '23503' AND v_constraint = 'inventory_movements_stock_receipt_fk', 'movement without a receipt: ' || v_step || ' ' || v_state || ' ' || v_constraint;
  END;
  v_step := 'writing';
  BEGIN
    INSERT INTO public.stock_receipts (id, business_id, product_id, inventory_movement_id, quantity, unit_cost_snapshot, cost_revision_snapshot, purchase_unit_label, stock_unit_label, purchase_quantity, conversion_factor, unit_cost_before, unit_cost_after, cost_revision_before, cost_input_kind, idempotency_key, request_fingerprint) VALUES ('9a1e5000-0000-4000-8000-000000000b01', '9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000b02', 5, 40, 1, 'kg', 'kg', 5, 1, 40, 40, 1, 'legacy_unknown', '9a1e5000-0000-4000-8000-000000000a20', repeat('a', 64));
    INSERT INTO public.inventory_movements (id, business_id, product_id, movement_type, quantity_delta, stock_before, stock_after, unit_cost_snapshot, stock_receipt_id, reference_type, reference_id) VALUES ('9a1e5000-0000-4000-8000-000000000b02', '9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', 'restock', 5, 10, 10 + 5, 40, NULL, NULL, NULL);
    v_step := 'check';
    SET CONSTRAINTS public.stock_receipts_movement_fk IMMEDIATE;
    ASSERT false, 'movement does not name the receipt: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_constraint = CONSTRAINT_NAME;
    ASSERT v_step = 'check' AND v_state = '23503' AND v_constraint = 'stock_receipts_movement_fk', 'movement does not name the receipt: ' || v_step || ' ' || v_state || ' ' || v_constraint;
  END;
  v_step := 'writing';
  BEGIN
    INSERT INTO public.stock_receipts (id, business_id, product_id, inventory_movement_id, quantity, unit_cost_snapshot, cost_revision_snapshot, purchase_unit_label, stock_unit_label, purchase_quantity, conversion_factor, unit_cost_before, unit_cost_after, cost_revision_before, cost_input_kind, idempotency_key, request_fingerprint) VALUES ('9a1e5000-0000-4000-8000-000000000b01', '9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000b02', 5, 40, 1, 'kg', 'kg', 5, 1, 40, 40, 1, 'legacy_unknown', '9a1e5000-0000-4000-8000-000000000a20', repeat('a', 64));
    INSERT INTO public.inventory_movements (id, business_id, product_id, movement_type, quantity_delta, stock_before, stock_after, unit_cost_snapshot, stock_receipt_id, reference_type, reference_id) VALUES ('9a1e5000-0000-4000-8000-000000000b02', '9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', 'restock', 4, 10, 10 + 4, 40, '9a1e5000-0000-4000-8000-000000000b01', 'stock_receipt', '9a1e5000-0000-4000-8000-000000000b01');
    v_step := 'check';
    SET CONSTRAINTS public.stock_receipts_movement_fk IMMEDIATE;
    ASSERT false, 'other quantity: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_constraint = CONSTRAINT_NAME;
    ASSERT v_step = 'check' AND v_state = '23503' AND v_constraint = 'stock_receipts_movement_fk', 'other quantity: ' || v_step || ' ' || v_state || ' ' || v_constraint;
  END;
  v_step := 'writing';
  BEGIN
    INSERT INTO public.stock_receipts (id, business_id, product_id, inventory_movement_id, quantity, unit_cost_snapshot, cost_revision_snapshot, purchase_unit_label, stock_unit_label, purchase_quantity, conversion_factor, unit_cost_before, unit_cost_after, cost_revision_before, cost_input_kind, idempotency_key, request_fingerprint) VALUES ('9a1e5000-0000-4000-8000-000000000b01', '9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000b02', 5, 40, 1, 'kg', 'kg', 5, 1, 40, 40, 1, 'legacy_unknown', '9a1e5000-0000-4000-8000-000000000a20', repeat('a', 64));
    INSERT INTO public.inventory_movements (id, business_id, product_id, movement_type, quantity_delta, stock_before, stock_after, unit_cost_snapshot, stock_receipt_id, reference_type, reference_id) VALUES ('9a1e5000-0000-4000-8000-000000000b02', '9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000302', 'restock', 5, 10, 10 + 5, 40, '9a1e5000-0000-4000-8000-000000000b01', 'stock_receipt', '9a1e5000-0000-4000-8000-000000000b01');
    v_step := 'check';
    SET CONSTRAINTS public.stock_receipts_movement_fk IMMEDIATE;
    ASSERT false, 'other product: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_constraint = CONSTRAINT_NAME;
    ASSERT v_step = 'check' AND v_state = '23503' AND v_constraint = 'stock_receipts_movement_fk', 'other product: ' || v_step || ' ' || v_state || ' ' || v_constraint;
  END;
  v_step := 'writing';
  BEGIN
    INSERT INTO public.stock_receipts (id, business_id, product_id, inventory_movement_id, quantity, unit_cost_snapshot, cost_revision_snapshot, purchase_unit_label, stock_unit_label, purchase_quantity, conversion_factor, unit_cost_before, unit_cost_after, cost_revision_before, cost_input_kind, idempotency_key, request_fingerprint) VALUES ('9a1e5000-0000-4000-8000-000000000b01', '9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000b02', 5, 40, 1, 'kg', 'kg', 5, 1, 40, 40, 1, 'legacy_unknown', '9a1e5000-0000-4000-8000-000000000a20', repeat('a', 64));
    INSERT INTO public.inventory_movements (id, business_id, product_id, movement_type, quantity_delta, stock_before, stock_after, unit_cost_snapshot, stock_receipt_id, reference_type, reference_id) VALUES ('9a1e5000-0000-4000-8000-000000000b02', '9a1e5000-0000-4000-8000-000000000202', '9a1e5000-0000-4000-8000-000000000306', 'restock', 5, 10, 10 + 5, 40, '9a1e5000-0000-4000-8000-000000000b01', 'stock_receipt', '9a1e5000-0000-4000-8000-000000000b01');
    v_step := 'check';
    SET CONSTRAINTS public.stock_receipts_movement_fk IMMEDIATE;
    ASSERT false, 'other shop: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_constraint = CONSTRAINT_NAME;
    ASSERT v_step = 'check' AND v_state = '23503' AND v_constraint = 'stock_receipts_movement_fk', 'other shop: ' || v_step || ' ' || v_state || ' ' || v_constraint;
  END;
  v_step := 'writing';
  BEGIN
    INSERT INTO public.stock_receipts (id, business_id, product_id, inventory_movement_id, quantity, unit_cost_snapshot, cost_revision_snapshot, purchase_unit_label, stock_unit_label, purchase_quantity, conversion_factor, unit_cost_before, unit_cost_after, cost_revision_before, cost_input_kind, idempotency_key, request_fingerprint) VALUES ('9a1e5000-0000-4000-8000-000000000b01', '9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000501', 5, 40, 1, 'kg', 'kg', 5, 1, 40, 40, 1, 'legacy_unknown', '9a1e5000-0000-4000-8000-000000000a20', repeat('a', 64));
    INSERT INTO public.inventory_movements (id, business_id, product_id, movement_type, quantity_delta, stock_before, stock_after, unit_cost_snapshot, stock_receipt_id, reference_type, reference_id) VALUES ('9a1e5000-0000-4000-8000-000000000b02', '9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', 'restock', 5, 10, 10 + 5, 40, '9a1e5000-0000-4000-8000-000000000b01', 'stock_receipt', '9a1e5000-0000-4000-8000-000000000b01');
    v_step := 'check';
    SET CONSTRAINTS public.stock_receipts_movement_fk IMMEDIATE;
    ASSERT false, 'receipt names another movement: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_constraint = CONSTRAINT_NAME;
    ASSERT v_step = 'writing' AND v_state = '23503' AND v_constraint = 'inventory_movements_stock_receipt_fk', 'receipt names another movement: ' || v_step || ' ' || v_state || ' ' || v_constraint;
  END;
  v_after := md5(jsonb_build_object(
    'products', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.products AS p WHERE p.business_id = '9a1e5000-0000-4000-8000-000000000201'),
    'movements', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.inventory_movements AS m WHERE m.business_id = '9a1e5000-0000-4000-8000-000000000201'),
    'receipts', (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.id) FROM public.stock_receipts AS s WHERE s.business_id = '9a1e5000-0000-4000-8000-000000000201'),
    'reorders', (SELECT jsonb_agg(to_jsonb(q) ORDER BY q.id) FROM public.reorder_queue_items AS q WHERE q.business_id = '9a1e5000-0000-4000-8000-000000000201')
  )::text);
  ASSERT v_after = v_before, 'wrong pairs: something was kept';

  -- Control: a matching pair passes.
  BEGIN
    INSERT INTO public.stock_receipts (id, business_id, product_id, inventory_movement_id, quantity, unit_cost_snapshot, cost_revision_snapshot, purchase_unit_label, stock_unit_label, purchase_quantity, conversion_factor, unit_cost_before, unit_cost_after, cost_revision_before, cost_input_kind, idempotency_key, request_fingerprint) VALUES ('9a1e5000-0000-4000-8000-000000000b01', '9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000b02', 5, 40, 1, 'kg', 'kg', 5, 1, 40, 40, 1, 'legacy_unknown', '9a1e5000-0000-4000-8000-000000000a20', repeat('a', 64));
    INSERT INTO public.inventory_movements (id, business_id, product_id, movement_type, quantity_delta, stock_before, stock_after, unit_cost_snapshot, stock_receipt_id, reference_type, reference_id) VALUES ('9a1e5000-0000-4000-8000-000000000b02', '9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', 'restock', 5, 10, 10 + 5, 40, '9a1e5000-0000-4000-8000-000000000b01', 'stock_receipt', '9a1e5000-0000-4000-8000-000000000b01');
    SET CONSTRAINTS public.stock_receipts_movement_fk IMMEDIATE;
    RAISE EXCEPTION 'undo' USING ERRCODE = 'RTUND';
  EXCEPTION WHEN SQLSTATE 'RTUND' THEN NULL;
  END;
  v_after := md5(jsonb_build_object(
    'products', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.products AS p WHERE p.business_id = '9a1e5000-0000-4000-8000-000000000201'),
    'movements', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.inventory_movements AS m WHERE m.business_id = '9a1e5000-0000-4000-8000-000000000201'),
    'receipts', (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.id) FROM public.stock_receipts AS s WHERE s.business_id = '9a1e5000-0000-4000-8000-000000000201'),
    'reorders', (SELECT jsonb_agg(to_jsonb(q) ORDER BY q.id) FROM public.reorder_queue_items AS q WHERE q.business_id = '9a1e5000-0000-4000-8000-000000000201')
  )::text);
  ASSERT v_after = v_before, 'control: something was kept';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $t$
DECLARE
  v_id uuid;
  v_step text;
  v_state text;
  v_constraint text;
  v_before text;
  v_after text;
BEGIN
  -- 2. What the real functions write passes.
  v_id := (public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', 5, NULL)->>'id')::uuid;
  PERFORM public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'queued', 'ordered');
  PERFORM public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a01', v_id, 2, NULL);
  PERFORM public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a02', v_id, 3, NULL);
  PERFORM public.record_stock_receipt('9a1e5000-0000-4000-8000-000000000a03', '9a1e5000-0000-4000-8000-000000000305', 1, NULL);
  SET CONSTRAINTS public.stock_receipts_movement_fk IMMEDIATE;
  SET CONSTRAINTS public.stock_receipts_movement_fk DEFERRED;
  v_id := (public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000302', 5, NULL)->>'id')::uuid;
  PERFORM public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'queued', 'ordered');
  PERFORM set_config('rtest.reorder', v_id::text, true);
END
$t$;

DO $t$
DECLARE
  v_id uuid;
  v_step text;
  v_state text;
  v_constraint text;
  v_before text;
  v_after text;
BEGIN
  v_before := md5(jsonb_build_object(
    'products', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.products AS p WHERE p.business_id = '9a1e5000-0000-4000-8000-000000000201'),
    'movements', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.inventory_movements AS m WHERE m.business_id = '9a1e5000-0000-4000-8000-000000000201'),
    'receipts', (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.id) FROM public.stock_receipts AS s WHERE s.business_id = '9a1e5000-0000-4000-8000-000000000201'),
    'reorders', (SELECT jsonb_agg(to_jsonb(q) ORDER BY q.id) FROM public.reorder_queue_items AS q WHERE q.business_id = '9a1e5000-0000-4000-8000-000000000201')
  )::text);

  -- 3. Failure after the receipt and stock writes, before the movement is saved.
  -- Part 1 rolls back its writes, and Part 2 checks its receipt links before
  -- returning. Install this constraint before this call can queue any events.
  -- Only the constraint setup uses postgres; the RPC uses the original owner.
  BEGIN
    v_step := 'adding constraint';
    RESET ROLE;
    ALTER TABLE public.inventory_movements ADD CONSTRAINT rt_s3b_refuse_receipt_movement
      CHECK (product_id <> '9a1e5000-0000-4000-8000-000000000302'::uuid OR stock_receipt_id IS NULL) NOT VALID;
    SET LOCAL ROLE authenticated;
    ASSERT current_user = 'authenticated' AND auth.uid() = '9a1e5000-0000-4000-8000-000000000101'::uuid, 'early check: original owner must call the RPC';
    v_step := 'receiving';
    PERFORM public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a04', current_setting('rtest.reorder')::uuid, 5, NULL);
    ASSERT false, 'early check: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_constraint = CONSTRAINT_NAME;
    ASSERT v_step = 'receiving' AND v_state = '23514' AND v_constraint = 'rt_s3b_refuse_receipt_movement', 'early check: ' || v_step || ' ' || v_state || ' ' || v_constraint;
  END;
  v_after := md5(jsonb_build_object(
    'products', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.products AS p WHERE p.business_id = '9a1e5000-0000-4000-8000-000000000201'),
    'movements', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.inventory_movements AS m WHERE m.business_id = '9a1e5000-0000-4000-8000-000000000201'),
    'receipts', (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.id) FROM public.stock_receipts AS s WHERE s.business_id = '9a1e5000-0000-4000-8000-000000000201'),
    'reorders', (SELECT jsonb_agg(to_jsonb(q) ORDER BY q.id) FROM public.reorder_queue_items AS q WHERE q.business_id = '9a1e5000-0000-4000-8000-000000000201')
  )::text);
  ASSERT v_after = v_before, 'early check: something was kept';
  ASSERT NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS c WHERE c.conrelid = 'public.inventory_movements'::regclass AND c.conname = 'rt_s3b_refuse_receipt_movement'), 'the temporary movement constraint must be gone';
END
$t$;

RESET ROLE;
DO $t$
DECLARE
  v_id uuid;
  v_step text;
  v_state text;
  v_constraint text;
  v_before text;
  v_after text;
BEGIN
  v_before := md5(jsonb_build_object(
    'products', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.products AS p WHERE p.business_id = '9a1e5000-0000-4000-8000-000000000201'),
    'movements', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.inventory_movements AS m WHERE m.business_id = '9a1e5000-0000-4000-8000-000000000201'),
    'receipts', (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.id) FROM public.stock_receipts AS s WHERE s.business_id = '9a1e5000-0000-4000-8000-000000000201'),
    'reorders', (SELECT jsonb_agg(to_jsonb(q) ORDER BY q.id) FROM public.reorder_queue_items AS q WHERE q.business_id = '9a1e5000-0000-4000-8000-000000000201')
  )::text);

  -- 4. Failure at the last write: receipt, stock and movement are saved, then the
  --    reorder is refused. Still as this owner, but run by postgres.
  BEGIN
    ALTER TABLE public.reorder_queue_items ADD CONSTRAINT rt_s3b_refuse_received CHECK (status <> 'received') NOT VALID;
    PERFORM public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a04', current_setting('rtest.reorder')::uuid, 5, NULL);
    ASSERT false, 'last write: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_constraint = CONSTRAINT_NAME;
    ASSERT v_state = '23514' AND v_constraint = 'rt_s3b_refuse_received', 'last write: ' || v_state || ' ' || v_constraint;
  END;
  v_after := md5(jsonb_build_object(
    'products', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.products AS p WHERE p.business_id = '9a1e5000-0000-4000-8000-000000000201'),
    'movements', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.inventory_movements AS m WHERE m.business_id = '9a1e5000-0000-4000-8000-000000000201'),
    'receipts', (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.id) FROM public.stock_receipts AS s WHERE s.business_id = '9a1e5000-0000-4000-8000-000000000201'),
    'reorders', (SELECT jsonb_agg(to_jsonb(q) ORDER BY q.id) FROM public.reorder_queue_items AS q WHERE q.business_id = '9a1e5000-0000-4000-8000-000000000201')
  )::text);
  ASSERT v_after = v_before, 'last write: something was kept';
  ASSERT NOT EXISTS (SELECT 1 FROM pg_constraint AS c WHERE c.conname = 'rt_s3b_refuse_received'), 'the temporary constraint must be gone';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $t$
BEGIN
  -- Neither failure used up the request: it works now.
  ASSERT public.receive_reorder_item_v2('9a1e5000-0000-4000-8000-000000000a04', current_setting('rtest.reorder')::uuid, 5, NULL)->>'status' = 'received', 'the same request must work';
  SET CONSTRAINTS public.stock_receipts_movement_fk IMMEDIATE;
  SET CONSTRAINTS public.stock_receipts_movement_fk DEFERRED;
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
    WHERE m.stock_receipt_id IS DISTINCT FROM s.id OR m.business_id <> s.business_id OR m.product_id <> s.product_id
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
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE G05_receipt_links';
END
$t$;
