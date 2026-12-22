-- S01_movement_guard | only trusted functions add movements, and the database numbers them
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
SET LOCAL request.jwt.claims = '';
SET LOCAL ROLE service_role;
DO $t$
DECLARE
  v_state text;
  v_msg text;
  v_hint text;
BEGIN
  BEGIN
    INSERT INTO public.inventory_movements (business_id, product_id, movement_type, quantity_delta, stock_before, stock_after, unit_cost_snapshot)
    VALUES ('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', 'restock', 1, 10, 11, 40);
    ASSERT false, 'service_role insert: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'service_role insert: got ' || v_state || ' ' || v_msg;
  END;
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
    INSERT INTO public.inventory_movements (business_id, product_id, movement_type, quantity_delta, stock_before, stock_after, unit_cost_snapshot)
    VALUES ('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', 'restock', 1, 10, 11, 40);
    ASSERT false, 'authenticated insert: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'authenticated insert: got ' || v_state || ' ' || v_msg;
  END;

  PERFORM public.adjust_inventory_stock('9a1e5000-0000-4000-8000-000000000301', 5, 'restock', NULL);
  PERFORM public.record_sale('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000a01', 'cash', '[{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"2"}]'::jsonb);
  PERFORM public.adjust_inventory_stock_v2('9a1e5000-0000-4000-8000-000000000a02', '9a1e5000-0000-4000-8000-000000000301', -1, 'shrinkage', NULL);
  PERFORM public.import_inventory_batch_v2('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000a03', '[{"sku":"TEST-RICE","productName":"Test","category":"Test Grocery","unitLabel":"kg","unitCost":"40","sellingPrice":"25","currentStock":"20"}]'::jsonb, 'overwrite', false);
  ASSERT (SELECT array_agg(m.movement_type ORDER BY m.movement_seq) = ARRAY['initial_import', 'restock', 'sale', 'shrinkage', 'import_overwrite']
          FROM public.inventory_movements AS m WHERE m.product_id = '9a1e5000-0000-4000-8000-000000000301'), 'movement order';
  ASSERT NOT EXISTS (
    SELECT 1
    FROM (SELECT m.stock_before, lag(m.stock_after) OVER (ORDER BY m.movement_seq) AS previous
          FROM public.inventory_movements AS m WHERE m.product_id = '9a1e5000-0000-4000-8000-000000000301') AS h
    WHERE h.previous IS NOT NULL AND h.previous <> h.stock_before
  ), 'each movement must continue from the one before it';
  ASSERT (SELECT array_agg(m.reference_type ORDER BY m.movement_seq) = ARRAY['inventory_import_batch', NULL, 'sale', NULL, 'inventory_import_batch']
          FROM public.inventory_movements AS m WHERE m.product_id = '9a1e5000-0000-4000-8000-000000000301'), 'reference types';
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
    INSERT INTO public.inventory_movements (
      business_id, product_id, movement_type, quantity_delta, stock_before, stock_after, unit_cost_snapshot, reference_id
    ) VALUES ('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301',
      'sale', -1, 20, 19, 40, '9a1e5000-0000-4000-8000-000000000a99');
    ASSERT false, 'unmatched sale source: was not refused';
  EXCEPTION WHEN SQLSTATE '23514' THEN NULL;
  END;
  -- A real sale is not sufficient: quantity and cost must match its immutable line.
  BEGIN
    INSERT INTO public.inventory_movements (business_id, product_id, movement_type, quantity_delta, stock_before, stock_after, unit_cost_snapshot, reference_id)
    SELECT m.business_id, m.product_id, 'sale', -1, 20, 19, m.unit_cost_snapshot, m.reference_id
    FROM public.inventory_movements AS m WHERE m.product_id = '9a1e5000-0000-4000-8000-000000000301' AND m.movement_type = 'sale';
    ASSERT false, 'sale with wrong quantity: was not refused';
  EXCEPTION WHEN SQLSTATE '23514' THEN NULL;
  END;
  BEGIN
    INSERT INTO public.inventory_movements (business_id, product_id, movement_type, quantity_delta, stock_before, stock_after, unit_cost_snapshot, reference_id)
    SELECT m.business_id, m.product_id, 'sale', -2, 20, 18, m.unit_cost_snapshot + 1, m.reference_id
    FROM public.inventory_movements AS m WHERE m.product_id = '9a1e5000-0000-4000-8000-000000000301' AND m.movement_type = 'sale';
    ASSERT false, 'sale with wrong cost: was not refused';
  EXCEPTION WHEN SQLSTATE '23514' THEN NULL;
  END;
  BEGIN
    INSERT INTO public.inventory_movements (business_id, product_id, movement_type, quantity_delta, stock_before, stock_after, unit_cost_snapshot, idempotency_key)
    VALUES ('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', 'restock', 1, 20, 21, 40, '9a1e5000-0000-4000-8000-000000000a02');
    ASSERT false, 'duplicate movement key: was not refused';
  EXCEPTION WHEN SQLSTATE '23505' THEN NULL;
  END;
  ASSERT (SELECT count(*) = 5 FROM public.inventory_movements AS m WHERE m.product_id = '9a1e5000-0000-4000-8000-000000000301'), 'rejected movement attempts add nothing';
  BEGIN
    INSERT INTO public.inventory_movements (business_id, product_id, movement_type, quantity_delta, stock_before, stock_after, unit_cost_snapshot, movement_seq)
    VALUES ('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', 'restock', 1, 20, 21, 40, 1);
    ASSERT false, 'a supplied number: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '428C9' AND v_msg LIKE '%movement_seq%', 'a supplied number: got ' || v_state || ' ' || v_msg;
  END;
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE S01_movement_guard';
END
$t$;
