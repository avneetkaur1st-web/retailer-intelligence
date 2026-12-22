-- X05_correction_links | a movement, line or correction that does not fit is refused, also for the trusted role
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
    INSERT INTO public.inventory_movements (business_id, product_id, movement_type, quantity_delta, stock_before, stock_after, unit_cost_snapshot, reference_type, reference_id)
    VALUES ('9a1e5000-0000-4000-8000-000000000201', c_flour, 'production_correction', -1, 5.5, 4.5, 40, 'production_correction', c_correction);
    ASSERT false, 'second movement: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23505' AND v_msg LIKE '%idx_inventory_movements_correction_unique%', 'second movement: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.inventory_movements (business_id, product_id, movement_type, quantity_delta, stock_before, stock_after, unit_cost_snapshot, reference_type, reference_id)
    VALUES ('9a1e5000-0000-4000-8000-000000000201', c_flour, 'production_correction', -2, 5.5, 3.5, 40, 'production_correction', c_correction);
    ASSERT false, 'wrong quantity: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23514' AND v_msg LIKE 'Production correction must match%', 'wrong quantity: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.inventory_movements (business_id, product_id, movement_type, quantity_delta, stock_before, stock_after, unit_cost_snapshot, reference_type, reference_id)
    VALUES ('9a1e5000-0000-4000-8000-000000000201', c_flour, 'production_correction', 1, 5.5, 6.5, 40, 'production_correction', c_correction);
    ASSERT false, 'wrong direction: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23514' AND v_msg LIKE 'Production correction must match%', 'wrong direction: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.inventory_movements (business_id, product_id, movement_type, quantity_delta, stock_before, stock_after, unit_cost_snapshot, reference_type, reference_id)
    VALUES ('9a1e5000-0000-4000-8000-000000000201', c_flour, 'production_correction', -1, 5.5, 4.5, 41, 'production_correction', c_correction);
    ASSERT false, 'wrong cost: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23514' AND v_msg LIKE 'Production correction must match%', 'wrong cost: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.inventory_movements (business_id, product_id, movement_type, quantity_delta, stock_before, stock_after, unit_cost_snapshot, reference_type, reference_id)
    VALUES ('9a1e5000-0000-4000-8000-000000000201', c_sugar, 'production_correction', -1, 4.5, 3.5, 50, 'production_correction', c_correction);
    ASSERT false, 'material that was not corrected: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23514' AND v_msg LIKE 'Production correction must match%', 'material that was not corrected: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.inventory_movements (business_id, product_id, movement_type, quantity_delta, stock_before, stock_after, unit_cost_snapshot, reference_type, reference_id)
    VALUES ('9a1e5000-0000-4000-8000-000000000201', c_flour, 'production_correction', -1, 5.5, 4.5, 40, NULL, NULL);
    ASSERT false, 'correction without a source: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23514' AND v_msg LIKE 'Production correction must match%', 'correction without a source: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.inventory_movements (business_id, product_id, movement_type, quantity_delta, stock_before, stock_after, unit_cost_snapshot, reference_type, reference_id)
    VALUES ('9a1e5000-0000-4000-8000-000000000201', c_flour, 'production_correction', -1, 5.5, 4.5, 40, 'production_run', c_run);
    ASSERT false, 'correction naming the run: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23514' AND v_msg LIKE 'Production correction must match%', 'correction naming the run: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.inventory_movements (business_id, product_id, movement_type, quantity_delta, stock_before, stock_after, unit_cost_snapshot, reference_type, reference_id)
    VALUES ('9a1e5000-0000-4000-8000-000000000201', c_flour, 'shrinkage', -1, 5.5, 4.5, 40, 'production_correction', c_correction);
    ASSERT false, 'shrinkage naming a correction: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23514' AND v_msg LIKE 'Movement source does not match%', 'shrinkage naming a correction: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.production_correction_materials (production_correction_id, production_run_id, business_id, product_id, quantity_before, quantity_after, stock_unit_label, unit_cost, cost_change) VALUES (c_correction, c_run, '9a1e5000-0000-4000-8000-000000000201', c_salt, 1, 2, 'kg', 10, 10);
    ASSERT false, 'line for a product that is not a material of the run: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23503' AND v_msg LIKE '%production_correction_materials_material_fk%', 'line for a product that is not a material of the run: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.production_correction_materials (production_correction_id, production_run_id, business_id, product_id, quantity_before, quantity_after, stock_unit_label, unit_cost, cost_change) VALUES (c_correction, c_run, '9a1e5000-0000-4000-8000-000000000202', c_sugar, 0.5, 1, 'kg', 50, 25);
    ASSERT false, 'line for another shop: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23503' AND v_msg LIKE '%production_correction_materials_correction_fk%', 'line for another shop: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.production_correction_materials (production_correction_id, production_run_id, business_id, product_id, quantity_before, quantity_after, stock_unit_label, unit_cost, cost_change) VALUES (c_correction, c_run, '9a1e5000-0000-4000-8000-000000000201', c_sugar, 0.5, 1, 'kg', 50, 24);
    ASSERT false, 'wrong cost of a line: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23514' AND v_msg LIKE '%production_correction_materials_cost_check%', 'wrong cost of a line: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.production_correction_materials (production_correction_id, production_run_id, business_id, product_id, quantity_before, quantity_after, stock_unit_label, unit_cost, cost_change) VALUES (c_correction, c_run, '9a1e5000-0000-4000-8000-000000000201', c_sugar, 0.5, 0.5, 'kg', 50, 0);
    ASSERT false, 'line without a change: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23514' AND v_msg LIKE '%production_correction_materials_quantity_check%', 'line without a change: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.production_corrections (id, idempotency_key, business_id, production_run_id, correction_number, reason, materials_cost_before, materials_cost_after, unit_cost_before, unit_cost_after, cost_revision_before, cost_revision_after, request_fingerprint)
    SELECT '9a1e5000-0000-4000-8000-000000000c98', '9a1e5000-0000-4000-8000-000000000c98', business_id, production_run_id, correction_number, reason, materials_cost_before, materials_cost_after, unit_cost_before, unit_cost_after, cost_revision_before, cost_revision_after, request_fingerprint FROM public.production_corrections AS x WHERE x.id = c_correction;
    ASSERT false, 'same number twice: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23505' AND v_msg LIKE '%production_corrections_number_unique%', 'same number twice: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.production_corrections (id, idempotency_key, business_id, production_run_id, correction_number, reason, materials_cost_before, materials_cost_after, unit_cost_before, unit_cost_after, cost_revision_before, cost_revision_after, request_fingerprint)
    SELECT '9a1e5000-0000-4000-8000-000000000c98', '9a1e5000-0000-4000-8000-000000000c98', business_id, production_run_id, 2, reason, materials_cost_before, materials_cost_after, unit_cost_before, unit_cost_after, cost_revision_before, cost_revision_after, request_fingerprint FROM public.production_corrections AS x WHERE x.id = c_correction;
    ASSERT false, 'correction without lines: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23514' AND v_msg LIKE 'Production correction has 0 lines%', 'correction without lines: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.production_corrections (id, idempotency_key, business_id, production_run_id, correction_number, reason, materials_cost_before, materials_cost_after, unit_cost_before, unit_cost_after, cost_revision_before, cost_revision_after, request_fingerprint)
    SELECT '9a1e5000-0000-4000-8000-000000000c98', '9a1e5000-0000-4000-8000-000000000c98', business_id, production_run_id, 2, '      ', materials_cost_before, materials_cost_after, unit_cost_before, unit_cost_after, cost_revision_before, cost_revision_after, request_fingerprint FROM public.production_corrections AS x WHERE x.id = c_correction;
    ASSERT false, 'blank reason: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23514' AND v_msg LIKE '%production_corrections_reason_check%', 'blank reason: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.production_corrections (id, idempotency_key, business_id, production_run_id, correction_number, reason, materials_cost_before, materials_cost_after, unit_cost_before, unit_cost_after, cost_revision_before, cost_revision_after, request_fingerprint)
    SELECT '9a1e5000-0000-4000-8000-000000000c98', '9a1e5000-0000-4000-8000-000000000c98', business_id, production_run_id, 2, reason, materials_cost_before, materials_cost_after, unit_cost_before, unit_cost_after, cost_revision_before, cost_revision_before, request_fingerprint FROM public.production_corrections AS x WHERE x.id = c_correction;
    ASSERT false, 'cost change without a new revision: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23514' AND v_msg LIKE '%production_corrections_revision_check%', 'cost change without a new revision: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.production_corrections (id, idempotency_key, business_id, production_run_id, correction_number, reason, materials_cost_before, materials_cost_after, unit_cost_before, unit_cost_after, cost_revision_before, cost_revision_after, request_fingerprint)
    SELECT '9a1e5000-0000-4000-8000-000000000c98', '9a1e5000-0000-4000-8000-000000000c98', '9a1e5000-0000-4000-8000-000000000202', production_run_id, 2, reason, materials_cost_before, materials_cost_after, unit_cost_before, unit_cost_after, cost_revision_before, cost_revision_after, request_fingerprint FROM public.production_corrections AS x WHERE x.id = c_correction;
    ASSERT false, 'correction for another shop: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23503' AND v_msg LIKE '%production_corrections_run_fk%', 'correction for another shop: got ' || v_state || ' ' || v_msg;
  END;
  ASSERT (SELECT count(*) = 1 FROM public.inventory_movements AS m WHERE m.reference_id = c_correction) AND (SELECT count(*) = 1 FROM public.production_correction_materials AS x WHERE x.production_correction_id = c_correction)
    AND (SELECT count(*) = 1 FROM public.production_corrections AS x WHERE x.production_run_id = c_run), 'refused rows add nothing';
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
  RAISE NOTICE 'PASS FILE X05_correction_links';
END
$t$;
