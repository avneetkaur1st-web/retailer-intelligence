-- C03_update_unit_cost | update_product_unit_cost: rules, retries and conflicts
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
  r jsonb;
  r2 jsonb;
  v_state text;
  v_msg text;
  v_hint text;
BEGIN
  BEGIN
    PERFORM public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000301', NULL, 42, 'Valid reason');
    ASSERT false, 'no key: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_idempotency_key is required.', 'no key: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.update_product_unit_cost(NULL, '9a1e5000-0000-4000-8000-000000000a09', 42, 'Valid reason');
    ASSERT false, 'no product: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_product_id is required.', 'no product: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000a09', NULL, 'Valid reason');
    ASSERT false, 'no cost: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_new_unit_cost must be%', 'no cost: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000a09', -0.01, 'Valid reason');
    ASSERT false, 'negative cost: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_new_unit_cost must be%', 'negative cost: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000a09', 1000000000, 'Valid reason');
    ASSERT false, 'cost too high: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_new_unit_cost must be%', 'cost too high: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000a09', 'NaN'::numeric, 'Valid reason');
    ASSERT false, 'NaN: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'p_new_unit_cost must be%', 'NaN: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000a09', 42.001, 'Valid reason');
    ASSERT false, 'three decimals: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE '%at most 2 decimal places.', 'three decimals: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000a09', 42, NULL);
    ASSERT false, 'no reason: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'A cost change reason%', 'no reason: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000a09', 42, '  abcd  ');
    ASSERT false, '4 characters: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'A cost change reason%', '4 characters: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000a09', 42, repeat('x', 301));
    ASSERT false, '301 characters: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'A cost change reason%', '301 characters: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000a09', 42, repeat(chr(8203), 9));
    ASSERT false, 'invisible reason: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'A cost change reason%', 'invisible reason: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000a09', 42, chr(8203) || '  abcd  ' || chr(160));
    ASSERT false, 'hidden spaces: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'A cost change reason%', 'hidden spaces: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000306', '9a1e5000-0000-4000-8000-000000000a09', 42, 'Valid reason');
    ASSERT false, 'product of another owner: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Product not found or access denied.', 'product of another owner: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000a09', 40.00, 'Valid reason');
    ASSERT false, 'same cost: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE '%equals the current unit cost.' AND v_hint = 'cost_unchanged', 'same cost: got ' || v_state || ' ' || v_msg;
  END;
  ASSERT (SELECT p.unit_cost = 40 AND p.cost_revision = 1 FROM public.products AS p WHERE p.id = '9a1e5000-0000-4000-8000-000000000301'), 'a refused call changes nothing';

  r := public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000a01', 42, chr(160) || ' Supplier raised price ' || chr(10));
  ASSERT r->>'product_id' = '9a1e5000-0000-4000-8000-000000000301' AND (r->>'old_unit_cost')::numeric = 40 AND (r->>'new_unit_cost')::numeric = 42
    AND r->>'cost_revision' = '2' AND r->'replayed' = 'false'::jsonb, 'result: ' || r::text;
  ASSERT (SELECT c.reason = 'Supplier raised price' AND c.idempotency_key = '9a1e5000-0000-4000-8000-000000000a01' AND c.created_by = '9a1e5000-0000-4000-8000-000000000101'
          FROM public.product_cost_changes AS c WHERE c.id = (r->>'cost_change_id')::uuid), 'stored reason';

  PERFORM public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000a02', 43, repeat('x', 300));
  r2 := public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000a01', 42.00, 'Supplier raised price');
  ASSERT r2 = r || '{"replayed":true}'::jsonb, 'a retry returns the first result: ' || r2::text;
  ASSERT (SELECT p.unit_cost = 43 AND p.cost_revision = 3 FROM public.products AS p WHERE p.id = '9a1e5000-0000-4000-8000-000000000301'), 'a retry changes nothing';
  BEGIN
    PERFORM public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000a01', 44, 'Supplier raised price');
    ASSERT false, 'key with another cost: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'This idempotency key%' AND v_hint = 'idempotency_key_conflict', 'key with another cost: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000a01', 42, 'Another reason');
    ASSERT false, 'key with another reason: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'This idempotency key%' AND v_hint = 'idempotency_key_conflict', 'key with another reason: got ' || v_state || ' ' || v_msg;
  END;
  BEGIN
    PERFORM public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000302', '9a1e5000-0000-4000-8000-000000000a01', 42, 'Supplier raised price');
    ASSERT false, 'key with another product: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '22023' AND v_msg LIKE 'This idempotency key%' AND v_hint = 'idempotency_key_conflict', 'key with another product: got ' || v_state || ' ' || v_msg;
  END;
  ASSERT (SELECT count(*) = 2 FROM public.product_cost_changes AS c WHERE c.business_id = '9a1e5000-0000-4000-8000-000000000201'), 'exactly two history rows';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000102","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $t$
DECLARE
  r jsonb;
BEGIN
  r := public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000306', '9a1e5000-0000-4000-8000-000000000a01', 6, 'Same key, other shop');
  ASSERT r->'replayed' = 'false'::jsonb, 'keys belong to one business';
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5000-0000-4000-8000-000000000103","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $t$
DECLARE
  v_state text;
  v_msg text;
  v_hint text;
BEGIN
  BEGIN
    PERFORM public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000a08', 50, 'Valid reason');
    ASSERT false, 'investor: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'Authenticated retailer account required.', 'investor: got ' || v_state || ' ' || v_msg;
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
  v_hint text;
BEGIN
  BEGIN
    PERFORM public.update_product_unit_cost('9a1e5000-0000-4000-8000-000000000301', '9a1e5000-0000-4000-8000-000000000a08', 50, 'Valid reason');
    ASSERT false, 'anon: was not refused';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    ASSERT v_state = '42501' AND v_msg LIKE 'permission denied%', 'anon: got ' || v_state || ' ' || v_msg;
  END;
END
$t$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $t$
BEGIN
  RAISE NOTICE 'PASS FILE C03_update_unit_cost';
END
$t$;
