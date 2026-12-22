-- X06_corrected_cost_counted_once | the corrected cost is counted once and saved sales never change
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
  -- Opening value 760. The run adds 5 of extra cost. A correction only moves value between products.
  ASSERT (SELECT sum(p.current_stock * p.unit_cost) = 765 FROM public.products AS p WHERE p.business_id = '9a1e5000-0000-4000-8000-000000000201' AND p.sku LIKE '%-3C'), 'before the correction';
  PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c01', c_run, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 3.5)), 'Weighed the flour again');
  ASSERT (SELECT sum(p.current_stock * p.unit_cost) = 765 FROM public.products AS p WHERE p.business_id = '9a1e5000-0000-4000-8000-000000000201' AND p.sku LIKE '%-3C'), 'more flour used';
  PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c02', c_run, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 2)), 'Weighed the flour again');
  ASSERT (SELECT sum(p.current_stock * p.unit_cost) = 765 FROM public.products AS p WHERE p.business_id = '9a1e5000-0000-4000-8000-000000000201' AND p.sku LIKE '%-3C'), 'less flour used';
  PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c03', c_run, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 3.5)), 'Weighed the flour again');
  ASSERT (SELECT sum(p.current_stock * p.unit_cost) = 765 FROM public.products AS p WHERE p.business_id = '9a1e5000-0000-4000-8000-000000000201' AND p.sku LIKE '%-3C'), 'more flour used again';
  PERFORM public.record_sale('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000a02', 'cash', jsonb_build_array(jsonb_build_object('product_id', c_bread, 'quantity', 20)));
  -- Cost of sales: 100 opening bread + 165 corrected use + 40 wasted + 5 extra = 310.
  ASSERT (SELECT sum(i.quantity * i.unit_cost) = 310 FROM public.sale_items AS i WHERE i.product_id = c_bread), 'the cost of sales contains the corrected use once';
  ASSERT (SELECT sum(p.current_stock * p.unit_cost) = 455 FROM public.products AS p WHERE p.business_id = '9a1e5000-0000-4000-8000-000000000201' AND p.sku LIKE '%-3C'), 'the remaining stock does not contain it any more';
  -- What Profit Report V2 can read: the latest correction, plus the wastage and extra cost of the run.
  ASSERT (SELECT c.materials_cost_after + r.wastage_cost + r.extra_cost = 210 AND r.total_cost = 170
          FROM public.production_runs AS r JOIN public.production_corrections AS c ON c.production_run_id = r.id
          WHERE r.id = c_run ORDER BY c.correction_number DESC LIMIT 1), 'corrected and original cost of the run';
  ASSERT (SELECT r.materials_cost + (SELECT sum(l.cost_change) FROM public.production_correction_materials AS l WHERE l.production_run_id = r.id) = 165
          FROM public.production_runs AS r WHERE r.id = c_run), 'the lines add up to the corrected cost';
  ASSERT (SELECT -sum(m.quantity_delta) = 4.5 FROM public.inventory_movements AS m WHERE m.product_id = c_flour AND m.movement_type LIKE 'production_%'), 'stock used: 3.5 corrected use and 1 wasted';
  -- The saved sale keeps its cost: the production can no longer be corrected.
  BEGIN
    PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c04', c_run, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 3)), 'Weighed the flour again');
    ASSERT false, 'sold bread: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'This production cannot be corrected%' AND v_hint = 'finished_goods_used', 'sold bread: got ' || v_state || ' ' || v_msg;
  END;
  ASSERT (SELECT sum(i.quantity * i.unit_cost) = 310 FROM public.sale_items AS i WHERE i.product_id = c_bread), 'the saved sale must not change';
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
  RAISE NOTICE 'PASS FILE X06_corrected_cost_counted_once';
END
$t$;
