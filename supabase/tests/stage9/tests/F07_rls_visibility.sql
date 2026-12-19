-- =============================================================================
-- F07  Row Level Security on sales / sale_items (cases F07, F12)
-- Setup: U1 sells in BA (key ...04fb), U2 sells in BB (key ...04fc)
-- Expected visibility (namespace rows only):
--   U1            sales 1 (BA only), sale_items 1
--   U2            sales 1 (BB only), sale_items 1
--   U3 investor   sales 0, sale_items 0
--   anon          42501 permission denied for table sales
--   service_role  sales 2 (service_role has BYPASSRLS on Supabase; Phase 0 P09)
--   F12: after postgres archives BA, U1 sees 0 sales and 0 sale_items
-- Cleanup:   automatic (runner ROLLBACK)
-- =============================================================================

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;

DO $t$
BEGIN
  PERFORM public.record_sale('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-0000000004fb', 'cash',
    '[{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"1"}]'::jsonb);
  IF (SELECT count(*) FROM public.sales AS s WHERE s.business_id::text LIKE '9a1e5000-%') <> 1
     OR (SELECT count(*) FROM public.sales AS s WHERE s.business_id = '9a1e5000-0000-4000-8000-000000000201') <> 1 THEN
    RAISE EXCEPTION 'FAIL F07: U1 should see exactly its own 1 sale' USING ERRCODE = 'P0004';
  END IF;
END
$t$;

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000102","role":"authenticated"}';

DO $t$
BEGIN
  PERFORM public.record_sale('9a1e5000-0000-4000-8000-000000000202', '9a1e5000-0000-4000-8000-0000000004fc', 'cash',
    '[{"product_id":"9a1e5000-0000-4000-8000-000000000306","quantity":"1"}]'::jsonb);
  IF (SELECT count(*) FROM public.sales AS s WHERE s.business_id::text LIKE '9a1e5000-%') <> 1
     OR (SELECT count(*) FROM public.sales AS s WHERE s.business_id = '9a1e5000-0000-4000-8000-000000000202') <> 1
     OR (SELECT count(*) FROM public.sale_items AS si WHERE si.business_id::text LIKE '9a1e5000-%') <> 1 THEN
    RAISE EXCEPTION 'FAIL F07: U2 should see only its own BB sale and line' USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS F07.2: U2 sees only BB';
END
$t$;

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';

DO $t$
BEGIN
  IF (SELECT count(*) FROM public.sales AS s WHERE s.business_id::text LIKE '9a1e5000-%') <> 1
     OR (SELECT count(*) FROM public.sales AS s WHERE s.business_id = '9a1e5000-0000-4000-8000-000000000202') <> 0
     OR (SELECT count(*) FROM public.sale_items AS si WHERE si.business_id::text LIKE '9a1e5000-%') <> 1 THEN
    RAISE EXCEPTION 'FAIL F07: U1 should see only BA (1 sale, 1 line)' USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS F07.1: U1 sees only BA';
END
$t$;

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000103","role":"authenticated"}';

DO $t$
BEGIN
  IF (SELECT count(*) FROM public.sales AS s WHERE s.business_id::text LIKE '9a1e5000-%') <> 0
     OR (SELECT count(*) FROM public.sale_items AS si WHERE si.business_id::text LIKE '9a1e5000-%') <> 0 THEN
    RAISE EXCEPTION 'FAIL F07: investor U3 should see no sales' USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS F07.3: investor sees nothing';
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
    PERFORM count(*) FROM public.sales;
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT;
  END;
  IF st IS DISTINCT FROM '42501' OR msg IS DISTINCT FROM 'permission denied for table sales' THEN
    RAISE EXCEPTION 'FAIL F07: anon read of sales: % %', COALESCE(st, 'no error'), msg USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS F07.4: anon cannot read sales';
END
$t$;

SET LOCAL ROLE service_role;

DO $t$
BEGIN
  IF (SELECT count(*) FROM public.sales AS s WHERE s.business_id::text LIKE '9a1e5000-%') <> 2 THEN
    RAISE EXCEPTION 'FAIL F07: service_role should see both namespace sales' USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS F07.5: service_role reads all';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';

DO $t$
BEGIN
  UPDATE public.businesses
  SET is_active = false, archived_at = now()
  WHERE id = '9a1e5000-0000-4000-8000-000000000201';
END
$t$;

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;

DO $t$
BEGIN
  IF (SELECT count(*) FROM public.sales AS s WHERE s.business_id::text LIKE '9a1e5000-%') <> 0
     OR (SELECT count(*) FROM public.sale_items AS si WHERE si.business_id::text LIKE '9a1e5000-%') <> 0 THEN
    RAISE EXCEPTION 'FAIL F12: U1 still sees sales of an archived business' USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS F12: archived business sales hidden from U1';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';

DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE F07_rls_visibility';
END
$t$;
