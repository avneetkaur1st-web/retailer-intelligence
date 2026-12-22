-- X03_reversal_after_correction | a full reversal also undoes the corrections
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
  v_run uuid;
  v_state text;
  v_msg text;
  v_hint text;
BEGIN
  -- Corrected twice, then reversed: everything is as before the production.
  v_run := (public.record_production_v2('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 10, NULL, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 1, 'reason', 'Bag torn open')), 5, NULL)->>'production_run_id')::uuid;
  PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c01', v_run, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 3.5)), 'Weighed the flour again');
  PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c02', v_run, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 2), jsonb_build_object('product_id', c_sugar, 'quantity', 0.6)), 'Weighed the flour again');
  r := public.reverse_production('9a1e5000-0000-4000-8000-000000000b01', v_run, 'Wrong quantity entered');
  ASSERT jsonb_array_length(r->'products') = 7, 'four movements of the run and three of its corrections undone: ' || r::text;
  ASSERT (SELECT p.current_stock = 10 AND p.unit_cost = 10 AND p.cost_revision = 5 FROM public.products AS p WHERE p.id = c_bread), 'bread: stock 10, cost 10';
  ASSERT (SELECT p.current_stock = 10 AND p.unit_cost = 40 AND p.cost_revision = 1 FROM public.products AS p WHERE p.id = c_flour), 'flour: stock 10, cost 40';
  ASSERT (SELECT p.current_stock = 5 AND p.unit_cost = 50 AND p.cost_revision = 1 FROM public.products AS p WHERE p.id = c_sugar), 'sugar: stock 5, cost 50';
  ASSERT (SELECT count(*) = 7 AND count(DISTINCT o.id) = 7 AND bool_and(m.product_id = o.product_id
            AND m.quantity_delta = -o.quantity_delta AND m.unit_cost_snapshot = o.unit_cost_snapshot
            AND (o.reference_id = v_run OR o.reference_id IN (SELECT x.id FROM public.production_corrections AS x WHERE x.production_run_id = v_run)))
          FROM public.inventory_movements AS m JOIN public.inventory_movements AS o ON o.id = m.reverses_movement_id
          WHERE m.movement_type = 'production_reversal'), 'each movement is reversed once';
  ASSERT (SELECT count(*) = 2 FROM public.production_corrections AS x WHERE x.production_run_id = v_run), 'the corrections stay in the history';
  ASSERT (public.reverse_production('9a1e5000-0000-4000-8000-000000000b01', v_run, 'Wrong quantity entered') - 'replayed') = (r - 'replayed'), 'replay';
  ASSERT (SELECT p.current_stock = 10 AND p.unit_cost = 40 AND p.cost_revision = 1 FROM public.products AS p WHERE p.id = c_flour), 'flour: stock 10, cost 40';
  -- The cost of the bread was set by hand before the correction. The reversal takes out the
  -- corrected batch and does not bring back the old cost of 10.
  v_run := (public.record_production_v2('9a1e5000-0000-4000-8000-000000000a02', c_recipe, 10, NULL, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 1, 'reason', 'Bag torn open')), 5, NULL)->>'production_run_id')::uuid;
  PERFORM public.update_product_unit_cost(c_bread, '9a1e5000-0000-4000-8000-000000000a03', 20, 'New cost by hand');
  PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c03', v_run, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 3.5)), 'Weighed the flour again');
  ASSERT (SELECT p.current_stock = 20 AND p.unit_cost = 22 FROM public.products AS p WHERE p.id = c_bread), 'bread: stock 20, cost 22';
  PERFORM public.reverse_production('9a1e5000-0000-4000-8000-000000000b02', v_run, 'Wrong quantity entered');
  ASSERT (SELECT p.current_stock = 10 AND p.unit_cost = 23 FROM public.products AS p WHERE p.id = c_bread), 'bread: stock 10, cost 23';
  ASSERT (SELECT p.current_stock = 10 AND p.unit_cost = 40 AND p.cost_revision = 1 FROM public.products AS p WHERE p.id = c_flour), 'flour: stock 10, cost 40';
  -- Flour became dearer between the production and its correction.
  v_run := (public.record_production_v2('9a1e5000-0000-4000-8000-000000000a04', c_recipe, 10, NULL, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 1, 'reason', 'Bag torn open')), 5, NULL)->>'production_run_id')::uuid;
  ASSERT (SELECT p.current_stock = 20 AND p.unit_cost = 20 FROM public.products AS p WHERE p.id = c_bread), 'bread: stock 20, cost 20';
  PERFORM public.record_stock_receipt('9a1e5000-0000-4000-8000-000000000a05', c_flour, 3.5, NULL, NULL, 60);
  PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c04', v_run, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 3.5)), 'Weighed the flour again');
  ASSERT (SELECT p.current_stock = 9 AND p.unit_cost = 47.78 AND p.cost_revision = 3 FROM public.products AS p WHERE p.id = c_flour), 'flour: stock 9, cost 47.78';
  ASSERT (SELECT p.current_stock = 20 AND p.unit_cost = 22 FROM public.products AS p WHERE p.id = c_bread), 'bread: stock 20, cost 22';
  PERFORM public.reverse_production('9a1e5000-0000-4000-8000-000000000b03', v_run, 'Wrong quantity entered');
  ASSERT (SELECT p.current_stock = 13.5 AND p.unit_cost = 45.19 AND p.cost_revision = 4 FROM public.products AS p WHERE p.id = c_flour), 'flour: stock 13.5, cost 45.19';
  ASSERT (SELECT p.current_stock = 10 AND p.unit_cost = 23 FROM public.products AS p WHERE p.id = c_bread), 'bread: stock 10, cost 23';
  ASSERT (SELECT p.current_stock = 5 AND p.unit_cost = 50 AND p.cost_revision = 1 FROM public.products AS p WHERE p.id = c_sugar), 'sugar: stock 5, cost 50';
  ASSERT (SELECT count(*) = 1 FROM public.product_cost_changes AS c WHERE c.product_id = c_flour AND c.change_source = 'production_reversal'), 'one cost change for the flour';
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
  RAISE NOTICE 'PASS FILE X03_reversal_after_correction';
END
$t$;
