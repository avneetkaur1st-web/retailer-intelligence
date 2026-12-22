-- P01_import_provenance | cost history is one chain, and imported stock and costs name their import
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
  v_first uuid;
  v_same uuid;
  v_last uuid;
  v_state text;
  v_msg text;
BEGIN
  -- Four cost changes from two sources, plus one import and one sale without any.
  PERFORM public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000a01', 42, 'Supplier raised price');
  v_first := (public.import_inventory_batch_v2('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000a02', '[{"sku":"TEST-RICE","productName":"Test","category":"Test Grocery","unitLabel":"kg","unitCost":"45","sellingPrice":"55","currentStock":"12"},{"sku":"TEST-SOAP","productName":"Test","category":"Test Grocery","unitLabel":"units","unitCost":"18.50","sellingPrice":"55","currentStock":"9"}]'::jsonb, 'overwrite', false)->>'batch_id')::uuid;
  v_same := (public.import_inventory_batch_v2('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000a03', '[{"sku":"TEST-RICE","productName":"Test","category":"Test Grocery","unitLabel":"kg","unitCost":"45","sellingPrice":"55","currentStock":"14"}]'::jsonb, 'overwrite', false)->>'batch_id')::uuid;
  PERFORM public.record_sale('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000a04', 'cash', '[{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"2"}]'::jsonb);
  v_last := (public.import_inventory_batch_v2('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000a05', '[{"sku":"TEST-RICE","productName":"Test","category":"Test Grocery","unitLabel":"kg","unitCost":"47","sellingPrice":"55","currentStock":"12"}]'::jsonb, 'overwrite', false)->>'batch_id')::uuid;
  PERFORM public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000a06', 40, 'Back to old price');

  ASSERT (SELECT string_agg(c.cost_revision_before || '-' || c.cost_revision_after || ' ' || c.unit_cost_before || '-' || c.unit_cost_after
              || ' ' || c.change_source, ', ' ORDER BY c.cost_revision_after)
          FROM public.product_cost_changes AS c WHERE c.product_id = '9a1e5000-0000-4000-8000-000000000301')
    = '1-2 40.00-42.00 update_product_unit_cost, 2-3 42.00-45.00 inventory_import, 3-4 45.00-47.00 inventory_import, 4-5 47.00-40.00 update_product_unit_cost',
    'the cost history must be one unbroken chain';
  ASSERT (SELECT p.unit_cost = 40 AND p.cost_revision = 5 FROM public.products AS p WHERE p.id = '9a1e5000-0000-4000-8000-000000000301'), 'the product shows the end of the chain';
  ASSERT (SELECT count(*) = 4 FROM public.product_cost_changes), 'an unchanged cost adds no history';

  -- Imported costs name their import; typed costs name their reason instead.
  ASSERT (SELECT array_agg(c.source_reference_id ORDER BY c.cost_revision_after) = ARRAY[v_first, v_last]
            AND bool_and(c.reason IS NULL AND c.idempotency_key IS NULL AND c.created_by = '9a1e5000-0000-4000-8000-000000000101')
          FROM public.product_cost_changes AS c WHERE c.change_source = 'inventory_import'), 'imported cost changes';
  ASSERT (SELECT string_agg(c.reason, ', ' ORDER BY c.cost_revision_after) = 'Supplier raised price, Back to old price' AND bool_and(c.source_reference_id IS NULL)
          FROM public.product_cost_changes AS c WHERE c.change_source = 'update_product_unit_cost'), 'typed cost changes';

  -- Every import movement names its own import and carries the imported cost.
  ASSERT (SELECT string_agg(m.quantity_delta || ' at ' || m.unit_cost_snapshot, ', ' ORDER BY m.movement_seq)
            = '2.000 at 45.00, 2.000 at 45.00'
            AND array_agg(m.reference_id ORDER BY m.movement_seq) = ARRAY[v_first, v_same] AND bool_and(m.reference_type = 'inventory_import_batch')
          FROM public.inventory_movements AS m WHERE m.product_id = '9a1e5000-0000-4000-8000-000000000301' AND m.movement_type = 'import_overwrite'), 'import movements of rice';
  ASSERT (SELECT m.reference_id = v_first AND m.quantity_delta = 4 AND m.unit_cost_snapshot = 18.50
          FROM public.inventory_movements AS m WHERE m.product_id = '9a1e5000-0000-4000-8000-000000000302' AND m.movement_type = 'import_overwrite'), 'import movement of soap';
  ASSERT NOT EXISTS (
    SELECT 1 FROM public.inventory_movements AS m
    LEFT JOIN public.inventory_import_batches AS b ON b.id = m.reference_id AND b.business_id = m.business_id
    WHERE m.reference_type = 'inventory_import_batch' AND m.reference_id IN (v_first, v_same, v_last) AND b.id IS NULL
  ), 'an import movement without its import';

  -- The sale keeps the cost of its own moment, in the line and in the movement.
  ASSERT (SELECT si.unit_cost = 45 AND m.unit_cost_snapshot = 45 AND m.reference_type = 'sale' AND m.quantity_delta = -2
          FROM public.sale_items AS si JOIN public.inventory_movements AS m ON m.reference_id = si.sale_id AND m.product_id = si.product_id
          WHERE si.product_id = '9a1e5000-0000-4000-8000-000000000301'), 'the sale keeps its cost';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000102","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $t$
BEGIN
  PERFORM set_config('rtest.batch', public.import_inventory_batch_v2('9a1e5000-0000-4000-8000-000000000202', '9a1e5000-0000-4000-8000-000000000a07', '[{"sku":"TEST-B-ITEM","productName":"Test","category":"Test Grocery","unitLabel":"units","unitCost":"6","sellingPrice":"55","currentStock":"10"}]'::jsonb, 'overwrite', false)->>'batch_id', true);
  ASSERT (SELECT count(*) = 1 AND bool_and(c.source_reference_id = current_setting('rtest.batch')::uuid) FROM public.product_cost_changes AS c), 'another owner reads only their own cost history';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
DECLARE
  v_state text;
  v_msg text;
BEGIN
  -- Even postgres cannot attach stock to an import that did not cause it.
  BEGIN
    INSERT INTO public.inventory_movements (business_id, product_id, movement_type, quantity_delta, stock_before, stock_after, unit_cost_snapshot, reference_type, reference_id) VALUES ('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', 'import_overwrite', 1, 12, 13, 40, 'inventory_import_batch', current_setting('rtest.batch')::uuid);
    ASSERT false, 'import of another shop: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '23514' AND v_msg LIKE 'Import movement requires a matching persisted batch.', 'import of another shop: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.inventory_movements (business_id, product_id, movement_type, quantity_delta, stock_before, stock_after, unit_cost_snapshot, reference_type, reference_id) VALUES ('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', 'import_overwrite', 1, 12, 13, 40, 'inventory_import_batch', '9a1e5000-0000-4000-8000-000000000b01');
    ASSERT false, 'unknown import: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '23514' AND v_msg LIKE 'Import movement requires a matching persisted batch.', 'unknown import: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.inventory_movements (business_id, product_id, movement_type, quantity_delta, stock_before, stock_after, unit_cost_snapshot, reference_type, reference_id) VALUES ('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', 'import_overwrite', 1, 12, 13, 40, NULL, NULL);
    ASSERT false, 'import without reference: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '23514' AND v_msg LIKE 'Import movement requires its batch reference.', 'import without reference: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.inventory_movements (business_id, product_id, movement_type, quantity_delta, stock_before, stock_after, unit_cost_snapshot, reference_type, reference_id) VALUES ('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', 'restock', 1, 12, 13, 40, 'inventory_import_batch', current_setting('rtest.batch')::uuid);
    ASSERT false, 'restock that names an import: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '23514' AND v_msg LIKE 'Movement source does not match the movement type.', 'restock that names an import: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.inventory_movements (business_id, product_id, movement_type, quantity_delta, stock_before, stock_after, unit_cost_snapshot, reference_type, reference_id) VALUES ('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', 'restock', 1, 12, 13, 40, NULL, current_setting('rtest.batch')::uuid);
    ASSERT false, 'reference without a type: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '23514' AND v_msg LIKE 'New movement reference must identify its source type.', 'reference without a type: got ' || v_state || ' ' || v_msg;
  END;
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE P01_import_provenance';
END
$t$;
