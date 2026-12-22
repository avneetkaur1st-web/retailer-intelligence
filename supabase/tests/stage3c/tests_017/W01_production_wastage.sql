-- W01_production_wastage | cost, stock, retries, and the difference from shrinkage
DO $t$
BEGIN
  IF current_setting('plpgsql.check_asserts') IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'plpgsql.check_asserts is off, so ASSERT would check nothing' USING ERRCODE = 'P0004';
  END IF;
  ASSERT current_setting('rtest.harness_txid', true) = txid_current()::text
    AND now() < statement_timestamp() AND current_user = 'postgres', 'run this file through the test runner';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;
-- Bakery: 10 kg flour at 40, 5 kg sugar at 50, 1 kg salt at 10, 10 loaves at 10.
DO $t$
BEGIN
  PERFORM public.set_business_model('9a1e5000-0000-4000-8000-000000000201', 'manufacturing');
  PERFORM public.import_inventory_batch_v2('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000901', '[
    {"sku":"FLOUR-3C","productName":"Flour","category":"Test","unitLabel":"kg","unitCost":40,"sellingPrice":0,"currentStock":10,"productClassification":"raw_material"},
    {"sku":"SUGAR-3C","productName":"Sugar","category":"Test","unitLabel":"kg","unitCost":50,"sellingPrice":0,"currentStock":5,"productClassification":"raw_material"},
    {"sku":"SALT-3C","productName":"Salt","category":"Test","unitLabel":"kg","unitCost":10,"sellingPrice":0,"currentStock":1,"productClassification":"raw_material"},
    {"sku":"BREAD-3C","productName":"Bread","category":"Test","unitLabel":"units","unitCost":10,"sellingPrice":25,"currentStock":10,"productClassification":"finished_good"}]'::jsonb);
  PERFORM set_config('rtest.flour', (SELECT p.id::text FROM public.products AS p WHERE p.business_id = '9a1e5000-0000-4000-8000-000000000201' AND p.sku = 'FLOUR-3C'), true);
  PERFORM set_config('rtest.sugar', (SELECT p.id::text FROM public.products AS p WHERE p.business_id = '9a1e5000-0000-4000-8000-000000000201' AND p.sku = 'SUGAR-3C'), true);
  PERFORM set_config('rtest.salt', (SELECT p.id::text FROM public.products AS p WHERE p.business_id = '9a1e5000-0000-4000-8000-000000000201' AND p.sku = 'SALT-3C'), true);
  PERFORM set_config('rtest.bread', (SELECT p.id::text FROM public.products AS p WHERE p.business_id = '9a1e5000-0000-4000-8000-000000000201' AND p.sku = 'BREAD-3C'), true);
END
$t$;

-- 10 loaves need 2.5 kg flour and 500 g sugar.
DO $t$
BEGIN
  PERFORM set_config('rtest.recipe', public.save_product_recipe(current_setting('rtest.bread')::uuid, 10, jsonb_build_array(
    jsonb_build_object('product_id', current_setting('rtest.flour'), 'quantity', 2.5),
    jsonb_build_object('product_id', current_setting('rtest.sugar'), 'quantity', 500, 'unit', 'g')))->>'recipe_id', true);
END
$t$;
DO $t$
DECLARE
  c_flour constant uuid := current_setting('rtest.flour')::uuid;
  c_sugar constant uuid := current_setting('rtest.sugar')::uuid;
  c_salt constant uuid := current_setting('rtest.salt')::uuid;
  c_bread constant uuid := current_setting('rtest.bread')::uuid;
  c_recipe constant uuid := current_setting('rtest.recipe')::uuid;
  r jsonb;
  v_state text;
  v_msg text;
  v_hint text;
BEGIN
  -- 10 loaves use 2.5 kg flour and 0.5 kg sugar; 1 kg more flour is wasted.
  r := public.record_production_v2('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 10, NULL, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 1, 'reason', ' Bag torn open ')), 5, NULL);
  ASSERT (r->>'materials_cost')::numeric = 125 AND (r->>'wastage_cost')::numeric = 40 AND (r->>'extra_cost')::numeric = 5
    AND (r->>'total_cost')::numeric = 170 AND (r->>'output_unit_cost')::numeric = 17 AND (r->>'unit_cost_after')::numeric = 13.5
    AND jsonb_array_length(r->'wastage') = 1 AND r->'wastage'->0->>'reason' = 'Bag torn open' AND r->'replayed' = 'false'::jsonb, 'result: ' || r::text;
  ASSERT (SELECT p.current_stock = 20 AND p.unit_cost = 13.5 AND p.cost_revision = 2 FROM public.products AS p WHERE p.id = c_bread), 'bread: stock 20, cost 13.5';
  ASSERT (SELECT p.current_stock = 6.5 AND p.unit_cost = 40 AND p.cost_revision = 1 FROM public.products AS p WHERE p.id = c_flour), 'flour: stock 6.5, cost 40';
  ASSERT (SELECT p.current_stock = 4.5 AND p.unit_cost = 50 AND p.cost_revision = 1 FROM public.products AS p WHERE p.id = c_sugar), 'sugar: stock 4.5, cost 50';
  -- Expected use, actual use and wastage are three separate quantities.
  ASSERT (SELECT l.expected_quantity = 2.5 AND l.actual_quantity = 2.5 AND l.line_cost = 100
          FROM public.production_run_materials AS l WHERE l.production_run_id = (r->>'production_run_id')::uuid AND l.product_id = c_flour), 'actual use without the wastage';
  ASSERT (SELECT count(*) = 1 AND bool_and(x.product_id = c_flour AND x.quantity = 1 AND x.unit_cost = 40 AND x.line_cost = 40
            AND x.stock_unit_label = 'kg' AND x.reason = 'Bag torn open')
          FROM public.production_run_wastage AS x WHERE x.production_run_id = (r->>'production_run_id')::uuid), 'one wastage line';
  ASSERT (SELECT count(*) = 4 AND count(*) FILTER (WHERE m.movement_type = 'production_consumption' AND m.product_id = c_flour
              AND m.quantity_delta = -2.5 AND m.stock_before = 10 AND m.stock_after = 7.5) = 1
            AND count(*) FILTER (WHERE m.movement_type = 'production_wastage' AND m.product_id = c_flour AND m.quantity_delta = -1
              AND m.stock_before = 7.5 AND m.stock_after = 6.5 AND m.unit_cost_snapshot = 40 AND m.note = 'Wasted in production: Bag torn open'
              AND m.created_by = '9a1e5000-0000-4000-8000-000000000101') = 1
          FROM public.inventory_movements AS m WHERE m.reference_type = 'production_run' AND m.reference_id = (r->>'production_run_id')::uuid), 'use and wastage are separate movements';
  -- A retry gives the same answer and moves nothing.
  ASSERT (public.record_production_v2('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 10, '[]'::jsonb, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 1.000, 'reason', 'Bag torn open')), 5.00, NULL) - 'replayed') = (r - 'replayed'), 'replay';
  ASSERT (SELECT p.current_stock = 20 AND p.unit_cost = 13.5 AND p.cost_revision = 2 FROM public.products AS p WHERE p.id = c_bread), 'bread: stock 20, cost 13.5';
  ASSERT (SELECT p.current_stock = 6.5 AND p.unit_cost = 40 AND p.cost_revision = 1 FROM public.products AS p WHERE p.id = c_flour), 'flour: stock 6.5, cost 40';
  BEGIN
    PERFORM public.record_production_v2('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 10, NULL, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 2, 'reason', 'Bag torn open')), 5, NULL);
    ASSERT false, 'same key, other wasted quantity: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'This idempotency key%' AND v_hint = 'idempotency_key_conflict', 'same key, other wasted quantity: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_production_v2('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 10, NULL, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 1, 'reason', 'Fell on the floor')), 5, NULL);
    ASSERT false, 'same key, other reason: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'This idempotency key%' AND v_hint = 'idempotency_key_conflict', 'same key, other reason: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_production_v2('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 10, NULL, NULL, 5, NULL);
    ASSERT false, 'same key, no wastage: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'This idempotency key%' AND v_hint = 'idempotency_key_conflict', 'same key, no wastage: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_production('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 10, NULL, 5, NULL);
    ASSERT false, 'same key, function of 016: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'This idempotency key%' AND v_hint = 'idempotency_key_conflict', 'same key, function of 016: got ' || v_state || ' ' || v_msg;
  END;
  -- Without wastage, both functions are the same request.
  r := public.record_production('9a1e5000-0000-4000-8000-000000000a02', c_recipe, 10, NULL, 0, NULL);
  ASSERT (r->>'wastage_cost')::numeric = 0 AND r->'wastage' = '[]'::jsonb AND (r->>'total_cost')::numeric = 125, 'no wastage: ' || r::text;
  ASSERT (public.record_production_v2('9a1e5000-0000-4000-8000-000000000a02', c_recipe, 10, NULL, '[]'::jsonb, 0, NULL) - 'replayed') = (r - 'replayed'), 'replay through the new function';
  ASSERT (SELECT p.current_stock = 30 AND p.unit_cost = 13.17 AND p.cost_revision = 3 FROM public.products AS p WHERE p.id = c_bread), 'bread: stock 30, cost 13.17';
  ASSERT (SELECT p.current_stock = 4 AND p.unit_cost = 40 AND p.cost_revision = 1 FROM public.products AS p WHERE p.id = c_flour), 'flour: stock 4, cost 40';
  ASSERT (SELECT p.current_stock = 4 AND p.unit_cost = 50 AND p.cost_revision = 1 FROM public.products AS p WHERE p.id = c_sugar), 'sugar: stock 4, cost 50';
  -- Flour spoiled in the store is ordinary shrinkage and does not change any production.
  PERFORM public.adjust_inventory_stock_v2('9a1e5000-0000-4000-8000-000000000a03', c_flour, -1, 'shrinkage', 'Spoiled in the store');
  ASSERT (SELECT p.current_stock = 3 AND p.unit_cost = 40 AND p.cost_revision = 1 FROM public.products AS p WHERE p.id = c_flour), 'flour: stock 3, cost 40';
  ASSERT (SELECT p.current_stock = 30 AND p.unit_cost = 13.17 AND p.cost_revision = 3 FROM public.products AS p WHERE p.id = c_bread), 'bread: stock 30, cost 13.17';
  ASSERT (SELECT count(*) FILTER (WHERE m.movement_type = 'shrinkage' AND m.reference_id IS NULL AND m.quantity_delta = -1) = 1
            AND count(*) FILTER (WHERE m.movement_type = 'shrinkage') = 1 AND count(*) FILTER (WHERE m.movement_type = 'production_wastage') = 1
          FROM public.inventory_movements AS m WHERE m.product_id = c_flour), 'shrinkage and production wastage stay apart';
  ASSERT (SELECT count(*) = 1 FROM public.production_run_wastage), 'shrinkage adds no wastage line';
  BEGIN
    PERFORM public.adjust_inventory_stock_v2('9a1e5000-0000-4000-8000-000000000a04', c_flour, -1, 'production_wastage', 'Bag torn open');
    ASSERT false, 'adjustment as production wastage: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Invalid movement type%', 'adjustment as production wastage: got ' || v_state || ' ' || v_msg;
  END;
  -- Use and wastage together may take the last of a material.
  r := public.record_production_v2('9a1e5000-0000-4000-8000-000000000a05', c_recipe, 2, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 1)), jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 2, 'reason', 'Dough burnt')), 0, NULL);
  ASSERT (r->>'materials_cost')::numeric = 45 AND (r->>'wastage_cost')::numeric = 80 AND (r->>'output_unit_cost')::numeric = 62.5, 'use and wastage: ' || r::text;
  ASSERT (SELECT l.expected_quantity = 0.5 AND l.actual_quantity = 1 AND x.quantity = 2
          FROM public.production_run_materials AS l JOIN public.production_run_wastage AS x USING (production_run_id, product_id)
          WHERE l.production_run_id = (r->>'production_run_id')::uuid AND l.product_id = c_flour), 'expected 0.5, used 1, wasted 2';
  ASSERT (SELECT p.current_stock = 0 AND p.unit_cost = 40 AND p.cost_revision = 1 FROM public.products AS p WHERE p.id = c_flour), 'flour: stock 0, cost 40';
  ASSERT (SELECT p.current_stock = 3.9 AND p.unit_cost = 50 AND p.cost_revision = 1 FROM public.products AS p WHERE p.id = c_sugar), 'sugar: stock 3.9, cost 50';
  ASSERT (SELECT p.current_stock = 32 AND p.unit_cost = 16.25 AND p.cost_revision = 4 FROM public.products AS p WHERE p.id = c_bread), 'bread: stock 32, cost 16.25';
  -- Every product shows the stock of its last movement, and movements form one chain.
  ASSERT NOT EXISTS (
    SELECT 1 FROM public.products AS p
    WHERE p.sku LIKE '%-3C' AND p.current_stock <> (
      SELECT m.stock_after FROM public.inventory_movements AS m WHERE m.product_id = p.id ORDER BY m.movement_seq DESC LIMIT 1)
  ), 'stock must match the last movement';
  ASSERT NOT EXISTS (
    SELECT 1 FROM (SELECT m.stock_before, lag(m.stock_after) OVER (PARTITION BY m.product_id ORDER BY m.movement_seq) AS previous
                   FROM public.inventory_movements AS m JOIN public.products AS p ON p.id = m.product_id WHERE p.sku LIKE '%-3C') AS h
    WHERE h.previous IS NOT NULL AND h.previous <> h.stock_before
  ), 'each movement must continue from the one before it';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE W01_production_wastage';
END
$t$;
