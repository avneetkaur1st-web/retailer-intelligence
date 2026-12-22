-- K03_production_refusals | invalid input and shortages change nothing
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
    'reversals', (SELECT count(*) FROM public.production_reversals))::text), true);
  BEGIN
    PERFORM public.record_production(NULL, c_recipe, 1, NULL, 0, NULL);
    ASSERT false, 'no key: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_idempotency_key is required.', 'no key: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_production('9a1e5000-0000-4000-8000-000000000a01', NULL, 1, NULL, 0, NULL);
    ASSERT false, 'no recipe: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_recipe_id is required.', 'no recipe: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_production('9a1e5000-0000-4000-8000-000000000a01', '9a1e5000-0000-4000-8000-000000000a99', 1, NULL, 0, NULL);
    ASSERT false, 'unknown recipe: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Recipe not found%', 'unknown recipe: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_production('9a1e5000-0000-4000-8000-000000000a01', c_recipe, NULL, NULL, 0, NULL);
    ASSERT false, 'no quantity: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Produced quantity must%', 'no quantity: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_production('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 0, NULL, 0, NULL);
    ASSERT false, 'zero: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Produced quantity must%', 'zero: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_production('9a1e5000-0000-4000-8000-000000000a01', c_recipe, -1, NULL, 0, NULL);
    ASSERT false, 'negative: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Produced quantity must%', 'negative: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_production('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 'NaN'::numeric, NULL, 0, NULL);
    ASSERT false, 'NaN: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Produced quantity must%', 'NaN: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_production('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 1.2345, NULL, 0, NULL);
    ASSERT false, '4 decimals: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Produced quantity must%', '4 decimals: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_production('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 1, NULL, -1, NULL);
    ASSERT false, 'negative extra cost: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Extra cost must%', 'negative extra cost: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_production('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 1, NULL, 1.234, NULL);
    ASSERT false, 'extra cost with 3 decimals: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Extra cost must%', 'extra cost with 3 decimals: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_production('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 1, NULL, 0, repeat('x', 301));
    ASSERT false, 'long note: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Production note must%', 'long note: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_production('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 1, '{}'::jsonb, 0, NULL);
    ASSERT false, 'actual use not an array: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_actual_materials must%', 'actual use not an array: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_production('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 1, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 0)), 0, NULL);
    ASSERT false, 'zero actual use: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Actual use must%', 'zero actual use: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_production('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 1, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 1), jsonb_build_object('product_id', c_flour, 'quantity', 1)), 0, NULL);
    ASSERT false, 'actual use twice: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Actual use: each%', 'actual use twice: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_production('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 1, jsonb_build_array(jsonb_build_object('product_id', c_salt, 'quantity', 0.1)), 0, NULL);
    ASSERT false, 'material not in the recipe: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Actual use names%', 'material not in the recipe: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_production('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 0.001, NULL, 0, NULL);
    ASSERT false, 'too small: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'The produced quantity is too small%', 'too small: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_production('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 110, NULL, 0, NULL);
    ASSERT false, 'both materials short: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Not enough material. Flour: needs 27.500 kg, has 10.000; Sugar: needs 5.500 kg, has 5.000' AND v_hint = 'insufficient_materials', 'both materials short: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_production('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 41, NULL, 0, NULL);
    ASSERT false, 'one material short: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Not enough material. Flour: needs 10.250 kg, has 10.000' AND v_hint = 'insufficient_materials', 'one material short: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.record_production('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 1, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 10.001)), 0, NULL);
    ASSERT false, 'actual use above stock: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Not enough material. Flour%' AND v_hint = 'insufficient_materials', 'actual use above stock: got ' || v_state || ' ' || v_msg;
  END;
  ASSERT current_setting('rtest.before') = md5(jsonb_build_object(
    'products', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.products AS p),
    'movements', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.inventory_movements AS m),
    'costs', (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM public.product_cost_changes AS c),
    'recipes', (SELECT count(*) FROM public.product_recipes),
    'lines', (SELECT count(*) FROM public.product_recipe_materials),
    'runs', (SELECT count(*) FROM public.production_runs),
    'used', (SELECT count(*) FROM public.production_run_materials),
    'reversals', (SELECT count(*) FROM public.production_reversals))::text), 'a refused production must change nothing';
  -- Archived products, then an outdated recipe.
  UPDATE public.products SET is_active = false WHERE id = c_sugar;
  BEGIN
    PERFORM public.record_production('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 1, NULL, 0, NULL);
    ASSERT false, 'archived sugar: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Material Sugar is archived.%', 'archived sugar: got ' || v_state || ' ' || v_msg;
  END;
  UPDATE public.products SET is_active = true WHERE id = c_sugar;
  UPDATE public.products SET is_active = false WHERE id = c_bread;
  BEGIN
    PERFORM public.record_production('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 1, NULL, 0, NULL);
    ASSERT false, 'archived bread: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Cannot produce an archived product.%', 'archived bread: got ' || v_state || ' ' || v_msg;
  END;
  UPDATE public.products SET is_active = true WHERE id = c_bread;
  PERFORM public.save_product_recipe(c_bread, 10, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 3)));
  BEGIN
    PERFORM public.record_production('9a1e5000-0000-4000-8000-000000000a01', c_recipe, 1, NULL, 0, NULL);
    ASSERT false, 'outdated recipe: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'This recipe has a newer version.%' AND v_hint = 'recipe_outdated', 'outdated recipe: got ' || v_state || ' ' || v_msg;
  END;
  ASSERT NOT EXISTS (SELECT 1 FROM public.production_runs), 'no production was saved';
  ASSERT (SELECT p.current_stock = 10 AND p.unit_cost = 10 AND p.cost_revision = 1 FROM public.products AS p WHERE p.id = c_bread), 'bread: stock 10, cost 10';
  ASSERT (SELECT p.current_stock = 10 AND p.unit_cost = 40 AND p.cost_revision = 1 FROM public.products AS p WHERE p.id = c_flour), 'flour: stock 10, cost 40';
  ASSERT (SELECT p.current_stock = 5 AND p.unit_cost = 50 AND p.cost_revision = 1 FROM public.products AS p WHERE p.id = c_sugar), 'sugar: stock 5, cost 50';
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
  RAISE NOTICE 'PASS FILE K03_production_refusals';
END
$t$;
