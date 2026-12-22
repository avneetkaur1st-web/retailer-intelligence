-- =============================================================================
-- E07  Table CHECK constraints catch bad rows even if a future bug bypasses
--      record_sale. Runs as postgres (direct inserts, test-only). Each bad row
--      breaks exactly ONE constraint so the reported name is deterministic.
-- Base valid header: BA, seq 900001, 'INV-900001', cash/paid, 10.00/10.00/5.00, 1 line
-- Expected 23514 with constraint:
--   E07a invoice_number 'INV-12345'             sales_invoice_number_format_check
--   E07b cash + 'unpaid'                        sales_payment_invariant_check
--   E07c credit/unpaid/0 with no customer name  sales_credit_requires_customer_check
--   E07d line_count 201                         sales_line_count_check
--   E07e customer_phone '12-34'                 sales_customer_phone_check
--   E07f request_fingerprint 'xyz'              sales_fingerprint_format_check
--   E07g line_total 9.99 for 1 x 10.00          sale_items_line_total_math_check
--   E07h quantity 0 (totals 0)                  sale_items_quantity_check
-- Expected 22023, no constraint name: E07i line pointing at BB's product
--   Needs migration 015: its BEFORE INSERT trigger trg_sale_product_classification
--   refuses this reference before the foreign key is reached (23503 without 015).
-- Catalog check: E07j sale_items_product_business_fk still exists and is validated.
-- Positive control: the base header and a correct line insert fine.
-- Cleanup:   automatic (runner ROLLBACK)
-- =============================================================================

DO $t$
DECLARE
  c_ba constant uuid := '9a1e5000-0000-4000-8000-000000000201';
  c_sale constant uuid := '9a1e5000-0000-4000-8000-0000000004f0';
  r record;
  st text;
  cn text;
BEGIN
  -- Positive control: a valid header + line.
  INSERT INTO public.sales (id, business_id, invoice_seq, invoice_number, idempotency_key, request_fingerprint,
    payment_method, payment_status, total_amount, amount_paid, total_cost, line_count)
  VALUES (c_sale, c_ba, 900001, 'INV-900001', '9a1e5000-0000-4000-8000-0000000004f1', repeat('a', 64),
    'cash', 'paid', 10.00, 10.00, 5.00, 1);
  INSERT INTO public.sale_items (sale_id, business_id, line_number, product_id, sku_snapshot,
    product_name_snapshot, unit_label_snapshot, quantity, unit_price, unit_cost, line_total, line_cost)
  VALUES (c_sale, c_ba, 1, '9a1e5000-0000-4000-8000-000000000302', 'TEST-SOAP', 'Test Soap', 'units',
    1.000, 10.00, 5.00, 10.00, 5.00);
  RAISE NOTICE 'PASS E07 control: valid header and line accepted';

  FOR r IN SELECT * FROM (VALUES
    ('E07a', 900002::bigint, 'INV-12345'::text, 'cash'::text, 'paid'::text, 10.00::numeric, 10.00::numeric,
      1, NULL::text, NULL::text, repeat('a', 64), 'sales_invoice_number_format_check'::text),
    ('E07b', 900003, 'INV-900003', 'cash', 'unpaid', 10.00, 10.00, 1, NULL, NULL, repeat('a', 64),
      'sales_payment_invariant_check'),
    ('E07c', 900004, 'INV-900004', 'credit', 'unpaid', 10.00, 0.00, 1, NULL, NULL, repeat('a', 64),
      'sales_credit_requires_customer_check'),
    ('E07d', 900005, 'INV-900005', 'cash', 'paid', 10.00, 10.00, 201, NULL, NULL, repeat('a', 64),
      'sales_line_count_check'),
    ('E07e', 900006, 'INV-900006', 'cash', 'paid', 10.00, 10.00, 1, NULL, '12-34', repeat('a', 64),
      'sales_customer_phone_check'),
    ('E07f', 900007, 'INV-900007', 'cash', 'paid', 10.00, 10.00, 1, NULL, NULL, 'xyz',
      'sales_fingerprint_format_check')
  ) AS v(case_id, seq, inv, method, pstatus, total, paid, lines, cust_name, cust_phone, fp, exp_cn)
  LOOP
    st := NULL; cn := NULL;
    BEGIN
      INSERT INTO public.sales (business_id, invoice_seq, invoice_number, idempotency_key, request_fingerprint,
        payment_method, payment_status, total_amount, amount_paid, total_cost, line_count,
        customer_name, customer_phone)
      VALUES (c_ba, r.seq, r.inv, gen_random_uuid(), r.fp, r.method, r.pstatus, r.total, r.paid, 5.00, r.lines,
        r.cust_name, r.cust_phone);
    EXCEPTION WHEN others THEN
      GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, cn = CONSTRAINT_NAME;
    END;
    IF st IS DISTINCT FROM '23514' OR cn IS DISTINCT FROM r.exp_cn THEN
      RAISE EXCEPTION 'FAIL %: expected 23514 %, got % %', r.case_id, r.exp_cn, COALESCE(st, 'no error'), cn
        USING ERRCODE = 'P0004';
    END IF;
    RAISE NOTICE 'PASS %: 23514 %', r.case_id, cn;
  END LOOP;

  FOR r IN SELECT * FROM (VALUES
    ('E07g', 2::smallint, '9a1e5000-0000-4000-8000-000000000301'::uuid, 1.000::numeric, 10.00::numeric,
      9.99::numeric, '23514'::text, 'sale_items_line_total_math_check'::text),
    ('E07h', 3::smallint, '9a1e5000-0000-4000-8000-000000000303'::uuid, 0.000, 10.00, 0.00,
      '23514', 'sale_items_quantity_check'),
    ('E07i', 4::smallint, '9a1e5000-0000-4000-8000-000000000306'::uuid, 1.000, 10.00, 10.00,
      '22023', '')
  ) AS v(case_id, line_no, pid, qty, price, ltotal, exp_st, exp_cn)
  LOOP
    st := NULL; cn := NULL;
    BEGIN
      INSERT INTO public.sale_items (sale_id, business_id, line_number, product_id, sku_snapshot,
        product_name_snapshot, unit_label_snapshot, quantity, unit_price, unit_cost, line_total, line_cost)
      VALUES (c_sale, c_ba, r.line_no, r.pid, 'TEST-X', 'Test X', 'units', r.qty, r.price, 0.00, r.ltotal, 0.00);
    EXCEPTION WHEN others THEN
      GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, cn = CONSTRAINT_NAME;
    END;
    IF st IS DISTINCT FROM r.exp_st OR cn IS DISTINCT FROM r.exp_cn THEN
      RAISE EXCEPTION 'FAIL %: expected % %, got % %', r.case_id, r.exp_st, r.exp_cn, COALESCE(st, 'no error'), cn
        USING ERRCODE = 'P0004';
    END IF;
    RAISE NOTICE 'PASS %: % %', r.case_id, st, cn;
  END LOOP;

  -- E07j: E07i no longer reaches the foreign key, so confirm that it is still there.
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint AS c
    WHERE c.conrelid = 'public.sale_items'::regclass
      AND c.confrelid = 'public.products'::regclass
      AND c.conname = 'sale_items_product_business_fk'
      AND c.contype = 'f'
      AND c.convalidated
  ) THEN
    RAISE EXCEPTION 'FAIL E07j: sale_items_product_business_fk is missing or not validated'
      USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS E07j: sale_items_product_business_fk exists and is validated';

  RAISE NOTICE 'PASS FILE E07_constraint_backstop';
END
$t$;
