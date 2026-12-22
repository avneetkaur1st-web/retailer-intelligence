-- K05_production_access | shops cannot see or use each other; nobody edits the history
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
  ASSERT EXISTS (SELECT 1 FROM public.product_recipes), 'the owner reads product_recipes';
  ASSERT EXISTS (SELECT 1 FROM public.product_recipe_materials), 'the owner reads product_recipe_materials';
  ASSERT EXISTS (SELECT 1 FROM public.production_runs), 'the owner reads production_runs';
  ASSERT EXISTS (SELECT 1 FROM public.production_run_materials), 'the owner reads production_run_materials';
  ASSERT EXISTS (SELECT 1 FROM public.production_reversals), 'the owner reads production_reversals';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000102","role":"authenticated"}';
SET LOCAL ROLE authenticated;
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
  ASSERT NOT EXISTS (SELECT 1 FROM public.product_recipes), 'product_recipes: another shop is visible';
  ASSERT NOT EXISTS (SELECT 1 FROM public.product_recipe_materials), 'product_recipe_materials: another shop is visible';
  ASSERT NOT EXISTS (SELECT 1 FROM public.production_runs), 'production_runs: another shop is visible';
  ASSERT NOT EXISTS (SELECT 1 FROM public.production_run_materials), 'production_run_materials: another shop is visible';
  ASSERT NOT EXISTS (SELECT 1 FROM public.production_reversals), 'production_reversals: another shop is visible';
  BEGIN
    PERFORM public.save_product_recipe(c_bread, 10, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 2.5), jsonb_build_object('product_id', c_sugar, 'quantity', 500, 'unit', 'g')));
    ASSERT false, 'recipe for another shop: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Product not found%', 'recipe for another shop: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_production('9a1e5000-0000-4000-8000-000000000a02', c_recipe, 1, NULL, 0, NULL);
    ASSERT false, 'production in another shop: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Recipe not found%', 'production in another shop: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.reverse_production('9a1e5000-0000-4000-8000-000000000b02', c_run, 'Wrong quantity entered');
    ASSERT false, 'reversal in another shop: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Production not found%', 'reversal in another shop: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM 1 FROM public.product_recipes;
    DELETE FROM public.product_recipes;
    ASSERT false, 'direct write to product_recipes: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'direct write to product_recipes: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM 1 FROM public.product_recipe_materials;
    DELETE FROM public.product_recipe_materials;
    ASSERT false, 'direct write to product_recipe_materials: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'direct write to product_recipe_materials: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM 1 FROM public.production_runs;
    DELETE FROM public.production_runs;
    ASSERT false, 'direct write to production_runs: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'direct write to production_runs: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM 1 FROM public.production_run_materials;
    DELETE FROM public.production_run_materials;
    ASSERT false, 'direct write to production_run_materials: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'direct write to production_run_materials: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM 1 FROM public.production_reversals;
    DELETE FROM public.production_reversals;
    ASSERT false, 'direct write to production_reversals: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'direct write to production_reversals: got ' || v_state || ' ' || v_msg;
  END;
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000103","role":"authenticated"}';
SET LOCAL ROLE authenticated;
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
  BEGIN
    PERFORM public.save_product_recipe(c_bread, 10, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 2.5), jsonb_build_object('product_id', c_sugar, 'quantity', 500, 'unit', 'g')));
    ASSERT false, 'investor recipe: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Authenticated retailer%', 'investor recipe: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_production('9a1e5000-0000-4000-8000-000000000a02', c_recipe, 1, NULL, 0, NULL);
    ASSERT false, 'investor production: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Authenticated retailer%', 'investor production: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.reverse_production('9a1e5000-0000-4000-8000-000000000b02', c_run, 'Wrong quantity entered');
    ASSERT false, 'investor reversal: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Authenticated retailer%', 'investor reversal: got ' || v_state || ' ' || v_msg;
  END;
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE service_role;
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
  BEGIN
    DELETE FROM public.product_recipes;
    ASSERT false, 'service_role write to product_recipes: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'service_role write to product_recipes: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    DELETE FROM public.product_recipe_materials;
    ASSERT false, 'service_role write to product_recipe_materials: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'service_role write to product_recipe_materials: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    DELETE FROM public.production_runs;
    ASSERT false, 'service_role write to production_runs: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'service_role write to production_runs: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    DELETE FROM public.production_run_materials;
    ASSERT false, 'service_role write to production_run_materials: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'service_role write to production_run_materials: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    DELETE FROM public.production_reversals;
    ASSERT false, 'service_role write to production_reversals: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'service_role write to production_reversals: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_production('9a1e5000-0000-4000-8000-000000000a02', c_recipe, 1, NULL, 0, NULL);
    ASSERT false, 'service_role production: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'service_role production: got ' || v_state || ' ' || v_msg;
  END;
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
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
  BEGIN
    DELETE FROM public.product_recipes;
    ASSERT false, 'delete from product_recipes: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE '%is strictly append-only%', 'delete from product_recipes: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    DELETE FROM public.product_recipe_materials;
    ASSERT false, 'delete from product_recipe_materials: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE '%is strictly append-only%', 'delete from product_recipe_materials: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    DELETE FROM public.production_runs;
    ASSERT false, 'delete from production_runs: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE '%is strictly append-only%', 'delete from production_runs: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    DELETE FROM public.production_run_materials;
    ASSERT false, 'delete from production_run_materials: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE '%is strictly append-only%', 'delete from production_run_materials: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    DELETE FROM public.production_reversals;
    ASSERT false, 'delete from production_reversals: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE '%is strictly append-only%', 'delete from production_reversals: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.product_recipes SET output_quantity = 11;
    ASSERT false, 'update recipe: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE '%is strictly append-only%', 'update recipe: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.product_recipe_materials SET line_number = 3;
    ASSERT false, 'update recipe line: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE '%is strictly append-only%', 'update recipe line: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.production_runs SET note = repeat('x', 5);
    ASSERT false, 'update run: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE '%is strictly append-only%', 'update run: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.production_run_materials SET line_number = 3;
    ASSERT false, 'update run line: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE '%is strictly append-only%', 'update run line: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.production_reversals SET reason = 'Another reason';
    ASSERT false, 'update reversal: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE '%is strictly append-only%', 'update reversal: got ' || v_state || ' ' || v_msg;
  END;
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE K05_production_access';
END
$t$;
