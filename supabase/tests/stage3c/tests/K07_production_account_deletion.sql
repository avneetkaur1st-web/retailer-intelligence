-- K07_production_account_deletion | deleting an account keeps all production history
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
  PERFORM set_config('rtest.run', public.record_production('9a1e5000-0000-4000-8000-000000000a01', current_setting('rtest.recipe')::uuid, 20, NULL, 30, NULL)->>'production_run_id', true);
END
$t$;

DO $t$
BEGIN
  PERFORM public.reverse_production('9a1e5000-0000-4000-8000-000000000b01', current_setting('rtest.run')::uuid, 'Wrong quantity entered');
END
$t$;

RESET ROLE;
-- Another shop has production records too, like the archived shops that the concurrency
-- cases leave in the test project. They must not change any count below.
SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000102","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $t$
DECLARE
  v_recipe uuid;
  v_run uuid;
BEGIN
  PERFORM public.set_business_model('9a1e5000-0000-4000-8000-000000000202', 'manufacturing');
  PERFORM public.import_inventory_batch_v2('9a1e5000-0000-4000-8000-000000000202', '9a1e5000-0000-4000-8000-000000000902', '[
    {"sku":"FLOUR-3C","productName":"Flour","category":"Test","unitLabel":"kg","unitCost":40,"sellingPrice":0,"currentStock":10,"productClassification":"raw_material"},
    {"sku":"SUGAR-3C","productName":"Sugar","category":"Test","unitLabel":"kg","unitCost":50,"sellingPrice":0,"currentStock":5,"productClassification":"raw_material"},
    {"sku":"BREAD-3C","productName":"Bread","category":"Test","unitLabel":"units","unitCost":10,"sellingPrice":25,"currentStock":10,"productClassification":"finished_good"}]'::jsonb);
  v_recipe := (public.save_product_recipe(
    (SELECT p.id FROM public.products AS p WHERE p.business_id = '9a1e5000-0000-4000-8000-000000000202' AND p.sku = 'BREAD-3C'), 10, jsonb_build_array(
    jsonb_build_object('product_id', (SELECT p.id FROM public.products AS p WHERE p.business_id = '9a1e5000-0000-4000-8000-000000000202' AND p.sku = 'FLOUR-3C'), 'quantity', 2.5),
    jsonb_build_object('product_id', (SELECT p.id FROM public.products AS p WHERE p.business_id = '9a1e5000-0000-4000-8000-000000000202' AND p.sku = 'SUGAR-3C'), 'quantity', 500, 'unit', 'g')))->>'recipe_id')::uuid;
  v_run := (public.record_production('9a1e5000-0000-4000-8000-000000000a02', v_recipe, 20, NULL, 30, NULL)->>'production_run_id')::uuid;
  PERFORM public.reverse_production('9a1e5000-0000-4000-8000-000000000b02', v_run, 'Wrong quantity entered');
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  ASSERT (SELECT count(*) = 1 FROM public.product_recipes AS o WHERE o.business_id = '9a1e5000-0000-4000-8000-000000000202')
    AND (SELECT count(*) = 1 FROM public.production_runs AS o WHERE o.business_id = '9a1e5000-0000-4000-8000-000000000202')
    AND (SELECT count(*) = 1 FROM public.production_reversals AS o WHERE o.business_id = '9a1e5000-0000-4000-8000-000000000202'), 'the other shop must have production records';
END
$t$;

DO $t$
BEGIN
  PERFORM set_config('rtest.before', md5(jsonb_build_object(
    'product_recipes', (SELECT jsonb_agg(to_jsonb(x) - 'created_by' ORDER BY x.id) FROM public.product_recipes AS x WHERE x.business_id = '9a1e5000-0000-4000-8000-000000000201'), 
    'production_runs', (SELECT jsonb_agg(to_jsonb(x) - 'created_by' ORDER BY x.id) FROM public.production_runs AS x WHERE x.business_id = '9a1e5000-0000-4000-8000-000000000201'), 
    'production_reversals', (SELECT jsonb_agg(to_jsonb(x) - 'created_by' ORDER BY x.id) FROM public.production_reversals AS x WHERE x.business_id = '9a1e5000-0000-4000-8000-000000000201'), 
    'inventory_movements', (SELECT jsonb_agg(to_jsonb(x) - 'created_by' ORDER BY x.id) FROM public.inventory_movements AS x WHERE x.business_id = '9a1e5000-0000-4000-8000-000000000201'), 
    'product_cost_changes', (SELECT jsonb_agg(to_jsonb(x) - 'created_by' ORDER BY x.id) FROM public.product_cost_changes AS x WHERE x.business_id = '9a1e5000-0000-4000-8000-000000000201'))::text), true);
  PERFORM set_config('rtest.others', md5(jsonb_build_object(
    'product_recipes', (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM public.product_recipes AS x WHERE x.business_id <> '9a1e5000-0000-4000-8000-000000000201'),
    'production_runs', (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM public.production_runs AS x WHERE x.business_id <> '9a1e5000-0000-4000-8000-000000000201'),
    'production_reversals', (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM public.production_reversals AS x WHERE x.business_id <> '9a1e5000-0000-4000-8000-000000000201'))::text), true);
  DELETE FROM auth.users WHERE id = '9a1e5000-0000-4000-8000-000000000101';
  ASSERT FOUND, 'the account must be deleted';
  ASSERT current_setting('rtest.before') = md5(jsonb_build_object(
    'product_recipes', (SELECT jsonb_agg(to_jsonb(x) - 'created_by' ORDER BY x.id) FROM public.product_recipes AS x WHERE x.business_id = '9a1e5000-0000-4000-8000-000000000201'), 
    'production_runs', (SELECT jsonb_agg(to_jsonb(x) - 'created_by' ORDER BY x.id) FROM public.production_runs AS x WHERE x.business_id = '9a1e5000-0000-4000-8000-000000000201'), 
    'production_reversals', (SELECT jsonb_agg(to_jsonb(x) - 'created_by' ORDER BY x.id) FROM public.production_reversals AS x WHERE x.business_id = '9a1e5000-0000-4000-8000-000000000201'), 
    'inventory_movements', (SELECT jsonb_agg(to_jsonb(x) - 'created_by' ORDER BY x.id) FROM public.inventory_movements AS x WHERE x.business_id = '9a1e5000-0000-4000-8000-000000000201'), 
    'product_cost_changes', (SELECT jsonb_agg(to_jsonb(x) - 'created_by' ORDER BY x.id) FROM public.product_cost_changes AS x WHERE x.business_id = '9a1e5000-0000-4000-8000-000000000201'))::text), 'something other than the user references changed';
  ASSERT (SELECT count(*) = 1 AND bool_and(x.created_by IS NULL) FROM public.product_recipes AS x WHERE x.business_id = '9a1e5000-0000-4000-8000-000000000201'), 'product_recipes: kept without the user';
  ASSERT (SELECT count(*) = 1 AND bool_and(x.created_by IS NULL) FROM public.production_runs AS x WHERE x.business_id = '9a1e5000-0000-4000-8000-000000000201'), 'production_runs: kept without the user';
  ASSERT (SELECT count(*) = 1 AND bool_and(x.created_by IS NULL) FROM public.production_reversals AS x WHERE x.business_id = '9a1e5000-0000-4000-8000-000000000201'), 'production_reversals: kept without the user';
  ASSERT current_setting('rtest.others') = md5(jsonb_build_object(
    'product_recipes', (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM public.product_recipes AS x WHERE x.business_id <> '9a1e5000-0000-4000-8000-000000000201'),
    'production_runs', (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM public.production_runs AS x WHERE x.business_id <> '9a1e5000-0000-4000-8000-000000000201'),
    'production_reversals', (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM public.production_reversals AS x WHERE x.business_id <> '9a1e5000-0000-4000-8000-000000000201'))::text), 'the records of other shops must not change';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE K07_production_account_deletion';
END
$t$;
