-- C05_future_revision | a history row cannot be committed without its cost change, or block a later one
DO $t$
BEGIN
  IF current_setting('plpgsql.check_asserts') IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'plpgsql.check_asserts is off, so ASSERT would check nothing' USING ERRCODE = 'P0004';
  END IF;
  ASSERT current_setting('rtest.harness_txid', true) = txid_current()::text
    AND now() < statement_timestamp() AND current_user = 'postgres', 'run this file through run_tests.sh';
END
$t$;

-- Pinned: force named deferred checks inside rollback-only test harness.
RESET ROLE;
SET LOCAL request.jwt.claims = '';
SET LOCAL ROLE authenticated;
DO $t$
BEGIN
  BEGIN
    INSERT INTO public.product_cost_changes (
      business_id, product_id, cost_revision_before, cost_revision_after, unit_cost_before, unit_cost_after,
      change_source, source_reference_id, reason, idempotency_key, request_fingerprint
    ) VALUES ('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', 1, 2, 40, 41, 'update_product_unit_cost', NULL, 'Administrative test', '9a1e5000-0000-4000-8000-000000000a5a', repeat('a',64));
    ASSERT false, 'authenticated history insert: unexpectedly accepted';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;
END
$t$;
RESET ROLE;
SET LOCAL request.jwt.claims = '';
SET LOCAL ROLE service_role;
DO $t$
BEGIN
  BEGIN
    INSERT INTO public.product_cost_changes (
      business_id, product_id, cost_revision_before, cost_revision_after, unit_cost_before, unit_cost_after,
      change_source, source_reference_id, reason, idempotency_key, request_fingerprint
    ) VALUES ('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', 1, 2, 40, 41, 'update_product_unit_cost', NULL, 'Administrative test', '9a1e5000-0000-4000-8000-000000000a5a', repeat('a',64));
    ASSERT false, 'service_role history insert: unexpectedly accepted';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;
END
$t$;
RESET ROLE;
SET LOCAL request.jwt.claims = '';
SET LOCAL ROLE anon;
DO $t$
BEGIN
  BEGIN
    INSERT INTO public.product_cost_changes (
      business_id, product_id, cost_revision_before, cost_revision_after, unit_cost_before, unit_cost_after,
      change_source, source_reference_id, reason, idempotency_key, request_fingerprint
    ) VALUES ('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', 1, 2, 40, 41, 'update_product_unit_cost', NULL, 'Administrative test', '9a1e5000-0000-4000-8000-000000000a5a', repeat('a',64));
    ASSERT false, 'anon history insert: unexpectedly accepted';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;
END
$t$;
RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
DECLARE
  rev integer;
BEGIN
  BEGIN
    INSERT INTO public.product_cost_changes (
      business_id, product_id, cost_revision_before, cost_revision_after, unit_cost_before, unit_cost_after,
      change_source, source_reference_id, reason, idempotency_key, request_fingerprint
    ) VALUES ('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', 0, 1, 39, 40, 'update_product_unit_cost', NULL, 'Administrative test', '9a1e5000-0000-4000-8000-000000000a5a', repeat('a',64));
    ASSERT false, 'baseline history: unexpectedly accepted';
  EXCEPTION WHEN SQLSTATE '23514' THEN NULL;
  END;
  FOR rev IN 2..4 LOOP
    BEGIN
      SET CONSTRAINTS public.product_cost_changes_revision_reached DEFERRED;
      INSERT INTO public.product_cost_changes (
      business_id, product_id, cost_revision_before, cost_revision_after, unit_cost_before, unit_cost_after,
      change_source, source_reference_id, reason, idempotency_key, request_fingerprint
    ) VALUES ('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', rev - 1, rev, 40, 41, 'update_product_unit_cost', NULL, 'Administrative test', '9a1e5000-0000-4000-8000-000000000a5a', repeat('a',64));
      SET CONSTRAINTS public.product_cost_changes_revision_reached IMMEDIATE;
      ASSERT false, 'future audit row accepted';
    EXCEPTION WHEN SQLSTATE '23514' THEN NULL;
    END;
  END LOOP;
  BEGIN
    SET CONSTRAINTS public.products_cost_transition_logged DEFERRED;
    UPDATE public.products SET unit_cost = 41 WHERE id = '9a1e5000-0000-4000-8000-000000000301';
    SET CONSTRAINTS public.products_cost_transition_logged IMMEDIATE;
    ASSERT false, 'unlogged cost transition accepted';
  EXCEPTION WHEN SQLSTATE '23514' THEN NULL;
  END;
  BEGIN
    SET CONSTRAINTS public.products_cost_transition_logged, public.product_cost_changes_revision_reached DEFERRED;
    UPDATE public.products SET unit_cost = 41 WHERE id = '9a1e5000-0000-4000-8000-000000000301';
    INSERT INTO public.product_cost_changes (
      business_id, product_id, cost_revision_before, cost_revision_after, unit_cost_before, unit_cost_after,
      change_source, source_reference_id, reason, idempotency_key, request_fingerprint
    ) VALUES ('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', 1, 2, 39, 41, 'update_product_unit_cost', NULL, 'Administrative test', '9a1e5000-0000-4000-8000-000000000a5a', repeat('a',64));
    SET CONSTRAINTS public.products_cost_transition_logged, public.product_cost_changes_revision_reached IMMEDIATE;
    ASSERT false, 'incorrect before cost accepted';
  EXCEPTION WHEN SQLSTATE '23514' THEN NULL;
  END;
  BEGIN
    SET CONSTRAINTS public.products_cost_transition_logged, public.product_cost_changes_revision_reached DEFERRED;
    UPDATE public.products SET unit_cost = 41 WHERE id = '9a1e5000-0000-4000-8000-000000000301';
    INSERT INTO public.product_cost_changes (
      business_id, product_id, cost_revision_before, cost_revision_after, unit_cost_before, unit_cost_after,
      change_source, source_reference_id, reason, idempotency_key, request_fingerprint
    ) VALUES ('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', 1, 2, 40, 41, 'inventory_import', '9a1e5000-0000-4000-8000-000000000a63', NULL, NULL, NULL);
    SET CONSTRAINTS public.products_cost_transition_logged, public.product_cost_changes_revision_reached IMMEDIATE;
    ASSERT false, 'nonexistent source import accepted';
  EXCEPTION WHEN SQLSTATE '23514' THEN NULL;
  END;
  BEGIN
    SET CONSTRAINTS public.products_cost_transition_logged, public.product_cost_changes_revision_reached DEFERRED;
    UPDATE public.products SET unit_cost = 41 WHERE id = '9a1e5000-0000-4000-8000-000000000301';
    INSERT INTO public.product_cost_changes (
      business_id, product_id, cost_revision_before, cost_revision_after, unit_cost_before, unit_cost_after,
      change_source, reason, idempotency_key, request_fingerprint
    ) VALUES ('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301',
      1, 2, 40, 42, 'update_product_unit_cost', 'Wrong after cost', '9a1e5000-0000-4000-8000-000000000a5d', repeat('a',64));
    SET CONSTRAINTS public.products_cost_transition_logged, public.product_cost_changes_revision_reached IMMEDIATE;
    ASSERT false, 'incorrect after cost accepted';
  EXCEPTION WHEN SQLSTATE '23514' THEN NULL;
  END;
  BEGIN
    INSERT INTO public.inventory_movements (
      business_id, product_id, movement_type, quantity_delta, stock_before, stock_after, unit_cost_snapshot, reference_id
    ) VALUES ('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301',
      'import_overwrite', 1, 10, 11, 40, '9a1e5000-0000-4000-8000-000000000a5e');
    ASSERT false, 'import movement without batch accepted';
  EXCEPTION WHEN SQLSTATE '23514' THEN NULL;
  END;
  ASSERT (SELECT unit_cost = 40 AND cost_revision = 1 FROM public.products WHERE id = '9a1e5000-0000-4000-8000-000000000301'), 'all invalid changes rolled back';
  -- Only this test's product: other shops or retained concurrency data are not
  -- evidence that one of these rejected changes created history.
  ASSERT NOT EXISTS (SELECT 1 FROM public.product_cost_changes AS c
    WHERE c.product_id = '9a1e5000-0000-4000-8000-000000000301'), 'no phantom row retained for C05 product';
END
$t$;
RESET ROLE;
SET LOCAL request.jwt.claims = '';
SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $t$
BEGIN
  PERFORM public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000a01', 41, 'Supplier price correction');
  PERFORM public.import_inventory_batch_v2('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000a02', '[{"sku":"TEST-RICE","productName":"Test","category":"Test Grocery","unitLabel":"kg","unitCost":"43","sellingPrice":"25","currentStock":"10"}]'::jsonb, 'overwrite', false);
  PERFORM public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000a03', 40, 'Supplier price correction');
  ASSERT (SELECT count(*) = 3 AND min(cost_revision_before) = 1 AND max(cost_revision_after) = 4 FROM public.product_cost_changes WHERE product_id = '9a1e5000-0000-4000-8000-000000000301'), 'valid chain after failures';
  ASSERT (SELECT unit_cost = 40 AND cost_revision = 4 FROM public.products WHERE id = '9a1e5000-0000-4000-8000-000000000301'), 'cost and revisions agree';
END
$t$;
RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE C05_future_revision';
END
$t$;
