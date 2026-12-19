-- =============================================================================
-- E01  Fractional quantities on several lines; header = sum of rounded lines
-- Operation: U1 record_sale(BA, key ...04e1, 'cash', [P1 x "2.5", P3 x "0.75"])
--   P1: 2.5  x 55.00  = 137.50      cost 2.5  x 40.00  = 100.00
--   P3: 0.75 x 149.99 = 112.4925 -> 112.49   cost 0.75 x 120.00 = 90.00
-- Expected:  total 249.99, cost 190.00
-- DB:        P1 10.000 -> 7.500; P3 2.500 -> 1.750
-- Cleanup:   automatic (runner ROLLBACK)
-- =============================================================================

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;

DO $t$
DECLARE
  v_r jsonb;
BEGIN
  v_r := public.record_sale('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-0000000004e1', 'cash',
    '[{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"2.5"},{"product_id":"9a1e5000-0000-4000-8000-000000000303","quantity":"0.75"}]'::jsonb);
  IF (v_r->>'total_amount')::numeric IS DISTINCT FROM 249.99 THEN
    RAISE EXCEPTION 'FAIL E01: unexpected result %', v_r USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS E01.1: total 249.99';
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
    ('E01 total_amount 249.99', v_sale.total_amount = 249.99, v_sale.total_amount::text),
    ('E01 total_cost 190.00', v_sale.total_cost = 190.00, v_sale.total_cost::text),
    ('E01 line 1 137.50 / 100.00', EXISTS (SELECT 1 FROM public.sale_items AS si WHERE si.sale_id = v_sale.id
       AND si.line_number = 1 AND si.quantity = 2.500 AND si.line_total = 137.50 AND si.line_cost = 100.00), NULL::text),
    ('E01 line 2 112.49 / 90.00', EXISTS (SELECT 1 FROM public.sale_items AS si WHERE si.sale_id = v_sale.id
       AND si.line_number = 2 AND si.quantity = 0.750 AND si.line_total = 112.49 AND si.line_cost = 90.00), NULL::text),
    ('E01 P1 stock 7.500', (SELECT p.current_stock FROM public.products AS p
       WHERE p.id = '9a1e5000-0000-4000-8000-000000000301') = 7.500, NULL::text),
    ('E01 P3 stock 1.750', (SELECT p.current_stock FROM public.products AS p
       WHERE p.id = '9a1e5000-0000-4000-8000-000000000303') = 1.750, NULL::text)
  ) AS c(label, ok, got)
  LOOP
    IF chk.ok IS NOT TRUE THEN
      RAISE EXCEPTION 'FAIL %: (got %)', chk.label, COALESCE(chk.got, 'NULL') USING ERRCODE = 'P0004';
    END IF;
  END LOOP;
  RAISE NOTICE 'PASS FILE E01_fractional_multi_line';
END
$t$;
