-- K02_production | stock, cost, expected and actual use, retries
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
  r := public.record_production('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 20, NULL, 30, ' Morning ');
  ASSERT (r->>'materials_cost')::numeric = 250 AND (r->>'total_cost')::numeric = 280 AND (r->>'output_unit_cost')::numeric = 14
    AND (r->>'unit_cost_before')::numeric = 10 AND (r->>'unit_cost_after')::numeric = 12.67
    AND (r->>'stock_before')::numeric = 10 AND (r->>'stock_after')::numeric = 30 AND r->'replayed' = 'false'::jsonb, 'result: ' || r::text;
  ASSERT (SELECT p.current_stock = 30 AND p.unit_cost = 12.67 AND p.cost_revision = 2 FROM public.products AS p WHERE p.id = c_bread), 'bread: stock 30, cost 12.67';
  ASSERT (SELECT p.current_stock = 5 AND p.unit_cost = 40 AND p.cost_revision = 1 FROM public.products AS p WHERE p.id = c_flour), 'flour: stock 5, cost 40';
  ASSERT (SELECT p.current_stock = 4 AND p.unit_cost = 50 AND p.cost_revision = 1 FROM public.products AS p WHERE p.id = c_sugar), 'sugar: stock 4, cost 50';
  ASSERT (SELECT count(*) = 3 AND count(*) FILTER (WHERE m.movement_type = 'production_consumption' AND m.quantity_delta < 0) = 2
            AND count(*) FILTER (WHERE m.movement_type = 'production_output' AND m.quantity_delta = 20 AND m.unit_cost_snapshot = 14 AND m.note = 'Production: Morning') = 1
          FROM public.inventory_movements AS m WHERE m.reference_type = 'production_run' AND m.reference_id = (r->>'production_run_id')::uuid), 'three movements';
  ASSERT (SELECT count(*) = 1 AND bool_and(c.unit_cost_before = 10 AND c.unit_cost_after = 12.67 AND c.change_source = 'production_run' AND c.reason = 'Morning')
          FROM public.product_cost_changes AS c WHERE c.source_reference_id = (r->>'production_run_id')::uuid), 'one cost change';
  -- A retry gives the same answer and moves nothing.
  ASSERT (public.record_production('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 20, '[]'::jsonb, 30.00, 'Morning') - 'replayed') = (r - 'replayed'), 'replay';
  ASSERT (SELECT p.current_stock = 30 AND p.unit_cost = 12.67 AND p.cost_revision = 2 FROM public.products AS p WHERE p.id = c_bread), 'bread: stock 30, cost 12.67';
  ASSERT (SELECT p.current_stock = 5 AND p.unit_cost = 40 AND p.cost_revision = 1 FROM public.products AS p WHERE p.id = c_flour), 'flour: stock 5, cost 40';
  BEGIN
    PERFORM public.record_production('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 10, NULL, 30, 'Morning');
    ASSERT false, 'same key, other quantity: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'This idempotency key%' AND v_hint = 'idempotency_key_conflict', 'same key, other quantity: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_production('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 20, NULL, 31, 'Morning');
    ASSERT false, 'same key, other extra cost: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'This idempotency key%' AND v_hint = 'idempotency_key_conflict', 'same key, other extra cost: got ' || v_state || ' ' || v_msg;
  END;
  -- Actual use differs from the recipe: both are kept, and the cost follows the actual use.
  r := public.record_production('9a1e5000-0000-4000-8000-000000000a02', c_recipe, 10, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 4.5)), 0, NULL);
  ASSERT (SELECT l.expected_quantity = 2.5 AND l.actual_quantity = 4.5 AND l.unit_cost = 40 AND l.line_cost = 180
          FROM public.production_run_materials AS l WHERE l.production_run_id = (r->>'production_run_id')::uuid AND l.product_id = c_flour), 'expected and actual';
  ASSERT (r->>'total_cost')::numeric = 205 AND (r->>'output_unit_cost')::numeric = 20.5 AND (r->>'unit_cost_after')::numeric = 14.63, 'cost of actual use: ' || r::text;
  ASSERT (SELECT p.current_stock = 40 AND p.unit_cost = 14.63 AND p.cost_revision = 3 FROM public.products AS p WHERE p.id = c_bread), 'bread: stock 40, cost 14.63';
  ASSERT (SELECT p.current_stock = 0.5 AND p.unit_cost = 40 AND p.cost_revision = 1 FROM public.products AS p WHERE p.id = c_flour), 'flour: stock 0.5, cost 40';
  ASSERT (SELECT p.current_stock = 3.5 AND p.unit_cost = 50 AND p.cost_revision = 1 FROM public.products AS p WHERE p.id = c_sugar), 'sugar: stock 3.5, cost 50';
  -- The last of a material can be used up.
  r := public.record_production('9a1e5000-0000-4000-8000-000000000a03', c_recipe, 2, NULL, 0, NULL);
  ASSERT (SELECT p.current_stock = 0 AND p.unit_cost = 40 AND p.cost_revision = 1 FROM public.products AS p WHERE p.id = c_flour), 'flour: stock 0, cost 40';
  ASSERT (SELECT p.current_stock = 3.4 AND p.unit_cost = 50 AND p.cost_revision = 1 FROM public.products AS p WHERE p.id = c_sugar), 'sugar: stock 3.4, cost 50';
  -- The app can sell what was produced, at the new average cost.
  PERFORM public.record_sale('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000a04', 'cash', jsonb_build_array(jsonb_build_object('product_id', c_bread, 'quantity', 1)));
  ASSERT (SELECT i.unit_cost = p.unit_cost FROM public.sale_items AS i JOIN public.products AS p ON p.id = i.product_id WHERE i.product_id = c_bread), 'cost of the sale';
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
  RAISE NOTICE 'PASS FILE K02_production';
END
$t$;
