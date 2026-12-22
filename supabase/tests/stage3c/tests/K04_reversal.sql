-- K04_reversal | full reversal of stock and cost, and when it is refused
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
  v_run uuid;
  v_run2 uuid;
  r jsonb;
  v_state text;
  v_msg text;
  v_hint text;
BEGIN
  -- Reversed at once: everything is exactly as before.
  v_run := (public.record_production('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 20, NULL, 30, NULL)->>'production_run_id')::uuid;
  BEGIN
    PERFORM public.reverse_production('9a1e5000-0000-4000-8000-000000000b01', v_run, ' x ');
    ASSERT false, 'no reason: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'A reason of 5 to 300%', 'no reason: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.reverse_production(NULL, v_run, 'Wrong quantity entered');
    ASSERT false, 'no key: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_idempotency_key is required.', 'no key: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.reverse_production('9a1e5000-0000-4000-8000-000000000b01', '9a1e5000-0000-4000-8000-000000000a99', 'Wrong quantity entered');
    ASSERT false, 'unknown run: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Production not found%', 'unknown run: got ' || v_state || ' ' || v_msg;
  END;
  r := public.reverse_production('9a1e5000-0000-4000-8000-000000000b01', v_run, 'Wrong quantity entered');
  ASSERT r->'replayed' = 'false'::jsonb AND jsonb_array_length(r->'products') = 3, 'result: ' || r::text;
  ASSERT (SELECT p.current_stock = 10 AND p.unit_cost = 10 AND p.cost_revision = 3 FROM public.products AS p WHERE p.id = c_bread), 'bread: stock 10, cost 10';
  ASSERT (SELECT p.current_stock = 10 AND p.unit_cost = 40 AND p.cost_revision = 1 FROM public.products AS p WHERE p.id = c_flour), 'flour: stock 10, cost 40';
  ASSERT (SELECT p.current_stock = 5 AND p.unit_cost = 50 AND p.cost_revision = 1 FROM public.products AS p WHERE p.id = c_sugar), 'sugar: stock 5, cost 50';
  ASSERT (SELECT count(*) = 3 AND bool_and(o.reference_id = v_run AND m.quantity_delta = -o.quantity_delta AND m.unit_cost_snapshot = o.unit_cost_snapshot)
          FROM public.inventory_movements AS m JOIN public.inventory_movements AS o ON o.id = m.reverses_movement_id
          WHERE m.movement_type = 'production_reversal'), 'each movement is reversed once';
  ASSERT EXISTS (SELECT 1 FROM public.production_runs AS x WHERE x.id = v_run), 'the original stays in the history';
  ASSERT (public.reverse_production('9a1e5000-0000-4000-8000-000000000b01', v_run, 'Wrong quantity entered') - 'replayed') = (r - 'replayed'), 'replay';
  BEGIN
    PERFORM public.reverse_production('9a1e5000-0000-4000-8000-000000000b01', v_run, 'Another reason');
    ASSERT false, 'same key, other reason: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'This idempotency key%' AND v_hint = 'idempotency_key_conflict', 'same key, other reason: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.reverse_production('9a1e5000-0000-4000-8000-000000000b02', v_run, 'Wrong quantity entered');
    ASSERT false, 'second reversal: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'This production was already reversed.' AND v_hint = 'already_reversed', 'second reversal: got ' || v_state || ' ' || v_msg;
  END;
  -- Flour became dearer meanwhile: it returns at the cost it went out with.
  v_run := (public.record_production('9a1e5000-0000-4000-8000-000000000a02', c_recipe, 20, NULL, 0, NULL)->>'production_run_id')::uuid;
  ASSERT (SELECT p.current_stock = 30 AND p.unit_cost = 11.67 FROM public.products AS p WHERE p.id = c_bread), 'bread: stock 30, cost 11.67';
  PERFORM public.record_stock_receipt('9a1e5000-0000-4000-8000-000000000a03', c_flour, 5, NULL, NULL, 60);
  ASSERT (SELECT p.current_stock = 10 AND p.unit_cost = 50 AND p.cost_revision = 2 FROM public.products AS p WHERE p.id = c_flour), 'flour: stock 10, cost 50';
  PERFORM public.reverse_production('9a1e5000-0000-4000-8000-000000000b02', v_run, 'Wrong quantity entered');
  ASSERT (SELECT p.current_stock = 15 AND p.unit_cost = 46.67 AND p.cost_revision = 3 FROM public.products AS p WHERE p.id = c_flour), 'flour: stock 15, cost 46.67';
  ASSERT (SELECT p.current_stock = 5 AND p.unit_cost = 50 AND p.cost_revision = 1 FROM public.products AS p WHERE p.id = c_sugar), 'sugar: stock 5, cost 50';
  ASSERT (SELECT p.current_stock = 10 AND p.unit_cost = 10 FROM public.products AS p WHERE p.id = c_bread), 'bread: stock 10, cost 10';
  ASSERT (SELECT count(*) = 1 FROM public.product_cost_changes AS c WHERE c.product_id = c_flour AND c.change_source = 'production_reversal'
            AND c.unit_cost_before = 50 AND c.unit_cost_after = 46.67), 'cost history of the reversal';
  -- Two runs, reversed from last to first. The first reversal does not block the second.
  v_run := (public.record_production('9a1e5000-0000-4000-8000-000000000a04', c_recipe, 20, NULL, 0, NULL)->>'production_run_id')::uuid;
  v_run2 := (public.record_production('9a1e5000-0000-4000-8000-000000000a05', c_recipe, 10, NULL, 0, NULL)->>'production_run_id')::uuid;
  ASSERT (SELECT p.current_stock = 40 AND p.unit_cost = 13.13 FROM public.products AS p WHERE p.id = c_bread), 'bread: stock 40, cost 13.13';
  PERFORM public.reverse_production('9a1e5000-0000-4000-8000-000000000b03', v_run2, 'Wrong quantity entered');
  ASSERT (SELECT p.current_stock = 30 AND p.unit_cost = 12.78 FROM public.products AS p WHERE p.id = c_bread), 'bread: stock 30, cost 12.78';
  PERFORM public.reverse_production('9a1e5000-0000-4000-8000-000000000b04', v_run, 'Wrong quantity entered');
  ASSERT (SELECT p.current_stock = 10 AND p.unit_cost = 10 FROM public.products AS p WHERE p.id = c_bread), 'bread: stock 10, cost 10';
  ASSERT (SELECT p.current_stock = 15 AND p.unit_cost = 46.67 FROM public.products AS p WHERE p.id = c_flour), 'flour: stock 15, cost 46.67';
  -- A cost changed by hand so far that the batch cost cannot be taken out again.
  v_run := (public.record_production('9a1e5000-0000-4000-8000-000000000a06', c_recipe, 20, NULL, 0, NULL)->>'production_run_id')::uuid;
  PERFORM public.update_product_unit_cost(c_bread, '9a1e5000-0000-4000-8000-000000000a07', 0.01, 'Test of a wrong cost');
  BEGIN
    PERFORM public.reverse_production('9a1e5000-0000-4000-8000-000000000b05', v_run, 'Wrong quantity entered');
    ASSERT false, 'cost changed: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'The cost of Bread was changed%' AND v_hint = 'cost_changed', 'cost changed: got ' || v_state || ' ' || v_msg;
  END;
  ASSERT (SELECT p.current_stock = 30 AND p.unit_cost = 0.01 FROM public.products AS p WHERE p.id = c_bread), 'bread: stock 30, cost 0.01';
  PERFORM public.update_product_unit_cost(c_bread, '9a1e5000-0000-4000-8000-000000000a08', 12.78, 'Correct cost again');
  -- More loaves arrived: the exact batch cost comes out of the new average.
  PERFORM public.record_stock_receipt('9a1e5000-0000-4000-8000-000000000a09', c_bread, 10, NULL, NULL, 20);
  ASSERT (SELECT p.current_stock = 40 AND p.unit_cost = 14.59 FROM public.products AS p WHERE p.id = c_bread), 'bread: stock 40, cost 14.59';
  PERFORM public.reverse_production('9a1e5000-0000-4000-8000-000000000b05', v_run, 'Wrong quantity entered');
  ASSERT (SELECT p.current_stock = 20 AND p.unit_cost = 15.01 FROM public.products AS p WHERE p.id = c_bread), 'bread: stock 20, cost 15.01';
  -- Once stock of the finished good has gone out, nothing can be reversed.
  v_run := (public.record_production('9a1e5000-0000-4000-8000-000000000a10', c_recipe, 10, NULL, 0, NULL)->>'production_run_id')::uuid;
  PERFORM public.record_sale('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000a11', 'cash', jsonb_build_array(jsonb_build_object('product_id', c_bread, 'quantity', 1)));
  BEGIN
    PERFORM public.reverse_production('9a1e5000-0000-4000-8000-000000000b06', v_run, 'Wrong quantity entered');
    ASSERT false, 'sold since: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'This production cannot be reversed%' AND v_hint = 'finished_goods_used', 'sold since: got ' || v_state || ' ' || v_msg;
  END;
  ASSERT NOT EXISTS (SELECT 1 FROM public.production_reversals AS v WHERE v.production_run_id = v_run)
    AND (SELECT p.current_stock = 29 FROM public.products AS p WHERE p.id = c_bread), 'a refused reversal changes nothing';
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
  RAISE NOTICE 'PASS FILE K04_reversal';
END
$t$;
