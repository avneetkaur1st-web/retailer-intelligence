-- =============================================================================
-- D02  Same idempotency key + a DIFFERENT request = conflict
--      (cases D02, D03a-f, D04, D05g)
--
-- request_fingerprint = sha256 of: business_id, payment_method (trimmed,
-- lower-cased), customer_name (ends trimmed, blank -> NULL; case and inner
-- spaces significant), customer_phone (spaces ( ) - removed, blank -> NULL;
-- '+' and country code significant), note (ends trimmed, blank -> NULL),
-- items as [product_id, quantity::numeric(12,3)] IN CART ORDER.
--
-- Base A (key ...0491): 'cash', [P1 x "1"], name 'Ravi', phone '9876543210', note 'n1'
-- Base B (key ...0492): 'cash', [P1 x "1", P2 x "1"]
-- Each variant below expects:
--   22023 'This idempotency key was already used for a different sale.'
--   HINT idempotency_key_conflict
--   D02  base A with quantity "2"
--   D03a base A with method 'upi'
--   D03b base A with name 'Asha'
--   D03c base A with name 'ravi' (case differs)
--   D03d base A with phone '9876500000' (different number)
--   D03e base A with no phone (NULL)
--   D03f base A with note 'n2'
--   D05g base A with phone '+919876543210' (country code not normalised)
--   D04  base B with lines reordered [P2, P1]
-- DB after: exactly 2 sales, counter 2, P1 8.000, P2 4.000, 3 sale movements.
-- Cleanup:   automatic (runner ROLLBACK)
-- =============================================================================

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;

DO $t$
DECLARE
  c_ba constant uuid := '9a1e5000-0000-4000-8000-000000000201';
  c_key_a constant uuid := '9a1e5000-0000-4000-8000-000000000491';
  c_key_b constant uuid := '9a1e5000-0000-4000-8000-000000000492';
  c_p1_1 constant jsonb := '[{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"1"}]';
  c_msg constant text := 'This idempotency key was already used for a different sale.';
  v_r jsonb;
  r record;
  st text;
  msg text;
  hn text;
BEGIN
  v_r := public.record_sale(c_ba, c_key_a, 'cash', c_p1_1, 'Ravi', '9876543210', 'n1');
  IF (v_r->>'replayed')::boolean IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'FAIL D02: base A should be a new sale' USING ERRCODE = 'P0004';
  END IF;
  v_r := public.record_sale(c_ba, c_key_b, 'cash',
    '[{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"1"},{"product_id":"9a1e5000-0000-4000-8000-000000000302","quantity":"1"}]'::jsonb);
  IF (v_r->>'replayed')::boolean IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'FAIL D02: base B should be a new sale' USING ERRCODE = 'P0004';
  END IF;

  FOR r IN SELECT * FROM (VALUES
    ('D02 quantity 2',        c_key_a, 'cash'::text,
      '[{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"2"}]'::jsonb,
      'Ravi'::text, '9876543210'::text, 'n1'::text),
    ('D03a method upi',       c_key_a, 'upi',  c_p1_1, 'Ravi', '9876543210', 'n1'),
    ('D03b name Asha',        c_key_a, 'cash', c_p1_1, 'Asha', '9876543210', 'n1'),
    ('D03c name case ravi',   c_key_a, 'cash', c_p1_1, 'ravi', '9876543210', 'n1'),
    ('D03d different phone',  c_key_a, 'cash', c_p1_1, 'Ravi', '9876500000', 'n1'),
    ('D03e phone absent',     c_key_a, 'cash', c_p1_1, 'Ravi', NULL,         'n1'),
    ('D03f note n2',          c_key_a, 'cash', c_p1_1, 'Ravi', '9876543210', 'n2'),
    ('D05g phone +91 prefix', c_key_a, 'cash', c_p1_1, 'Ravi', '+919876543210', 'n1'),
    ('D04 lines reordered',   c_key_b, 'cash',
      '[{"product_id":"9a1e5000-0000-4000-8000-000000000302","quantity":"1"},{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"1"}]'::jsonb,
      NULL, NULL, NULL)
  ) AS v(case_id, idem_key, method, items, cust_name, cust_phone, note)
  LOOP
    st := NULL; msg := NULL; hn := NULL;
    BEGIN
      PERFORM public.record_sale(c_ba, r.idem_key, r.method, r.items, r.cust_name, r.cust_phone, r.note);
    EXCEPTION WHEN others THEN
      GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT, hn = PG_EXCEPTION_HINT;
    END;
    IF st IS DISTINCT FROM '22023' OR msg IS DISTINCT FROM c_msg OR hn IS DISTINCT FROM 'idempotency_key_conflict' THEN
      RAISE EXCEPTION 'FAIL %: expected [22023 | % | idempotency_key_conflict] got [% | % | %]',
        r.case_id, c_msg, COALESCE(st, 'no error (replayed or new sale)'), msg, hn USING ERRCODE = 'P0004';
    END IF;
    RAISE NOTICE 'PASS %: conflict detected', r.case_id;
  END LOOP;
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';

DO $t$
DECLARE
  c_ba constant uuid := '9a1e5000-0000-4000-8000-000000000201';
BEGIN
  IF (SELECT count(*) FROM public.sales AS s WHERE s.business_id = c_ba) <> 2
     OR (SELECT ic.last_invoice_seq FROM public.business_invoice_counters AS ic WHERE ic.business_id = c_ba) IS DISTINCT FROM 2
     OR (SELECT p.current_stock FROM public.products AS p WHERE p.id = '9a1e5000-0000-4000-8000-000000000301') IS DISTINCT FROM 8.000
     OR (SELECT p.current_stock FROM public.products AS p WHERE p.id = '9a1e5000-0000-4000-8000-000000000302') IS DISTINCT FROM 4.000
     OR (SELECT count(*) FROM public.inventory_movements AS m WHERE m.business_id = c_ba AND m.movement_type = 'sale') <> 3 THEN
    RAISE EXCEPTION 'FAIL D02: conflicts changed the database (expected 2 sales, counter 2, P1 8.000, P2 4.000, 3 movements)'
      USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS FILE D02_conflicting_requests';
END
$t$;
