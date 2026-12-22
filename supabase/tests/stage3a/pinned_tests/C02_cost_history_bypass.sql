-- C02_cost_history_bypass | session settings can never hide or relabel a cost change; a failure keeps nothing
DO $t$
BEGIN
  IF current_setting('plpgsql.check_asserts') IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'plpgsql.check_asserts is off, so ASSERT would check nothing' USING ERRCODE = 'P0004';
  END IF;
  ASSERT current_setting('rtest.harness_txid', true) = txid_current()::text
    AND now() < statement_timestamp() AND current_user = 'postgres', 'run this file through run_tests.sh';
END
$t$;

-- Install the fault-injection constraint before cost-history inserts can queue
-- Stage 3B deferred receipt-link trigger events. The later 77.77 checks still
-- fail audit insertion AFTER the product has changed.
ALTER TABLE public.product_cost_changes ADD CONSTRAINT rt_s3a_refuse_cost CHECK (unit_cost_after <> 77.77) NOT VALID;

-- Pinned: deliberately spoof settings and force an audit failure.
RESET ROLE;
SET LOCAL request.jwt.claims = '';
SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;
SET LOCAL ri.cost_change_source = 'inventory_import';
SET LOCAL ri.cost_change_logged_by_caller = 'true';
SET LOCAL ri.cost_change_actor = 'postgres';
DO $t$
BEGIN
  BEGIN
    UPDATE public.products SET unit_cost = 41 WHERE id = '9a1e5000-0000-4000-8000-000000000301';
    ASSERT false, 'direct cost: unexpectedly accepted';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;
  BEGIN
    UPDATE public.products SET cost_revision = 99 WHERE id = '9a1e5000-0000-4000-8000-000000000301';
    ASSERT false, 'direct revision: unexpectedly accepted';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;
  BEGIN
    UPDATE public.products SET cost_updated_at = now() WHERE id = '9a1e5000-0000-4000-8000-000000000301';
    ASSERT false, 'direct timestamp: unexpectedly accepted';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;
  BEGIN
    PERFORM public.import_inventory_batch('9a1e5000-0000-4000-8000-000000000201', '[]'::jsonb, 'overwrite', false);
    ASSERT false, 'private legacy import: unexpectedly accepted';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;
  BEGIN
    PERFORM public.write_product_cost_change('9a1e5000-0000-4000-8000-000000000201','9a1e5000-0000-4000-8000-000000000301',40,41,1,2,'update_product_unit_cost',NULL,'Forged reason','9a1e5000-0000-4000-8000-000000000a09',repeat('a',64),'9a1e5000-0000-4000-8000-000000000101');
    ASSERT false, 'private writer: unexpectedly accepted';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;
  ASSERT (SELECT unit_cost = 40 AND cost_revision = 1 FROM public.products WHERE id = '9a1e5000-0000-4000-8000-000000000301'), 'rejected writes preserve product';
  ASSERT NOT EXISTS (SELECT 1 FROM public.product_cost_changes), 'no rejected write logged';
  PERFORM public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000a01', 44, 'Supplier price correction');
  ASSERT (SELECT change_source = 'update_product_unit_cost' AND cost_revision_after = 2 FROM public.product_cost_changes WHERE product_id = '9a1e5000-0000-4000-8000-000000000301'), 'manual source ignores spoofed settings';
  PERFORM public.import_inventory_batch_v2('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000a02', '[{"sku":"TEST-SOAP","productName":"Test","category":"Test Grocery","unitLabel":"units","unitCost":"19","sellingPrice":"25","currentStock":"5"}]'::jsonb, 'overwrite', false);
  ASSERT (SELECT c.change_source = 'inventory_import' AND EXISTS (SELECT 1 FROM public.inventory_import_batches b WHERE b.id = c.source_reference_id AND b.business_id = c.business_id) FROM public.product_cost_changes c WHERE c.product_id = '9a1e5000-0000-4000-8000-000000000302'), 'import source linked despite spoofing';
END
$t$;
RESET ROLE;
SET LOCAL request.jwt.claims = '';
SET LOCAL ROLE service_role;
SET LOCAL ri.cost_change_source = 'inventory_import';
SET LOCAL ri.cost_change_logged_by_caller = 'true';
SET LOCAL ri.cost_change_actor = 'postgres';
DO $t$
BEGIN
  BEGIN
    UPDATE public.products SET unit_cost = 45 WHERE id = '9a1e5000-0000-4000-8000-000000000301';
    ASSERT false, 'service cost: unexpectedly accepted';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;
  BEGIN
    UPDATE public.products SET cost_revision = 99 WHERE id = '9a1e5000-0000-4000-8000-000000000301';
    ASSERT false, 'service revision: unexpectedly accepted';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;
  BEGIN
    PERFORM public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000a03', 45, 'Supplier price correction');
    ASSERT false, 'service RPC: unexpectedly accepted';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;
  BEGIN
    PERFORM public.import_inventory_batch('9a1e5000-0000-4000-8000-000000000201', '[]'::jsonb, 'overwrite', false);
    ASSERT false, 'service private import: unexpectedly accepted';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;
  ASSERT (SELECT unit_cost = 44 AND cost_revision = 2 FROM public.products WHERE id = '9a1e5000-0000-4000-8000-000000000301'), 'service cannot alter product';
END
$t$;
RESET ROLE;
SET LOCAL request.jwt.claims = '';
RESET ROLE;
SET LOCAL request.jwt.claims = '';
SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $t$
DECLARE
  r jsonb;
BEGIN
  BEGIN
    PERFORM public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000a04', 77.77, 'Supplier price correction');
    ASSERT false, 'forced audit failure: unexpectedly accepted';
  EXCEPTION WHEN SQLSTATE '23514' THEN NULL;
  END;
  ASSERT (SELECT unit_cost = 44 AND cost_revision = 2 FROM public.products WHERE id = '9a1e5000-0000-4000-8000-000000000301'), 'cost rolled back';
  ASSERT (SELECT count(*) = 1 FROM public.product_cost_changes WHERE product_id = '9a1e5000-0000-4000-8000-000000000301'), 'no extra history row';
  BEGIN
    PERFORM public.import_inventory_batch_v2(
      '9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000a05',
      '[{"sku":"TEST-RICE","productName":"Test","category":"Test Grocery","unitLabel":"kg","unitCost":"77.77","sellingPrice":"25","currentStock":"19"}]'::jsonb, 'overwrite', false);
    ASSERT false, 'failed import audit unexpectedly accepted';
  EXCEPTION WHEN SQLSTATE '23514' THEN NULL;
  END;
  ASSERT (SELECT current_stock = 10 AND unit_cost = 44 AND cost_revision = 2 FROM public.products WHERE id = '9a1e5000-0000-4000-8000-000000000301'), 'import stock and cost rolled back';
  ASSERT NOT EXISTS (SELECT 1 FROM public.inventory_import_batches WHERE idempotency_key = '9a1e5000-0000-4000-8000-000000000a05'), 'failed import leaves no batch';
  ASSERT NOT EXISTS (SELECT 1 FROM public.inventory_movements WHERE product_id = '9a1e5000-0000-4000-8000-000000000301' AND movement_type = 'import_overwrite'), 'failed import leaves no movement';
  r := public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000a04', 78, 'Supplier price correction');
  ASSERT r->'replayed' = 'false'::jsonb, 'failed key remains free';
END
$t$;
RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE C02_cost_history_bypass';
END
$t$;
