-- =============================================================================
-- B25  Money caps (cases B25-B26). Both 22003, no HINT.
--   B25 [PH1 x "1001"]: 1001 x 999,999,999.99 = 1,000,999,999,989.99 > cap
--       'Line 1 (TEST-HIGH-1): line amount exceeds the supported maximum.'
--   B26 [PH1 x "600", PH2 x "600"]: each line 599,999,999,994.00 (<= cap),
--       sum 1,199,999,999,988.00 > cap
--       'Sale total exceeds the supported maximum.'
--   (cap = 999,999,999,999.99)
-- DB after: no change (PH1 / PH2 remain 2000.000).
-- Cleanup:   automatic (runner ROLLBACK)
-- =============================================================================

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;

DO $t$
DECLARE
  c_ba constant uuid := '9a1e5000-0000-4000-8000-000000000201';
  r record;
  st text;
  msg text;
  hn text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('B25 line over cap',
      '[{"product_id":"9a1e5000-0000-4000-8000-000000000307","quantity":"1001"}]'::jsonb,
      'Line 1 (TEST-HIGH-1): line amount exceeds the supported maximum.'::text),
    ('B26 total over cap',
      '[{"product_id":"9a1e5000-0000-4000-8000-000000000307","quantity":"600"},{"product_id":"9a1e5000-0000-4000-8000-000000000308","quantity":"600"}]'::jsonb,
      'Sale total exceeds the supported maximum.')
  ) AS v(case_id, items, exp_msg)
  LOOP
    st := NULL; msg := NULL; hn := NULL;
    BEGIN
      PERFORM public.record_sale(c_ba, '9a1e5000-0000-4000-8000-000000000425', 'cash', r.items);
    EXCEPTION WHEN others THEN
      GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT, hn = PG_EXCEPTION_HINT;
    END;
    IF st IS DISTINCT FROM '22003' OR msg IS DISTINCT FROM r.exp_msg OR COALESCE(hn, '') <> '' THEN
      RAISE EXCEPTION 'FAIL %: expected [22003 | %] got [% | % | %]',
        r.case_id, r.exp_msg, COALESCE(st, 'no error'), msg, COALESCE(hn, '') USING ERRCODE = 'P0004';
    END IF;
    RAISE NOTICE 'PASS %: % %', r.case_id, st, msg;
  END LOOP;
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';

DO $t$
BEGIN
  IF EXISTS (SELECT 1 FROM public.sales AS s WHERE s.business_id = '9a1e5000-0000-4000-8000-000000000201')
     OR (SELECT p.current_stock FROM public.products AS p WHERE p.id = '9a1e5000-0000-4000-8000-000000000307') <> 2000.000
     OR (SELECT p.current_stock FROM public.products AS p WHERE p.id = '9a1e5000-0000-4000-8000-000000000308') <> 2000.000 THEN
    RAISE EXCEPTION 'FAIL B25: database changed after money-cap failures' USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS FILE B25_money_overflow';
END
$t$;
