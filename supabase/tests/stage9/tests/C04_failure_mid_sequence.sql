-- =============================================================================
-- C04  A failed sale does not consume an invoice number
-- Operation (U1, BA):
--   1. key ...0451 [P1 x "1"]  -> INV-000001
--   2. key ...0452 [P2 x "6"]  -> 22023 insufficient_stock (fails after the
--                                 counter row is locked; its change is undone)
--      check as postgres: counter still 1, no sale with key ...0452
--   3. key ...0453 [P1 x "1"]  -> INV-000002 (no gap)
-- DB:        counter = 2; P1 8.000; P2 5.000
-- Cleanup:   automatic (runner ROLLBACK)
-- =============================================================================

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;

DO $t$
DECLARE
  v_r jsonb;
  st text;
  hn text;
BEGIN
  v_r := public.record_sale('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000451', 'cash',
    '[{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"1"}]'::jsonb);
  IF v_r->>'invoice_number' IS DISTINCT FROM 'INV-000001' THEN
    RAISE EXCEPTION 'FAIL C04: first invoice %', v_r->>'invoice_number' USING ERRCODE = 'P0004';
  END IF;

  BEGIN
    PERFORM public.record_sale('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000452', 'cash',
      '[{"product_id":"9a1e5000-0000-4000-8000-000000000302","quantity":"6"}]'::jsonb);
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, hn = PG_EXCEPTION_HINT;
  END;
  IF st IS DISTINCT FROM '22023' OR hn IS DISTINCT FROM 'insufficient_stock' THEN
    RAISE EXCEPTION 'FAIL C04: middle sale expected 22023/insufficient_stock, got %/%', st, hn
      USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS C04.1: INV-000001 then a failed sale';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';

DO $t$
BEGIN
  IF (SELECT ic.last_invoice_seq FROM public.business_invoice_counters AS ic
      WHERE ic.business_id = '9a1e5000-0000-4000-8000-000000000201') IS DISTINCT FROM 1
     OR EXISTS (SELECT 1 FROM public.sales AS s WHERE s.idempotency_key = '9a1e5000-0000-4000-8000-000000000452') THEN
    RAISE EXCEPTION 'FAIL C04: failed sale changed the counter or left a sale row' USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS C04.2: counter still 1 after the failure';
END
$t$;

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;

DO $t$
DECLARE
  v_r jsonb;
BEGIN
  v_r := public.record_sale('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000453', 'cash',
    '[{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"1"}]'::jsonb);
  IF v_r->>'invoice_number' IS DISTINCT FROM 'INV-000002' THEN
    RAISE EXCEPTION 'FAIL C04: expected INV-000002 after the failure, got %', v_r->>'invoice_number'
      USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS C04.3: next sale is INV-000002 (no gap)';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';

DO $t$
BEGIN
  IF (SELECT ic.last_invoice_seq FROM public.business_invoice_counters AS ic
      WHERE ic.business_id = '9a1e5000-0000-4000-8000-000000000201') IS DISTINCT FROM 2
     OR (SELECT p.current_stock FROM public.products AS p WHERE p.id = '9a1e5000-0000-4000-8000-000000000301') IS DISTINCT FROM 8.000
     OR (SELECT p.current_stock FROM public.products AS p WHERE p.id = '9a1e5000-0000-4000-8000-000000000302') IS DISTINCT FROM 5.000 THEN
    RAISE EXCEPTION 'FAIL C04: expected counter 2, P1 8.000, P2 5.000' USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS FILE C04_failure_mid_sequence';
END
$t$;
