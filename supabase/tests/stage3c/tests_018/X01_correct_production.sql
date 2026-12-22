-- X01_correct_production | stock, cost, retries and repeated corrections; the original stays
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
BEGIN
  PERFORM set_config('rtest.run', public.record_production_v2('9a1e5000-0000-4000-8000-000000000a01', current_setting('rtest.recipe')::uuid, 10, NULL,
    jsonb_build_array(jsonb_build_object('product_id', current_setting('rtest.flour'), 'quantity', 1, 'reason', 'Bag torn open')), 5, NULL)->>'production_run_id', true);
END
$t$;
DO $t$
DECLARE
  c_flour constant uuid := current_setting('rtest.flour')::uuid;
  c_sugar constant uuid := current_setting('rtest.sugar')::uuid;
  c_salt constant uuid := current_setting('rtest.salt')::uuid;
  c_bread constant uuid := current_setting('rtest.bread')::uuid;
  c_recipe constant uuid := current_setting('rtest.recipe')::uuid;
  c_run constant uuid := current_setting('rtest.run')::uuid;
  r jsonb;
  v_state text;
  v_msg text;
  v_hint text;
BEGIN
  ASSERT (SELECT p.current_stock = 20 AND p.unit_cost = 13.5 AND p.cost_revision = 2 FROM public.products AS p WHERE p.id = c_bread), 'bread: stock 20, cost 13.5';
  ASSERT (SELECT p.current_stock = 6.5 AND p.unit_cost = 40 AND p.cost_revision = 1 FROM public.products AS p WHERE p.id = c_flour), 'flour: stock 6.5, cost 40';
  PERFORM set_config('rtest.before', md5(jsonb_build_object(
    'run', (SELECT to_jsonb(x) FROM public.production_runs AS x WHERE x.id = c_run),
    'used', (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.line_number) FROM public.production_run_materials AS x WHERE x.production_run_id = c_run),
    'wasted', (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.product_id) FROM public.production_run_wastage AS x WHERE x.production_run_id = c_run),
    'moved', (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.movement_seq) FROM public.inventory_movements AS x WHERE x.reference_type = 'production_run' AND x.reference_id = c_run))::text), true);
  -- 3.5 kg flour was used, not 2.5. Sugar is named with the quantity that is already recorded.
  r := public.correct_production('9a1e5000-0000-4000-8000-000000000c01', c_run, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 3.5), jsonb_build_object('product_id', c_sugar, 'quantity', 0.5)), '  Weighed the flour again ');
  ASSERT (r->>'correction_number')::integer = 1 AND r->>'reason' = 'Weighed the flour again'
    AND (r->>'materials_cost_before')::numeric = 125 AND (r->>'materials_cost_after')::numeric = 165
    AND (r->>'total_cost_before')::numeric = 170 AND (r->>'total_cost_after')::numeric = 210 AND (r->>'output_unit_cost_after')::numeric = 21
    AND (r->>'unit_cost_before')::numeric = 13.5 AND (r->>'unit_cost_after')::numeric = 15.5
    AND jsonb_array_length(r->'materials') = 1 AND r->'replayed' = 'false'::jsonb, 'result: ' || r::text;
  ASSERT (SELECT p.current_stock = 20 AND p.unit_cost = 15.5 AND p.cost_revision = 3 FROM public.products AS p WHERE p.id = c_bread), 'bread: stock 20, cost 15.5';
  ASSERT (SELECT p.current_stock = 5.5 AND p.unit_cost = 40 AND p.cost_revision = 1 FROM public.products AS p WHERE p.id = c_flour), 'flour: stock 5.5, cost 40';
  ASSERT (SELECT p.current_stock = 4.5 AND p.unit_cost = 50 AND p.cost_revision = 1 FROM public.products AS p WHERE p.id = c_sugar), 'sugar: stock 4.5, cost 50';
  ASSERT (SELECT count(*) = 1 AND bool_and(m.product_id = c_flour AND m.movement_type = 'production_correction' AND m.quantity_delta = -1
            AND m.stock_before = 6.5 AND m.stock_after = 5.5 AND m.unit_cost_snapshot = 40
            AND m.note = 'Production corrected: Weighed the flour again' AND m.created_by = '9a1e5000-0000-4000-8000-000000000101')
          FROM public.inventory_movements AS m WHERE m.reference_id = (r->>'production_correction_id')::uuid), 'only the difference moves';
  -- A retry gives the same answer and moves nothing.
  ASSERT (public.correct_production('9a1e5000-0000-4000-8000-000000000c01', c_run, jsonb_build_array(jsonb_build_object('product_id', c_sugar, 'quantity', 0.500), jsonb_build_object('product_id', c_flour, 'quantity', 3.50)), 'Weighed the flour again') - 'replayed') = (r - 'replayed'), 'replay';
  ASSERT (SELECT p.current_stock = 20 AND p.unit_cost = 15.5 AND p.cost_revision = 3 FROM public.products AS p WHERE p.id = c_bread), 'bread: stock 20, cost 15.5';
  ASSERT (SELECT p.current_stock = 5.5 AND p.unit_cost = 40 AND p.cost_revision = 1 FROM public.products AS p WHERE p.id = c_flour), 'flour: stock 5.5, cost 40';
  -- A second correction starts from the first: flour back from 3.5 to 2, sugar from 0.5 to 0.6.
  r := public.correct_production('9a1e5000-0000-4000-8000-000000000c02', c_run, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 2), jsonb_build_object('product_id', c_sugar, 'quantity', 0.6)), 'Weighed the flour again');
  ASSERT (r->>'correction_number')::integer = 2 AND (r->>'materials_cost_before')::numeric = 165 AND (r->>'materials_cost_after')::numeric = 110
    AND jsonb_array_length(r->'materials') = 2, 'second result: ' || r::text;
  ASSERT (SELECT l.quantity_before = 3.5 AND l.quantity_after = 2 AND l.cost_change = -60
          FROM public.production_correction_materials AS l WHERE l.production_correction_id = (r->>'production_correction_id')::uuid AND l.product_id = c_flour), 'the flour line';
  ASSERT (SELECT p.current_stock = 20 AND p.unit_cost = 12.75 AND p.cost_revision = 4 FROM public.products AS p WHERE p.id = c_bread), 'bread: stock 20, cost 12.75';
  ASSERT (SELECT p.current_stock = 7 AND p.unit_cost = 40 AND p.cost_revision = 1 FROM public.products AS p WHERE p.id = c_flour), 'flour: stock 7, cost 40';
  ASSERT (SELECT p.current_stock = 4.4 AND p.unit_cost = 50 AND p.cost_revision = 1 FROM public.products AS p WHERE p.id = c_sugar), 'sugar: stock 4.4, cost 50';
  -- Back to the quantities of the start: exactly the cost of the start.
  PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c03', c_run, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 2.5), jsonb_build_object('product_id', c_sugar, 'quantity', 0.5)), 'Weighed the flour again');
  ASSERT (SELECT p.current_stock = 20 AND p.unit_cost = 13.5 AND p.cost_revision = 5 FROM public.products AS p WHERE p.id = c_bread), 'bread: stock 20, cost 13.5';
  ASSERT (SELECT p.current_stock = 6.5 AND p.unit_cost = 40 AND p.cost_revision = 1 FROM public.products AS p WHERE p.id = c_flour), 'flour: stock 6.5, cost 40';
  ASSERT (SELECT p.current_stock = 4.5 AND p.unit_cost = 50 AND p.cost_revision = 1 FROM public.products AS p WHERE p.id = c_sugar), 'sugar: stock 4.5, cost 50';
  ASSERT current_setting('rtest.before') = md5(jsonb_build_object(
    'run', (SELECT to_jsonb(x) FROM public.production_runs AS x WHERE x.id = c_run),
    'used', (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.line_number) FROM public.production_run_materials AS x WHERE x.production_run_id = c_run),
    'wasted', (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.product_id) FROM public.production_run_wastage AS x WHERE x.production_run_id = c_run),
    'moved', (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.movement_seq) FROM public.inventory_movements AS x WHERE x.reference_type = 'production_run' AND x.reference_id = c_run))::text), 'the original records must not change';
  ASSERT (SELECT count(*) = 3 AND bool_and(c.source_reference_id IN (SELECT x.id FROM public.production_corrections AS x WHERE x.production_run_id = c_run))
          FROM public.product_cost_changes AS c WHERE c.product_id = c_bread AND c.change_source = 'production_correction'), 'each cost change names its correction';
  -- Flour became dearer meanwhile. The difference still moves at the 40 of the production.
  PERFORM public.record_stock_receipt('9a1e5000-0000-4000-8000-000000000a03', c_flour, 3.5, NULL, NULL, 60);
  ASSERT (SELECT p.current_stock = 10 AND p.unit_cost = 47 AND p.cost_revision = 2 FROM public.products AS p WHERE p.id = c_flour), 'flour: stock 10, cost 47';
  PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c04', c_run, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 3.5)), 'Weighed the flour again');
  ASSERT (SELECT p.current_stock = 9 AND p.unit_cost = 47.78 AND p.cost_revision = 3 FROM public.products AS p WHERE p.id = c_flour), 'flour: stock 9, cost 47.78';
  ASSERT (SELECT p.current_stock = 20 AND p.unit_cost = 15.5 AND p.cost_revision = 6 FROM public.products AS p WHERE p.id = c_bread), 'bread: stock 20, cost 15.5';
  -- More bread was made meanwhile. The first run can still be corrected; only its difference is added.
  PERFORM public.record_production('9a1e5000-0000-4000-8000-000000000a02', c_recipe, 10, NULL, 0, NULL);
  ASSERT (SELECT p.current_stock = 6.5 AND p.unit_cost = 47.78 AND p.cost_revision = 3 FROM public.products AS p WHERE p.id = c_flour), 'flour: stock 6.5, cost 47.78';
  ASSERT (SELECT p.current_stock = 30 AND p.unit_cost = 15.15 AND p.cost_revision = 7 FROM public.products AS p WHERE p.id = c_bread), 'bread: stock 30, cost 15.15';
  PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c05', c_run, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 3)), 'Weighed the flour again');
  ASSERT (SELECT p.current_stock = 7 AND p.unit_cost = 47.22 AND p.cost_revision = 4 FROM public.products AS p WHERE p.id = c_flour), 'flour: stock 7, cost 47.22';
  ASSERT (SELECT p.current_stock = 30 AND p.unit_cost = 14.48 AND p.cost_revision = 8 FROM public.products AS p WHERE p.id = c_bread), 'bread: stock 30, cost 14.48';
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
  RAISE NOTICE 'PASS FILE X01_correct_production';
END
$t$;
