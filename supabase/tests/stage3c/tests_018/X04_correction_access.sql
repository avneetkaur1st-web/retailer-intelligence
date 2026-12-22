-- X04_correction_access | shops cannot see or use each other; nobody edits the history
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
BEGIN
  PERFORM set_config('rtest.correction', public.correct_production('9a1e5000-0000-4000-8000-000000000c01', current_setting('rtest.run')::uuid, jsonb_build_array(jsonb_build_object('product_id', current_setting('rtest.flour'), 'quantity', 3.5)), 'Weighed the flour again')->>'production_correction_id', true);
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
  c_correction constant uuid := current_setting('rtest.correction')::uuid;
  v_state text;
  v_msg text;
  v_hint text;
BEGIN
  ASSERT (SELECT count(*) = 1 FROM public.production_corrections) AND (SELECT count(*) = 1 FROM public.production_correction_materials), 'the owner sees the correction';
  BEGIN
    INSERT INTO public.production_correction_materials (production_correction_id, production_run_id, business_id, product_id, quantity_before, quantity_after, stock_unit_label, unit_cost, cost_change) VALUES (c_correction, c_run, '9a1e5000-0000-4000-8000-000000000201', c_sugar, 0.5, 1, 'kg', 50, 25);
    ASSERT false, 'owner insert: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'owner insert: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.production_corrections SET reason = 'Changed later';
    ASSERT false, 'owner update production_corrections: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'owner update production_corrections: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    DELETE FROM public.production_corrections;
    ASSERT false, 'owner delete production_corrections: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'owner delete production_corrections: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.production_correction_materials SET quantity_after = 9;
    ASSERT false, 'owner update production_correction_materials: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'owner update production_correction_materials: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    DELETE FROM public.production_correction_materials;
    ASSERT false, 'owner delete production_correction_materials: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'owner delete production_correction_materials: got ' || v_state || ' ' || v_msg;
  END;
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
  c_correction constant uuid := current_setting('rtest.correction')::uuid;
  v_state text;
  v_msg text;
  v_hint text;
BEGIN
  ASSERT NOT EXISTS (SELECT 1 FROM public.production_corrections) AND NOT EXISTS (SELECT 1 FROM public.production_correction_materials), 'another shop sees nothing';
  BEGIN
    PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c02', c_run, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 3)), 'Weighed the flour again');
    ASSERT false, 'correction of another shop: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Production not found%', 'correction of another shop: got ' || v_state || ' ' || v_msg;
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
  c_correction constant uuid := current_setting('rtest.correction')::uuid;
  v_state text;
  v_msg text;
  v_hint text;
BEGIN
  ASSERT NOT EXISTS (SELECT 1 FROM public.production_corrections) AND NOT EXISTS (SELECT 1 FROM public.production_correction_materials), 'an investor sees nothing';
  BEGIN
    PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c02', c_run, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 3)), 'Weighed the flour again');
    ASSERT false, 'investor correction: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Authenticated retailer%', 'investor correction: got ' || v_state || ' ' || v_msg;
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
  c_run constant uuid := current_setting('rtest.run')::uuid;
  r jsonb;
  c_correction constant uuid := current_setting('rtest.correction')::uuid;
  v_state text;
  v_msg text;
  v_hint text;
BEGIN
  BEGIN
    INSERT INTO public.production_correction_materials (production_correction_id, production_run_id, business_id, product_id, quantity_before, quantity_after, stock_unit_label, unit_cost, cost_change) VALUES (c_correction, c_run, '9a1e5000-0000-4000-8000-000000000201', c_sugar, 0.5, 1, 'kg', 50, 25);
    ASSERT false, 'service_role insert: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'service_role insert: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.production_corrections SET reason = 'Changed later';
    ASSERT false, 'service_role update production_corrections: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'service_role update production_corrections: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    DELETE FROM public.production_corrections;
    ASSERT false, 'service_role delete production_corrections: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'service_role delete production_corrections: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.production_correction_materials SET quantity_after = 9;
    ASSERT false, 'service_role update production_correction_materials: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'service_role update production_correction_materials: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    DELETE FROM public.production_correction_materials;
    ASSERT false, 'service_role delete production_correction_materials: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'service_role delete production_correction_materials: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c02', c_run, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 3)), 'Weighed the flour again');
    ASSERT false, 'service_role correction: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'service_role correction: got ' || v_state || ' ' || v_msg;
  END;
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE anon;
DO $t$
DECLARE
  c_flour constant uuid := current_setting('rtest.flour')::uuid;
  c_sugar constant uuid := current_setting('rtest.sugar')::uuid;
  c_salt constant uuid := current_setting('rtest.salt')::uuid;
  c_bread constant uuid := current_setting('rtest.bread')::uuid;
  c_recipe constant uuid := current_setting('rtest.recipe')::uuid;
  c_run constant uuid := current_setting('rtest.run')::uuid;
  r jsonb;
  c_correction constant uuid := current_setting('rtest.correction')::uuid;
  v_state text;
  v_msg text;
  v_hint text;
BEGIN
  BEGIN
    PERFORM 1 FROM public.production_corrections;
    ASSERT false, 'anon read production_corrections: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'anon read production_corrections: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM 1 FROM public.production_correction_materials;
    ASSERT false, 'anon read production_correction_materials: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'anon read production_correction_materials: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c02', c_run, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 3)), 'Weighed the flour again');
    ASSERT false, 'anon correction: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'anon correction: got ' || v_state || ' ' || v_msg;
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
  c_run constant uuid := current_setting('rtest.run')::uuid;
  r jsonb;
  c_correction constant uuid := current_setting('rtest.correction')::uuid;
  v_state text;
  v_msg text;
  v_hint text;
BEGIN
  BEGIN
    UPDATE public.production_corrections SET reason = 'Changed later' WHERE id = c_correction;
    ASSERT false, 'postgres update production_corrections: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'production_corrections is strictly append-only%', 'postgres update production_corrections: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    DELETE FROM public.production_corrections WHERE id = c_correction;
    ASSERT false, 'postgres delete production_corrections: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'production_corrections is strictly append-only%', 'postgres delete production_corrections: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.production_correction_materials SET quantity_after = 9 WHERE production_correction_id = c_correction;
    ASSERT false, 'postgres update production_correction_materials: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'production_correction_materials is strictly append-only%', 'postgres update production_correction_materials: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    DELETE FROM public.production_correction_materials WHERE production_correction_id = c_correction;
    ASSERT false, 'postgres delete production_correction_materials: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'production_correction_materials is strictly append-only%', 'postgres delete production_correction_materials: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    TRUNCATE public.production_correction_materials;
    ASSERT false, 'postgres truncate: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'production_correction_materials is strictly append-only%', 'postgres truncate: got ' || v_state || ' ' || v_msg;
  END;
  -- Deleting the account keeps the correction and only removes the reference to the user.
  PERFORM set_config('rtest.before', md5(jsonb_build_object('corrections', (SELECT jsonb_agg(to_jsonb(x) - 'created_by' ORDER BY x.id) FROM public.production_corrections AS x WHERE x.business_id = '9a1e5000-0000-4000-8000-000000000201'),
    'lines', (SELECT jsonb_agg(to_jsonb(x)) FROM public.production_correction_materials AS x WHERE x.business_id = '9a1e5000-0000-4000-8000-000000000201'))::text), true);
  DELETE FROM auth.users WHERE id = '9a1e5000-0000-4000-8000-000000000101';
  ASSERT FOUND, 'the account must be deleted';
  ASSERT current_setting('rtest.before') = md5(jsonb_build_object('corrections', (SELECT jsonb_agg(to_jsonb(x) - 'created_by' ORDER BY x.id) FROM public.production_corrections AS x WHERE x.business_id = '9a1e5000-0000-4000-8000-000000000201'),
    'lines', (SELECT jsonb_agg(to_jsonb(x)) FROM public.production_correction_materials AS x WHERE x.business_id = '9a1e5000-0000-4000-8000-000000000201'))::text), 'the correction changed';
  ASSERT (SELECT x.created_by IS NULL FROM public.production_corrections AS x WHERE x.id = c_correction), 'kept without the user';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE X04_correction_access';
END
$t$;
