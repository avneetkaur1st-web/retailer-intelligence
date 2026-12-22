-- L01_reorder_lifecycle | queue, amend, order and cancel a reorder; results, conflicts and limits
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
  v_other uuid;
  r jsonb;
  v_state text;
  v_msg text;
BEGIN
  -- Queue: returns the saved row, trimmed, with the caller as author.
  r := public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', 4.5, '  Two bags ');
  v_id := (r->>'id')::uuid;
  ASSERT r = (SELECT to_jsonb(q) FROM public.reorder_queue_items AS q WHERE q.id = v_id), 'the function returns the saved row: ' || r::text;
  ASSERT r->>'status' = 'queued' AND (r->>'suggested_quantity')::numeric = 4.5 AND r->>'note' = 'Two bags'
    AND r->>'business_id' = '9a1e5000-0000-4000-8000-000000000201' AND r->>'product_id' = '9a1e5000-0000-4000-8000-000000000301' AND r->>'queued_by' = '9a1e5000-0000-4000-8000-000000000101', 'queued: ' || r::text;
  BEGIN
    PERFORM public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', 1, NULL);
    ASSERT false, 'second queued reorder of the product: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '23505' AND v_msg LIKE '%idx_reorder_active_per_product%', 'second queued reorder of the product: got ' || v_state || ' ' || v_msg;
  END;

  -- Amend: replaces both fields; nothing is saved when the status is not the expected one.
  r := public.amend_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'queued', 6, 'Three bags');
  ASSERT (r->>'suggested_quantity')::numeric = 6 AND r->>'note' = 'Three bags' AND r->>'status' = 'queued' AND r = (SELECT to_jsonb(q) FROM public.reorder_queue_items AS q WHERE q.id = v_id), 'amended: ' || r::text;
  r := public.amend_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'queued', NULL, '   ');
  ASSERT r->'suggested_quantity' = 'null'::jsonb AND r->'note' = 'null'::jsonb, 'both can be cleared: ' || r::text;
  ASSERT public.amend_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'ordered', 9, 'Late') IS NULL, 'amending with an old status reports a conflict';
  ASSERT r = (SELECT to_jsonb(q) FROM public.reorder_queue_items AS q WHERE q.id = v_id), 'a conflict saves nothing';

  -- Order it. After that the same product can be queued again.
  r := public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'queued', 'ordered');
  ASSERT r->>'status' = 'ordered' AND r = (SELECT to_jsonb(q) FROM public.reorder_queue_items AS q WHERE q.id = v_id), 'ordered: ' || r::text;
  ASSERT public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'queued', 'ordered') IS NULL AND public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'queued', 'cancelled') IS NULL,
    'a repeated or late change reports a conflict';
  ASSERT public.amend_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'ordered', 7, 'Confirmed')->>'note' = 'Confirmed', 'an ordered reorder can still be amended';
  v_other := (public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', 2, NULL)->>'id')::uuid;
  BEGIN
    PERFORM public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'ordered', 'queued');
    ASSERT false, 'ordered to queued: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Invalid reorder status transition from ordered to queued.', 'ordered to queued: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'ordered', 'ordered');
    ASSERT false, 'ordered to ordered: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Invalid reorder status transition from ordered to ordered.', 'ordered to ordered: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'ordered', NULL);
    ASSERT false, 'no next status: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Invalid reorder status transition from ordered to <NULL>.', 'no next status: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'ordered', 'received');
    ASSERT false, 'received without stock: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Reorder items can only be marked received through receive_reorder_item.', 'received without stock: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'received', 'cancelled');
    ASSERT false, 'expected status received: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_expected_status must be%', 'expected status received: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.amend_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, NULL, 1, NULL);
    ASSERT false, 'amend without expected status: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_expected_status must be%', 'amend without expected status: got ' || v_state || ' ' || v_msg;
  END;

  -- A reorder of an archived product can be cancelled, but no new one can be queued.
  UPDATE public.products SET is_active = false WHERE id = '9a1e5000-0000-4000-8000-000000000301';
  ASSERT public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'ordered', 'cancelled')->>'status' = 'cancelled', 'cancelled although the product is archived';
  ASSERT public.amend_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'ordered', 1, NULL) IS NULL AND public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'ordered', 'cancelled') IS NULL, 'a cancelled reorder never changes again';
  ASSERT public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_other, 'queued', 'cancelled')->>'status' = 'cancelled', 'a queued reorder can be cancelled directly';
  BEGIN
    PERFORM public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000301', 1, NULL);
    ASSERT false, 'archived product: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '23503' AND v_msg LIKE 'Cannot queue reorder for an inactive or missing product.', 'archived product: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000304', 1, NULL);
    ASSERT false, 'inactive product: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '23503' AND v_msg LIKE 'Cannot queue reorder for an inactive or missing product.', 'inactive product: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000399', 1, NULL);
    ASSERT false, 'unknown product: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '23503' AND v_msg LIKE 'Cannot queue reorder for an inactive or missing product.', 'unknown product: got ' || v_state || ' ' || v_msg;
  END;

  -- What a request must contain.
  BEGIN
    PERFORM public.queue_reorder_item(NULL, '9a1e5000-0000-4000-8000-000000000302', 1, NULL);
    ASSERT false, 'queue without shop: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_business_id is required.', 'queue without shop: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', NULL, 1, NULL);
    ASSERT false, 'queue without product: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_product_id is required.', 'queue without product: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.amend_reorder_item(NULL, v_id, 'queued', 1, NULL);
    ASSERT false, 'amend without shop: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_business_id is required.', 'amend without shop: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.amend_reorder_item('9a1e5000-0000-4000-8000-000000000201', NULL, 'queued', 1, NULL);
    ASSERT false, 'amend without reorder: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_reorder_id is required.', 'amend without reorder: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.transition_reorder_item(NULL, v_id, 'queued', 'ordered');
    ASSERT false, 'transition without shop: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_business_id is required.', 'transition without shop: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.transition_reorder_item('9a1e5000-0000-4000-8000-000000000201', NULL, 'queued', 'ordered');
    ASSERT false, 'transition without reorder: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_reorder_id is required.', 'transition without reorder: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000302', 0, NULL);
    ASSERT false, 'queue zero: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_suggested_quantity must be%', 'queue zero: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.amend_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'queued', 0, NULL);
    ASSERT false, 'amend zero: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_suggested_quantity must be%', 'amend zero: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000302', -1, NULL);
    ASSERT false, 'queue negative: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_suggested_quantity must be%', 'queue negative: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.amend_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'queued', -1, NULL);
    ASSERT false, 'amend negative: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_suggested_quantity must be%', 'amend negative: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000302', 'NaN'::numeric, NULL);
    ASSERT false, 'queue NaN: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_suggested_quantity must be%', 'queue NaN: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.amend_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'queued', 'NaN'::numeric, NULL);
    ASSERT false, 'amend NaN: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_suggested_quantity must be%', 'amend NaN: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000302', 1000000000, NULL);
    ASSERT false, 'queue too large: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_suggested_quantity must be%', 'queue too large: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.amend_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'queued', 1000000000, NULL);
    ASSERT false, 'amend too large: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_suggested_quantity must be%', 'amend too large: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000302', 1.2345, NULL);
    ASSERT false, 'queue 4 decimals: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_suggested_quantity supports at most 3%', 'queue 4 decimals: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.amend_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'queued', 1.2345, NULL);
    ASSERT false, 'amend 4 decimals: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_suggested_quantity supports at most 3%', 'amend 4 decimals: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000302', 1, repeat('x', 301));
    ASSERT false, 'queue long note: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Reorder note must be%', 'queue long note: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.amend_reorder_item('9a1e5000-0000-4000-8000-000000000201', v_id, 'queued', 1, repeat('x', 301));
    ASSERT false, 'amend long note: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND v_msg LIKE 'Reorder note must be%', 'amend long note: got ' || v_state || ' ' || v_msg;
  END;
  ASSERT char_length(public.queue_reorder_item('9a1e5000-0000-4000-8000-000000000201', '9a1e5000-0000-4000-8000-000000000302', 1, repeat('x', 300))->>'note') = 300, 'the longest note is accepted';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE L01_reorder_lifecycle';
END
$t$;
