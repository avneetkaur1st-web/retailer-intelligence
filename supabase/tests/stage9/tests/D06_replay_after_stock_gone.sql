-- =============================================================================
-- D06  Replay still works after the stock is gone
--      (the replay check happens before any stock check)
-- Operation: U1 record_sale(BA, key ...04b1, 'cash', [P2 x "5"]) twice
-- Expected:  1st sells all stock (P2 -> 0.000); 2nd replayed=true, same sale_id,
--            NOT an insufficient-stock error
-- DB:        1 sale; P2 0.000
-- Cleanup:   automatic (runner ROLLBACK)
-- =============================================================================

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;

DO $t$
DECLARE
  c_items constant jsonb := '[{"product_id":"9a1e5000-0000-4000-8000-000000000302","quantity":"5"}]';
  v_r1 jsonb;
  v_r2 jsonb;
BEGIN
  v_r1 := public.record_sale('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-0000000004b1', 'cash', c_items);
  v_r2 := public.record_sale('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-0000000004b1', 'cash', c_items);
  IF (v_r2->>'replayed')::boolean IS DISTINCT FROM true OR v_r2->>'sale_id' IS DISTINCT FROM v_r1->>'sale_id' THEN
    RAISE EXCEPTION 'FAIL D06: expected replay of %, got %', v_r1->>'sale_id', v_r2 USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS D06.1: replay returned the original sale with stock now 0';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';

DO $t$
BEGIN
  IF (SELECT count(*) FROM public.sales AS s WHERE s.business_id = '9a1e5000-0000-4000-8000-000000000201') <> 1
     OR (SELECT p.current_stock FROM public.products AS p WHERE p.id = '9a1e5000-0000-4000-8000-000000000302') IS DISTINCT FROM 0.000 THEN
    RAISE EXCEPTION 'FAIL D06: expected 1 sale and P2 0.000' USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS FILE D06_replay_after_stock_gone';
END
$t$;
