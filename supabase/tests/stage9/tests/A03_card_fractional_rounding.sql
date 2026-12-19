-- =============================================================================
-- A03  Card sale with fractional quantity and money rounding
-- Operation: U1 record_sale(BA, key ...0403, 'card', [P3 x "1.333"])
-- Expected:  line_total round(1.333 x 149.99 = 199.93667, 2) = 199.94
--            line_cost  round(1.333 x 120.00 = 159.96,    2) = 159.96
-- DB:        P3 2.500 -> 1.167; movement -1.333, 2.500 -> 1.167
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
    '9a1e5000-0000-4000-8000-000000000403',
    'card',
    jsonb_build_array(jsonb_build_object('product_id', '9a1e5000-0000-4000-8000-000000000303', 'quantity', '1.333')));

  IF (v_r->>'total_amount')::numeric IS DISTINCT FROM 199.94
     OR (v_r->>'amount_paid')::numeric IS DISTINCT FROM 199.94
     OR v_r->>'payment_method' IS DISTINCT FROM 'card'
     OR v_r->>'payment_status' IS DISTINCT FROM 'paid' THEN
    RAISE EXCEPTION 'FAIL A03: unexpected result %', v_r USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS A03: returned total 199.94, card, paid';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';

DO $t$
DECLARE
  c_ba constant uuid := '9a1e5000-0000-4000-8000-000000000201';
  c_p3 constant uuid := '9a1e5000-0000-4000-8000-000000000303';
  v_sale public.sales%ROWTYPE;
  v_item public.sale_items%ROWTYPE;
  v_mv public.inventory_movements%ROWTYPE;
  chk record;
BEGIN
  SELECT * INTO v_sale FROM public.sales AS s WHERE s.business_id = c_ba AND s.invoice_seq = 1;
  SELECT * INTO v_item FROM public.sale_items AS si WHERE si.sale_id = v_sale.id;
  SELECT * INTO v_mv FROM public.inventory_movements AS m WHERE m.reference_id = v_sale.id AND m.movement_type = 'sale';

  FOR chk IN SELECT * FROM (VALUES
    ('A03 quantity 1.333', v_item.quantity = 1.333, v_item.quantity::text),
    ('A03 line_total 199.94', v_item.line_total = 199.94, v_item.line_total::text),
    ('A03 line_cost 159.96', v_item.line_cost = 159.96, v_item.line_cost::text),
    ('A03 header total 199.94', v_sale.total_amount = 199.94, v_sale.total_amount::text),
    ('A03 header cost 159.96', v_sale.total_cost = 159.96, v_sale.total_cost::text),
    ('A03 P3 stock 1.167', (SELECT p.current_stock FROM public.products AS p WHERE p.id = c_p3) = 1.167,
       (SELECT p.current_stock FROM public.products AS p WHERE p.id = c_p3)::text),
    ('A03 movement delta -1.333', v_mv.quantity_delta = -1.333, v_mv.quantity_delta::text),
    ('A03 movement 2.500 -> 1.167', v_mv.stock_before = 2.500 AND v_mv.stock_after = 1.167,
       v_mv.stock_before::text || ' -> ' || v_mv.stock_after::text),
    ('A03 movement unit cost 120.00', v_mv.unit_cost_snapshot = 120.00, v_mv.unit_cost_snapshot::text)
  ) AS c(label, ok, got)
  LOOP
    IF chk.ok IS NOT TRUE THEN
      RAISE EXCEPTION 'FAIL %: (got %)', chk.label, COALESCE(chk.got, 'NULL') USING ERRCODE = 'P0004';
    END IF;
  END LOOP;
  RAISE NOTICE 'PASS FILE A03_card_fractional_rounding';
END
$t$;
