-- X02_correction_refusals | every refusal has its message and changes nothing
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
  PERFORM set_config('rtest.before', md5(jsonb_build_object(
    'products', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.products AS p),
    'movements', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.inventory_movements AS m),
    'costs', (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM public.product_cost_changes AS c),
    'runs', (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM public.production_runs AS x),
    'used', (SELECT count(*) FROM public.production_run_materials),
    'corrections', (SELECT count(*) FROM public.production_corrections),
    'corrected', (SELECT count(*) FROM public.production_correction_materials),
    'reversals', (SELECT count(*) FROM public.production_reversals))::text), true);
  BEGIN
    PERFORM public.correct_production(NULL, c_run, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 3)), 'Weighed the flour again');
    ASSERT false, 'no key: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_idempotency_key is required.', 'no key: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c01', NULL, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 3)), 'Weighed the flour again');
    ASSERT false, 'no run: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_production_run_id is required.', 'no run: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c01', '9a1e5000-0000-4000-8000-000000000fff', jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 3)), 'Weighed the flour again');
    ASSERT false, 'unknown run: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Production not found%', 'unknown run: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c01', c_run, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 3)), NULL);
    ASSERT false, 'no reason: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'A reason of 5 to 300%', 'no reason: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c01', c_run, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 3)), '  bad ');
    ASSERT false, 'short reason: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'A reason of 5 to 300%', 'short reason: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c01', c_run, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 3)), repeat('x', 301));
    ASSERT false, 'long reason: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'A reason of 5 to 300%', 'long reason: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c01', c_run, NULL, 'Weighed the flour again');
    ASSERT false, 'no materials: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_actual_materials must be%', 'no materials: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c01', c_run, '{}'::jsonb, 'Weighed the flour again');
    ASSERT false, 'not an array: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_actual_materials must be%', 'not an array: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c01', c_run, '[]'::jsonb, 'Weighed the flour again');
    ASSERT false, 'empty array: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Between 1 and 50%', 'empty array: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c01', c_run, (SELECT jsonb_agg(n) FROM generate_series(1, 51) AS n), 'Weighed the flour again');
    ASSERT false, '51 entries: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Between 1 and 50%', '51 entries: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c01', c_run, '[1]'::jsonb, 'Weighed the flour again');
    ASSERT false, 'entry without fields: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Actual use must be a positive%', 'entry without fields: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c01', c_run, '[{"product_id":"x","quantity":1}]'::jsonb, 'Weighed the flour again');
    ASSERT false, 'invalid product: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Actual use: invalid product%', 'invalid product: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c01', c_run, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 0)), 'Weighed the flour again');
    ASSERT false, 'zero: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Actual use must be a positive%', 'zero: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c01', c_run, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', -1)), 'Weighed the flour again');
    ASSERT false, 'negative: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Actual use must be a positive%', 'negative: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c01', c_run, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 1.2345)), 'Weighed the flour again');
    ASSERT false, '4 decimals: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Actual use must be a positive%', '4 decimals: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c01', c_run, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 'NaN')), 'Weighed the flour again');
    ASSERT false, 'NaN: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Actual use must be a positive%', 'NaN: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c01', c_run, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 1000000000)), 'Weighed the flour again');
    ASSERT false, 'too large: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Actual use must be a positive%', 'too large: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c01', c_run, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 3), jsonb_build_object('product_id', c_flour, 'quantity', 3)), 'Weighed the flour again');
    ASSERT false, 'same material twice: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Actual use: each material%', 'same material twice: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c01', c_run, jsonb_build_array(jsonb_build_object('product_id', c_salt, 'quantity', 0.1)), 'Weighed the flour again');
    ASSERT false, 'material not in the run: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Actual use names a material%', 'material not in the run: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c01', c_run, jsonb_build_array(jsonb_build_object('product_id', c_bread, 'quantity', 1)), 'Weighed the flour again');
    ASSERT false, 'finished good: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Actual use names a material%', 'finished good: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c01', c_run, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 2.5), jsonb_build_object('product_id', c_sugar, 'quantity', 0.500)), 'Weighed the flour again');
    ASSERT false, 'nothing to correct: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'These quantities are already recorded.%' AND v_hint = 'nothing_to_correct', 'nothing to correct: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c01', c_run, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 9.001)), 'Weighed the flour again');
    ASSERT false, 'more than in stock: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Not enough material. Flour: needs 6.501 kg more, has 6.500' AND v_hint = 'insufficient_materials', 'more than in stock: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c01', c_run, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 3), jsonb_build_object('product_id', c_sugar, 'quantity', 5.001)), 'Weighed the flour again');
    ASSERT false, 'one material fits, the other not: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Not enough material. Sugar: needs 4.501 kg more, has 4.500' AND v_hint = 'insufficient_materials', 'one material fits, the other not: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.adjust_inventory_stock_v2('9a1e5000-0000-4000-8000-000000000a04', c_flour, -1, 'production_correction', 'Weighed again');
    ASSERT false, 'correction as a stock adjustment: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Invalid movement type%', 'correction as a stock adjustment: got ' || v_state || ' ' || v_msg;
  END;
  ASSERT current_setting('rtest.before') = md5(jsonb_build_object(
    'products', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.products AS p),
    'movements', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.inventory_movements AS m),
    'costs', (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM public.product_cost_changes AS c),
    'runs', (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM public.production_runs AS x),
    'used', (SELECT count(*) FROM public.production_run_materials),
    'corrections', (SELECT count(*) FROM public.production_corrections),
    'corrected', (SELECT count(*) FROM public.production_correction_materials),
    'reversals', (SELECT count(*) FROM public.production_reversals))::text), 'a refused correction must change nothing';
  -- Archived products.
  UPDATE public.products SET is_active = false WHERE id = c_flour;
  BEGIN
    PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c01', c_run, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 3)), 'Weighed the flour again');
    ASSERT false, 'archived flour: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Product Flour is archived.%', 'archived flour: got ' || v_state || ' ' || v_msg;
  END;
  UPDATE public.products SET is_active = true WHERE id = c_flour;
  UPDATE public.products SET is_active = false WHERE id = c_bread;
  BEGIN
    PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c01', c_run, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 3)), 'Weighed the flour again');
    ASSERT false, 'archived bread: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Product Bread is archived.%', 'archived bread: got ' || v_state || ' ' || v_msg;
  END;
  UPDATE public.products SET is_active = true WHERE id = c_bread;
  -- A cost that was set far too low by hand cannot absorb the difference.
  PERFORM public.update_product_unit_cost(c_bread, '9a1e5000-0000-4000-8000-000000000a07', 0.01, 'Test of a wrong cost');
  BEGIN
    PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c01', c_run, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 0.5)), 'Weighed the flour again');
    ASSERT false, 'bread cost changed: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'The cost of Bread was changed%' AND v_hint = 'cost_changed', 'bread cost changed: got ' || v_state || ' ' || v_msg;
  END;
  PERFORM public.update_product_unit_cost(c_bread, '9a1e5000-0000-4000-8000-000000000a08', 13.5, 'Correct cost again');
  ASSERT NOT EXISTS (SELECT 1 FROM public.production_corrections), 'nothing was saved';
  -- One key belongs to one request.
  r := public.correct_production('9a1e5000-0000-4000-8000-000000000c01', c_run, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 3.5)), 'Weighed the flour again');
  BEGIN
    PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c01', c_run, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 3)), 'Weighed the flour again');
    ASSERT false, 'same key, other quantity: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'This idempotency key%' AND v_hint = 'idempotency_key_conflict', 'same key, other quantity: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c01', c_run, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 3.5)), 'Another good reason');
    ASSERT false, 'same key, other reason: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'This idempotency key%' AND v_hint = 'idempotency_key_conflict', 'same key, other reason: got ' || v_state || ' ' || v_msg;
  END;
  -- A reversed production cannot be corrected, but a retry still gets its answer.
  PERFORM public.reverse_production('9a1e5000-0000-4000-8000-000000000b01', c_run, 'Wrong quantity entered');
  BEGIN
    PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c02', c_run, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 3)), 'Weighed the flour again');
    ASSERT false, 'reversed production: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'This production was already reversed.' AND v_hint = 'already_reversed', 'reversed production: got ' || v_state || ' ' || v_msg;
  END;
  ASSERT (public.correct_production('9a1e5000-0000-4000-8000-000000000c01', c_run, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 3.5)), 'Weighed the flour again') - 'replayed') = (r - 'replayed'), 'replay after the reversal';
  -- Nor can one whose finished goods have gone out.
  PERFORM set_config('rtest.second', public.record_production('9a1e5000-0000-4000-8000-000000000a02', c_recipe, 10, NULL, 0, NULL)->>'production_run_id', true);
  PERFORM public.record_sale('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000a05', 'cash', jsonb_build_array(jsonb_build_object('product_id', c_bread, 'quantity', 1)));
  BEGIN
    PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c02', current_setting('rtest.second')::uuid, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 3)), 'Weighed the flour again');
    ASSERT false, 'one loaf sold: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'This production cannot be corrected%' AND v_hint = 'finished_goods_used', 'one loaf sold: got ' || v_state || ' ' || v_msg;
  END;
  ASSERT (SELECT count(*) = 1 FROM public.production_corrections), 'one correction in all';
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
  RAISE NOTICE 'PASS FILE X02_correction_refusals';
END
$t$;
