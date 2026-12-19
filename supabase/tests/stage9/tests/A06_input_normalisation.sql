-- =============================================================================
-- A06  Input normalisation
-- Operation: U1 record_sale(BA, key ...0406, ' CASH ', [P2 x "1"],
--            customer_name '  Walk-in  ', phone '' , note '  hello  ')
-- Expected:  stored payment_method 'cash', customer_name 'Walk-in',
--            customer_phone NULL (blank), note 'hello'; total 25.00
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
    '9a1e5000-0000-4000-8000-000000000406',
    ' CASH ',
    jsonb_build_array(jsonb_build_object('product_id', '9a1e5000-0000-4000-8000-000000000302', 'quantity', '1')),
    '  Walk-in  ',
    '',
    '  hello  ');

  IF v_r->>'payment_method' IS DISTINCT FROM 'cash'
     OR (v_r->>'total_amount')::numeric IS DISTINCT FROM 25.00 THEN
    RAISE EXCEPTION 'FAIL A06: unexpected result %', v_r USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS A06: method normalised to cash';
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

  IF v_sale.payment_method IS DISTINCT FROM 'cash'
     OR v_sale.customer_name IS DISTINCT FROM 'Walk-in'
     OR v_sale.customer_phone IS NOT NULL
     OR v_sale.note IS DISTINCT FROM 'hello' THEN
    RAISE EXCEPTION 'FAIL A06: stored method/name/phone/note = % / % / % / %',
      v_sale.payment_method, v_sale.customer_name, v_sale.customer_phone, v_sale.note
      USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS FILE A06_input_normalisation';
END
$t$;
