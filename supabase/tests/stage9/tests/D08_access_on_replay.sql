-- =============================================================================
-- D08  Replay still enforces access (cases D09 then D08)
--   base: U1 record_sale(BA, key ...04d1, 'cash', [P1 x "1"]) -> INV-000001
--   D09 U2 repeats U1's key and cart on BA  -> 42501 'Business not found or access denied.'
--   then postgres archives BA (test-only: is_active=false, archived_at=now())
--   D08 U1 repeats the key on archived BA  -> 42501 'Business not found or access denied.'
--       (documented limitation: replay after archive is refused)
-- DB after: still exactly 1 sale; counter 1.
-- Cleanup:   automatic (runner ROLLBACK)
-- =============================================================================

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;

DO $t$
DECLARE
  v_r jsonb;
BEGIN
  v_r := public.record_sale('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-0000000004d1', 'cash',
    '[{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"1"}]'::jsonb);
  IF v_r->>'invoice_number' IS DISTINCT FROM 'INV-000001' THEN
    RAISE EXCEPTION 'FAIL D08: base sale unexpected %', v_r USING ERRCODE = 'P0004';
  END IF;
END
$t$;

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000102","role":"authenticated"}';

DO $t$
DECLARE
  st text;
  msg text;
BEGIN
  BEGIN
    PERFORM public.record_sale('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-0000000004d1', 'cash',
      '[{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"1"}]'::jsonb);
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT;
  END;
  IF st IS DISTINCT FROM '42501' OR msg IS DISTINCT FROM 'Business not found or access denied.' THEN
    RAISE EXCEPTION 'FAIL D09: expected 42501 access denied, got % %', COALESCE(st, 'no error (replay leaked)'), msg
      USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS D09: another retailer cannot replay U1''s key';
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
DECLARE
  st text;
  msg text;
BEGIN
  BEGIN
    PERFORM public.record_sale('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-0000000004d1', 'cash',
      '[{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"1"}]'::jsonb);
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT;
  END;
  IF st IS DISTINCT FROM '42501' OR msg IS DISTINCT FROM 'Business not found or access denied.' THEN
    RAISE EXCEPTION 'FAIL D08: expected 42501 access denied after archive, got % %', COALESCE(st, 'no error'), msg
      USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS D08: replay refused after the business is archived (documented limitation)';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';

DO $t$
BEGIN
  IF (SELECT count(*) FROM public.sales AS s WHERE s.business_id = '9a1e5000-0000-4000-8000-000000000201') <> 1
     OR (SELECT ic.last_invoice_seq FROM public.business_invoice_counters AS ic
         WHERE ic.business_id = '9a1e5000-0000-4000-8000-000000000201') IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'FAIL D08: expected exactly 1 sale and counter 1' USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS FILE D08_access_on_replay';
END
$t$;
