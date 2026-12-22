-- =============================================================================
-- A08  Maximum cart size: exactly 200 lines succeeds
-- Setup (this file, as postgres, inside the rolled-back transaction):
--   200 extra products in BA:
--     id  9a1e5000-0000-4000-8001-<12 hex of n>, n = 1..200
--     sku TEST-BULK-001 .. TEST-BULK-200 (upper-case, unique per business)
--     category 'Test Bulk', cost 0.50, price 1.00, stock 1.000, active
--   200 matching initial_import movements (+1.000, 0 -> 1.000), ids ...-8002-...
-- Operation: U1 record_sale(BA, key ...0408, 'cash', 200 lines, each qty "1")
-- Expected:  INV-000001, total 200.00, line_count 200
-- DB:        total_cost 100.00; line_number n = bulk product n (cart order);
--            every bulk product stock 0.000, last_sold_at = now();
--            200 'sale' movements (-1.000, 1.000 -> 0.000);
--            for every bulk product, sum(movement deltas) = current stock (0)
-- Cleanup:   automatic (runner ROLLBACK)
-- =============================================================================

DO $t$
DECLARE
  c_ba constant uuid := '9a1e5000-0000-4000-8000-000000000201';
  c_u1 constant uuid := '9a1e5000-0000-4000-8000-000000000101';
  c_batch constant uuid := '9a1e5000-0000-4000-8000-0000000005a8';
BEGIN
  INSERT INTO public.products (
    id, business_id, sku, product_name, category, unit_label,
    unit_cost, selling_price, current_stock, is_active
  )
  SELECT ('9a1e5000-0000-4000-8001-' || lpad(to_hex(g.n), 12, '0'))::uuid,
         c_ba,
         'TEST-BULK-' || lpad(g.n::text, 3, '0'),
         'Test Bulk Item ' || lpad(g.n::text, 3, '0'),
         'Test Bulk', 'units', 0.50, 1.00, 1.000, true
  FROM generate_series(1, 200) AS g(n);

  IF pg_catalog.to_regclass('public.inventory_import_batches') IS NOT NULL THEN
    INSERT INTO public.inventory_import_batches (
      id, business_id, idempotency_key, request_fingerprint, existing_policy,
      item_count, added_count, updated_count, skipped_count, created_by
    ) VALUES (c_batch, c_ba, c_batch, repeat('a',64), 'skip', 200, 200, 0, 0, c_u1);
  END IF;

  INSERT INTO public.inventory_movements (
    id, business_id, product_id, movement_type, quantity_delta,
    stock_before, stock_after, unit_cost_snapshot, reference_id, note, created_by
  )
  SELECT ('9a1e5000-0000-4000-8002-' || lpad(to_hex(g.n), 12, '0'))::uuid,
         c_ba,
         ('9a1e5000-0000-4000-8001-' || lpad(to_hex(g.n), 12, '0'))::uuid,
         'initial_import', 1.000, 0, 1.000, 0.50, c_batch, 'Test fixture bulk import', c_u1
  FROM generate_series(1, 200) AS g(n);

  IF (SELECT count(*) FROM public.products AS p WHERE p.sku LIKE 'TEST-BULK-%' AND p.business_id = c_ba) <> 200 THEN
    RAISE EXCEPTION 'FAIL A08 setup: expected 200 bulk products' USING ERRCODE = 'P0004';
  END IF;
END
$t$;

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;

DO $t$
DECLARE
  v_items jsonb;
  v_r jsonb;
BEGIN
  SELECT jsonb_agg(
           jsonb_build_object(
             'product_id', '9a1e5000-0000-4000-8001-' || lpad(to_hex(g.n), 12, '0'),
             'quantity', '1')
           ORDER BY g.n)
  INTO v_items
  FROM generate_series(1, 200) AS g(n);

  v_r := public.record_sale(
    '9a1e5000-0000-4000-8000-000000000201',
    '9a1e5000-0000-4000-8000-000000000408',
    'cash',
    v_items);

  IF v_r->>'invoice_number' IS DISTINCT FROM 'INV-000001'
     OR (v_r->>'total_amount')::numeric IS DISTINCT FROM 200.00
     OR (v_r->>'line_count')::int IS DISTINCT FROM 200 THEN
    RAISE EXCEPTION 'FAIL A08: unexpected result %', v_r USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS A08: 200-line sale returned INV-000001, total 200.00';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';

DO $t$
DECLARE
  c_ba constant uuid := '9a1e5000-0000-4000-8000-000000000201';
  v_sale public.sales%ROWTYPE;
  chk record;
BEGIN
  SELECT * INTO v_sale FROM public.sales AS s WHERE s.business_id = c_ba AND s.invoice_seq = 1;

  FOR chk IN SELECT * FROM (VALUES
    ('A08 total_amount 200.00', v_sale.total_amount = 200.00, v_sale.total_amount::text),
    ('A08 total_cost 100.00', v_sale.total_cost = 100.00, v_sale.total_cost::text),
    ('A08 line_count 200', v_sale.line_count = 200, v_sale.line_count::text),
    ('A08 200 sale_items', (SELECT count(*) FROM public.sale_items AS si WHERE si.sale_id = v_sale.id) = 200,
       (SELECT count(*) FROM public.sale_items AS si WHERE si.sale_id = v_sale.id)::text),
    ('A08 line n is bulk product n (cart order)',
       (SELECT count(*) FROM public.sale_items AS si
         WHERE si.sale_id = v_sale.id
           AND si.product_id = ('9a1e5000-0000-4000-8001-' || lpad(to_hex(si.line_number::integer), 12, '0'))::uuid
           AND si.line_total = 1.00 AND si.line_cost = 0.50 AND si.quantity = 1.000) = 200,
       NULL::text),
    ('A08 every bulk product stock 0.000 and last_sold_at = now()',
       (SELECT count(*) FROM public.products AS p
         WHERE p.business_id = c_ba AND p.sku LIKE 'TEST-BULK-%'
           AND p.current_stock = 0.000 AND p.last_sold_at = now()) = 200,
       NULL::text),
    ('A08 200 sale movements (-1.000, 1.000 -> 0.000)',
       (SELECT count(*) FROM public.inventory_movements AS m
         WHERE m.reference_id = v_sale.id AND m.movement_type = 'sale'
           AND m.quantity_delta = -1.000 AND m.stock_before = 1.000 AND m.stock_after = 0.000) = 200,
       NULL::text),
    ('A08 ledger reconciles: sum(deltas) = stock for every bulk product',
       NOT EXISTS (
         SELECT 1
         FROM public.products AS p
         WHERE p.business_id = c_ba AND p.sku LIKE 'TEST-BULK-%'
           AND p.current_stock <> (SELECT COALESCE(sum(m.quantity_delta), 0)
                                   FROM public.inventory_movements AS m WHERE m.product_id = p.id)),
       NULL::text),
    ('A08 counter = 1', (SELECT ic.last_invoice_seq FROM public.business_invoice_counters AS ic
       WHERE ic.business_id = c_ba) = 1, NULL::text)
  ) AS c(label, ok, got)
  LOOP
    IF chk.ok IS NOT TRUE THEN
      RAISE EXCEPTION 'FAIL %: (got %)', chk.label, COALESCE(chk.got, 'NULL') USING ERRCODE = 'P0004';
    END IF;
  END LOOP;
  RAISE NOTICE 'PASS FILE A08_200_lines';
END
$t$;
