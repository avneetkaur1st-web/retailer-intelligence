-- =============================================================================
-- B24  Archived or unknown business is refused
--   B24 U1 sells in BX (owned by U1 but archived)   42501 'Business not found or access denied.'
--   B24 U1 sells in ...0299 (no such business)      42501 'Business not found or access denied.'
-- DB after: no sales or counter rows for BX / BA.
-- Cleanup:   automatic (runner ROLLBACK)
-- =============================================================================

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;

DO $t$
DECLARE
  c_items constant jsonb := '[{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"1"}]';
  r record;
  st text;
  msg text;
  hn text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('B24 archived business BX', '9a1e5000-0000-4000-8000-000000000203'::uuid),
    ('B24 unknown business',     '9a1e5000-0000-4000-8000-000000000299'::uuid)
  ) AS v(case_id, biz)
  LOOP
    st := NULL; msg := NULL; hn := NULL;
    BEGIN
      PERFORM public.record_sale(r.biz, '9a1e5000-0000-4000-8000-000000000424', 'cash', c_items);
    EXCEPTION WHEN others THEN
      GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT, hn = PG_EXCEPTION_HINT;
    END;
    IF st IS DISTINCT FROM '42501' OR msg IS DISTINCT FROM 'Business not found or access denied.' THEN
      RAISE EXCEPTION 'FAIL %: expected [42501 | Business not found or access denied.] got [% | %]',
        r.case_id, COALESCE(st, 'no error'), msg USING ERRCODE = 'P0004';
    END IF;
    RAISE NOTICE 'PASS %: % %', r.case_id, st, msg;
  END LOOP;
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';

DO $t$
BEGIN
  IF EXISTS (SELECT 1 FROM public.sales AS s WHERE s.business_id::text LIKE '9a1e5000-%')
     OR EXISTS (SELECT 1 FROM public.business_invoice_counters AS ic WHERE ic.business_id::text LIKE '9a1e5000-%') THEN
    RAISE EXCEPTION 'FAIL B24: a sale or counter row was created' USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS FILE B24_archived_business';
END
$t$;
