-- =============================================================================
-- A01  Cash sale, one line (also covers C01 first invoice, E02 movement row,
--      E06 header = sum of lines)
-- Setup:     standard fixtures (P1 stock 10.000, cost 40.00, price 55.00)
-- Operation: U1 record_sale(BA, key ...0401, 'cash', [P1 x "2"])
-- Expected:  INV-000001, seq 1, total 110.00, paid 110.00, 'paid', replayed false
-- DB:        1 sale, 1 line, P1 8.000, 1 'sale' movement, counter = 1
-- Cleanup:   automatic (runner ROLLBACK)
-- =============================================================================

DO $t$
BEGIN
  IF EXISTS (SELECT 1 FROM public.business_invoice_counters AS ic
             WHERE ic.business_id = '9a1e5000-0000-4000-8000-000000000201') THEN
    RAISE EXCEPTION 'FAIL C01: invoice counter row exists before the first sale' USING ERRCODE = 'P0004';
  END IF;
END
$t$;

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;

DO $t$
DECLARE
  v_r jsonb;
  chk record;
BEGIN
  v_r := public.record_sale(
    '9a1e5000-0000-4000-8000-000000000201',
    '9a1e5000-0000-4000-8000-000000000401',
    'cash',
    jsonb_build_array(jsonb_build_object('product_id', '9a1e5000-0000-4000-8000-000000000301', 'quantity', '2')));

  FOR chk IN SELECT * FROM (VALUES
    ('A01 invoice_number', v_r->>'invoice_number' = 'INV-000001', v_r->>'invoice_number'),
    ('A01 invoice_seq', (v_r->>'invoice_seq')::bigint = 1, v_r->>'invoice_seq'),
    ('A01 total_amount', (v_r->>'total_amount')::numeric = 110.00, v_r->>'total_amount'),
    ('A01 amount_paid', (v_r->>'amount_paid')::numeric = 110.00, v_r->>'amount_paid'),
    ('A01 payment_method', v_r->>'payment_method' = 'cash', v_r->>'payment_method'),
    ('A01 payment_status', v_r->>'payment_status' = 'paid', v_r->>'payment_status'),
    ('A01 line_count', (v_r->>'line_count')::int = 1, v_r->>'line_count'),
    ('A01 replayed', (v_r->>'replayed')::boolean = false, v_r->>'replayed')
  ) AS c(label, ok, got)
  LOOP
    IF chk.ok IS NOT TRUE THEN
      RAISE EXCEPTION 'FAIL %: (got %)', chk.label, COALESCE(chk.got, 'NULL') USING ERRCODE = 'P0004';
    END IF;
  END LOOP;

  PERFORM set_config('rtest.a01_sale_id', v_r->>'sale_id', true);
  RAISE NOTICE 'PASS A01: returned INV-000001, total 110.00, paid';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';

DO $t$
DECLARE
  c_ba constant uuid := '9a1e5000-0000-4000-8000-000000000201';
  c_p1 constant uuid := '9a1e5000-0000-4000-8000-000000000301';
  c_u1 constant uuid := '9a1e5000-0000-4000-8000-000000000101';
  v_sale_id uuid := current_setting('rtest.a01_sale_id')::uuid;
  v_sale public.sales%ROWTYPE;
  v_item public.sale_items%ROWTYPE;
  v_mv public.inventory_movements%ROWTYPE;
  v_prod public.products%ROWTYPE;
  chk record;
BEGIN
  SELECT * INTO v_sale FROM public.sales AS s WHERE s.id = v_sale_id;
  SELECT * INTO v_item FROM public.sale_items AS si WHERE si.sale_id = v_sale_id;
  SELECT * INTO v_mv FROM public.inventory_movements AS m
    WHERE m.reference_id = v_sale_id AND m.movement_type = 'sale';
  SELECT * INTO v_prod FROM public.products AS p WHERE p.id = c_p1;

  FOR chk IN SELECT * FROM (VALUES
    ('A01 one sale in BA', (SELECT count(*) FROM public.sales AS s WHERE s.business_id = c_ba) = 1,
      (SELECT count(*) FROM public.sales AS s WHERE s.business_id = c_ba)::text),
    ('A01 sale.business_id', v_sale.business_id = c_ba, v_sale.business_id::text),
    ('A01 sale.invoice_seq', v_sale.invoice_seq = 1, v_sale.invoice_seq::text),
    ('A01 sale.invoice_number', v_sale.invoice_number = 'INV-000001', v_sale.invoice_number),
    ('A01 sale.idempotency_key', v_sale.idempotency_key = '9a1e5000-0000-4000-8000-000000000401'::uuid, v_sale.idempotency_key::text),
    ('A01 sale.request_fingerprint format', v_sale.request_fingerprint ~ '^[0-9a-f]{64}$', v_sale.request_fingerprint),
    ('A01 sale.status', v_sale.status = 'completed', v_sale.status),
    ('A01 sale.payment_method', v_sale.payment_method = 'cash', v_sale.payment_method),
    ('A01 sale.payment_status', v_sale.payment_status = 'paid', v_sale.payment_status),
    ('A01 sale.total_amount', v_sale.total_amount = 110.00, v_sale.total_amount::text),
    ('A01 sale.amount_paid', v_sale.amount_paid = 110.00, v_sale.amount_paid::text),
    ('A01 sale.total_cost', v_sale.total_cost = 80.00, v_sale.total_cost::text),
    ('A01 sale.line_count', v_sale.line_count = 1, v_sale.line_count::text),
    ('A01 sale.customer_name NULL', v_sale.customer_name IS NULL, v_sale.customer_name),
    ('A01 sale.customer_phone NULL', v_sale.customer_phone IS NULL, v_sale.customer_phone),
    ('A01 sale.note NULL', v_sale.note IS NULL, v_sale.note),
    ('A01 sale.created_by', v_sale.created_by = c_u1, v_sale.created_by::text),
    ('A01 sale.created_at = now()', v_sale.created_at = now(), v_sale.created_at::text),
    ('A01 one line', (SELECT count(*) FROM public.sale_items AS si WHERE si.sale_id = v_sale_id) = 1,
      (SELECT count(*) FROM public.sale_items AS si WHERE si.sale_id = v_sale_id)::text),
    ('A01 line_number', v_item.line_number = 1, v_item.line_number::text),
    ('A01 line product', v_item.product_id = c_p1, v_item.product_id::text),
    ('A01 sku snapshot', v_item.sku_snapshot = 'TEST-RICE', v_item.sku_snapshot),
    ('A01 name snapshot', v_item.product_name_snapshot = 'Test Rice', v_item.product_name_snapshot),
    ('A01 unit label snapshot', v_item.unit_label_snapshot = 'kg', v_item.unit_label_snapshot),
    ('A01 quantity', v_item.quantity = 2.000, v_item.quantity::text),
    ('A01 unit_price', v_item.unit_price = 55.00, v_item.unit_price::text),
    ('A01 unit_cost', v_item.unit_cost = 40.00, v_item.unit_cost::text),
    ('A01 line_total', v_item.line_total = 110.00, v_item.line_total::text),
    ('A01 line_cost', v_item.line_cost = 80.00, v_item.line_cost::text),
    ('E06 header total = sum(lines)', v_sale.total_amount =
       (SELECT sum(si.line_total) FROM public.sale_items AS si WHERE si.sale_id = v_sale_id), v_sale.total_amount::text),
    ('E06 header cost = sum(lines)', v_sale.total_cost =
       (SELECT sum(si.line_cost) FROM public.sale_items AS si WHERE si.sale_id = v_sale_id), v_sale.total_cost::text),
    ('A01 P1 stock 8.000', v_prod.current_stock = 8.000, v_prod.current_stock::text),
    ('A01 P1 last_sold_at = now()', v_prod.last_sold_at = now(), v_prod.last_sold_at::text),
    ('E02 one sale movement', (SELECT count(*) FROM public.inventory_movements AS m
       WHERE m.reference_id = v_sale_id AND m.movement_type = 'sale') = 1,
       (SELECT count(*) FROM public.inventory_movements AS m
       WHERE m.reference_id = v_sale_id AND m.movement_type = 'sale')::text),
    ('E02 movement business', v_mv.business_id = c_ba, v_mv.business_id::text),
    ('E02 movement product', v_mv.product_id = c_p1, v_mv.product_id::text),
    ('E02 movement delta', v_mv.quantity_delta = -2.000, v_mv.quantity_delta::text),
    ('E02 movement stock_before', v_mv.stock_before = 10.000, v_mv.stock_before::text),
    ('E02 movement stock_after', v_mv.stock_after = 8.000, v_mv.stock_after::text),
    ('E02 movement unit_cost_snapshot', v_mv.unit_cost_snapshot = 40.00, v_mv.unit_cost_snapshot::text),
    ('E02 movement note', v_mv.note = 'Sale INV-000001', v_mv.note),
    ('E02 movement created_by', v_mv.created_by = c_u1, v_mv.created_by::text),
    ('E02 movement created_at = now()', v_mv.created_at = now(), v_mv.created_at::text),
    ('C01 counter = 1', (SELECT ic.last_invoice_seq FROM public.business_invoice_counters AS ic
       WHERE ic.business_id = c_ba) = 1,
       (SELECT ic.last_invoice_seq FROM public.business_invoice_counters AS ic WHERE ic.business_id = c_ba)::text)
  ) AS c(label, ok, got)
  LOOP
    IF chk.ok IS NOT TRUE THEN
      RAISE EXCEPTION 'FAIL %: (got %)', chk.label, COALESCE(chk.got, 'NULL') USING ERRCODE = 'P0004';
    END IF;
  END LOOP;

  RAISE NOTICE 'PASS C01: first sale created the counter row with value 1';
  RAISE NOTICE 'PASS E02: sale movement row correct';
  RAISE NOTICE 'PASS E06: header totals equal the sum of lines';
  RAISE NOTICE 'PASS FILE A01_cash_sale';
END
$t$;
