-- W02_wastage_refusals | invalid wastage and shortages change nothing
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
  PERFORM set_config('rtest.before', md5(jsonb_build_object(
    'products', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.products AS p),
    'movements', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.inventory_movements AS m),
    'costs', (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM public.product_cost_changes AS c),
    'recipes', (SELECT count(*) FROM public.product_recipes),
    'lines', (SELECT count(*) FROM public.product_recipe_materials),
    'runs', (SELECT count(*) FROM public.production_runs),
    'used', (SELECT count(*) FROM public.production_run_materials),
    'wasted', (SELECT count(*) FROM public.production_run_wastage),
    'reversals', (SELECT count(*) FROM public.production_reversals))::text), true);
  BEGIN
    PERFORM public.record_production_v2('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 1, NULL, '{}'::jsonb, 0, NULL);
    ASSERT false, 'not an array: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_wastage must be%', 'not an array: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_production_v2('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 1, NULL, (SELECT jsonb_agg(n) FROM generate_series(1, 51) AS n), 0, NULL);
    ASSERT false, '51 entries: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'At most 50 wasted%', '51 entries: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_production_v2('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 1, NULL, '[1]'::jsonb, 0, NULL);
    ASSERT false, 'entry without fields: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Wastage must be a positive quantity%', 'entry without fields: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_production_v2('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 1, NULL, '[{"product_id":"x","quantity":1,"reason":"Bag torn open"}]'::jsonb, 0, NULL);
    ASSERT false, 'invalid product: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Wastage: invalid product%', 'invalid product: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_production_v2('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 1, NULL, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 0, 'reason', 'Bag torn open')), 0, NULL);
    ASSERT false, 'zero: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Wastage must be a positive quantity%', 'zero: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_production_v2('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 1, NULL, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', -1, 'reason', 'Bag torn open')), 0, NULL);
    ASSERT false, 'negative: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Wastage must be a positive quantity%', 'negative: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_production_v2('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 1, NULL, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 1.2345, 'reason', 'Bag torn open')), 0, NULL);
    ASSERT false, '4 decimals: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Wastage must be a positive quantity%', '4 decimals: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_production_v2('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 1, NULL, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 'NaN', 'reason', 'Bag torn open')), 0, NULL);
    ASSERT false, 'NaN: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Wastage must be a positive quantity%', 'NaN: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_production_v2('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 1, NULL, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 1000000000, 'reason', 'Bag torn open')), 0, NULL);
    ASSERT false, 'too large: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Wastage must be a positive quantity%', 'too large: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_production_v2('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 1, NULL, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 1)), 0, NULL);
    ASSERT false, 'no reason: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Wastage needs a reason%', 'no reason: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_production_v2('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 1, NULL, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 1, 'reason', '  bad ')), 0, NULL);
    ASSERT false, 'short reason: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Wastage needs a reason%', 'short reason: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_production_v2('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 1, NULL, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 1, 'reason', repeat('x', 301))), 0, NULL);
    ASSERT false, 'long reason: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Wastage needs a reason%', 'long reason: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_production_v2('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 1, NULL, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 1, 'reason', 'Bag torn open'), jsonb_build_object('product_id', c_flour, 'quantity', 1, 'reason', 'Bag torn open')), 0, NULL);
    ASSERT false, 'same material twice: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Wastage: each%', 'same material twice: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_production_v2('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 1, NULL, jsonb_build_array(jsonb_build_object('product_id', c_salt, 'quantity', 0.1, 'reason', 'Bag torn open')), 0, NULL);
    ASSERT false, 'material not in the recipe: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Wastage names%', 'material not in the recipe: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_production_v2('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 1, NULL, jsonb_build_array(jsonb_build_object('product_id', c_bread, 'quantity', 1, 'reason', 'Bag torn open')), 0, NULL);
    ASSERT false, 'finished good: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Wastage names%', 'finished good: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_production_v2('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 10, NULL, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 7.501, 'reason', 'Bag torn open')), 0, NULL);
    ASSERT false, 'use and wastage above stock: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Not enough material. Flour: needs 10.001 kg, has 10.000' AND v_hint = 'insufficient_materials', 'use and wastage above stock: got ' || v_state || ' ' || v_msg;
  END;
  ASSERT current_setting('rtest.before') = md5(jsonb_build_object(
    'products', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.products AS p),
    'movements', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.inventory_movements AS m),
    'costs', (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM public.product_cost_changes AS c),
    'recipes', (SELECT count(*) FROM public.product_recipes),
    'lines', (SELECT count(*) FROM public.product_recipe_materials),
    'runs', (SELECT count(*) FROM public.production_runs),
    'used', (SELECT count(*) FROM public.production_run_materials),
    'wasted', (SELECT count(*) FROM public.production_run_wastage),
    'reversals', (SELECT count(*) FROM public.production_reversals))::text), 'a refused production must change nothing';
  ASSERT NOT EXISTS (SELECT 1 FROM public.production_runs) AND NOT EXISTS (SELECT 1 FROM public.production_run_wastage), 'nothing was saved';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE W02_wastage_refusals';
END
$t$;
