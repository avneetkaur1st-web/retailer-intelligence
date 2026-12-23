-- Y01_sequences | each run, correction and reversal gets the next number; retries and refusals get none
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
  w := public.get_report_watermark_v2(c_shop);
  ASSERT w->>'production_seq' = '0' AND w->>'correction_seq' = '0', 'before any production: ' || w::text;
  ASSERT w->>'business_id' = c_shop::text AND w->>'rules_version' = 'profit-report-2-rules-1' AND w->>'timezone' = 'Asia/Kolkata', 'other fields: ' || w::text;
  ASSERT (SELECT count(*) = 8 FROM jsonb_object_keys(w)), 'fields: ' || w::text;
  ASSERT w->>'sales_seq' = '0' AND w->>'staff_seq' = '0', 'nothing sold and no staff yet';
  PERFORM public.create_employee(c_shop, '9a1e5000-0000-4000-8000-000000000d01', 'Test Baker', NULL, 'Baker', '2020-01-01', 10000, false);
  PERFORM set_config('rtest.run', public.record_production_v2('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 10, NULL, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 1, 'reason', 'Bag torn open')), 5, NULL)->>'production_run_id', true);
  w := public.get_report_watermark_v2(c_shop);
  ASSERT w->>'production_seq' = '1' AND w->>'correction_seq' = '0', 'first production: ' || w::text;
  ASSERT (public.record_production_v2('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 10, NULL, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 1, 'reason', 'Bag torn open')), 5, NULL)->>'replayed')::boolean, 'a retry';
  w := public.get_report_watermark_v2(c_shop);
  ASSERT w->>'production_seq' = '1' AND w->>'correction_seq' = '0', 'a retry gets no number: ' || w::text;
  BEGIN
    PERFORM public.record_production_v2('9a1e5000-0000-4000-8000-000000000a02', c_recipe, 1000, NULL, NULL, 0, NULL);
    ASSERT false, 'too little material: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Not enough material%' AND v_hint = 'insufficient_materials', 'too little material: got ' || v_state || ' ' || v_msg;
  END;
  w := public.get_report_watermark_v2(c_shop);
  ASSERT w->>'production_seq' = '1' AND w->>'correction_seq' = '0', 'a refused production gets no number: ' || w::text;
  PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c01', current_setting('rtest.run')::uuid, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 3)), 'Weighed the flour again');
  w := public.get_report_watermark_v2(c_shop);
  ASSERT w->>'production_seq' = '1' AND w->>'correction_seq' = '1', 'first correction: ' || w::text;
  ASSERT (public.correct_production('9a1e5000-0000-4000-8000-000000000c01', current_setting('rtest.run')::uuid, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 3)), 'Weighed the flour again')->>'replayed')::boolean, 'a retry of the correction';
  w := public.get_report_watermark_v2(c_shop);
  ASSERT w->>'production_seq' = '1' AND w->>'correction_seq' = '1', 'a retried correction gets no number: ' || w::text;
  BEGIN
    PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c02', current_setting('rtest.run')::uuid, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 3)), 'Weighed the flour again');
    ASSERT false, 'same quantity: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE '%' AND v_hint = 'nothing_to_correct', 'same quantity: got ' || v_state || ' ' || v_msg;
  END;
  w := public.get_report_watermark_v2(c_shop);
  ASSERT w->>'production_seq' = '1' AND w->>'correction_seq' = '1', 'a refused correction gets no number: ' || w::text;
  PERFORM set_config('rtest.run2', public.record_production_v2('9a1e5000-0000-4000-8000-000000000a03', c_recipe, 4, NULL, NULL, 0, NULL)->>'production_run_id', true);
  w := public.get_report_watermark_v2(c_shop);
  ASSERT w->>'production_seq' = '2' AND w->>'correction_seq' = '1', 'second production: ' || w::text;
  PERFORM public.reverse_production('9a1e5000-0000-4000-8000-000000000b01', current_setting('rtest.run2')::uuid, 'Entered twice');
  w := public.get_report_watermark_v2(c_shop);
  ASSERT w->>'production_seq' = '2' AND w->>'correction_seq' = '2', 'a reversal shares the sequence of corrections: ' || w::text;
  PERFORM public.record_production('9a1e5000-0000-4000-8000-000000000a04', c_recipe, 4);
  w := public.get_report_watermark_v2(c_shop);
  ASSERT w->>'production_seq' = '3' AND w->>'correction_seq' = '2', 'the function of 016 is numbered too: ' || w::text;
  PERFORM public.record_sale(c_shop, '9a1e5000-0000-4000-8000-000000000a05', 'cash', jsonb_build_array(jsonb_build_object('product_id', c_bread, 'quantity', 1)));
  w := public.get_report_watermark_v2(c_shop);
  ASSERT w->>'production_seq' = '3' AND w->>'correction_seq' = '2', 'a sale changes no production number: ' || w::text;
  ASSERT (w->>'sales_seq')::bigint = 1 AND (w->>'staff_seq')::bigint >= 1, 'sales and staff numbers: ' || w::text;
  r := public.get_report_watermark(c_shop);
  ASSERT r->'sales_seq' = w->'sales_seq' AND r->'staff_seq' = w->'staff_seq' AND r->>'rules_version' = 'stage10-rules-1' AND NOT r ? 'production_seq', 'the first report function is unchanged: ' || r::text;
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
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
  ASSERT (SELECT string_agg(concat_ws(' ', n.sequence_name, n.seq, CASE WHEN n.production_run_id = current_setting('rtest.run')::uuid THEN 'first' WHEN n.production_run_id = current_setting('rtest.run2')::uuid THEN 'second' ELSE 'third' END,
            CASE WHEN n.production_correction_id IS NOT NULL THEN 'corrected' WHEN n.production_reversal_id IS NOT NULL THEN 'reversed' ELSE 'made' END), ', ' ORDER BY n.sequence_name, n.seq)
          = 'correction 1 first corrected, correction 2 second reversed, production 1 first made, production 2 second made, production 3 third made'
          FROM public.production_report_numbers AS n WHERE n.business_id = c_shop), 'which event has which number';
END
$t$;


RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE Y01_sequences';
END
$t$;
