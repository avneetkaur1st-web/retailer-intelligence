-- K01_recipes | recipe versions, unit conversion and refused recipes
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
DO $t$
DECLARE
  c_flour constant uuid := current_setting('rtest.flour')::uuid;
  c_sugar constant uuid := current_setting('rtest.sugar')::uuid;
  c_salt constant uuid := current_setting('rtest.salt')::uuid;
  c_bread constant uuid := current_setting('rtest.bread')::uuid;
  r jsonb;
  v_state text;
  v_msg text;
  v_hint text;
BEGIN
  r := public.save_product_recipe(c_bread, 10, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 2.5), jsonb_build_object('product_id', c_sugar, 'quantity', 500, 'unit', 'g')));
  ASSERT r->>'version' = '1' AND r->'replayed' = 'false'::jsonb, 'first version: ' || r::text;
  ASSERT (SELECT x.output_quantity = 10 AND x.stock_unit_label = 'units' AND x.created_by = '9a1e5000-0000-4000-8000-000000000101' FROM public.product_recipes AS x WHERE x.id = (r->>'recipe_id')::uuid), 'recipe';
  ASSERT (SELECT l.entered_quantity = 500 AND l.entered_unit_label = 'g' AND l.stock_quantity = 0.5 AND l.stock_unit_label = 'kg' AND l.line_number = 2
          FROM public.product_recipe_materials AS l WHERE l.recipe_id = (r->>'recipe_id')::uuid AND l.product_id = c_sugar), 'grams become kilograms';
  -- Saving the same recipe again, in any order, changes nothing.
  r := public.save_product_recipe(c_bread, 10, jsonb_build_array(jsonb_build_object('product_id', c_sugar, 'quantity', 500.000, 'unit', 'g'), jsonb_build_object('product_id', c_flour, 'quantity', 2.50, 'unit', 'kg')));
  ASSERT r->>'version' = '1' AND r->'replayed' = 'true'::jsonb, 'same recipe: ' || r::text;
  r := public.save_product_recipe(c_bread, 10, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 3)));
  ASSERT r->>'version' = '2' AND r->'replayed' = 'false'::jsonb, 'changed recipe: ' || r::text;
  ASSERT (SELECT count(*) = 2 AND max(l.stock_quantity) = 2.5 FROM public.product_recipe_materials AS l
          JOIN public.product_recipes AS x ON x.id = l.recipe_id WHERE x.product_id = c_bread AND x.version = 1), 'version 1 is unchanged';
  PERFORM set_config('rtest.before', md5(jsonb_build_object(
    'products', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.products AS p),
    'movements', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.inventory_movements AS m),
    'costs', (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM public.product_cost_changes AS c),
    'recipes', (SELECT count(*) FROM public.product_recipes),
    'lines', (SELECT count(*) FROM public.product_recipe_materials),
    'runs', (SELECT count(*) FROM public.production_runs),
    'used', (SELECT count(*) FROM public.production_run_materials),
    'reversals', (SELECT count(*) FROM public.production_reversals))::text), true);
  BEGIN
    PERFORM public.save_product_recipe(NULL, 10, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 2.5), jsonb_build_object('product_id', c_sugar, 'quantity', 500, 'unit', 'g')));
    ASSERT false, 'no product: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_product_id is required.', 'no product: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.save_product_recipe(c_bread, 0, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 2.5), jsonb_build_object('product_id', c_sugar, 'quantity', 500, 'unit', 'g')));
    ASSERT false, 'zero output: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Recipe output must be%', 'zero output: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.save_product_recipe(c_bread, 'NaN'::numeric, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 2.5), jsonb_build_object('product_id', c_sugar, 'quantity', 500, 'unit', 'g')));
    ASSERT false, 'NaN output: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Recipe output must be%', 'NaN output: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.save_product_recipe(c_bread, 10, '{}'::jsonb);
    ASSERT false, 'not an array: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_materials must be%', 'not an array: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.save_product_recipe(c_bread, 10, '[]'::jsonb);
    ASSERT false, 'no materials: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'A recipe needs%', 'no materials: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.save_product_recipe(c_bread, 10, '[1]'::jsonb);
    ASSERT false, 'not an object: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Material 1: a product%', 'not an object: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.save_product_recipe(c_bread, 10, '[{"product_id":"x","quantity":1}]'::jsonb);
    ASSERT false, 'bad id: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Material 1: invalid%', 'bad id: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.save_product_recipe(c_bread, 10, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', -1)));
    ASSERT false, 'negative quantity: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Material 1: a product%', 'negative quantity: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.save_product_recipe(c_bread, 10, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 1.2345)));
    ASSERT false, '4 decimals: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Material 1: a product%', '4 decimals: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.save_product_recipe(c_bread, 10, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 1), jsonb_build_object('product_id', c_flour, 'quantity', 2)));
    ASSERT false, 'duplicate: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Material 2: each material%', 'duplicate: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.save_product_recipe(c_bread, 10, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 1, 'unit', 'L')));
    ASSERT false, 'wrong dimension: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Material 1: unit L cannot be converted to kg.', 'wrong dimension: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.save_product_recipe(c_bread, 10, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 1, 'unit', 'sack')));
    ASSERT false, 'unknown unit: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Material 1: unit sack cannot%', 'unknown unit: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.save_product_recipe(c_salt, 10, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 1)));
    ASSERT false, 'raw material as output: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'A recipe can only be saved%', 'raw material as output: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.save_product_recipe(c_bread, 10, jsonb_build_array(jsonb_build_object('product_id', c_bread, 'quantity', 1)));
    ASSERT false, 'finished good as material: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Material 1: only active raw%', 'finished good as material: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.save_product_recipe(c_bread, 10, jsonb_build_array(jsonb_build_object('product_id', '9a1e5000-0000-4000-8000-000000000301', 'quantity', 1)));
    ASSERT false, 'trading product as material: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Material 1: only active raw%', 'trading product as material: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.save_product_recipe(c_bread, 10, jsonb_build_array(jsonb_build_object('product_id', '9a1e5000-0000-4000-8000-000000000306', 'quantity', 1)));
    ASSERT false, 'material of another shop: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Material not found%', 'material of another shop: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.save_product_recipe('9a1e5000-0000-4000-8000-000000000306', 10, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 2.5), jsonb_build_object('product_id', c_sugar, 'quantity', 500, 'unit', 'g')));
    ASSERT false, 'product of another shop: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Product not found%', 'product of another shop: got ' || v_state || ' ' || v_msg;
  END;
  ASSERT current_setting('rtest.before') = md5(jsonb_build_object(
    'products', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.products AS p),
    'movements', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.inventory_movements AS m),
    'costs', (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM public.product_cost_changes AS c),
    'recipes', (SELECT count(*) FROM public.product_recipes),
    'lines', (SELECT count(*) FROM public.product_recipe_materials),
    'runs', (SELECT count(*) FROM public.production_runs),
    'used', (SELECT count(*) FROM public.production_run_materials),
    'reversals', (SELECT count(*) FROM public.production_reversals))::text), 'a refused recipe must save nothing';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE K01_recipes';
END
$t$;
