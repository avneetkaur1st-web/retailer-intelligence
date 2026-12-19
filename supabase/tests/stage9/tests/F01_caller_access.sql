-- =============================================================================
-- F01  Who may call record_sale (cases F01-F06). Same valid cart each time.
--   F01 role authenticated, no JWT subject       42501 'Authenticated retailer account required.'
--   F02 investor U3                              42501 'Authenticated retailer account required.'
--   F03 unknown subject UX (no profile)          42501 'Authenticated retailer account required.'
--   F04 role anon                                42501 'permission denied for function record_sale'
--   F05 role service_role                        42501 'permission denied for function record_sale'
--   F06 retailer U2 selling in U1's business BA  42501 'Business not found or access denied.'
-- DB after: no sales, no counter rows.
-- Cleanup:   automatic (runner ROLLBACK)
-- =============================================================================

SET LOCAL request.jwt.claims = '';
SET LOCAL ROLE authenticated;

DO $t$
DECLARE
  st text;
  msg text;
BEGIN
  BEGIN
    PERFORM public.record_sale('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-0000000004fa', 'cash',
      '[{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"1"}]'::jsonb);
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT;
  END;
  IF st IS DISTINCT FROM '42501' OR msg IS DISTINCT FROM 'Authenticated retailer account required.' THEN
    RAISE EXCEPTION 'FAIL F01: got % %', COALESCE(st, 'no error'), msg USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS F01: no JWT subject refused';
END
$t$;

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000103","role":"authenticated"}';

DO $t$
DECLARE
  st text;
  msg text;
BEGIN
  BEGIN
    PERFORM public.record_sale('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-0000000004fa', 'cash',
      '[{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"1"}]'::jsonb);
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT;
  END;
  IF st IS DISTINCT FROM '42501' OR msg IS DISTINCT FROM 'Authenticated retailer account required.' THEN
    RAISE EXCEPTION 'FAIL F02: got % %', COALESCE(st, 'no error'), msg USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS F02: investor refused';
END
$t$;

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000199","role":"authenticated"}';

DO $t$
DECLARE
  st text;
  msg text;
BEGIN
  BEGIN
    PERFORM public.record_sale('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-0000000004fa', 'cash',
      '[{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"1"}]'::jsonb);
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT;
  END;
  IF st IS DISTINCT FROM '42501' OR msg IS DISTINCT FROM 'Authenticated retailer account required.' THEN
    RAISE EXCEPTION 'FAIL F03: got % %', COALESCE(st, 'no error'), msg USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS F03: unknown subject refused';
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
    PERFORM public.record_sale('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-0000000004fa', 'cash',
      '[{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"1"}]'::jsonb);
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT;
  END;
  IF st IS DISTINCT FROM '42501' OR msg IS DISTINCT FROM 'permission denied for function record_sale' THEN
    RAISE EXCEPTION 'FAIL F04: got % %', COALESCE(st, 'no error'), msg USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS F04: anon has no EXECUTE';
END
$t$;

SET LOCAL ROLE service_role;

DO $t$
DECLARE
  st text;
  msg text;
BEGIN
  BEGIN
    PERFORM public.record_sale('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-0000000004fa', 'cash',
      '[{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"1"}]'::jsonb);
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT;
  END;
  IF st IS DISTINCT FROM '42501' OR msg IS DISTINCT FROM 'permission denied for function record_sale' THEN
    RAISE EXCEPTION 'FAIL F05: got % %', COALESCE(st, 'no error'), msg USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS F05: service_role has no EXECUTE';
END
$t$;

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000102","role":"authenticated"}';
SET LOCAL ROLE authenticated;

DO $t$
DECLARE
  st text;
  msg text;
BEGIN
  BEGIN
    PERFORM public.record_sale('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-0000000004fa', 'cash',
      '[{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"1"}]'::jsonb);
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT;
  END;
  IF st IS DISTINCT FROM '42501' OR msg IS DISTINCT FROM 'Business not found or access denied.' THEN
    RAISE EXCEPTION 'FAIL F06: got % %', COALESCE(st, 'no error'), msg USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS F06: another retailer cannot sell in BA';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';

DO $t$
BEGIN
  IF EXISTS (SELECT 1 FROM public.sales AS s WHERE s.business_id::text LIKE '9a1e5000-%')
     OR EXISTS (SELECT 1 FROM public.business_invoice_counters AS ic WHERE ic.business_id::text LIKE '9a1e5000-%') THEN
    RAISE EXCEPTION 'FAIL F01: a refused caller created a sale or counter row' USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS FILE F01_caller_access';
END
$t$;
