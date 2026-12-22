-- S03_import_v2 | V2 preserves skip/overwrite semantics and links every change to one batch
DO $t$
BEGIN
  IF current_setting('plpgsql.check_asserts') IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'plpgsql.check_asserts is off, so ASSERT would check nothing' USING ERRCODE = 'P0004';
  END IF;
  ASSERT current_setting('rtest.harness_txid', true) = txid_current()::text
    AND now() < statement_timestamp() AND current_user = 'postgres', 'run this file through run_tests.sh';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $t$
DECLARE
  c_items constant jsonb := '[{"sku":"TEST-SOAP","productName":"Test","category":"Test Grocery","unitLabel":"units","unitCost":"19","sellingPrice":"25","currentStock":"8","unsoldDays":12},{"sku":"TEST-RICE","productName":"Test","category":"Test Grocery","unitLabel":"kg","unitCost":"40","sellingPrice":"25","currentStock":"10"},{"sku":"test-new","productName":"Test","category":"Test Grocery","unitLabel":"units","unitCost":"7","sellingPrice":"25","currentStock":"3","reorderThreshold":4},{"sku":"TEST-ZERO","productName":"Test","category":"Test Grocery","unitLabel":"units","unitCost":"2","sellingPrice":"25","currentStock":"0"}]'::jsonb;
  c record;
  r jsonb;
  r2 jsonb;
  v_state text;
  v_msg text;
  v_hint text;
BEGIN
  FOR c IN SELECT * FROM (VALUES ('skip', false), ('overwrite', false), ('overwrite', true)) AS v(policy, sample) LOOP
    BEGIN
      r := public.import_inventory_batch_v2('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000a01', c_items, c.policy, c.sample);
      ASSERT r->'replayed' = 'false'::jsonb AND r->>'added_count' = '2', 'new SKUs';
      ASSERT (SELECT cost_revision = 1 AND current_stock = 3 AND unit_cost = 7 FROM public.products WHERE business_id = '9a1e5000-0000-4000-8000-000000000201' AND sku = 'TEST-NEW'), 'new product baseline';
      IF c.policy = 'skip' THEN
        ASSERT r->>'updated_count' = '0' AND r->>'skipped_count' = '2', 'skip counts';
        ASSERT (SELECT unit_cost = 18.50 AND current_stock = 5 AND cost_revision = 1 FROM public.products WHERE id = '9a1e5000-0000-4000-8000-000000000302'), 'skip preserves stock/cost';
        ASSERT NOT EXISTS (SELECT 1 FROM public.product_cost_changes), 'skip no cost history';
      ELSE
        ASSERT r->>'updated_count' = '2' AND r->>'skipped_count' = '0', 'overwrite counts';
        ASSERT (SELECT unit_cost = 19 AND current_stock = 8 AND cost_revision = 2 FROM public.products WHERE id = '9a1e5000-0000-4000-8000-000000000302'), 'overwrite stock/cost';
        ASSERT (SELECT unit_cost_before = 18.50 AND unit_cost_after = 19 AND cost_revision_before = 1 AND cost_revision_after = 2
          AND source_reference_id = (r->>'batch_id')::uuid FROM public.product_cost_changes WHERE product_id = '9a1e5000-0000-4000-8000-000000000302'), 'overwrite cost linked to batch';
      END IF;
      ASSERT (SELECT is_sample_data = c.sample FROM public.inventory_import_batches WHERE id = (r->>'batch_id')::uuid), 'sample flag';
      RAISE EXCEPTION 'undo' USING ERRCODE = 'RTUND';
    EXCEPTION WHEN SQLSTATE 'RTUND' THEN NULL;
    END;
  END LOOP;

  r := public.import_inventory_batch_v2('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000a01', c_items, 'overwrite', false);
  ASSERT (SELECT b.item_count = 4 AND b.added_count = 2 AND b.updated_count = 2 AND b.skipped_count = 0
            AND b.existing_policy = 'overwrite' AND NOT b.is_sample_data AND b.created_by = '9a1e5000-0000-4000-8000-000000000101'
          FROM public.inventory_import_batches AS b WHERE b.id = (r->>'batch_id')::uuid AND b.idempotency_key = '9a1e5000-0000-4000-8000-000000000a01'), 'batch row';
  ASSERT (SELECT count(*) = 1 AND bool_and(pcc.source_reference_id = (r->>'batch_id')::uuid) FROM public.product_cost_changes pcc), 'exactly one linked cost change';
  ASSERT (SELECT count(*) = 2 AND bool_and(m.reference_type = 'inventory_import_batch') FROM public.inventory_movements AS m
          WHERE m.reference_id = (r->>'batch_id')::uuid), 'movements refer to the batch';

  UPDATE public.products SET product_name = 'Edited after import' WHERE id = '9a1e5000-0000-4000-8000-000000000302';
  r2 := public.import_inventory_batch_v2('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000a01', c_items, 'overwrite', false);
  ASSERT (SELECT count(*) = 1 FROM public.product_cost_changes), 'retry does not append cost history';
  ASSERT r2 = r || '{"replayed":true}'::jsonb, 'a retry returns the first result: ' || r2::text;
  ASSERT (SELECT p.product_name = 'Edited after import' FROM public.products AS p WHERE p.id = '9a1e5000-0000-4000-8000-000000000302'), 'a retry imports nothing';
  BEGIN
    PERFORM public.import_inventory_batch_v2('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000a01', c_items, 'skip', false);
    ASSERT false, 'other policy: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'This idempotency key%' AND v_hint = 'idempotency_key_conflict', 'other policy: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.import_inventory_batch_v2('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000a01', c_items, 'overwrite', true);
    ASSERT false, 'other sample flag: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'This idempotency key%' AND v_hint = 'idempotency_key_conflict', 'other sample flag: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.import_inventory_batch_v2('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000a01', '[{"sku":"TEST-ONE","productName":"Test","category":"Test Grocery","unitLabel":"units","unitCost":"1","sellingPrice":"25","currentStock":"1"}]'::jsonb, 'overwrite', false);
    ASSERT false, 'other items: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'This idempotency key%' AND v_hint = 'idempotency_key_conflict', 'other items: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.import_inventory_batch_v2('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000a02', '[{"sku":"TEST-A","productName":"Test","category":"Test Grocery","unitLabel":"units","unitCost":"1","sellingPrice":"25","currentStock":"1"},{"sku":"test-a","productName":"Test","category":"Test Grocery","unitLabel":"units","unitCost":"1","sellingPrice":"25","currentStock":"1"}]'::jsonb);
    ASSERT false, 'duplicate SKUs: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '23505' AND v_msg LIKE 'Import batch contains duplicate SKUs.', 'duplicate SKUs: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.import_inventory_batch_v2('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000a02', '[{"sku":"TEST-A","productName":"Test","category":"Test Grocery","unitLabel":"units","unitCost":"1","sellingPrice":"25","currentStock":"1"},{"sku":"TEST-B","productName":"Test","category":"Test Grocery","unitLabel":"units","unitCost":"1.234","sellingPrice":"25","currentStock":"1"}]'::jsonb);
    ASSERT false, 'bad second row: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Row 2:%', 'bad second row: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.import_inventory_batch_v2('9a1e5000-0000-4000-8000-000000000201', NULL, c_items);
    ASSERT false, 'no key: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_idempotency_key is required.', 'no key: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.import_inventory_batch_v2('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000a02', '{}'::jsonb);
    ASSERT false, 'not a list: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_items must be a JSON array.', 'not a list: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.import_inventory_batch_v2('9a1e5000-0000-4000-8000-000000000202', '9a1e5000-0000-4000-8000-000000000a02', c_items);
    ASSERT false, 'shop of another owner: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Business not found or access denied.', 'shop of another owner: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.import_inventory_batch_v2('9a1e5000-0000-4000-8000-000000000203', '9a1e5000-0000-4000-8000-000000000a02', c_items);
    ASSERT false, 'archived shop: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Business not found or access denied.', 'archived shop: got ' || v_state || ' ' || v_msg;
  END;
  ASSERT NOT EXISTS (SELECT 1 FROM public.products AS p WHERE p.business_id = '9a1e5000-0000-4000-8000-000000000201' AND p.sku IN ('TEST-A', 'TEST-B')), 'a refused import adds nothing';
  r := public.import_inventory_batch_v2('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000a02', '[{"sku":"TEST-A","productName":"Test","category":"Test Grocery","unitLabel":"units","unitCost":"1","sellingPrice":"25","currentStock":"1"}]'::jsonb);
  ASSERT r->'replayed' = 'false'::jsonb AND r->>'added_count' = '1', 'the key of a refused import must still be free';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000102","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $t$
DECLARE
  r jsonb;
BEGIN
  r := public.import_inventory_batch_v2('9a1e5000-0000-4000-8000-000000000202', '9a1e5000-0000-4000-8000-000000000a01', '[{"sku":"TEST-B2","productName":"Test","category":"Test Grocery","unitLabel":"units","unitCost":"1","sellingPrice":"25","currentStock":"1"}]'::jsonb);
  ASSERT r->'replayed' = 'false'::jsonb, 'keys belong to one business';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE S03_import_v2';
END
$t$;
