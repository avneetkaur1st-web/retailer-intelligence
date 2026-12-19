-- =============================================================================
-- D07  Idempotency keys are scoped per business
-- Operation: the SAME key ...04c1 used by U1 in BA [P1 x "1"] and by U2 in BB [PB x "1"]
-- Expected:  both replayed=false, both INV-000001, different sale_ids
-- Cleanup:   automatic (runner ROLLBACK)
-- =============================================================================

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;

DO $t$
DECLARE
  v_r jsonb;
BEGIN
  v_r := public.record_sale('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-0000000004c1', 'cash',
    '[{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"1"}]'::jsonb);
  IF (v_r->>'replayed')::boolean IS DISTINCT FROM false OR v_r->>'invoice_number' IS DISTINCT FROM 'INV-000001' THEN
    RAISE EXCEPTION 'FAIL D07: BA sale unexpected %', v_r USING ERRCODE = 'P0004';
  END IF;
  PERFORM set_config('rtest.d07_sale_a', v_r->>'sale_id', true);
END
$t$;

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000102","role":"authenticated"}';

DO $t$
DECLARE
  v_r jsonb;
BEGIN
  v_r := public.record_sale('9a1e5000-0000-4000-8000-000000000202', '9a1e5000-0000-4000-8000-0000000004c1', 'cash',
    '[{"product_id":"9a1e5000-0000-4000-8000-000000000306","quantity":"1"}]'::jsonb);
  IF (v_r->>'replayed')::boolean IS DISTINCT FROM false OR v_r->>'invoice_number' IS DISTINCT FROM 'INV-000001'
     OR v_r->>'sale_id' = current_setting('rtest.d07_sale_a') THEN
    RAISE EXCEPTION 'FAIL D07: BB sale with the same key unexpected %', v_r USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS D07.1: same key accepted independently in BA and BB';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';

DO $t$
BEGIN
  IF (SELECT count(*) FROM public.sales AS s WHERE s.idempotency_key = '9a1e5000-0000-4000-8000-0000000004c1') <> 2 THEN
    RAISE EXCEPTION 'FAIL D07: expected 2 sales sharing the key across businesses' USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS FILE D07_key_per_business';
END
$t$;
