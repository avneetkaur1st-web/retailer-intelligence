-- =============================================================================
-- C05  A failed FIRST sale does not even leave a counter row behind
-- Operation (U1, BA):
--   1. key ...0461 [P2 x "6"]  -> 22023 insufficient_stock
--      check as postgres: no counter row for BA
--   2. key ...0462 [P1 x "1"]  -> INV-000001
-- Cleanup:   automatic (runner ROLLBACK)
-- =============================================================================

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;

DO $t$
DECLARE
  st text;
  hn text;
BEGIN
  BEGIN
    PERFORM public.record_sale('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000461', 'cash',
      '[{"product_id":"9a1e5000-0000-4000-8000-000000000302","quantity":"6"}]'::jsonb);
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, hn = PG_EXCEPTION_HINT;
  END;
  IF st IS DISTINCT FROM '22023' OR hn IS DISTINCT FROM 'insufficient_stock' THEN
    RAISE EXCEPTION 'FAIL C05: expected 22023/insufficient_stock, got %/%', st, hn USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS C05.1: first sale failed as expected';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';

DO $t$
BEGIN
  IF EXISTS (SELECT 1 FROM public.business_invoice_counters AS ic
             WHERE ic.business_id = '9a1e5000-0000-4000-8000-000000000201') THEN
    RAISE EXCEPTION 'FAIL C05: counter row exists after a failed first sale' USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS C05.2: no counter row after the failed first sale';
END
$t$;

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;

DO $t$
DECLARE
  v_r jsonb;
BEGIN
  v_r := public.record_sale('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000462', 'cash',
    '[{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"1"}]'::jsonb);
  IF v_r->>'invoice_number' IS DISTINCT FROM 'INV-000001' THEN
    RAISE EXCEPTION 'FAIL C05: expected INV-000001, got %', v_r->>'invoice_number' USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS C05.3: first successful sale is INV-000001';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';

DO $t$
BEGIN
  IF (SELECT ic.last_invoice_seq FROM public.business_invoice_counters AS ic
      WHERE ic.business_id = '9a1e5000-0000-4000-8000-000000000201') IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'FAIL C05: counter expected 1' USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS FILE C05_failure_first';
END
$t$;
