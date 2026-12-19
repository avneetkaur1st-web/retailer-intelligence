-- =============================================================================
-- B01  Stock / product failures (cases B01-B05, B27). Each call fails
--      atomically: the PL/pgSQL error handler rolls the call back to its
--      savepoint, so cases cannot affect each other.
-- Operation: U1 record_sale on BA with:
--   B01 [P2 x "6"]            22023  insufficient stock (available 5.000, requested 6.000)  HINT insufficient_stock
--   B02 [P5 x "1"]            22023  insufficient stock (available 0.000, requested 1.000)  HINT insufficient_stock
--   B03 [P4 x "1"]            22023  product is archived and cannot be sold                 HINT product_inactive
--   B04 [PB x "1"] (BB item)  23503  One or more products were not found in this business.
--   B05 [PZ x "1"] (unknown)  23503  One or more products were not found in this business.
--   B27 [P1 x "1", P2 x "6"]  22023  fails on line 2; P1 must remain 10.000
-- DB after: no change (no sales, lines, counter row, sale movements; stock as fixture)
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
    ('B01', '9a1e5000-0000-4000-8000-000000000411'::uuid,
      '[{"product_id":"9a1e5000-0000-4000-8000-000000000302","quantity":"6"}]'::jsonb,
      '22023'::text, 'Line 1 (TEST-SOAP): insufficient stock (available 5.000, requested 6.000).'::text, 'insufficient_stock'::text),
    ('B02', '9a1e5000-0000-4000-8000-000000000412'::uuid,
      '[{"product_id":"9a1e5000-0000-4000-8000-000000000305","quantity":"1"}]'::jsonb,
      '22023', 'Line 1 (TEST-EMPTY): insufficient stock (available 0.000, requested 1.000).', 'insufficient_stock'),
    ('B03', '9a1e5000-0000-4000-8000-000000000413'::uuid,
      '[{"product_id":"9a1e5000-0000-4000-8000-000000000304","quantity":"1"}]'::jsonb,
      '22023', 'Line 1 (TEST-INACTIVE): product is archived and cannot be sold.', 'product_inactive'),
    ('B04', '9a1e5000-0000-4000-8000-000000000414'::uuid,
      '[{"product_id":"9a1e5000-0000-4000-8000-000000000306","quantity":"1"}]'::jsonb,
      '23503', 'One or more products were not found in this business.', ''),
    ('B05', '9a1e5000-0000-4000-8000-000000000415'::uuid,
      '[{"product_id":"9a1e5000-0000-4000-8000-000000000399","quantity":"1"}]'::jsonb,
      '23503', 'One or more products were not found in this business.', ''),
    ('B27', '9a1e5000-0000-4000-8000-000000000416'::uuid,
      '[{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"1"},{"product_id":"9a1e5000-0000-4000-8000-000000000302","quantity":"6"}]'::jsonb,
      '22023', 'Line 2 (TEST-SOAP): insufficient stock (available 5.000, requested 6.000).', 'insufficient_stock')
  ) AS v(case_id, idem_key, items, exp_state, exp_msg, exp_hint)
  LOOP
    st := NULL; msg := NULL; hn := NULL;
    BEGIN
      PERFORM public.record_sale(c_ba, r.idem_key, 'cash', r.items);
    EXCEPTION WHEN others THEN
      GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT, hn = PG_EXCEPTION_HINT;
    END;
    IF st IS NULL THEN
      RAISE EXCEPTION 'FAIL %: call succeeded; expected % "%"', r.case_id, r.exp_state, r.exp_msg
        USING ERRCODE = 'P0004';
    END IF;
    IF st IS DISTINCT FROM r.exp_state OR msg IS DISTINCT FROM r.exp_msg
       OR COALESCE(hn, '') IS DISTINCT FROM r.exp_hint THEN
      RAISE EXCEPTION 'FAIL %: expected [% | % | %] got [% | % | %]',
        r.case_id, r.exp_state, r.exp_msg, r.exp_hint, st, msg, COALESCE(hn, '')
        USING ERRCODE = 'P0004';
    END IF;
    RAISE NOTICE 'PASS %: % % (hint %)', r.case_id, st, msg, COALESCE(NULLIF(hn, ''), '-');
  END LOOP;
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';

DO $t$
DECLARE
  c_ba constant uuid := '9a1e5000-0000-4000-8000-000000000201';
  chk record;
BEGIN
  FOR chk IN SELECT * FROM (VALUES
    ('B01 no sales in BA', (SELECT count(*) FROM public.sales AS s WHERE s.business_id = c_ba) = 0,
       (SELECT count(*) FROM public.sales AS s WHERE s.business_id = c_ba)::text),
    ('B01 no sale_items in BA', (SELECT count(*) FROM public.sale_items AS si WHERE si.business_id = c_ba) = 0,
       (SELECT count(*) FROM public.sale_items AS si WHERE si.business_id = c_ba)::text),
    ('B01 no invoice counter row for BA', NOT EXISTS (SELECT 1 FROM public.business_invoice_counters AS ic
       WHERE ic.business_id = c_ba), NULL::text),
    ('B01 no sale movements in BA', (SELECT count(*) FROM public.inventory_movements AS m
       WHERE m.business_id = c_ba AND m.movement_type = 'sale') = 0, NULL::text),
    ('B27 P1 untouched by the failed 2-line sale', (SELECT p.current_stock FROM public.products AS p
       WHERE p.id = '9a1e5000-0000-4000-8000-000000000301') = 10.000, NULL::text),
    ('B01 all fixture stock unchanged, never sold', NOT EXISTS (
       SELECT 1 FROM public.products AS p
       JOIN (VALUES ('9a1e5000-0000-4000-8000-000000000301'::uuid, 10.000::numeric),
                    ('9a1e5000-0000-4000-8000-000000000302'::uuid, 5.000),
                    ('9a1e5000-0000-4000-8000-000000000303'::uuid, 2.500),
                    ('9a1e5000-0000-4000-8000-000000000304'::uuid, 3.000),
                    ('9a1e5000-0000-4000-8000-000000000305'::uuid, 0.000),
                    ('9a1e5000-0000-4000-8000-000000000306'::uuid, 10.000),
                    ('9a1e5000-0000-4000-8000-000000000307'::uuid, 2000.000),
                    ('9a1e5000-0000-4000-8000-000000000308'::uuid, 2000.000)) AS e(id, stock)
         ON e.id = p.id
       WHERE p.current_stock <> e.stock OR p.last_sold_at IS NOT NULL), NULL::text)
  ) AS c(label, ok, got)
  LOOP
    IF chk.ok IS NOT TRUE THEN
      RAISE EXCEPTION 'FAIL %: (got %)', chk.label, COALESCE(chk.got, 'NULL') USING ERRCODE = 'P0004';
    END IF;
  END LOOP;
  RAISE NOTICE 'PASS FILE B01_stock_and_product_failures';
END
$t$;
