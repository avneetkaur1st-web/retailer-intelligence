-- =============================================================================
-- F08  Clients cannot write sales / sale_items / counters directly
-- Setup: U1 makes one real sale in BA (key ...04fd) so UPDATE/DELETE have a target.
-- As U1 (authenticated) and as service_role, each statement below must fail
-- with 42501 'permission denied for table <name>':
--   INSERT / UPDATE / DELETE / TRUNCATE on sales, sale_items,
--   business_invoice_counters
-- DB after: 1 sale, 1 line, counter 1, unchanged.
-- Cleanup:   automatic (runner ROLLBACK)
-- =============================================================================

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;

DO $t$
BEGIN
  PERFORM public.record_sale('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-0000000004fd', 'cash',
    '[{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"1"}]'::jsonb);
END
$t$;

DO $t$
DECLARE
  c_ba constant uuid := '9a1e5000-0000-4000-8000-000000000201';
  st text;
  msg text;
  i integer;
  v_tbl text;
BEGIN
  FOR i IN 1..12 LOOP
    st := NULL; msg := NULL;
    BEGIN
      CASE i
        WHEN 1 THEN v_tbl := 'sales';
          INSERT INTO public.sales (business_id, invoice_seq, invoice_number, idempotency_key, request_fingerprint,
            payment_method, payment_status, total_amount, amount_paid, total_cost, line_count)
          VALUES (c_ba, 99, 'INV-000099', gen_random_uuid(), repeat('a', 64), 'cash', 'paid', 1, 1, 1, 1);
        WHEN 2 THEN v_tbl := 'sales';
          UPDATE public.sales SET note = 'tampered' WHERE business_id = c_ba;
        WHEN 3 THEN v_tbl := 'sales';
          DELETE FROM public.sales WHERE business_id = c_ba;
        WHEN 4 THEN v_tbl := 'sales';
          TRUNCATE public.sales;
        WHEN 5 THEN v_tbl := 'sale_items';
          INSERT INTO public.sale_items (sale_id, business_id, line_number, product_id, sku_snapshot,
            product_name_snapshot, unit_label_snapshot, quantity, unit_price, unit_cost, line_total, line_cost)
          SELECT s.id, c_ba, 2, '9a1e5000-0000-4000-8000-000000000302', 'X', 'X', 'units', 1, 1, 1, 1, 1
          FROM public.sales AS s WHERE s.business_id = c_ba;
        WHEN 6 THEN v_tbl := 'sale_items';
          UPDATE public.sale_items SET quantity = 2 WHERE business_id = c_ba;
        WHEN 7 THEN v_tbl := 'sale_items';
          DELETE FROM public.sale_items WHERE business_id = c_ba;
        WHEN 8 THEN v_tbl := 'sale_items';
          TRUNCATE public.sale_items;
        WHEN 9 THEN v_tbl := 'business_invoice_counters';
          INSERT INTO public.business_invoice_counters (business_id) VALUES ('9a1e5000-0000-4000-8000-000000000203');
        WHEN 10 THEN v_tbl := 'business_invoice_counters';
          UPDATE public.business_invoice_counters SET last_invoice_seq = 0 WHERE business_id = c_ba;
        WHEN 11 THEN v_tbl := 'business_invoice_counters';
          DELETE FROM public.business_invoice_counters WHERE business_id = c_ba;
        WHEN 12 THEN v_tbl := 'business_invoice_counters';
          TRUNCATE public.business_invoice_counters;
      END CASE;
    EXCEPTION WHEN others THEN
      GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT;
    END;
    IF st IS DISTINCT FROM '42501' OR msg IS DISTINCT FROM 'permission denied for table ' || v_tbl THEN
      RAISE EXCEPTION 'FAIL F08 authenticated statement %: got % %', i, COALESCE(st, 'no error'), msg
        USING ERRCODE = 'P0004';
    END IF;
  END LOOP;
  RAISE NOTICE 'PASS F08.1: 12 direct writes refused for authenticated';
END
$t$;

SET LOCAL request.jwt.claims = '';
SET LOCAL ROLE service_role;

DO $t$
DECLARE
  c_ba constant uuid := '9a1e5000-0000-4000-8000-000000000201';
  st text;
  msg text;
  i integer;
  v_tbl text;
BEGIN
  FOR i IN 1..9 LOOP
    st := NULL; msg := NULL;
    BEGIN
      CASE i
        WHEN 1 THEN v_tbl := 'sales';
          INSERT INTO public.sales (business_id, invoice_seq, invoice_number, idempotency_key, request_fingerprint,
            payment_method, payment_status, total_amount, amount_paid, total_cost, line_count)
          VALUES (c_ba, 99, 'INV-000099', gen_random_uuid(), repeat('a', 64), 'cash', 'paid', 1, 1, 1, 1);
        WHEN 2 THEN v_tbl := 'sales';
          UPDATE public.sales SET note = 'tampered' WHERE business_id = c_ba;
        WHEN 3 THEN v_tbl := 'sales';
          DELETE FROM public.sales WHERE business_id = c_ba;
        WHEN 4 THEN v_tbl := 'sale_items';
          UPDATE public.sale_items SET quantity = 2 WHERE business_id = c_ba;
        WHEN 5 THEN v_tbl := 'sale_items';
          DELETE FROM public.sale_items WHERE business_id = c_ba;
        WHEN 6 THEN v_tbl := 'sale_items';
          TRUNCATE public.sale_items;
        WHEN 7 THEN v_tbl := 'business_invoice_counters';
          UPDATE public.business_invoice_counters SET last_invoice_seq = 0 WHERE business_id = c_ba;
        WHEN 8 THEN v_tbl := 'business_invoice_counters';
          DELETE FROM public.business_invoice_counters WHERE business_id = c_ba;
        WHEN 9 THEN v_tbl := 'business_invoice_counters';
          INSERT INTO public.business_invoice_counters (business_id) VALUES ('9a1e5000-0000-4000-8000-000000000203');
      END CASE;
    EXCEPTION WHEN others THEN
      GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT;
    END;
    IF st IS DISTINCT FROM '42501' OR msg IS DISTINCT FROM 'permission denied for table ' || v_tbl THEN
      RAISE EXCEPTION 'FAIL F08 service_role statement %: got % %', i, COALESCE(st, 'no error'), msg
        USING ERRCODE = 'P0004';
    END IF;
  END LOOP;
  RAISE NOTICE 'PASS F08.2: 9 direct writes refused for service_role';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';

DO $t$
DECLARE
  c_ba constant uuid := '9a1e5000-0000-4000-8000-000000000201';
BEGIN
  IF (SELECT count(*) FROM public.sales AS s WHERE s.business_id = c_ba) <> 1
     OR (SELECT count(*) FROM public.sale_items AS si WHERE si.business_id = c_ba) <> 1
     OR (SELECT s.note FROM public.sales AS s WHERE s.business_id = c_ba) IS NOT NULL
     OR (SELECT ic.last_invoice_seq FROM public.business_invoice_counters AS ic WHERE ic.business_id = c_ba) IS DISTINCT FROM 1
     OR EXISTS (SELECT 1 FROM public.business_invoice_counters AS ic
                WHERE ic.business_id = '9a1e5000-0000-4000-8000-000000000203') THEN
    RAISE EXCEPTION 'FAIL F08: a refused write changed data' USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS FILE F08_direct_writes';
END
$t$;
