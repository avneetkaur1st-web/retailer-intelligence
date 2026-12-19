-- =============================================================================
-- B06  Quantity validation (cases B06-B15). All 22023, no HINT.
--   bounds message  'Line 1: quantity must be greater than 0 and within bounds.'
--     "0", "-1", "NaN" (NaN sorts above every number -> fails the upper bound),
--     "Infinity", "-Infinity", "1000000000" (> 999999999.999), "1e999"
--   not-a-number message  'Line 1: quantity is not a valid number.'
--     "abc", "1e1000000" (cast raises 22P02/22003 internally; both caught),
--     JSON true
--   decimals message  'Line 1: quantity supports at most 3 decimal places.'
--     "1.2345"
--   required message  'Line 1: product_id and quantity are required.'
--     quantity missing, JSON null, "", "   "
-- DB after: no change.
-- Cleanup:   automatic (runner ROLLBACK)
-- =============================================================================

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;

DO $t$
DECLARE
  c_ba constant uuid := '9a1e5000-0000-4000-8000-000000000201';
  c_bounds constant text := 'Line 1: quantity must be greater than 0 and within bounds.';
  c_nan constant text := 'Line 1: quantity is not a valid number.';
  c_dec constant text := 'Line 1: quantity supports at most 3 decimal places.';
  c_req constant text := 'Line 1: product_id and quantity are required.';
  r record;
  st text;
  msg text;
  hn text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('B06 "0"',          '{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"0"}'::jsonb,          c_bounds),
    ('B07 "-1"',         '{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"-1"}'::jsonb,         c_bounds),
    ('B08 "NaN"',        '{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"NaN"}'::jsonb,        c_bounds),
    ('B09 "Infinity"',   '{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"Infinity"}'::jsonb,   c_bounds),
    ('B09 "-Infinity"',  '{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"-Infinity"}'::jsonb,  c_bounds),
    ('B10 "1000000000"', '{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"1000000000"}'::jsonb, c_bounds),
    ('B11 "1e999"',      '{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"1e999"}'::jsonb,      c_bounds),
    ('B12 "abc"',        '{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"abc"}'::jsonb,        c_nan),
    ('B13 "1e1000000"',  '{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"1e1000000"}'::jsonb,  c_nan),
    ('B13 JSON true',    '{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":true}'::jsonb,         c_nan),
    ('B14 "1.2345"',     '{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"1.2345"}'::jsonb,     c_dec),
    ('B15 missing',      '{"product_id":"9a1e5000-0000-4000-8000-000000000301"}'::jsonb,                         c_req),
    ('B15 JSON null',    '{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":null}'::jsonb,         c_req),
    ('B15 ""',           '{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":""}'::jsonb,           c_req),
    ('B15 "   "',        '{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"   "}'::jsonb,        c_req)
  ) AS v(case_id, item, exp_msg)
  LOOP
    st := NULL; msg := NULL; hn := NULL;
    BEGIN
      PERFORM public.record_sale(c_ba, '9a1e5000-0000-4000-8000-000000000421', 'cash', jsonb_build_array(r.item));
    EXCEPTION WHEN others THEN
      GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT, hn = PG_EXCEPTION_HINT;
    END;
    IF st IS NULL THEN
      RAISE EXCEPTION 'FAIL %: call succeeded; expected 22023 "%"', r.case_id, r.exp_msg USING ERRCODE = 'P0004';
    END IF;
    IF st IS DISTINCT FROM '22023' OR msg IS DISTINCT FROM r.exp_msg OR COALESCE(hn, '') <> '' THEN
      RAISE EXCEPTION 'FAIL %: expected [22023 | % | ] got [% | % | %]',
        r.case_id, r.exp_msg, st, msg, COALESCE(hn, '') USING ERRCODE = 'P0004';
    END IF;
    RAISE NOTICE 'PASS %: % %', r.case_id, st, msg;
  END LOOP;
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';

DO $t$
DECLARE
  c_ba constant uuid := '9a1e5000-0000-4000-8000-000000000201';
BEGIN
  IF EXISTS (SELECT 1 FROM public.sales AS s WHERE s.business_id = c_ba)
     OR EXISTS (SELECT 1 FROM public.business_invoice_counters AS ic WHERE ic.business_id = c_ba)
     OR (SELECT p.current_stock FROM public.products AS p
         WHERE p.id = '9a1e5000-0000-4000-8000-000000000301') <> 10.000 THEN
    RAISE EXCEPTION 'FAIL B06: database changed after validation failures' USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS FILE B06_quantity_validation';
END
$t$;
