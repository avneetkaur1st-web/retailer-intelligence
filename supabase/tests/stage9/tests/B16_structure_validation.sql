-- =============================================================================
-- B16  Cart structure validation (cases B16-B19). All 22023, no HINT.
--   B16 product_id "xyz"            'Line 1: product_id is not a valid UUID.'
--   B16 product_id missing          'Line 1: product_id and quantity are required.'
--   B17 P1 twice                    'Line 2: the same product appears more than once; combine the quantities.'
--   B18 201 elements                'A sale must contain between 1 and 200 lines.'
--       (count is checked before any product lookup, so no products needed)
--   B19 []                          'A sale must contain between 1 and 200 lines.'
--   B19 {}  (object, not array)     'p_items must be a JSON array.'
--   B19 NULL                        'p_items must be a JSON array.'
--   B19 [1]                         'Line 1: each item must be a JSON object.'
-- DB after: no change.
-- Cleanup:   automatic (runner ROLLBACK)
-- =============================================================================

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;

DO $t$
DECLARE
  c_ba constant uuid := '9a1e5000-0000-4000-8000-000000000201';
  v_201 jsonb;
  r record;
  st text;
  msg text;
  hn text;
BEGIN
  SELECT jsonb_agg(jsonb_build_object(
           'product_id', '9a1e5000-0000-4000-8001-' || lpad(to_hex(g.n), 12, '0'),
           'quantity', '1') ORDER BY g.n)
  INTO v_201
  FROM generate_series(1, 201) AS g(n);

  FOR r IN SELECT * FROM (VALUES
    ('B16 bad uuid', '[{"product_id":"xyz","quantity":"1"}]'::jsonb,
      'Line 1: product_id is not a valid UUID.'::text),
    ('B16 missing product_id', '[{"quantity":"1"}]'::jsonb,
      'Line 1: product_id and quantity are required.'),
    ('B17 duplicate product', '[{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"1"},{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"2"}]'::jsonb,
      'Line 2: the same product appears more than once; combine the quantities.'),
    ('B18 201 lines', v_201,
      'A sale must contain between 1 and 200 lines.'),
    ('B19 empty array', '[]'::jsonb,
      'A sale must contain between 1 and 200 lines.'),
    ('B19 object not array', '{}'::jsonb,
      'p_items must be a JSON array.'),
    ('B19 NULL items', NULL::jsonb,
      'p_items must be a JSON array.'),
    ('B19 non-object element', '[1]'::jsonb,
      'Line 1: each item must be a JSON object.')
  ) AS v(case_id, items, exp_msg)
  LOOP
    st := NULL; msg := NULL; hn := NULL;
    BEGIN
      PERFORM public.record_sale(c_ba, '9a1e5000-0000-4000-8000-000000000422', 'cash', r.items);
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
     OR EXISTS (SELECT 1 FROM public.business_invoice_counters AS ic WHERE ic.business_id = c_ba) THEN
    RAISE EXCEPTION 'FAIL B16: database changed after validation failures' USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS FILE B16_structure_validation';
END
$t$;
