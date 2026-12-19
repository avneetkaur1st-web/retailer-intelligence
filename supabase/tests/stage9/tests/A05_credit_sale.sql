-- =============================================================================
-- A05  Credit (khata) sale: starts unpaid, amount_paid 0, customer required
-- Operation: U1 record_sale(BA, key ...0405, 'credit', [P1 x "1"],
--            customer_name 'Test Customer', phone '+91 98765-43210')
-- Expected:  payment_status 'unpaid', amount_paid 0.00, total 55.00
-- DB:        customer_phone stored normalised '+919876543210'; stock deducted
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
    '9a1e5000-0000-4000-8000-000000000405',
    'credit',
    jsonb_build_array(jsonb_build_object('product_id', '9a1e5000-0000-4000-8000-000000000301', 'quantity', '1')),
    'Test Customer',
    '+91 98765-43210');

  IF v_r->>'payment_method' IS DISTINCT FROM 'credit'
     OR v_r->>'payment_status' IS DISTINCT FROM 'unpaid'
     OR (v_r->>'amount_paid')::numeric IS DISTINCT FROM 0
     OR (v_r->>'total_amount')::numeric IS DISTINCT FROM 55.00 THEN
    RAISE EXCEPTION 'FAIL A05: unexpected result %', v_r USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS A05: credit sale returned unpaid, amount_paid 0, total 55.00';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';

DO $t$
DECLARE
  c_ba constant uuid := '9a1e5000-0000-4000-8000-000000000201';
  c_p1 constant uuid := '9a1e5000-0000-4000-8000-000000000301';
  v_sale public.sales%ROWTYPE;
  chk record;
BEGIN
  SELECT * INTO v_sale FROM public.sales AS s WHERE s.business_id = c_ba AND s.invoice_seq = 1;

  FOR chk IN SELECT * FROM (VALUES
    ('A05 payment_method credit', v_sale.payment_method = 'credit', v_sale.payment_method),
    ('A05 payment_status unpaid', v_sale.payment_status = 'unpaid', v_sale.payment_status),
    ('A05 amount_paid 0.00', v_sale.amount_paid = 0.00, v_sale.amount_paid::text),
    ('A05 total_amount 55.00', v_sale.total_amount = 55.00, v_sale.total_amount::text),
    ('A05 customer_name', v_sale.customer_name = 'Test Customer', v_sale.customer_name),
    ('A05 customer_phone normalised', v_sale.customer_phone = '+919876543210', v_sale.customer_phone),
    ('A05 P1 stock 9.000', (SELECT p.current_stock FROM public.products AS p WHERE p.id = c_p1) = 9.000,
       (SELECT p.current_stock FROM public.products AS p WHERE p.id = c_p1)::text),
    ('A05 one sale movement', (SELECT count(*) FROM public.inventory_movements AS m
       WHERE m.reference_id = v_sale.id AND m.movement_type = 'sale') = 1, NULL::text)
  ) AS c(label, ok, got)
  LOOP
    IF chk.ok IS NOT TRUE THEN
      RAISE EXCEPTION 'FAIL %: (got %)', chk.label, COALESCE(chk.got, 'NULL') USING ERRCODE = 'P0004';
    END IF;
  END LOOP;
  RAISE NOTICE 'PASS FILE A05_credit_sale';
END
$t$;
