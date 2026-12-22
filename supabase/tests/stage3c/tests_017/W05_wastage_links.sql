-- W05_wastage_links | a run, its wastage lines and its movements always match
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
  v_state text;
  v_msg text;
  v_hint text;
BEGIN
  BEGIN
    INSERT INTO public.inventory_movements (business_id, product_id, movement_type, quantity_delta, stock_before, stock_after, unit_cost_snapshot, reference_type, reference_id)
    VALUES ('9a1e5000-0000-4000-8000-000000000201', c_flour, 'production_wastage', -1, 6.5, 5.5, 40, 'production_run', c_run);
    ASSERT false, 'second wastage: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23505' AND v_msg LIKE '%idx_inventory_movements_production_unique%', 'second wastage: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.inventory_movements (business_id, product_id, movement_type, quantity_delta, stock_before, stock_after, unit_cost_snapshot, reference_type, reference_id)
    VALUES ('9a1e5000-0000-4000-8000-000000000201', c_flour, 'production_consumption', -2.5, 6.5, 4, 40, 'production_run', c_run);
    ASSERT false, 'second consumption: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23505' AND v_msg LIKE '%idx_inventory_movements_production_unique%', 'second consumption: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.inventory_movements (business_id, product_id, movement_type, quantity_delta, stock_before, stock_after, unit_cost_snapshot, reference_type, reference_id)
    VALUES ('9a1e5000-0000-4000-8000-000000000201', c_flour, 'production_wastage', -2, 6.5, 4.5, 40, 'production_run', c_run);
    ASSERT false, 'wrong quantity: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23514' AND v_msg LIKE 'Production wastage must match%', 'wrong quantity: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.inventory_movements (business_id, product_id, movement_type, quantity_delta, stock_before, stock_after, unit_cost_snapshot, reference_type, reference_id)
    VALUES ('9a1e5000-0000-4000-8000-000000000201', c_flour, 'production_wastage', -1, 6.5, 5.5, 41, 'production_run', c_run);
    ASSERT false, 'wrong cost: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23514' AND v_msg LIKE 'Production wastage must match%', 'wrong cost: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.inventory_movements (business_id, product_id, movement_type, quantity_delta, stock_before, stock_after, unit_cost_snapshot, reference_type, reference_id)
    VALUES ('9a1e5000-0000-4000-8000-000000000201', c_sugar, 'production_wastage', -0.5, 4.5, 4, 50, 'production_run', c_run);
    ASSERT false, 'material without wastage: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23514' AND v_msg LIKE 'Production wastage must match%', 'material without wastage: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.inventory_movements (business_id, product_id, movement_type, quantity_delta, stock_before, stock_after, unit_cost_snapshot, reference_type, reference_id)
    VALUES ('9a1e5000-0000-4000-8000-000000000201', c_flour, 'production_wastage', -1, 6.5, 5.5, 40, NULL, NULL);
    ASSERT false, 'wastage without a run: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23514' AND v_msg LIKE 'Production wastage must match%', 'wastage without a run: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.inventory_movements (business_id, product_id, movement_type, quantity_delta, stock_before, stock_after, unit_cost_snapshot, reference_type, reference_id)
    VALUES ('9a1e5000-0000-4000-8000-000000000201', c_flour, 'shrinkage', -1, 6.5, 5.5, 40, 'production_run', c_run);
    ASSERT false, 'shrinkage naming a run: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23514' AND v_msg LIKE 'Movement source does not match%', 'shrinkage naming a run: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.production_run_wastage (production_run_id, business_id, product_id, quantity, stock_unit_label, unit_cost, line_cost, reason) VALUES (c_run, '9a1e5000-0000-4000-8000-000000000201', c_salt, 1, 'kg', 10, 10, 'Bag torn open');
    ASSERT false, 'wastage of a product that is not a material of the run: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23503' AND v_msg LIKE '%production_run_wastage_material_fk%', 'wastage of a product that is not a material of the run: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.production_run_wastage (production_run_id, business_id, product_id, quantity, stock_unit_label, unit_cost, line_cost, reason) VALUES (c_run, '9a1e5000-0000-4000-8000-000000000202', c_sugar, 1, 'kg', 50, 50, 'Bag torn open');
    ASSERT false, 'wastage for another shop: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23503' AND v_msg LIKE '%production_run_wastage_run_fk%', 'wastage for another shop: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.production_run_wastage (production_run_id, business_id, product_id, quantity, stock_unit_label, unit_cost, line_cost, reason) VALUES (c_run, '9a1e5000-0000-4000-8000-000000000201', c_sugar, 1, 'kg', 50, 49, 'Bag torn open');
    ASSERT false, 'wrong line cost: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23514' AND v_msg LIKE '%production_run_wastage_cost_check%', 'wrong line cost: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.production_run_wastage (production_run_id, business_id, product_id, quantity, stock_unit_label, unit_cost, line_cost, reason) VALUES (c_run, '9a1e5000-0000-4000-8000-000000000201', c_sugar, 1, 'kg', 50, 50, '      ');
    ASSERT false, 'blank reason: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23514' AND v_msg LIKE '%production_run_wastage_reason_check%', 'blank reason: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.production_runs (id, idempotency_key, business_id, product_id, recipe_id, recipe_version, recipe_output_quantity, quantity, stock_unit_label, materials_cost, wastage_cost, extra_cost, total_cost, output_unit_cost, unit_cost_before, unit_cost_after, cost_revision_before, cost_revision_after, request_fingerprint)
    SELECT '9a1e5000-0000-4000-8000-000000000b98', '9a1e5000-0000-4000-8000-000000000b98', business_id, product_id, recipe_id, recipe_version, recipe_output_quantity, quantity, stock_unit_label, materials_cost, wastage_cost, extra_cost, total_cost, output_unit_cost, unit_cost_before, unit_cost_after, cost_revision_before, cost_revision_after, request_fingerprint FROM public.production_runs AS x WHERE x.id = c_run;
    ASSERT false, 'wastage cost without wastage lines: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23514' AND v_msg LIKE 'Production wastage cost does not match%', 'wastage cost without wastage lines: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.production_runs (id, idempotency_key, business_id, product_id, recipe_id, recipe_version, recipe_output_quantity, quantity, stock_unit_label, materials_cost, wastage_cost, extra_cost, total_cost, output_unit_cost, unit_cost_before, unit_cost_after, cost_revision_before, cost_revision_after, request_fingerprint)
    SELECT '9a1e5000-0000-4000-8000-000000000b98', '9a1e5000-0000-4000-8000-000000000b98', business_id, product_id, recipe_id, recipe_version, recipe_output_quantity, quantity, stock_unit_label, materials_cost, wastage_cost, extra_cost, total_cost - wastage_cost, 13, unit_cost_before, unit_cost_after, cost_revision_before, cost_revision_after, request_fingerprint FROM public.production_runs AS x WHERE x.id = c_run;
    ASSERT false, 'wastage left out of the total: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23514' AND v_msg LIKE '%production_runs_cost_check%', 'wastage left out of the total: got ' || v_state || ' ' || v_msg;
  END;
  ASSERT (SELECT count(*) = 4 FROM public.inventory_movements AS m WHERE m.reference_id = c_run) AND (SELECT count(*) = 1 FROM public.production_run_wastage AS x WHERE x.production_run_id = c_run), 'refused rows add nothing';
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
  RAISE NOTICE 'PASS FILE W05_wastage_links';
END
$t$;
