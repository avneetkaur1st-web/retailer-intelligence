-- =============================================================================
-- C03  Invoice counters are independent per business
--      (two retailers: the schema allows only one ACTIVE business per owner)
-- Operation: U1 sells in BA [P1 x "1"] (key ...0441);
--            U2 sells in BB [PB x "1"] (key ...0442)
-- Expected:  both INV-000001
-- DB:        two counter rows, BA = 1 and BB = 1
-- Cleanup:   automatic (runner ROLLBACK)
-- =============================================================================

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;

DO $t$
DECLARE
  v_r jsonb;
BEGIN
  v_r := public.record_sale('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000441', 'cash',
    '[{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"1"}]'::jsonb);
  IF v_r->>'invoice_number' IS DISTINCT FROM 'INV-000001' THEN
    RAISE EXCEPTION 'FAIL C03: BA first invoice %', v_r->>'invoice_number' USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS C03.1: BA INV-000001';
END
$t$;

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000102","role":"authenticated"}';

DO $t$
DECLARE
  v_r jsonb;
BEGIN
  v_r := public.record_sale('9a1e5000-0000-4000-8000-000000000202', '9a1e5000-0000-4000-8000-000000000442', 'cash',
    '[{"product_id":"9a1e5000-0000-4000-8000-000000000306","quantity":"1"}]'::jsonb);
  IF v_r->>'invoice_number' IS DISTINCT FROM 'INV-000001' THEN
    RAISE EXCEPTION 'FAIL C03: BB first invoice %', v_r->>'invoice_number' USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS C03.2: BB INV-000001 (independent counter)';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';

DO $t$
BEGIN
  IF (SELECT ic.last_invoice_seq FROM public.business_invoice_counters AS ic
      WHERE ic.business_id = '9a1e5000-0000-4000-8000-000000000201') IS DISTINCT FROM 1
     OR (SELECT ic.last_invoice_seq FROM public.business_invoice_counters AS ic
         WHERE ic.business_id = '9a1e5000-0000-4000-8000-000000000202') IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'FAIL C03: expected counters BA = 1 and BB = 1' USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS FILE C03_independent_counters';
END
$t$;
