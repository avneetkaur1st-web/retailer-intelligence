-- =============================================================================
-- F11  Append-only triggers hold even for postgres (owner bypasses grants/RLS)
-- Setup: U1 one sale in BA [P1 x "1"] (key ...04ff)
-- As postgres, each must fail with 42501 and the trigger message:
--   F11a UPDATE sales SET note                        'sales is append-only; updates and deletes are forbidden.'
--   F11b DELETE FROM sales                            (same)
--   F11c UPDATE sales SET created_by = NULL, note     (same: more than created_by changes)
--   F11d UPDATE sale_items SET quantity               'sale_items is append-only; updates and deletes are forbidden.'
--   F11e DELETE FROM sale_items                       (same)
--   F11f UPDATE inventory_movements (the sale row)    'inventory_movements is strictly append-only; updates and deletes are forbidden.'
--   F11g DELETE FROM inventory_movements (sale row)   (same)
-- Allowed: F11h UPDATE sales SET created_by = NULL only (what ON DELETE SET NULL does)
-- Then:    F11i UPDATE sales SET created_by = U1 back  -> refused (OLD.created_by is NULL)
-- Cleanup:   automatic (runner ROLLBACK)
-- =============================================================================

SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;

DO $t$
BEGIN
  PERFORM public.record_sale('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-0000000004ff', 'cash',
    '[{"product_id":"9a1e5000-0000-4000-8000-000000000301","quantity":"1"}]'::jsonb);
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';

DO $t$
DECLARE
  c_ba constant uuid := '9a1e5000-0000-4000-8000-000000000201';
  c_u1 constant uuid := '9a1e5000-0000-4000-8000-000000000101';
  c_sales_msg constant text := 'sales is append-only; updates and deletes are forbidden.';
  c_items_msg constant text := 'sale_items is append-only; updates and deletes are forbidden.';
  c_mv_msg constant text := 'inventory_movements is strictly append-only; updates and deletes are forbidden.';
  v_sale uuid;
  st text;
  msg text;
  i integer;
  v_exp text;
  n integer;
BEGIN
  SELECT s.id INTO v_sale FROM public.sales AS s WHERE s.business_id = c_ba;

  FOR i IN 1..7 LOOP
    st := NULL; msg := NULL;
    BEGIN
      CASE i
        WHEN 1 THEN v_exp := c_sales_msg;
          UPDATE public.sales SET note = 'tampered' WHERE id = v_sale;
        WHEN 2 THEN v_exp := c_sales_msg;
          DELETE FROM public.sales WHERE id = v_sale;
        WHEN 3 THEN v_exp := c_sales_msg;
          UPDATE public.sales SET created_by = NULL, note = 'tampered' WHERE id = v_sale;
        WHEN 4 THEN v_exp := c_items_msg;
          UPDATE public.sale_items SET quantity = 2 WHERE sale_id = v_sale;
        WHEN 5 THEN v_exp := c_items_msg;
          DELETE FROM public.sale_items WHERE sale_id = v_sale;
        WHEN 6 THEN v_exp := c_mv_msg;
          UPDATE public.inventory_movements SET note = 'tampered' WHERE reference_id = v_sale;
        WHEN 7 THEN v_exp := c_mv_msg;
          DELETE FROM public.inventory_movements WHERE reference_id = v_sale;
      END CASE;
    EXCEPTION WHEN others THEN
      GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT;
    END;
    IF st IS DISTINCT FROM '42501' OR msg IS DISTINCT FROM v_exp THEN
      RAISE EXCEPTION 'FAIL F11 case %: expected 42501 %, got % %', i, v_exp, COALESCE(st, 'no error'), msg
        USING ERRCODE = 'P0004';
    END IF;
    RAISE NOTICE 'PASS F11 case %: %', i, msg;
  END LOOP;

  -- F11h: the single allowed change.
  UPDATE public.sales SET created_by = NULL WHERE id = v_sale;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 1 OR (SELECT s.created_by FROM public.sales AS s WHERE s.id = v_sale) IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL F11h: created_by -> NULL should be allowed' USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS F11h: created_by -> NULL allowed';

  -- F11i: cannot set it back.
  st := NULL; msg := NULL;
  BEGIN
    UPDATE public.sales SET created_by = c_u1 WHERE id = v_sale;
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT;
  END;
  IF st IS DISTINCT FROM '42501' OR msg IS DISTINCT FROM c_sales_msg THEN
    RAISE EXCEPTION 'FAIL F11i: got % %', COALESCE(st, 'no error'), msg USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS F11i: created_by cannot be restored';

  IF (SELECT s.note FROM public.sales AS s WHERE s.id = v_sale) IS NOT NULL
     OR (SELECT count(*) FROM public.sale_items AS si WHERE si.sale_id = v_sale) <> 1
     OR (SELECT count(*) FROM public.inventory_movements AS m WHERE m.reference_id = v_sale) <> 1 THEN
    RAISE EXCEPTION 'FAIL F11: data changed by a refused statement' USING ERRCODE = 'P0004';
  END IF;
  RAISE NOTICE 'PASS FILE F11_append_only_triggers';
END
$t$;
