-- =============================================================================
-- A02  UPI sale with two lines (cart order preserved; E06 header = sum of lines)
-- Operation: U1 record_sale(BA, key ...0402, 'upi', [P1 x "1", P2 x "2"])
-- Expected:  total 105.00 (55.00 + 50.00), paid 105.00, 'paid', 2 lines
-- DB:        total_cost 77.00 (40.00 + 37.00); line 1 = P1, line 2 = P2;
--            P1 10.000 -> 9.000, P2 5.000 -> 3.000; 2 'sale' movements
-- Cleanup:   automatic (runner ROLLBACK)
-- =============================================================================

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;

DO $t$
DECLARE
  v_r jsonb;
BEGIN
  v_r := public.record_sale(
    '9a1e5000-0000-4000-8000-000000000201',
    '9a1e5000-0000-4000-8000-000000000402',
    'upi',
    jsonb_build_array(
      jsonb_build_object('product_id', '9a1e5000-0000-4000-8000-000000000301', 'quantity', '1'),
      jsonb_build_object('product_id', '9a1e5000-0000-4000-8000-000000000302', 'quantity', '2')));

  IF v_r->>'invoice_number' IS DISTINCT FROM 'INV-000001'
     OR (v_r->>'total_amount')::numeric IS DISTINCT FROM 105.00
     OR (v_r->>'amount_paid')::numeric IS DISTINCT FROM 105.00
     OR v_r->>'payment_method' IS DISTINCT FROM 'upi'
     OR v_r->>'payment_status' IS DISTINCT FROM 'paid'
     OR (v_r->>'line_count')::int IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'FAIL A02: unexpected result %', v_r USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS A02: returned INV-000001, total 105.00, upi, paid';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';

DO $t$
DECLARE
  c_ba constant uuid := '9a1e5000-0000-4000-8000-000000000201';
  c_p1 constant uuid := '9a1e5000-0000-4000-8000-000000000301';
  c_p2 constant uuid := '9a1e5000-0000-4000-8000-000000000302';
  v_sale public.sales%ROWTYPE;
  v_l1 public.sale_items%ROWTYPE;
  v_l2 public.sale_items%ROWTYPE;
  chk record;
BEGIN
  SELECT * INTO v_sale FROM public.sales AS s WHERE s.business_id = c_ba AND s.invoice_seq = 1;
  SELECT * INTO v_l1 FROM public.sale_items AS si WHERE si.sale_id = v_sale.id AND si.line_number = 1;
  SELECT * INTO v_l2 FROM public.sale_items AS si WHERE si.sale_id = v_sale.id AND si.line_number = 2;

  FOR chk IN SELECT * FROM (VALUES
    ('A02 total_amount', v_sale.total_amount = 105.00, v_sale.total_amount::text),
    ('A02 total_cost', v_sale.total_cost = 77.00, v_sale.total_cost::text),
    ('A02 payment_method', v_sale.payment_method = 'upi', v_sale.payment_method),
    ('A02 line_count', v_sale.line_count = 2, v_sale.line_count::text),
    ('A02 line 1 is P1', v_l1.product_id = c_p1, v_l1.product_id::text),
    ('A02 line 1 qty 1.000', v_l1.quantity = 1.000, v_l1.quantity::text),
    ('A02 line 1 total 55.00', v_l1.line_total = 55.00, v_l1.line_total::text),
    ('A02 line 1 cost 40.00', v_l1.line_cost = 40.00, v_l1.line_cost::text),
    ('A02 line 2 is P2', v_l2.product_id = c_p2, v_l2.product_id::text),
    ('A02 line 2 qty 2.000', v_l2.quantity = 2.000, v_l2.quantity::text),
    ('A02 line 2 unit_price 25.00', v_l2.unit_price = 25.00, v_l2.unit_price::text),
    ('A02 line 2 unit_cost 18.50', v_l2.unit_cost = 18.50, v_l2.unit_cost::text),
    ('A02 line 2 total 50.00', v_l2.line_total = 50.00, v_l2.line_total::text),
    ('A02 line 2 cost 37.00', v_l2.line_cost = 37.00, v_l2.line_cost::text),
    ('E06 header total = sum(lines)', v_sale.total_amount =
       (SELECT sum(si.line_total) FROM public.sale_items AS si WHERE si.sale_id = v_sale.id), v_sale.total_amount::text),
    ('E06 header cost = sum(lines)', v_sale.total_cost =
       (SELECT sum(si.line_cost) FROM public.sale_items AS si WHERE si.sale_id = v_sale.id), v_sale.total_cost::text),
    ('E06 line_count = number of lines', v_sale.line_count =
       (SELECT count(*) FROM public.sale_items AS si WHERE si.sale_id = v_sale.id), v_sale.line_count::text),
    ('A02 P1 stock 9.000', (SELECT p.current_stock FROM public.products AS p WHERE p.id = c_p1) = 9.000,
       (SELECT p.current_stock FROM public.products AS p WHERE p.id = c_p1)::text),
    ('A02 P2 stock 3.000', (SELECT p.current_stock FROM public.products AS p WHERE p.id = c_p2) = 3.000,
       (SELECT p.current_stock FROM public.products AS p WHERE p.id = c_p2)::text),
    ('A02 P2 movement -2.000 5.000->3.000', EXISTS (SELECT 1 FROM public.inventory_movements AS m
       WHERE m.reference_id = v_sale.id AND m.product_id = c_p2 AND m.movement_type = 'sale'
         AND m.quantity_delta = -2.000 AND m.stock_before = 5.000 AND m.stock_after = 3.000
         AND m.unit_cost_snapshot = 18.50), NULL::text),
    ('A02 two sale movements', (SELECT count(*) FROM public.inventory_movements AS m
       WHERE m.reference_id = v_sale.id AND m.movement_type = 'sale') = 2,
       (SELECT count(*) FROM public.inventory_movements AS m
       WHERE m.reference_id = v_sale.id AND m.movement_type = 'sale')::text)
  ) AS c(label, ok, got)
  LOOP
    IF chk.ok IS NOT TRUE THEN
      RAISE EXCEPTION 'FAIL %: (got %)', chk.label, COALESCE(chk.got, 'NULL') USING ERRCODE = 'P0004';
    END IF;
  END LOOP;
  RAISE NOTICE 'PASS FILE A02_upi_two_lines';
END
$t$;
