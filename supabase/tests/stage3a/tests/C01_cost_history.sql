-- C01_cost_history | one correctly labelled history row for every cost change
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
  r jsonb;
  v_state text;
  v_msg text;
  v_hint text;
  v_timestamp timestamptz;
BEGIN
  PERFORM public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000a0a', 45, 'Supplier price correction');
  ASSERT (SELECT c.unit_cost_before = 40 AND c.unit_cost_after = 45 AND c.change_source = 'update_product_unit_cost' AND c.created_by IS NOT DISTINCT FROM '9a1e5000-0000-4000-8000-000000000101'::uuid
          FROM public.product_cost_changes AS c WHERE c.product_id = '9a1e5000-0000-4000-8000-000000000301' AND c.cost_revision_before = 1 AND c.cost_revision_after = 2), 'manual history row for revision 2';
  ASSERT (SELECT p.cost_revision = 2 AND p.cost_updated_at IS NOT NULL FROM public.products AS p WHERE p.id = '9a1e5000-0000-4000-8000-000000000301'), 'revision 2';

  SELECT cost_updated_at INTO v_timestamp FROM public.products WHERE id = '9a1e5000-0000-4000-8000-000000000301';
  UPDATE public.products SET product_name = 'Renamed' WHERE id = '9a1e5000-0000-4000-8000-000000000301';
  ASSERT (SELECT p.cost_revision = 2 AND p.cost_updated_at = v_timestamp FROM public.products AS p WHERE p.id = '9a1e5000-0000-4000-8000-000000000301'), 'the same cost is not a change';

  PERFORM public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000a0b', 40, 'Supplier price correction');
  ASSERT (SELECT c.unit_cost_before = 45 AND c.unit_cost_after = 40 AND c.change_source = 'update_product_unit_cost' AND c.created_by IS NOT DISTINCT FROM '9a1e5000-0000-4000-8000-000000000101'::uuid
          FROM public.product_cost_changes AS c WHERE c.product_id = '9a1e5000-0000-4000-8000-000000000301' AND c.cost_revision_before = 2 AND c.cost_revision_after = 3), 'manual history row for revision 3';
  BEGIN
    UPDATE public.products SET cost_revision = 0 WHERE id = '9a1e5000-0000-4000-8000-000000000301';
    ASSERT false, 'authenticated sets cost_revision: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'authenticated sets cost_revision: got ' || v_state || ' ' || v_msg;
  END;

  r := public.import_inventory_batch_v2('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000a0c', '[{"sku":"TEST-SOAP","productName":"Test","category":"Test Grocery","unitLabel":"units","unitCost":"19","sellingPrice":"25","currentStock":"5"},{"sku":"TEST-NEW","productName":"Test","category":"Test Grocery","unitLabel":"units","unitCost":"7","sellingPrice":"25","currentStock":"3"}]'::jsonb, 'overwrite', false);
  ASSERT (SELECT c.source_reference_id = (r->>'batch_id')::uuid FROM public.product_cost_changes c WHERE c.product_id = '9a1e5000-0000-4000-8000-000000000302'), 'cost history links to batch';
  ASSERT r->>'updated_count' = '1' AND r->>'added_count' = '1', 'import counts';
  ASSERT (SELECT c.unit_cost_before = 18.50 AND c.unit_cost_after = 19 AND c.change_source = 'inventory_import' AND c.created_by IS NOT DISTINCT FROM '9a1e5000-0000-4000-8000-000000000101'::uuid
          FROM public.product_cost_changes AS c WHERE c.product_id = '9a1e5000-0000-4000-8000-000000000302' AND c.cost_revision_before = 1 AND c.cost_revision_after = 2), 'inventory_import history row for revision 2';
  ASSERT (SELECT p.cost_revision = 1 AND p.cost_updated_at IS NULL FROM public.products AS p
          WHERE p.business_id = '9a1e5000-0000-4000-8000-000000000201' AND p.sku = 'TEST-NEW'), 'a new product starts at revision 1';
  PERFORM public.import_inventory_batch_v2('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000a0d', '[{"sku":"TEST-SOAP","productName":"Test","category":"Test Grocery","unitLabel":"units","unitCost":"20","sellingPrice":"25","currentStock":"5"}]'::jsonb, 'skip', false);
  PERFORM public.import_inventory_batch_v2('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000a0e', '[{"sku":"TEST-SOAP","productName":"Test","category":"Test Grocery","unitLabel":"units","unitCost":"19","sellingPrice":"25","currentStock":"6"}]'::jsonb, 'overwrite', false);
  ASSERT (SELECT p.cost_revision = 2 FROM public.products AS p WHERE p.id = '9a1e5000-0000-4000-8000-000000000302'), 'skip or equal cost is not a change';

  PERFORM public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000303', '9a1e5000-0000-4000-8000-000000000a01', 121, 'Supplier raised price');
  ASSERT (SELECT c.unit_cost_before = 120 AND c.unit_cost_after = 121 AND c.change_source = 'update_product_unit_cost' AND c.created_by IS NOT DISTINCT FROM '9a1e5000-0000-4000-8000-000000000101'::uuid
          FROM public.product_cost_changes AS c WHERE c.product_id = '9a1e5000-0000-4000-8000-000000000303' AND c.cost_revision_before = 1 AND c.cost_revision_after = 2), 'update_product_unit_cost history row for revision 2';

  -- Every cost change has exactly one row, numbered 2, 3, 4 ... without gaps.
  ASSERT NOT EXISTS (
    SELECT 1 FROM public.products AS p
    LEFT JOIN public.product_cost_changes AS c ON c.product_id = p.id
    WHERE p.business_id = '9a1e5000-0000-4000-8000-000000000201'
    GROUP BY p.id, p.cost_revision
    HAVING count(c.id) <> p.cost_revision - 1 OR COALESCE(max(c.cost_revision_after), 1) <> p.cost_revision
  ), 'history rows and cost_revision do not match';
  ASSERT NOT EXISTS (
    SELECT 1
    FROM (SELECT c.unit_cost_before, lag(c.unit_cost_after) OVER (PARTITION BY c.product_id ORDER BY c.cost_revision_after) AS previous
          FROM public.product_cost_changes AS c WHERE c.business_id = '9a1e5000-0000-4000-8000-000000000201') AS h
    WHERE h.previous IS NOT NULL AND h.previous <> h.unit_cost_before
  ), 'each old cost must equal the previous new cost';

  ASSERT (SELECT m.unit_cost_snapshot = 40 FROM public.inventory_movements AS m
          WHERE m.product_id = '9a1e5000-0000-4000-8000-000000000301' AND m.movement_type = 'initial_import'), 'old movements keep their cost';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE C01_cost_history';
END
$t$;
