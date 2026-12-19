-- =============================================================================
-- F09  Invoice counters are hidden from clients
-- Setup: U1 makes one sale so BA has a counter row.
--   U1 (authenticated) SELECT counters   42501 'permission denied for table business_invoice_counters'
--   anon SELECT counters                  42501 (same)
--   service_role SELECT counters          allowed (read-only grant)
-- Cleanup:   automatic (runner ROLLBACK)
-- =============================================================================

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;

DO $t$
DECLARE
  st text;
  msg text;
BEGIN
  PERFORM public.record_sale('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-0000000004fe', 'cash',
    '[{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"1"}]'::jsonb);
  BEGIN
    PERFORM count(*) FROM public.business_invoice_counters;
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT;
  END;
  IF st IS DISTINCT FROM '42501' OR msg IS DISTINCT FROM 'permission denied for table business_invoice_counters' THEN
    RAISE EXCEPTION 'FAIL F09: authenticated read of counters: % %', COALESCE(st, 'no error'), msg
      USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS F09.1: retailer cannot read counters';
END
$t$;

SET LOCAL request.jwt.claims = '';
SET LOCAL ROLE anon;

DO $t$
DECLARE
  st text;
  msg text;
BEGIN
  BEGIN
    PERFORM count(*) FROM public.business_invoice_counters;
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT;
  END;
  IF st IS DISTINCT FROM '42501' OR msg IS DISTINCT FROM 'permission denied for table business_invoice_counters' THEN
    RAISE EXCEPTION 'FAIL F09: anon read of counters: % %', COALESCE(st, 'no error'), msg USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS F09.2: anon cannot read counters';
END
$t$;

SET LOCAL ROLE service_role;

DO $t$
BEGIN
  IF (SELECT ic.last_invoice_seq FROM public.business_invoice_counters AS ic
      WHERE ic.business_id = '9a1e5000-0000-4000-8000-000000000201') IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'FAIL F09: service_role should read BA counter = 1' USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS F09.3: service_role can read counters';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';

DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE F09_counter_access';
END
$t$;
