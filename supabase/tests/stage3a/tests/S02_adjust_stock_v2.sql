-- S02_adjust_stock_v2 | adjust_inventory_stock_v2 does exactly what the old function does, once per key
DO $t$
BEGIN
  IF current_setting('plpgsql.check_asserts') IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'plpgsql.check_asserts is off, so ASSERT would check nothing' USING ERRCODE = 'P0004';
  END IF;
  ASSERT current_setting('rtest.harness_txid', true) = txid_current()::text
    AND now() < statement_timestamp() AND current_user = 'postgres', 'run this file through run_tests.sh';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $t$
DECLARE
  c record;
  r jsonb;
  old_result jsonb;
  new_result jsonb;
  v_state text;
  v_msg text;
BEGIN
  FOR c IN
    SELECT * FROM (VALUES
      (1, '9a1e5000-0000-4000-8000-000000000301'::uuid,  3.5::numeric, 'restock',           '  Weekly delivery '),
      (2, '9a1e5000-0000-4000-8000-000000000305'::uuid,  4::numeric,   'restock',           NULL),
      (3, '9a1e5000-0000-4000-8000-000000000304'::uuid,  1::numeric,   'restock',           NULL),
      (4, '9a1e5000-0000-4000-8000-000000000302'::uuid, -5::numeric,   'shrinkage',         ''),
      (5, '9a1e5000-0000-4000-8000-000000000301'::uuid, -2::numeric,   'manual_adjustment', 'Counted again'),
      (6, '9a1e5000-0000-4000-8000-000000000303'::uuid,  1::numeric,   'return',            NULL),
      (7, '9a1e5000-0000-4000-8000-000000000301'::uuid, -999::numeric, 'shrinkage',         NULL),
      (8, '9a1e5000-0000-4000-8000-000000000301'::uuid, -1::numeric,   'restock',           NULL),
      (9, '9a1e5000-0000-4000-8000-000000000301'::uuid,  0::numeric,   'restock',           NULL),
      (10, '9a1e5000-0000-4000-8000-000000000301'::uuid, 1.2345::numeric, 'restock',        NULL),
      (11, '9a1e5000-0000-4000-8000-000000000301'::uuid, 1::numeric,   'sale',              NULL),
      (12, '9a1e5000-0000-4000-8000-000000000301'::uuid, 1::numeric,   'restock',           repeat('x', 501)),
      (13, '9a1e5000-0000-4000-8000-000000000306'::uuid, 1::numeric,   'restock',           NULL)
    ) AS v(n, product_id, delta, kind, note)
  LOOP
    old_result := NULL; new_result := NULL;
    -- The old function first; the custom error undoes it, the variables stay.
    BEGIN
      r := public.adjust_inventory_stock(c.product_id, c.delta, c.kind, c.note);
      old_result := (r - 'movement_id') || jsonb_build_object('product', (SELECT to_jsonb(p) FROM public.products AS p WHERE p.id = c.product_id),
        'movement', (SELECT to_jsonb(m) - ARRAY['id', 'movement_seq', 'idempotency_key'] FROM public.inventory_movements AS m
                     WHERE m.id = (r->>'movement_id')::uuid));
      RAISE EXCEPTION 'undo' USING ERRCODE = 'RTUND';
    EXCEPTION WHEN others THEN
      GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
      IF v_state <> 'RTUND' THEN old_result := jsonb_build_object('error', v_state, 'message', v_msg); END IF;
    END;
    BEGIN
      r := public.adjust_inventory_stock_v2(('9a1e5000-0000-4000-8000-000000000b' || lpad(c.n::text, 2, '0'))::uuid,
                                            c.product_id, c.delta, c.kind, c.note);
      ASSERT r->'replayed' = 'false'::jsonb, 'first call';
      new_result := (r - ARRAY['movement_id', 'replayed']) || jsonb_build_object('product', (SELECT to_jsonb(p) FROM public.products AS p WHERE p.id = c.product_id),
        'movement', (SELECT to_jsonb(m) - ARRAY['id', 'movement_seq', 'idempotency_key'] FROM public.inventory_movements AS m
                     WHERE m.id = (r->>'movement_id')::uuid));
    EXCEPTION WHEN others THEN
      GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
      new_result := jsonb_build_object('error', v_state, 'message', v_msg);
    END;
    ASSERT (new_result ? 'error') = (c.n >= 7), 'case ' || c.n || ': ' || new_result::text;
    ASSERT new_result = old_result, 'case ' || c.n || ': old ' || old_result::text || ' new ' || new_result::text;
  END LOOP;
END
$t$;

DO $t$
DECLARE
  r jsonb;
  r2 jsonb;
  v_state text;
  v_msg text;
  v_hint text;
BEGIN
  r := public.adjust_inventory_stock_v2('9a1e5000-0000-4000-8000-000000000a01', '9a1e5000-0000-4000-8000-000000000301', 5, 'restock', ' Note ');
  r2 := public.adjust_inventory_stock_v2('9a1e5000-0000-4000-8000-000000000a01', '9a1e5000-0000-4000-8000-000000000301', 5.000, 'restock', 'Note');
  ASSERT r2 = r || '{"replayed":true}'::jsonb, 'a retry returns the first result: ' || r2::text;
  ASSERT (SELECT p.current_stock = (r->>'stock_after')::numeric FROM public.products AS p WHERE p.id = '9a1e5000-0000-4000-8000-000000000301'), 'a retry adds nothing';
  ASSERT (SELECT count(*) = 1 FROM public.inventory_movements AS m WHERE m.idempotency_key = '9a1e5000-0000-4000-8000-000000000a01'), 'one movement';
  BEGIN
    PERFORM public.adjust_inventory_stock_v2('9a1e5000-0000-4000-8000-000000000a01', '9a1e5000-0000-4000-8000-000000000301', 6, 'restock', 'Note');
    ASSERT false, 'other quantity: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'This idempotency key%' AND v_hint = 'idempotency_key_conflict', 'other quantity: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.adjust_inventory_stock_v2('9a1e5000-0000-4000-8000-000000000a01', '9a1e5000-0000-4000-8000-000000000301', 5, 'return', 'Note');
    ASSERT false, 'other type: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'This idempotency key%' AND v_hint = 'idempotency_key_conflict', 'other type: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.adjust_inventory_stock_v2('9a1e5000-0000-4000-8000-000000000a01', '9a1e5000-0000-4000-8000-000000000301', 5, 'restock', NULL);
    ASSERT false, 'other note: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'This idempotency key%' AND v_hint = 'idempotency_key_conflict', 'other note: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.adjust_inventory_stock_v2('9a1e5000-0000-4000-8000-000000000a01', '9a1e5000-0000-4000-8000-000000000302', 5, 'restock', 'Note');
    ASSERT false, 'other product: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'This idempotency key%' AND v_hint = 'idempotency_key_conflict', 'other product: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.adjust_inventory_stock_v2(NULL, '9a1e5000-0000-4000-8000-000000000301', 5, 'restock', NULL);
    ASSERT false, 'no key: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_idempotency_key is required.', 'no key: got ' || v_state || ' ' || v_msg;
  END;
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000102","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $t$
DECLARE
  r jsonb;
BEGIN
  r := public.adjust_inventory_stock_v2('9a1e5000-0000-4000-8000-000000000a01', '9a1e5000-0000-4000-8000-000000000306', 5, 'restock', NULL);
  ASSERT r->'replayed' = 'false'::jsonb, 'keys belong to one business';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE S02_adjust_stock_v2';
END
$t$;
