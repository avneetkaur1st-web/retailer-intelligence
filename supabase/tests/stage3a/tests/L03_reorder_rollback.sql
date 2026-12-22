-- L03_reorder_rollback | failed and undone reorder changes leave nothing behind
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
  v_id uuid;
  v_before text;
  v_state text;
  v_msg text;
BEGIN
  v_before := md5(jsonb_build_object(
    'reorders', (SELECT jsonb_agg(to_jsonb(q) ORDER BY q.id) FROM public.reorder_queue_items AS q),
    'movements', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.inventory_movements AS m),
    'products', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.products AS p),
    'costs', (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM public.product_cost_changes AS c)
  )::text);
  -- The whole life of a reorder in one transaction part that is undone at its end.
  BEGIN
    v_id := (public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', 4, NULL)->>'id')::uuid;
    PERFORM public.amend_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'queued', 5, 'Changed');
    PERFORM public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'queued', 'ordered');
    PERFORM public.receive_reorder_item(v_id, 5, NULL);
    ASSERT (SELECT p.current_stock = 15 FROM public.products AS p WHERE p.id = '9a1e5000-0000-4000-8000-000000000301'), 'received before the undo';
    RAISE EXCEPTION 'undo' USING ERRCODE = 'RTUND';
  EXCEPTION WHEN SQLSTATE 'RTUND' THEN NULL;
  END;
  ASSERT v_before = md5(jsonb_build_object(
    'reorders', (SELECT jsonb_agg(to_jsonb(q) ORDER BY q.id) FROM public.reorder_queue_items AS q),
    'movements', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.inventory_movements AS m),
    'products', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.products AS p),
    'costs', (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM public.product_cost_changes AS c)
  )::text), 'an undone life leaves something behind';

  -- A duplicate also undoes what came before it in the same part.
  BEGIN
    PERFORM public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', 4, NULL);
    PERFORM public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', 4, NULL);
    ASSERT false, 'duplicate: was not refused';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  ASSERT v_before = md5(jsonb_build_object(
    'reorders', (SELECT jsonb_agg(to_jsonb(q) ORDER BY q.id) FROM public.reorder_queue_items AS q),
    'movements', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.inventory_movements AS m),
    'products', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.products AS p),
    'costs', (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM public.product_cost_changes AS c)
  )::text), 'a refused duplicate leaves something behind';

  -- A receipt that fails after the locks were taken saves nothing and closes nothing.
  v_id := (public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', 999999999, NULL)->>'id')::uuid;
  PERFORM public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'queued', 'ordered');
  v_before := md5(jsonb_build_object(
    'reorders', (SELECT jsonb_agg(to_jsonb(q) ORDER BY q.id) FROM public.reorder_queue_items AS q),
    'movements', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.inventory_movements AS m),
    'products', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.products AS p),
    'costs', (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM public.product_cost_changes AS c)
  )::text);
  BEGIN
    PERFORM public.receive_reorder_item(v_id, 999999999, NULL);
    ASSERT false, 'too much stock: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Resulting stock must be between%', 'too much stock: got ' || v_state || ' ' || v_msg;
  END;
  ASSERT v_before = md5(jsonb_build_object(
    'reorders', (SELECT jsonb_agg(to_jsonb(q) ORDER BY q.id) FROM public.reorder_queue_items AS q),
    'movements', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.inventory_movements AS m),
    'products', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.products AS p),
    'costs', (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM public.product_cost_changes AS c)
  )::text), 'a failed receipt leaves something behind';

  -- Afterwards everything works: amend, then receive; then nothing changes any more.
  ASSERT (public.amend_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'ordered', 3, 'Corrected')->>'suggested_quantity')::numeric = 3, 'amended after the failure';
  ASSERT public.receive_reorder_item(v_id, 3, NULL)->>'status' = 'received', 'received after the failure';
  ASSERT (SELECT p.current_stock = 13 FROM public.products AS p WHERE p.id = '9a1e5000-0000-4000-8000-000000000301')
    AND (SELECT count(*) = 1 FROM public.inventory_movements AS m WHERE m.product_id = '9a1e5000-0000-4000-8000-000000000301' AND m.movement_type = 'restock'), 'one receipt';
  v_before := md5(jsonb_build_object(
    'reorders', (SELECT jsonb_agg(to_jsonb(q) ORDER BY q.id) FROM public.reorder_queue_items AS q),
    'movements', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.inventory_movements AS m),
    'products', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.products AS p),
    'costs', (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM public.product_cost_changes AS c)
  )::text);
  ASSERT public.amend_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'ordered', 9, NULL) IS NULL AND public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'ordered', 'cancelled') IS NULL, 'a received reorder reports a conflict';
  ASSERT v_before = md5(jsonb_build_object(
    'reorders', (SELECT jsonb_agg(to_jsonb(q) ORDER BY q.id) FROM public.reorder_queue_items AS q),
    'movements', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.inventory_movements AS m),
    'products', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.products AS p),
    'costs', (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM public.product_cost_changes AS c)
  )::text), 'a conflict saves nothing';

  -- Cancelled first: the receipt is refused and adds no stock.
  v_id := (public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000302', 2, NULL)->>'id')::uuid;
  PERFORM public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'queued', 'ordered');
  PERFORM public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'ordered', 'cancelled');
  v_before := md5(jsonb_build_object(
    'reorders', (SELECT jsonb_agg(to_jsonb(q) ORDER BY q.id) FROM public.reorder_queue_items AS q),
    'movements', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.inventory_movements AS m),
    'products', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.products AS p),
    'costs', (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM public.product_cost_changes AS c)
  )::text);
  BEGIN
    PERFORM public.receive_reorder_item(v_id, 2, NULL);
    ASSERT false, 'receipt after cancelling: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Only ordered reorder items can be received (current status: cancelled).', 'receipt after cancelling: got ' || v_state || ' ' || v_msg;
  END;
  ASSERT v_before = md5(jsonb_build_object(
    'reorders', (SELECT jsonb_agg(to_jsonb(q) ORDER BY q.id) FROM public.reorder_queue_items AS q),
    'movements', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.inventory_movements AS m),
    'products', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.products AS p),
    'costs', (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM public.product_cost_changes AS c)
  )::text), 'a refused receipt saves nothing';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE L03_reorder_rollback';
END
$t$;
