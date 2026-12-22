-- C04_cost_history_mismatch | a history row that does not match the cost change is never accepted as its record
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
SET LOCAL request.jwt.claims = '';
SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
DO $t$
DECLARE
  c record;
  v_before text;
BEGIN
  v_before := md5(jsonb_build_object(
    'products', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.products p),
    'history', (SELECT jsonb_agg(to_jsonb(h) ORDER BY h.id) FROM public.product_cost_changes h),
    'movements', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.inventory_movements m),
    'batches', (SELECT jsonb_agg(to_jsonb(b) ORDER BY b.id) FROM public.inventory_import_batches b)
  )::text);
  FOR c IN SELECT * FROM (VALUES
    (39::numeric, 41::numeric, 'update_product_unit_cost', false),
    (40::numeric, 42::numeric, 'update_product_unit_cost', false),
    (40::numeric, 41::numeric, 'inventory_import', false),
    (40::numeric, 41::numeric, 'update_product_unit_cost', true)
  ) AS v(before_cost, after_cost, source, use_import)
  LOOP
    BEGIN
      INSERT INTO public.product_cost_changes (
        business_id, product_id, cost_revision_before, cost_revision_after, unit_cost_before, unit_cost_after,
        change_source, source_reference_id, reason, idempotency_key, request_fingerprint
      ) VALUES (
        '9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301',
        1, 2, c.before_cost, c.after_cost, c.source,
        CASE WHEN c.source = 'inventory_import' THEN '9a1e5000-0000-4000-8000-000000000a5b'::uuid END,
        CASE WHEN c.source = 'update_product_unit_cost' THEN 'Administrative test' END,
        CASE WHEN c.source = 'update_product_unit_cost' THEN '9a1e5000-0000-4000-8000-000000000a5a'::uuid END,
        CASE WHEN c.source = 'update_product_unit_cost' THEN repeat('a',64) END
      );
      IF c.use_import THEN
        PERFORM public.import_inventory_batch_v2('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000a03',
          '[{"sku":"TEST-RICE","productName":"Test","category":"Test Grocery","unitLabel":"kg","unitCost":"41","sellingPrice":"25","currentStock":"12"}]'::jsonb, 'overwrite', false);
      ELSE
        PERFORM public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000a01', 41, 'Supplier price correction');
      END IF;
      ASSERT false, 'reserved revision was incorrectly accepted';
    EXCEPTION WHEN SQLSTATE '23505' OR SQLSTATE '23514' THEN NULL;
    END;
    ASSERT v_before = md5(jsonb_build_object(
      'products', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.products p),
      'history', (SELECT jsonb_agg(to_jsonb(h) ORDER BY h.id) FROM public.product_cost_changes h),
      'movements', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.inventory_movements m),
      'batches', (SELECT jsonb_agg(to_jsonb(b) ORDER BY b.id) FROM public.inventory_import_batches b)
    )::text), 'every mismatched reservation and mutation rolls back';
  END LOOP;
END
$t$;
RESET ROLE;
SET LOCAL request.jwt.claims = '';
SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $t$
DECLARE
  r jsonb;
BEGIN
  PERFORM public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000a01', 41, 'Supplier price correction');
  r := public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000a01', 41, 'Supplier price correction');
  ASSERT r->'replayed' = 'true'::jsonb, 'exact retry';
  PERFORM public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000a02', 40, 'Supplier price correction');
  ASSERT (SELECT count(*) = 2 AND min(cost_revision_before) = 1 AND max(cost_revision_after) = 3 FROM public.product_cost_changes WHERE product_id = '9a1e5000-0000-4000-8000-000000000301'), 'exact immutable transitions';
  ASSERT (SELECT unit_cost = 40 AND cost_revision = 3 FROM public.products WHERE id = '9a1e5000-0000-4000-8000-000000000301'), 'return to prior cost advances revision';
END
$t$;
RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE C04_cost_history_mismatch';
END
$t$;
