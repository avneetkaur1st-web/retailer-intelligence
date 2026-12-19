-- =============================================================================
-- F10  A retailer cannot fake a sale by editing stock or the movement ledger
-- As U1 (authenticated), each must fail with 42501:
--   UPDATE products SET current_stock         'permission denied for table products'
--   UPDATE products SET last_sold_at          'permission denied for table products'
--   INSERT inventory_movements ('sale')       'permission denied for table inventory_movements'
--   UPDATE inventory_movements                'permission denied for table inventory_movements'
--   DELETE inventory_movements                'permission denied for table inventory_movements'
-- DB after: P1 stock 10.000, last_sold_at NULL, movements unchanged.
-- Cleanup:   automatic (runner ROLLBACK)
-- =============================================================================

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;

DO $t$
DECLARE
  c_ba constant uuid := '9a1e5000-0000-4000-8000-000000000201';
  c_p1 constant uuid := '9a1e5000-0000-4000-8000-000000000301';
  st text;
  msg text;
  i integer;
  v_tbl text;
BEGIN
  FOR i IN 1..5 LOOP
    st := NULL; msg := NULL;
    BEGIN
      CASE i
        WHEN 1 THEN v_tbl := 'products';
          UPDATE public.products SET current_stock = 1 WHERE id = c_p1;
        WHEN 2 THEN v_tbl := 'products';
          UPDATE public.products SET last_sold_at = now() WHERE id = c_p1;
        WHEN 3 THEN v_tbl := 'inventory_movements';
          INSERT INTO public.inventory_movements (business_id, product_id, movement_type, quantity_delta,
            stock_before, stock_after, unit_cost_snapshot, note)
          VALUES (c_ba, c_p1, 'sale', -1, 10, 9, 40.00, 'fake sale');
        WHEN 4 THEN v_tbl := 'inventory_movements';
          UPDATE public.inventory_movements SET note = 'tampered' WHERE product_id = c_p1;
        WHEN 5 THEN v_tbl := 'inventory_movements';
          DELETE FROM public.inventory_movements WHERE product_id = c_p1;
      END CASE;
    EXCEPTION WHEN others THEN
      GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT;
    END;
    IF st IS DISTINCT FROM '42501' OR msg IS DISTINCT FROM 'permission denied for table ' || v_tbl THEN
      RAISE EXCEPTION 'FAIL F10 statement %: got % %', i, COALESCE(st, 'no error'), msg USING ERRCODE = 'P0004';
    END IF;
    RAISE NOTICE 'PASS F10.%: refused (%)', i, msg;
  END LOOP;
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';

DO $t$
DECLARE
  c_p1 constant uuid := '9a1e5000-0000-4000-8000-000000000301';
BEGIN
  IF (SELECT p.current_stock FROM public.products AS p WHERE p.id = c_p1) IS DISTINCT FROM 10.000
     OR (SELECT p.last_sold_at FROM public.products AS p WHERE p.id = c_p1) IS NOT NULL
     OR (SELECT count(*) FROM public.inventory_movements AS m WHERE m.product_id = c_p1) <> 1
     OR (SELECT m.note FROM public.inventory_movements AS m WHERE m.product_id = c_p1) IS DISTINCT FROM 'Test fixture initial import' THEN
    RAISE EXCEPTION 'FAIL F10: stock or ledger changed' USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS FILE F10_stock_and_movement_writes';
END
$t$;
