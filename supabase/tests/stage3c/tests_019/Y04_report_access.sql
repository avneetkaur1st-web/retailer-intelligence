-- Y04_report_access | only the active owner can read, nobody can write, and wrong periods or cutoffs are refused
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
  BEGIN
    PERFORM 1 FROM public.production_report_numbers;
    ASSERT false, 'owner reads numbers: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'owner reads numbers: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM 1 FROM public.production_report_counters;
    ASSERT false, 'owner reads counters: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'owner reads counters: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.production_report_counters SET last_production_seq = 99;
    ASSERT false, 'owner raises a counter: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'owner raises a counter: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    DELETE FROM public.production_report_numbers;
    ASSERT false, 'owner deletes a number: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'owner deletes a number: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.production_report_counters (business_id) VALUES ('9a1e5000-0000-4000-8000-000000000202');
    ASSERT false, 'owner adds a counter: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'owner adds a counter: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.get_production_cost_breakdown(c_shop, NULL, current_date, 1, 0);
    ASSERT false, 'no start: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'The report period is not valid.' AND v_hint = 'invalid_period', 'no start: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.get_production_cost_breakdown(c_shop, current_date, NULL, 1, 0);
    ASSERT false, 'no end: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'The report period is not valid.' AND v_hint = 'invalid_period', 'no end: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.get_production_cost_breakdown(c_shop, current_date, current_date, 1, 0);
    ASSERT false, 'empty period: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'The report period is not valid.' AND v_hint = 'invalid_period', 'empty period: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.get_production_cost_breakdown(c_shop, current_date, current_date - 1, 1, 0);
    ASSERT false, 'period backwards: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'The report period is not valid.' AND v_hint = 'invalid_period', 'period backwards: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.get_production_cost_breakdown(c_shop, current_date, current_date + 1, NULL, 0);
    ASSERT false, 'no production cutoff: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'The report cutoff is not valid.' AND v_hint = 'invalid_cutoff', 'no production cutoff: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.get_production_cost_breakdown(c_shop, current_date, current_date + 1, 1, NULL);
    ASSERT false, 'no correction cutoff: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'The report cutoff is not valid.' AND v_hint = 'invalid_cutoff', 'no correction cutoff: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.get_production_cost_breakdown(c_shop, current_date, current_date + 1, -1, 0);
    ASSERT false, 'negative production cutoff: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'The report cutoff is not valid.' AND v_hint = 'invalid_cutoff', 'negative production cutoff: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.get_production_cost_breakdown(c_shop, current_date, current_date + 1, 1, -1);
    ASSERT false, 'negative correction cutoff: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'The report cutoff is not valid.' AND v_hint = 'invalid_cutoff', 'negative correction cutoff: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.get_production_cost_breakdown(c_shop, current_date, current_date + 1, 2, 0);
    ASSERT false, 'future production cutoff: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'The report cutoff is not valid.' AND v_hint = 'invalid_cutoff', 'future production cutoff: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.get_production_cost_breakdown(c_shop, current_date, current_date + 1, 1, 1);
    ASSERT false, 'future correction cutoff: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'The report cutoff is not valid.' AND v_hint = 'invalid_cutoff', 'future correction cutoff: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.get_report_watermark_v2('9a1e5000-0000-4000-8000-000000000202');
    ASSERT false, 'another shop cutoff: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Business not found or access denied.' AND v_hint = 'access_denied', 'another shop cutoff: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.get_production_cost_breakdown('9a1e5000-0000-4000-8000-000000000202', current_date, current_date + 1, 0, 0);
    ASSERT false, 'another shop breakdown: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Business not found or access denied.' AND v_hint = 'access_denied', 'another shop breakdown: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.get_report_watermark_v2('9a1e5000-0000-4000-8000-000000000203');
    ASSERT false, 'archived shop cutoff: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Business not found or access denied.' AND v_hint = 'access_denied', 'archived shop cutoff: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.get_production_cost_breakdown('9a1e5000-0000-4000-8000-000000000203', current_date, current_date + 1, 0, 0);
    ASSERT false, 'archived shop breakdown: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Business not found or access denied.' AND v_hint = 'access_denied', 'archived shop breakdown: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.get_report_watermark_v2('9a1e5000-0000-4000-8000-000000000299');
    ASSERT false, 'missing shop cutoff: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Business not found or access denied.' AND v_hint = 'access_denied', 'missing shop cutoff: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.get_production_cost_breakdown('9a1e5000-0000-4000-8000-000000000299', current_date, current_date + 1, 0, 0);
    ASSERT false, 'missing shop breakdown: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Business not found or access denied.' AND v_hint = 'access_denied', 'missing shop breakdown: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.get_report_watermark_v2(NULL);
    ASSERT false, 'no shop: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Business not found or access denied.' AND v_hint = 'access_denied', 'no shop: got ' || v_state || ' ' || v_msg;
  END;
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
  BEGIN
    PERFORM public.get_report_watermark_v2('9a1e5000-0000-4000-8000-000000000201');
    ASSERT false, 'another owner cutoff: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Business not found or access denied.' AND v_hint = 'access_denied', 'another owner cutoff: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.get_production_cost_breakdown('9a1e5000-0000-4000-8000-000000000201', current_date, current_date + 1, 0, 0);
    ASSERT false, 'another owner breakdown: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Business not found or access denied.' AND v_hint = 'access_denied', 'another owner breakdown: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM 1 FROM public.production_report_numbers;
    ASSERT false, 'another owner reads numbers: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'another owner reads numbers: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM 1 FROM public.production_report_counters;
    ASSERT false, 'another owner reads counters: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'another owner reads counters: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.production_report_counters SET last_production_seq = 99;
    ASSERT false, 'another owner raises a counter: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'another owner raises a counter: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    DELETE FROM public.production_report_numbers;
    ASSERT false, 'another owner deletes a number: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'another owner deletes a number: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.production_report_counters (business_id) VALUES ('9a1e5000-0000-4000-8000-000000000202');
    ASSERT false, 'another owner adds a counter: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'another owner adds a counter: got ' || v_state || ' ' || v_msg;
  END;
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000103","role":"authenticated"}';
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
  BEGIN
    PERFORM public.get_report_watermark_v2('9a1e5000-0000-4000-8000-000000000201');
    ASSERT false, 'investor cutoff: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Business not found or access denied.' AND v_hint = 'access_denied', 'investor cutoff: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.get_production_cost_breakdown('9a1e5000-0000-4000-8000-000000000201', current_date, current_date + 1, 0, 0);
    ASSERT false, 'investor breakdown: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Business not found or access denied.' AND v_hint = 'access_denied', 'investor breakdown: got ' || v_state || ' ' || v_msg;
  END;
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE service_role;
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
  BEGIN
    PERFORM public.get_report_watermark_v2('9a1e5000-0000-4000-8000-000000000201');
    ASSERT false, 'service_role cutoff: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'service_role cutoff: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.get_production_cost_breakdown('9a1e5000-0000-4000-8000-000000000201', current_date, current_date + 1, 0, 0);
    ASSERT false, 'service_role breakdown: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'service_role breakdown: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM 1 FROM public.production_report_numbers;
    ASSERT false, 'service_role reads numbers: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'service_role reads numbers: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM 1 FROM public.production_report_counters;
    ASSERT false, 'service_role reads counters: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'service_role reads counters: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.production_report_counters SET last_production_seq = 99;
    ASSERT false, 'service_role raises a counter: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'service_role raises a counter: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    DELETE FROM public.production_report_numbers;
    ASSERT false, 'service_role deletes a number: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'service_role deletes a number: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.production_report_counters (business_id) VALUES ('9a1e5000-0000-4000-8000-000000000202');
    ASSERT false, 'service_role adds a counter: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'service_role adds a counter: got ' || v_state || ' ' || v_msg;
  END;
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE anon;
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
  BEGIN
    PERFORM public.get_report_watermark_v2('9a1e5000-0000-4000-8000-000000000201');
    ASSERT false, 'anon cutoff: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'anon cutoff: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.get_production_cost_breakdown('9a1e5000-0000-4000-8000-000000000201', current_date, current_date + 1, 0, 0);
    ASSERT false, 'anon breakdown: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'anon breakdown: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM 1 FROM public.production_report_numbers;
    ASSERT false, 'anon reads numbers: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'anon reads numbers: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM 1 FROM public.production_report_counters;
    ASSERT false, 'anon reads counters: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'anon reads counters: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.production_report_counters SET last_production_seq = 99;
    ASSERT false, 'anon raises a counter: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'anon raises a counter: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    DELETE FROM public.production_report_numbers;
    ASSERT false, 'anon deletes a number: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'anon deletes a number: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.production_report_counters (business_id) VALUES ('9a1e5000-0000-4000-8000-000000000202');
    ASSERT false, 'anon adds a counter: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'anon adds a counter: got ' || v_state || ' ' || v_msg;
  END;
END
$t$;


RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE Y04_report_access';
END
$t$;
