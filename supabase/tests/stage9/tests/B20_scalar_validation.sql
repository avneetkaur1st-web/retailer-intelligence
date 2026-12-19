-- =============================================================================
-- B20  Scalar argument validation (cases B20-B23). All 22023, no HINT.
--   B20 credit, name '   '           'Credit (khata) sales require a customer name.'
--   B21 method 'cheque'               'payment_method must be one of cash, upi, card, credit.'
--   B21 method NULL                   (same)
--   B22 name of 121 characters        'Customer name must be 120 characters or fewer.'
--   B22 phone '12345' (5 digits)      'Customer phone must contain 6 to 15 digits.'
--   B22 phone '98765.43210' (dot)     'Customer phone must contain 6 to 15 digits.'
--   B22 note of 301 characters        'Sale note must be 300 characters or fewer.'
--   B23 p_business_id NULL            'p_business_id and p_idempotency_key are required.'
--   B23 p_idempotency_key NULL        (same)
-- Every call uses a valid cart [P1 x "1"] so only the scalar argument is wrong.
-- DB after: no change.
-- Cleanup:   automatic (runner ROLLBACK)
-- =============================================================================

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;

DO $t$
DECLARE
  c_ba constant uuid := '9a1e5000-0000-4000-8000-000000000201';
  c_key constant uuid := '9a1e5000-0000-4000-8000-000000000423';
  c_items constant jsonb := '[{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"1"}]';
  c_method_msg constant text := 'payment_method must be one of cash, upi, card, credit.';
  c_phone_msg constant text := 'Customer phone must contain 6 to 15 digits.';
  c_req_msg constant text := 'p_business_id and p_idempotency_key are required.';
  r record;
  st text;
  msg text;
  hn text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('B20 credit blank name', c_ba, c_key, 'credit'::text, '   '::text, NULL::text, NULL::text,
      'Credit (khata) sales require a customer name.'::text),
    ('B21 method cheque', c_ba, c_key, 'cheque', NULL, NULL, NULL, c_method_msg),
    ('B21 method NULL', c_ba, c_key, NULL, NULL, NULL, NULL, c_method_msg),
    ('B22 name 121 chars', c_ba, c_key, 'cash', repeat('n', 121), NULL, NULL,
      'Customer name must be 120 characters or fewer.'),
    ('B22 phone 5 digits', c_ba, c_key, 'cash', NULL, '12345', NULL, c_phone_msg),
    ('B22 phone with dot', c_ba, c_key, 'cash', NULL, '98765.43210', NULL, c_phone_msg),
    ('B22 note 301 chars', c_ba, c_key, 'cash', NULL, NULL, repeat('x', 301),
      'Sale note must be 300 characters or fewer.'),
    ('B23 business NULL', NULL::uuid, c_key, 'cash', NULL, NULL, NULL, c_req_msg),
    ('B23 key NULL', c_ba, NULL::uuid, 'cash', NULL, NULL, NULL, c_req_msg)
  ) AS v(case_id, biz, idem_key, method, cust_name, cust_phone, note, exp_msg)
  LOOP
    st := NULL; msg := NULL; hn := NULL;
    BEGIN
      PERFORM public.record_sale(r.biz, r.idem_key, r.method, c_items, r.cust_name, r.cust_phone, r.note);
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
    RAISE EXCEPTION 'FAIL B20: database changed after validation failures' USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS FILE B20_scalar_validation';
END
$t$;
