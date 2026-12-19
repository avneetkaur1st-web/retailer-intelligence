-- =============================================================================
-- A04  Half-way money rounding (numeric round() rounds half away from zero)
-- Operation: U1 record_sale(BA, key ...0404, 'cash', [P1 x "0.001"])
-- Expected:  line_total round(0.001 x 55.00 = 0.055, 2) = 0.06
--            line_cost  round(0.001 x 40.00 = 0.040, 2) = 0.04
-- DB:        P1 10.000 -> 9.999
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
    '9a1e5000-0000-4000-8000-000000000404',
    'cash',
    jsonb_build_array(jsonb_build_object('product_id', '9a1e5000-0000-4000-8000-000000000301', 'quantity', '0.001')));

  IF (v_r->>'total_amount')::numeric IS DISTINCT FROM 0.06
     OR (v_r->>'amount_paid')::numeric IS DISTINCT FROM 0.06 THEN
    RAISE EXCEPTION 'FAIL A04: unexpected result %', v_r USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS A04: returned total 0.06';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';

DO $t$
DECLARE
  c_ba constant uuid := '9a1e5000-0000-4000-8000-000000000201';
  c_p1 constant uuid := '9a1e5000-0000-4000-8000-000000000301';
  v_item public.sale_items%ROWTYPE;
BEGIN
  SELECT si.* INTO v_item
  FROM public.sale_items AS si
  JOIN public.sales AS s ON s.id = si.sale_id
  WHERE s.business_id = c_ba AND s.invoice_seq = 1;

  IF v_item.line_total IS DISTINCT FROM 0.06 OR v_item.line_cost IS DISTINCT FROM 0.04
     OR v_item.quantity IS DISTINCT FROM 0.001 THEN
    RAISE EXCEPTION 'FAIL A04: expected qty 0.001 total 0.06 cost 0.04, got % / % / %',
      v_item.quantity, v_item.line_total, v_item.line_cost USING ERRCODE = 'P0004';
  END IF;
  IF (SELECT p.current_stock FROM public.products AS p WHERE p.id = c_p1) IS DISTINCT FROM 9.999 THEN
    RAISE EXCEPTION 'FAIL A04: P1 stock expected 9.999' USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS FILE A04_half_up_rounding';
END
$t$;
