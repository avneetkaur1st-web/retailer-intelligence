-- L02_reorder_access | only the owner changes reorders, only through the functions, never directly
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
BEGIN
  PERFORM set_config('rtest.reorder', public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', 5, 'Keep')->>'id', true);
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  PERFORM set_config('rtest.before', (SELECT to_jsonb(q)::text FROM public.reorder_queue_items AS q WHERE q.id = current_setting('rtest.reorder')::uuid), true);
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $t$
DECLARE
  v_state text;
  v_msg text;
BEGIN
  BEGIN
    INSERT INTO public.reorder_queue_items (business_id, product_id, suggested_quantity, note) VALUES ('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000303', 1, NULL);
    ASSERT false, 'owner direct INSERT: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'owner direct INSERT: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.reorder_queue_items SET status = 'cancelled';
    ASSERT false, 'owner direct UPDATE status: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'owner direct UPDATE status: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.reorder_queue_items SET suggested_quantity = 99;
    ASSERT false, 'owner direct UPDATE quantity: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'owner direct UPDATE quantity: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.reorder_queue_items SET note = 'Direct';
    ASSERT false, 'owner direct UPDATE note: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'owner direct UPDATE note: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    DELETE FROM public.reorder_queue_items;
    ASSERT false, 'owner direct DELETE: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'owner direct DELETE: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    TRUNCATE public.reorder_queue_items;
    ASSERT false, 'owner direct TRUNCATE: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'owner direct TRUNCATE: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000203', '9a1e5000-0000-4000-8000-000000000301', 1, NULL);
    ASSERT false, 'archived shop queues: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Business not found or access denied.', 'archived shop queues: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.amend_reorder_item('9a1e5000-0000-4000-8000-000000000203', current_setting('rtest.reorder')::uuid, 'queued', 1, NULL);
    ASSERT false, 'archived shop amends: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Reorder item not found or access denied.', 'archived shop amends: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000b01', 'queued', 'cancelled');
    ASSERT false, 'unknown reorder: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Reorder item not found or access denied.', 'unknown reorder: got ' || v_state || ' ' || v_msg;
  END;
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000102","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $t$
DECLARE
  v_state text;
  v_msg text;
BEGIN
  ASSERT NOT EXISTS (SELECT 1 FROM public.reorder_queue_items), 'another owner sees no reorder';
  BEGIN
    PERFORM public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000302', 1, NULL);
    ASSERT false, 'other owner queues in this shop: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Business not found or access denied.', 'other owner queues in this shop: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000202', '9a1e5000-0000-4000-8000-000000000301', 1, NULL);
    ASSERT false, 'other owner queues this product: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '23503' AND v_msg LIKE 'Cannot queue reorder for an inactive or missing product.', 'other owner queues this product: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.amend_reorder_item('9a1e5000-0000-4000-8000-000000000201', current_setting('rtest.reorder')::uuid, 'queued', 1, NULL);
    ASSERT false, 'other owner amends: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Reorder item not found or access denied.', 'other owner amends: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.amend_reorder_item('9a1e5000-0000-4000-8000-000000000202', current_setting('rtest.reorder')::uuid, 'queued', 1, NULL);
    ASSERT false, 'other owner amends through their shop: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Reorder item not found or access denied.', 'other owner amends through their shop: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', current_setting('rtest.reorder')::uuid, 'queued', 'cancelled');
    ASSERT false, 'other owner cancels: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Reorder item not found or access denied.', 'other owner cancels: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000202', current_setting('rtest.reorder')::uuid, 'queued', 'cancelled');
    ASSERT false, 'other owner cancels through their shop: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Reorder item not found or access denied.', 'other owner cancels through their shop: got ' || v_state || ' ' || v_msg;
  END;
  ASSERT public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000202', '9a1e5000-0000-4000-8000-000000000306', 1, NULL)->>'business_id' = '9a1e5000-0000-4000-8000-000000000202', 'their own shop works';
  BEGIN
    INSERT INTO public.reorder_queue_items (business_id, product_id, suggested_quantity, note) VALUES ('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000303', 1, NULL);
    ASSERT false, 'other owner direct INSERT: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'other owner direct INSERT: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.reorder_queue_items SET status = 'cancelled';
    ASSERT false, 'other owner direct UPDATE status: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'other owner direct UPDATE status: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.reorder_queue_items SET suggested_quantity = 99;
    ASSERT false, 'other owner direct UPDATE quantity: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'other owner direct UPDATE quantity: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.reorder_queue_items SET note = 'Direct';
    ASSERT false, 'other owner direct UPDATE note: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'other owner direct UPDATE note: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    DELETE FROM public.reorder_queue_items;
    ASSERT false, 'other owner direct DELETE: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'other owner direct DELETE: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    TRUNCATE public.reorder_queue_items;
    ASSERT false, 'other owner direct TRUNCATE: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'other owner direct TRUNCATE: got ' || v_state || ' ' || v_msg;
  END;
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000103","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $t$
DECLARE
  v_state text;
  v_msg text;
BEGIN
  BEGIN
    PERFORM public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000302', 1, NULL);
    ASSERT false, 'investor queues: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Authenticated retailer account required.', 'investor queues: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.amend_reorder_item('9a1e5000-0000-4000-8000-000000000201', current_setting('rtest.reorder')::uuid, 'queued', 1, NULL);
    ASSERT false, 'investor amends: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Authenticated retailer account required.', 'investor amends: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', current_setting('rtest.reorder')::uuid, 'queued', 'cancelled');
    ASSERT false, 'investor transitions: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Authenticated retailer account required.', 'investor transitions: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.reorder_queue_items (business_id, product_id, suggested_quantity, note) VALUES ('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000303', 1, NULL);
    ASSERT false, 'investor direct INSERT: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'investor direct INSERT: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.reorder_queue_items SET status = 'cancelled';
    ASSERT false, 'investor direct UPDATE status: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'investor direct UPDATE status: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.reorder_queue_items SET suggested_quantity = 99;
    ASSERT false, 'investor direct UPDATE quantity: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'investor direct UPDATE quantity: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.reorder_queue_items SET note = 'Direct';
    ASSERT false, 'investor direct UPDATE note: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'investor direct UPDATE note: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    DELETE FROM public.reorder_queue_items;
    ASSERT false, 'investor direct DELETE: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'investor direct DELETE: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    TRUNCATE public.reorder_queue_items;
    ASSERT false, 'investor direct TRUNCATE: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'investor direct TRUNCATE: got ' || v_state || ' ' || v_msg;
  END;
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000199","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $t$
DECLARE
  v_state text;
  v_msg text;
BEGIN
  BEGIN
    PERFORM public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000302', 1, NULL);
    ASSERT false, 'no profile queues: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Authenticated retailer account required.', 'no profile queues: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.amend_reorder_item('9a1e5000-0000-4000-8000-000000000201', current_setting('rtest.reorder')::uuid, 'queued', 1, NULL);
    ASSERT false, 'no profile amends: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Authenticated retailer account required.', 'no profile amends: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', current_setting('rtest.reorder')::uuid, 'queued', 'cancelled');
    ASSERT false, 'no profile transitions: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Authenticated retailer account required.', 'no profile transitions: got ' || v_state || ' ' || v_msg;
  END;
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
SET LOCAL ROLE anon;
DO $t$
DECLARE
  v_state text;
  v_msg text;
BEGIN
  BEGIN
    PERFORM public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000302', 1, NULL);
    ASSERT false, 'anon queues: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied for function queue_reorder_item', 'anon queues: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.amend_reorder_item('9a1e5000-0000-4000-8000-000000000201', current_setting('rtest.reorder')::uuid, 'queued', 1, NULL);
    ASSERT false, 'anon amends: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied for function amend_reorder_item', 'anon amends: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', current_setting('rtest.reorder')::uuid, 'queued', 'cancelled');
    ASSERT false, 'anon transitions: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied for function transition_reorder_item', 'anon transitions: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.reorder_queue_items (business_id, product_id, suggested_quantity, note) VALUES ('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000303', 1, NULL);
    ASSERT false, 'anon direct INSERT: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'anon direct INSERT: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.reorder_queue_items SET status = 'cancelled';
    ASSERT false, 'anon direct UPDATE status: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'anon direct UPDATE status: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.reorder_queue_items SET suggested_quantity = 99;
    ASSERT false, 'anon direct UPDATE quantity: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'anon direct UPDATE quantity: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.reorder_queue_items SET note = 'Direct';
    ASSERT false, 'anon direct UPDATE note: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'anon direct UPDATE note: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    DELETE FROM public.reorder_queue_items;
    ASSERT false, 'anon direct DELETE: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'anon direct DELETE: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    TRUNCATE public.reorder_queue_items;
    ASSERT false, 'anon direct TRUNCATE: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'anon direct TRUNCATE: got ' || v_state || ' ' || v_msg;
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
BEGIN
  BEGIN
    PERFORM public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000302', 1, NULL);
    ASSERT false, 'service_role queues: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied for function queue_reorder_item', 'service_role queues: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.amend_reorder_item('9a1e5000-0000-4000-8000-000000000201', current_setting('rtest.reorder')::uuid, 'queued', 1, NULL);
    ASSERT false, 'service_role amends: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied for function amend_reorder_item', 'service_role amends: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', current_setting('rtest.reorder')::uuid, 'queued', 'cancelled');
    ASSERT false, 'service_role transitions: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied for function transition_reorder_item', 'service_role transitions: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    INSERT INTO public.reorder_queue_items (business_id, product_id, suggested_quantity, note) VALUES ('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000303', 1, NULL);
    ASSERT false, 'service_role direct INSERT: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'service_role direct INSERT: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.reorder_queue_items SET status = 'cancelled';
    ASSERT false, 'service_role direct UPDATE status: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'service_role direct UPDATE status: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.reorder_queue_items SET suggested_quantity = 99;
    ASSERT false, 'service_role direct UPDATE quantity: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'service_role direct UPDATE quantity: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    UPDATE public.reorder_queue_items SET note = 'Direct';
    ASSERT false, 'service_role direct UPDATE note: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'service_role direct UPDATE note: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    DELETE FROM public.reorder_queue_items;
    ASSERT false, 'service_role direct DELETE: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'service_role direct DELETE: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    TRUNCATE public.reorder_queue_items;
    ASSERT false, 'service_role direct TRUNCATE: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'service_role direct TRUNCATE: got ' || v_state || ' ' || v_msg;
  END;
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  ASSERT current_setting('rtest.before') = (SELECT to_jsonb(q)::text FROM public.reorder_queue_items AS q WHERE q.id = current_setting('rtest.reorder')::uuid), 'a refused change was saved';
  ASSERT (SELECT count(*) = 1 FROM public.reorder_queue_items AS q WHERE q.business_id = '9a1e5000-0000-4000-8000-000000000201'), 'no reorder was added';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE L02_reorder_access';
END
$t$;
