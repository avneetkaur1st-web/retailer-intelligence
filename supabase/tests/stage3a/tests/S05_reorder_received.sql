-- S05_reorder_received | only receive_reorder_item can mark a reorder as received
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
  v_state text;
  v_msg text;
  v_hint text;
BEGIN
  v_id := (public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', 4, NULL)->>'id')::uuid;
  PERFORM set_config('rtest.reorder', v_id::text, true);
  PERFORM public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'queued', 'ordered');
  BEGIN
    PERFORM public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'ordered', 'received');
    ASSERT false, 'owner sets received: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Reorder items can only be marked received through receive_reorder_item.', 'owner sets received: got ' || v_state || ' ' || v_msg;
  END;
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
SET LOCAL ROLE service_role;
DO $t$
DECLARE
  v_state text;
  v_msg text;
  v_hint text;
BEGIN
  BEGIN
    UPDATE public.reorder_queue_items SET status = 'received' WHERE id = current_setting('rtest.reorder')::uuid;
    ASSERT false, 'service_role sets received: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'service_role sets received: got ' || v_state || ' ' || v_msg;
  END;
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $t$
DECLARE
  v_id uuid := current_setting('rtest.reorder')::uuid;
  r jsonb;
  v_state text;
  v_msg text;
  v_hint text;
BEGIN
  r := public.receive_reorder_item(v_id, 4, 'Arrived');
  ASSERT r->>'status' = 'received' AND (r->>'stock_before')::numeric = 10 AND (r->>'stock_after')::numeric = 14, 'result: ' || r::text;
  ASSERT (SELECT q.status = 'received' FROM public.reorder_queue_items AS q WHERE q.id = v_id), 'status';
  ASSERT (SELECT m.movement_type = 'restock' AND m.quantity_delta = 4 FROM public.inventory_movements AS m WHERE m.id = (r->>'movement_id')::uuid), 'movement';
  BEGIN
    PERFORM public.receive_reorder_item(v_id, 4, NULL);
    ASSERT false, 'received twice: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Only ordered reorder items%', 'received twice: got ' || v_state || ' ' || v_msg;
  END;

  v_id := (public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000302', NULL, NULL)->>'id')::uuid;
  PERFORM public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'queued', 'cancelled');
  ASSERT (SELECT q.status = 'cancelled' FROM public.reorder_queue_items AS q WHERE q.id = v_id), 'cancelling still works';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE S05_reorder_received';
END
$t$;
