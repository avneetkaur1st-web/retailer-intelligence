-- Y05_number_integrity | numbers cannot be changed or doubled, and a rolled back change leaves no gap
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
  PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c01', current_setting('rtest.run')::uuid, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 3)), 'Weighed the flour again');
  -- Everything below is undone by the error at its end, also the numbers.
  BEGIN
    PERFORM public.record_production_v2('9a1e5000-0000-4000-8000-000000000a02', c_recipe, 2, NULL, NULL, 0, NULL);
    PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c02', current_setting('rtest.run')::uuid, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 2)), 'Weighed the flour again');
    PERFORM public.reverse_production('9a1e5000-0000-4000-8000-000000000b01', current_setting('rtest.run')::uuid, 'Entered twice');
    w := public.get_report_watermark_v2(c_shop);
    ASSERT w->>'production_seq' = '2' AND w->>'correction_seq' = '3', 'inside: ' || w::text;
    RAISE EXCEPTION 'undo' USING ERRCODE = 'P0099';
  EXCEPTION WHEN SQLSTATE 'P0099' THEN
    NULL;
  END;
  w := public.get_report_watermark_v2(c_shop);
  ASSERT w->>'production_seq' = '1' AND w->>'correction_seq' = '1', 'after the rollback: ' || w::text;
  PERFORM set_config('rtest.run2', public.record_production_v2('9a1e5000-0000-4000-8000-000000000a03', c_recipe, 2, NULL, NULL, 0, NULL)->>'production_run_id', true);
  PERFORM public.correct_production('9a1e5000-0000-4000-8000-000000000c03', current_setting('rtest.run2')::uuid, jsonb_build_array(jsonb_build_object('product_id', c_flour, 'quantity', 1)), 'Weighed the flour again');
  w := public.get_report_watermark_v2(c_shop);
  ASSERT w->>'production_seq' = '2' AND w->>'correction_seq' = '2', 'the numbers are used again, without a gap: ' || w::text;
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
  PERFORM set_config('rtest.correction', (SELECT x.id::text FROM public.production_corrections AS x WHERE x.production_run_id = current_setting('rtest.run')::uuid), true);
  BEGIN
    UPDATE public.production_report_numbers SET seq = 9 WHERE business_id = c_shop;
    ASSERT false, 'change a number: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'production_report_numbers is strictly append-only%', 'change a number: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    DELETE FROM public.production_report_numbers WHERE business_id = c_shop;
    ASSERT false, 'delete a number: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'production_report_numbers is strictly append-only%', 'delete a number: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    TRUNCATE public.production_report_numbers;
    ASSERT false, 'empty the table: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'production_report_numbers is strictly append-only%', 'empty the table: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.production_report_numbers (business_id, sequence_name, seq, production_run_id, production_correction_id, production_reversal_id) VALUES (c_shop, 'production', 1, current_setting('rtest.run2')::uuid, NULL, NULL);
    ASSERT false, 'same number twice: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23505' AND v_msg LIKE '%production_report_numbers_pkey%', 'same number twice: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.production_report_numbers (business_id, sequence_name, seq, production_run_id, production_correction_id, production_reversal_id) VALUES (c_shop, 'production', 9, current_setting('rtest.run')::uuid, NULL, NULL);
    ASSERT false, 'run numbered twice: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23505' AND v_msg LIKE '%idx_production_report_numbers_run%', 'run numbered twice: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.production_report_numbers (business_id, sequence_name, seq, production_run_id, production_correction_id, production_reversal_id) VALUES (c_shop, 'correction', 9, current_setting('rtest.run')::uuid, current_setting('rtest.correction')::uuid, NULL);
    ASSERT false, 'correction numbered twice: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23505' AND v_msg LIKE '%production_report_numbers_correction_unique%', 'correction numbered twice: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.production_report_numbers (business_id, sequence_name, seq, production_run_id, production_correction_id, production_reversal_id) VALUES (c_shop, 'correction', 9, current_setting('rtest.run')::uuid, NULL, NULL);
    ASSERT false, 'correction number without a source: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23514' AND v_msg LIKE '%production_report_numbers_kind_check%', 'correction number without a source: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.production_report_numbers (business_id, sequence_name, seq, production_run_id, production_correction_id, production_reversal_id) VALUES (c_shop, 'production', 9, current_setting('rtest.run')::uuid, current_setting('rtest.correction')::uuid, NULL);
    ASSERT false, 'production number for a correction: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23514' AND v_msg LIKE '%production_report_numbers_kind_check%', 'production number for a correction: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.production_report_numbers (business_id, sequence_name, seq, production_run_id, production_correction_id, production_reversal_id) VALUES (c_shop, 'other', 9, current_setting('rtest.run')::uuid, NULL, NULL);
    ASSERT false, 'unknown sequence: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23514' AND v_msg LIKE '%production_report_numbers_kind_check%', 'unknown sequence: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.production_report_numbers (business_id, sequence_name, seq, production_run_id, production_correction_id, production_reversal_id) VALUES (c_shop, 'correction', 0, current_setting('rtest.run')::uuid, NULL, '9a1e5000-0000-4000-8000-000000000b77');
    ASSERT false, 'number zero: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23514' AND v_msg LIKE '%production_report_numbers_seq_check%', 'number zero: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.production_report_numbers (business_id, sequence_name, seq, production_run_id, production_correction_id, production_reversal_id) VALUES (c_shop, 'correction', 9, current_setting('rtest.run')::uuid, NULL, '9a1e5000-0000-4000-8000-000000000b77');
    ASSERT false, 'missing reversal: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23503' AND v_msg LIKE '%production_report_numbers_reversal_fk%', 'missing reversal: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.production_report_counters SET last_correction_seq = -1 WHERE business_id = c_shop;
    ASSERT false, 'negative counter: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23514' AND v_msg LIKE '%production_report_counters_seq_check%', 'negative counter: got ' || v_state || ' ' || v_msg;
  END;
  -- Deleting the account keeps the numbers and the counter.
  DELETE FROM auth.users WHERE id = '9a1e5000-0000-4000-8000-000000000101';
  ASSERT FOUND, 'the account must be deleted';
  ASSERT (SELECT count(*) = 4 FROM public.production_report_numbers AS n WHERE n.business_id = c_shop)
    AND (SELECT c.last_production_seq = 2 AND c.last_correction_seq = 2 FROM public.production_report_counters AS c WHERE c.business_id = c_shop), 'kept without the user';
END
$t$;


RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE Y05_number_integrity';
END
$t$;
