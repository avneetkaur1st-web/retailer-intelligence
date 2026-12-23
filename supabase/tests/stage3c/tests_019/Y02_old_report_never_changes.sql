-- Y02_old_report_never_changes | later corrections, reversals and productions leave a report at an older cutoff unchanged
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
  PERFORM set_config('rtest.run2', public.record_production_v2('9a1e5000-0000-4000-8000-000000000a02', c_recipe, 4, NULL, NULL, 0, NULL)->>'production_run_id', true);
  w := public.get_report_watermark_v2(c_shop);
  PERFORM set_config('rtest.p1', w->>'production_seq', true);
  PERFORM set_config('rtest.c1', w->>'correction_seq', true);
  -- 10 loaves: flour 2.5 x 40 + sugar 0.5 x 50 = 125. 4 loaves: flour 1 x 40 + sugar 0.2 x 50 = 50.
  r := public.get_production_cost_breakdown(c_shop, current_date - 2, current_date + 3, (w->>'production_seq')::bigint, (w->>'correction_seq')::bigint);
  ASSERT (r->>'materials_cost')::numeric = 175 AND (r->>'wastage_cost')::numeric = 40
    AND (r->>'extra_cost')::numeric = 5 AND (r->>'total_cost')::numeric = 220, 'the first report: ' || r::text;
  PERFORM set_config('rtest.old', r::text, true);
  PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c01', current_setting('rtest.run2')::uuid, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 2)), 'Weighed the flour again');
  ASSERT public.get_production_cost_breakdown(c_shop, current_date - 2, current_date + 3, current_setting('rtest.p1')::bigint, current_setting('rtest.c1')::bigint)::text = current_setting('rtest.old'), 'after a correction';
  w := public.get_report_watermark_v2(c_shop);
  r := public.get_production_cost_breakdown(c_shop, current_date - 2, current_date + 3, (w->>'production_seq')::bigint, (w->>'correction_seq')::bigint);
  ASSERT (r->>'materials_cost')::numeric = 215 AND (r->>'wastage_cost')::numeric = 40
    AND (r->>'extra_cost')::numeric = 5 AND (r->>'total_cost')::numeric = 260, 'a new report has the correction: ' || r::text;
  PERFORM set_config('rtest.middle', r::text, true);
  PERFORM public.reverse_production('9a1e5000-0000-4000-8000-000000000b01', current_setting('rtest.run2')::uuid, 'Entered twice');
  ASSERT public.get_production_cost_breakdown(c_shop, current_date - 2, current_date + 3, current_setting('rtest.p1')::bigint, current_setting('rtest.c1')::bigint)::text = current_setting('rtest.old'), 'after a reversal';
  ASSERT public.get_production_cost_breakdown(c_shop, current_date - 2, current_date + 3, current_setting('rtest.p1')::bigint, current_setting('rtest.c1')::bigint + 1)::text = current_setting('rtest.middle'), 'the report between them, after the reversal';
  w := public.get_report_watermark_v2(c_shop);
  r := public.get_production_cost_breakdown(c_shop, current_date - 2, current_date + 3, (w->>'production_seq')::bigint, (w->>'correction_seq')::bigint);
  ASSERT (r->>'materials_cost')::numeric = 125 AND (r->>'wastage_cost')::numeric = 40
    AND (r->>'extra_cost')::numeric = 5 AND (r->>'total_cost')::numeric = 170, 'a new report leaves the reversed run out: ' || r::text;
  PERFORM public.record_production_v2('9a1e5000-0000-4000-8000-000000000a03', c_recipe, 4, NULL, NULL, 1, NULL);
  ASSERT public.get_production_cost_breakdown(c_shop, current_date - 2, current_date + 3, current_setting('rtest.p1')::bigint, current_setting('rtest.c1')::bigint)::text = current_setting('rtest.old'), 'after another production';
  w := public.get_report_watermark_v2(c_shop);
  r := public.get_production_cost_breakdown(c_shop, current_date - 2, current_date + 3, (w->>'production_seq')::bigint, (w->>'correction_seq')::bigint);
  ASSERT (r->>'materials_cost')::numeric = 175 AND (r->>'wastage_cost')::numeric = 40
    AND (r->>'extra_cost')::numeric = 6 AND (r->>'total_cost')::numeric = 221, 'a new report has the new run: ' || r::text;
  r := public.get_production_cost_breakdown(c_shop, current_date - 2, current_date + 3, 0, 0);
  ASSERT (r->>'materials_cost')::numeric = 0 AND (r->>'wastage_cost')::numeric = 0
    AND (r->>'extra_cost')::numeric = 0 AND (r->>'total_cost')::numeric = 0, 'a report from before the first production: ' || r::text;
  r := public.get_production_cost_breakdown(c_shop, current_date - 2, current_date + 3, 1, 0);
  ASSERT (r->>'materials_cost')::numeric = 125 AND (r->>'wastage_cost')::numeric = 40
    AND (r->>'extra_cost')::numeric = 5 AND (r->>'total_cost')::numeric = 170, 'a report after the first production: ' || r::text;
END
$t$;


RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE Y02_old_report_never_changes';
END
$t$;
