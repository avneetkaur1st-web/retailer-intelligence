-- Y03_cost_breakdown | materials, wastage and extra cost are each counted once, for the shop that produced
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
  c_shop constant uuid := '9a1e5000-0000-4000-8000-000000000201';
  c_flour constant uuid := current_setting('rtest.flour')::uuid;
  c_bread constant uuid := current_setting('rtest.bread')::uuid;
  c_recipe constant uuid := current_setting('rtest.recipe')::uuid;
  w jsonb;
  r jsonb;
  v_state text;
  v_msg text;
  v_hint text;
BEGIN
  PERFORM set_config('rtest.run', public.record_production_v2('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 10, NULL, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 1, 'reason', 'Bag torn open')), 5, NULL)->>'production_run_id', true);
  w := public.get_report_watermark_v2(c_shop);
  r := public.get_production_cost_breakdown(c_shop, current_date - 2, current_date + 3, (w->>'production_seq')::bigint, (w->>'correction_seq')::bigint);
  ASSERT (r->>'materials_cost')::numeric = 125 AND (r->>'wastage_cost')::numeric = 40
    AND (r->>'extra_cost')::numeric = 5 AND (r->>'total_cost')::numeric = 170, 'one run: ' || r::text;
  ASSERT (SELECT x.total_cost = (r->>'total_cost')::numeric FROM public.production_runs AS x WHERE x.id = current_setting('rtest.run')::uuid), 'the same total as the saved run';
  ASSERT (SELECT count(*) = 9 FROM jsonb_object_keys(r)) AND r->>'business_id' = c_shop::text, 'fields: ' || r::text;
  PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c01', current_setting('rtest.run')::uuid, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 2)), 'Weighed the flour again');
  PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c02', current_setting('rtest.run')::uuid, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 3.5)), 'Weighed the flour again');
  w := public.get_report_watermark_v2(c_shop);
  r := public.get_production_cost_breakdown(c_shop, current_date - 2, current_date + 3, (w->>'production_seq')::bigint, (w->>'correction_seq')::bigint);
  ASSERT (r->>'materials_cost')::numeric = 165 AND (r->>'wastage_cost')::numeric = 40
    AND (r->>'extra_cost')::numeric = 5 AND (r->>'total_cost')::numeric = 210, 'only the latest correction counts: ' || r::text;
  r := public.get_production_cost_breakdown(c_shop, current_date - 2, current_date + 3, (w->>'production_seq')::bigint, 1);
  ASSERT (r->>'materials_cost')::numeric = 105 AND (r->>'wastage_cost')::numeric = 40
    AND (r->>'extra_cost')::numeric = 5 AND (r->>'total_cost')::numeric = 150, 'the first correction, at its own cutoff: ' || r::text;
  PERFORM public.record_sale(c_shop, '9a1e5000-0000-4000-8000-000000000a05', 'cash', jsonb_build_array(jsonb_build_object('product_id', c_bread, 'quantity', 20)));
  r := public.get_production_cost_breakdown(c_shop, current_date - 2, current_date + 3, (w->>'production_seq')::bigint, (w->>'correction_seq')::bigint);
  ASSERT (r->>'materials_cost')::numeric = 165 AND (r->>'wastage_cost')::numeric = 40
    AND (r->>'extra_cost')::numeric = 5 AND (r->>'total_cost')::numeric = 210, 'a sale does not change the production cost: ' || r::text;
  -- 20 loaves sold: 100 for the opening bread + 210 for the production, wastage included. It must not be deducted again.
  ASSERT (SELECT s.total_cost = 100 + (r->>'total_cost')::numeric FROM public.sales AS s WHERE s.business_id = c_shop), 'the cost of sales already contains the production cost';
  -- Produced today: not in another period.
  r := public.get_production_cost_breakdown(c_shop, current_date - 60, current_date - 30, (w->>'production_seq')::bigint, (w->>'correction_seq')::bigint);
  ASSERT (r->>'materials_cost')::numeric = 0 AND (r->>'wastage_cost')::numeric = 0
    AND (r->>'extra_cost')::numeric = 0 AND (r->>'total_cost')::numeric = 0, 'an older period: ' || r::text;
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000102","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $t$
DECLARE
  c_shop constant uuid := '9a1e5000-0000-4000-8000-000000000201';
  c_flour constant uuid := current_setting('rtest.flour')::uuid;
  c_bread constant uuid := current_setting('rtest.bread')::uuid;
  c_recipe constant uuid := current_setting('rtest.recipe')::uuid;
  w jsonb;
  r jsonb;
  v_state text;
  v_msg text;
  v_hint text;
BEGIN
  w := public.get_report_watermark_v2('9a1e5000-0000-4000-8000-000000000202');
  ASSERT w->>'production_seq' = '0', 'another shop has its own numbers';
  r := public.get_production_cost_breakdown('9a1e5000-0000-4000-8000-000000000202', '2020-01-01', '2100-01-01', (w->>'production_seq')::bigint, (w->>'correction_seq')::bigint);
  ASSERT (r->>'materials_cost')::numeric = 0 AND (r->>'wastage_cost')::numeric = 0
    AND (r->>'extra_cost')::numeric = 0 AND (r->>'total_cost')::numeric = 0, 'another shop has no production: ' || r::text;
END
$t$;


RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE Y03_cost_breakdown';
END
$t$;
