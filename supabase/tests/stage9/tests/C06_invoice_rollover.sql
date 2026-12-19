-- =============================================================================
-- C06  Invoice numbers widen past 6 digits instead of being truncated
-- Setup (postgres, test-only): BA counter preset to 999998
-- Operation: U1 two sales [P1 x "1"] (keys ...0471, ...0472)
-- Expected:  INV-999999 (seq 999999), then INV-1000000 (seq 1000000)
-- DB:        counter = 1000000
-- Cleanup:   automatic (runner ROLLBACK)
-- =============================================================================

DO $t$
BEGIN
  INSERT INTO public.business_invoice_counters (business_id, last_invoice_seq)
  VALUES ('9a1e5000-0000-4000-8000-000000000201', 999998);
END
$t$;

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;

DO $t$
DECLARE
  c_items constant jsonb := '[{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"1"}]';
  v_r1 jsonb;
  v_r2 jsonb;
BEGIN
  v_r1 := public.record_sale('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000471', 'cash', c_items);
  v_r2 := public.record_sale('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000472', 'cash', c_items);
  IF v_r1->>'invoice_number' IS DISTINCT FROM 'INV-999999'
     OR (v_r1->>'invoice_seq')::bigint IS DISTINCT FROM 999999
     OR v_r2->>'invoice_number' IS DISTINCT FROM 'INV-1000000'
     OR (v_r2->>'invoice_seq')::bigint IS DISTINCT FROM 1000000 THEN
    RAISE EXCEPTION 'FAIL C06: got % (seq %) and % (seq %)',
      v_r1->>'invoice_number', v_r1->>'invoice_seq', v_r2->>'invoice_number', v_r2->>'invoice_seq'
      USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS C06.1: INV-999999 then INV-1000000';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';

DO $t$
BEGIN
  IF (SELECT ic.last_invoice_seq FROM public.business_invoice_counters AS ic
      WHERE ic.business_id = '9a1e5000-0000-4000-8000-000000000201') IS DISTINCT FROM 1000000
     OR NOT EXISTS (SELECT 1 FROM public.sales AS s
                    WHERE s.business_id = '9a1e5000-0000-4000-8000-000000000201'
                      AND s.invoice_number = 'INV-1000000' AND s.invoice_seq = 1000000) THEN
    RAISE EXCEPTION 'FAIL C06: stored counter / invoice wrong' USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS FILE C06_invoice_rollover';
END
$t$;
