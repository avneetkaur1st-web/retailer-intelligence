-- W03_wastage_reversal | a full reversal also returns the wasted material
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
  r jsonb;
  v_state text;
  v_msg text;
  v_hint text;
BEGIN
  -- Reversed at once: the used and the wasted flour are back, everything is as before.
  v_run := (public.record_production_v2('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 10, NULL, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 1, 'reason', 'Bag torn open')), 5, NULL)->>'production_run_id')::uuid;
  ASSERT (SELECT p.current_stock = 6.5 AND p.unit_cost = 40 AND p.cost_revision = 1 FROM public.products AS p WHERE p.id = c_flour), 'flour: stock 6.5, cost 40';
  r := public.reverse_production('9a1e5000-0000-4000-8000-000000000b01', v_run, 'Wrong quantity entered');
  ASSERT jsonb_array_length(r->'products') = 4, 'four movements undone: ' || r::text;
  ASSERT (SELECT p.current_stock = 10 AND p.unit_cost = 10 AND p.cost_revision = 3 FROM public.products AS p WHERE p.id = c_bread), 'bread: stock 10, cost 10';
  ASSERT (SELECT p.current_stock = 10 AND p.unit_cost = 40 AND p.cost_revision = 1 FROM public.products AS p WHERE p.id = c_flour), 'flour: stock 10, cost 40';
  ASSERT (SELECT p.current_stock = 5 AND p.unit_cost = 50 AND p.cost_revision = 1 FROM public.products AS p WHERE p.id = c_sugar), 'sugar: stock 5, cost 50';
  ASSERT (SELECT count(*) = 4 AND count(DISTINCT o.id) = 4 AND bool_and(o.reference_id = v_run AND m.product_id = o.product_id
            AND m.quantity_delta = -o.quantity_delta AND m.unit_cost_snapshot = o.unit_cost_snapshot)
          FROM public.inventory_movements AS m JOIN public.inventory_movements AS o ON o.id = m.reverses_movement_id
          WHERE m.movement_type = 'production_reversal'), 'each movement is reversed once';
  ASSERT (SELECT count(*) = 1 FROM public.production_run_wastage AS x WHERE x.production_run_id = v_run), 'the wastage stays in the history';
  ASSERT (public.reverse_production('9a1e5000-0000-4000-8000-000000000b01', v_run, 'Wrong quantity entered') - 'replayed') = (r - 'replayed'), 'replay';
  ASSERT (SELECT p.current_stock = 10 AND p.unit_cost = 40 AND p.cost_revision = 1 FROM public.products AS p WHERE p.id = c_flour), 'flour: stock 10, cost 40';
  -- Flour became dearer meanwhile: all of it returns at the cost it went out with, as one cost change.
  v_run := (public.record_production_v2('9a1e5000-0000-4000-8000-000000000a02', c_recipe, 10, NULL, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 1, 'reason', 'Bag torn open')), 5, NULL)->>'production_run_id')::uuid;
  PERFORM public.record_stock_receipt('9a1e5000-0000-4000-8000-000000000a03', c_flour, 3.5, NULL, NULL, 60);
  ASSERT (SELECT p.current_stock = 10 AND p.unit_cost = 47 AND p.cost_revision = 2 FROM public.products AS p WHERE p.id = c_flour), 'flour: stock 10, cost 47';
  PERFORM public.reverse_production('9a1e5000-0000-4000-8000-000000000b02', v_run, 'Wrong quantity entered');
  ASSERT (SELECT p.current_stock = 13.5 AND p.unit_cost = 45.19 AND p.cost_revision = 3 FROM public.products AS p WHERE p.id = c_flour), 'flour: stock 13.5, cost 45.19';
  ASSERT (SELECT p.current_stock = 5 AND p.unit_cost = 50 AND p.cost_revision = 1 FROM public.products AS p WHERE p.id = c_sugar), 'sugar: stock 5, cost 50';
  ASSERT (SELECT p.current_stock = 10 AND p.unit_cost = 10 FROM public.products AS p WHERE p.id = c_bread), 'bread: stock 10, cost 10';
  ASSERT (SELECT count(*) = 1 AND bool_and(c.unit_cost_before = 47 AND c.unit_cost_after = 45.19)
          FROM public.product_cost_changes AS c WHERE c.product_id = c_flour AND c.change_source = 'production_reversal'), 'one cost change for the flour';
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
  RAISE NOTICE 'PASS FILE W03_wastage_reversal';
END
$t$;
