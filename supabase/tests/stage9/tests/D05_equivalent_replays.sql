-- =============================================================================
-- D05  Equivalent representations of the SAME request = replay (D05a-f)
--
-- Base (key ...04a1): 'cash', [P1 x "1"], name 'Ravi', phone '98765 43210', note NULL
-- Each variant changes ONE thing in a way that normalises to the same
-- fingerprint, so it must return replayed=true with the base sale_id:
--   D05a quantity "1.000" / "1.0" / "1.0000" / JSON number 1 / " 1 " / "1e0"
--   D05b method ' CASH ' / 'Cash'
--   D05c product_id in upper case
--   D05d phone '(98765)-43210' / '9876543210'
--   D05e name '  Ravi ' ; note '' ; note '   '
--   D05f extra item field "price" (ignored)
-- DB after: 1 sale, counter 1, P1 9.000, 1 sale movement,
--           stored phone '9876543210'.
-- Cleanup:   automatic (runner ROLLBACK)
-- =============================================================================

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;

DO $t$
DECLARE
  c_ba constant uuid := '9a1e5000-0000-4000-8000-000000000201';
  c_key constant uuid := '9a1e5000-0000-4000-8000-0000000004a1';
  c_p1 constant text := '9a1e5000-0000-4000-8000-000000000301';
  v_base jsonb;
  v_r jsonb;
  r record;
BEGIN
  v_base := public.record_sale(c_ba, c_key, 'cash',
    jsonb_build_array(jsonb_build_object('product_id', c_p1, 'quantity', '1')),
    'Ravi', '98765 43210', NULL);
  IF (v_base->>'replayed')::boolean IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'FAIL D05: base should be a new sale' USING ERRCODE = 'P0004';
  END IF;

  FOR r IN SELECT * FROM (VALUES
    ('D05a qty "1.000"',   'cash'::text,   c_p1,        '"1.000"'::jsonb,  'Ravi'::text, '98765 43210'::text, NULL::text, NULL::jsonb),
    ('D05a qty "1.0"',     'cash',         c_p1,        '"1.0"'::jsonb,    'Ravi', '98765 43210', NULL, NULL),
    ('D05a qty "1.0000"',  'cash',         c_p1,        '"1.0000"'::jsonb, 'Ravi', '98765 43210', NULL, NULL),
    ('D05a qty number 1',  'cash',         c_p1,        '1'::jsonb,        'Ravi', '98765 43210', NULL, NULL),
    ('D05a qty " 1 "',     'cash',         c_p1,        '" 1 "'::jsonb,    'Ravi', '98765 43210', NULL, NULL),
    ('D05a qty "1e0"',     'cash',         c_p1,        '"1e0"'::jsonb,    'Ravi', '98765 43210', NULL, NULL),
    ('D05b method " CASH "', ' CASH ',     c_p1,        '"1"'::jsonb,      'Ravi', '98765 43210', NULL, NULL),
    ('D05b method "Cash"', 'Cash',         c_p1,        '"1"'::jsonb,      'Ravi', '98765 43210', NULL, NULL),
    ('D05c upper-case product_id', 'cash', upper(c_p1), '"1"'::jsonb,      'Ravi', '98765 43210', NULL, NULL),
    ('D05d phone "(98765)-43210"', 'cash', c_p1,        '"1"'::jsonb,      'Ravi', '(98765)-43210', NULL, NULL),
    ('D05d phone "9876543210"',    'cash', c_p1,        '"1"'::jsonb,      'Ravi', '9876543210', NULL, NULL),
    ('D05e name "  Ravi "',        'cash', c_p1,        '"1"'::jsonb,      '  Ravi ', '98765 43210', NULL, NULL),
    ('D05e note ""',               'cash', c_p1,        '"1"'::jsonb,      'Ravi', '98765 43210', '', NULL),
    ('D05e note "   "',            'cash', c_p1,        '"1"'::jsonb,      'Ravi', '98765 43210', '   ', NULL),
    ('D05f extra "price" field',   'cash', c_p1,        '"1"'::jsonb,      'Ravi', '98765 43210', NULL, '{"price":1}'::jsonb)
  ) AS v(case_id, method, pid, qty, cust_name, cust_phone, note, extra)
  LOOP
    v_r := public.record_sale(c_ba, c_key, r.method,
      jsonb_build_array(jsonb_build_object('product_id', r.pid, 'quantity', r.qty) || COALESCE(r.extra, '{}'::jsonb)),
      r.cust_name, r.cust_phone, r.note);
    IF (v_r->>'replayed')::boolean IS DISTINCT FROM true OR v_r->>'sale_id' IS DISTINCT FROM v_base->>'sale_id' THEN
      RAISE EXCEPTION 'FAIL %: expected replay of %, got %', r.case_id, v_base->>'sale_id', v_r USING ERRCODE = 'P0004';
    END IF;
    RAISE NOTICE 'PASS %: replayed', r.case_id;
  END LOOP;
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';

DO $t$
DECLARE
  c_ba constant uuid := '9a1e5000-0000-4000-8000-000000000201';
BEGIN
  IF (SELECT count(*) FROM public.sales AS s WHERE s.business_id = c_ba) <> 1
     OR (SELECT ic.last_invoice_seq FROM public.business_invoice_counters AS ic WHERE ic.business_id = c_ba) IS DISTINCT FROM 1
     OR (SELECT p.current_stock FROM public.products AS p WHERE p.id = '9a1e5000-0000-4000-8000-000000000301') IS DISTINCT FROM 9.000
     OR (SELECT count(*) FROM public.inventory_movements AS m WHERE m.business_id = c_ba AND m.movement_type = 'sale') <> 1
     OR (SELECT s.customer_phone FROM public.sales AS s WHERE s.business_id = c_ba) IS DISTINCT FROM '9876543210' THEN
    RAISE EXCEPTION 'FAIL D05: replays changed the database (expected 1 sale, counter 1, P1 9.000, 1 movement, phone 9876543210)'
      USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS FILE D05_equivalent_replays';
END
$t$;
