-- =============================================================================
-- D01  Same idempotency key + same request = replay (no second sale)
-- Operation: U1 record_sale(BA, key ...0481, 'cash', [P1 x "2"]) twice
-- Expected:  1st replayed=false; 2nd replayed=true with the same sale_id,
--            invoice_number, invoice_seq, total_amount, amount_paid,
--            payment_method, payment_status and line_count
-- DB:        1 sale, 1 line, 1 'sale' movement, P1 8.000 (deducted once),
--            counter = 1 (replay consumes no number)
-- Note:      both calls run in one transaction, so the replay sees the first
--            (uncommitted) sale. Replay after a real COMMIT is Phase 3.
-- Cleanup:   automatic (runner ROLLBACK)
-- =============================================================================

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;

DO $t$
DECLARE
  c_items constant jsonb := '[{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"2"}]';
  v_r1 jsonb;
  v_r2 jsonb;
  k text;
BEGIN
  v_r1 := public.record_sale('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000481', 'cash', c_items);
  v_r2 := public.record_sale('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000481', 'cash', c_items);

  IF (v_r1->>'replayed')::boolean IS DISTINCT FROM false OR (v_r2->>'replayed')::boolean IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'FAIL D01: replayed flags expected false/true, got %/%', v_r1->>'replayed', v_r2->>'replayed'
      USING ERRCODE = 'P0004';
  END IF;
  FOREACH k IN ARRAY ARRAY['sale_id', 'invoice_number', 'invoice_seq', 'payment_method', 'payment_status', 'line_count'] LOOP
    IF v_r1->>k IS DISTINCT FROM v_r2->>k THEN
      RAISE EXCEPTION 'FAIL D01: replay field % differs: % vs %', k, v_r1->>k, v_r2->>k USING ERRCODE = 'P0004';
    END IF;
  END LOOP;
  IF (v_r1->>'total_amount')::numeric IS DISTINCT FROM (v_r2->>'total_amount')::numeric
     OR (v_r1->>'amount_paid')::numeric IS DISTINCT FROM (v_r2->>'amount_paid')::numeric THEN
    RAISE EXCEPTION 'FAIL D01: replay amounts differ' USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS D01.1: second call replayed % (same sale_id)', v_r2->>'invoice_number';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';

DO $t$
DECLARE
  c_ba constant uuid := '9a1e5000-0000-4000-8000-000000000201';
BEGIN
  IF (SELECT count(*) FROM public.sales AS s WHERE s.business_id = c_ba) <> 1
     OR (SELECT count(*) FROM public.sale_items AS si WHERE si.business_id = c_ba) <> 1
     OR (SELECT count(*) FROM public.inventory_movements AS m WHERE m.business_id = c_ba AND m.movement_type = 'sale') <> 1
     OR (SELECT p.current_stock FROM public.products AS p WHERE p.id = '9a1e5000-0000-4000-8000-000000000301') IS DISTINCT FROM 8.000
     OR (SELECT ic.last_invoice_seq FROM public.business_invoice_counters AS ic WHERE ic.business_id = c_ba) IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'FAIL D01: replay changed the database (expected 1 sale, 1 line, 1 movement, P1 8.000, counter 1)'
      USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS FILE D01_replay_same_request';
END
$t$;
