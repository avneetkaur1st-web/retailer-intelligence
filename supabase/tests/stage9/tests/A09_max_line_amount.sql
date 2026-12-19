-- =============================================================================
-- A09  Largest line amount that is still allowed
-- Operation: U1 record_sale(BA, key ...0409, 'cash', [PH1 x "1000"])
-- Expected:  total 1000 x 999,999,999.99 = 999,999,999,990.00 (cap is
--            999,999,999,999.99), cost 1,000.00
-- DB:        PH1 2000.000 -> 1000.000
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
    '9a1e5000-0000-4000-8000-000000000409',
    'cash',
    jsonb_build_array(jsonb_build_object('product_id', '9a1e5000-0000-4000-8000-000000000307', 'quantity', '1000')));
  IF (v_r->>'total_amount')::numeric IS DISTINCT FROM 999999999990.00 THEN
    RAISE EXCEPTION 'FAIL A09: unexpected result %', v_r USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS A09: total 999999999990.00 accepted';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';

DO $t$
DECLARE
  v_sale public.sales%ROWTYPE;
BEGIN
  SELECT * INTO v_sale FROM public.sales AS s
  WHERE s.business_id = '9a1e5000-0000-4000-8000-000000000201' AND s.invoice_seq = 1;
  IF v_sale.total_amount IS DISTINCT FROM 999999999990.00
     OR v_sale.amount_paid IS DISTINCT FROM 999999999990.00
     OR v_sale.total_cost IS DISTINCT FROM 1000.00 THEN
    RAISE EXCEPTION 'FAIL A09: stored total/paid/cost = % / % / %',
      v_sale.total_amount, v_sale.amount_paid, v_sale.total_cost USING ERRCODE = 'P0004';
  END IF;
  IF (SELECT p.current_stock FROM public.products AS p
      WHERE p.id = '9a1e5000-0000-4000-8000-000000000307') IS DISTINCT FROM 1000.000 THEN
    RAISE EXCEPTION 'FAIL A09: PH1 stock expected 1000.000' USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS FILE A09_max_line_amount';
END
$t$;
