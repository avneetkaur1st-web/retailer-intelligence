-- K01_report_watermark | report watermark: values, one moment, refusals and privileges
-- Stage 10 draft only (migrations 005 to 012). The runner supplies fixtures and rolls back.
DO $test$
BEGIN
  IF current_setting('plpgsql.check_asserts') IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'plpgsql.check_asserts is off, so ASSERT would check nothing' USING ERRCODE = 'P0004';
  END IF;
  ASSERT current_setting('rtest.stage10_mode', true) = 'draft'
    AND current_setting('rtest.harness_txid', true) = txid_current()::text
    AND now() < statement_timestamp()
    AND current_user = 'postgres', 'requires the draft harness transaction';
  ASSERT to_regprocedure('public.get_report_watermark(uuid)') IS NOT NULL,
    'migration 012 is not loaded in this transaction';
END;
$test$;
DO $test$
BEGIN
  ASSERT (SELECT p.prosecdef AND p.provolatile = 's' AND p.proowner = 'postgres'::regrole
      AND EXISTS (SELECT 1 FROM unnest(p.proconfig) AS s(v) WHERE s.v IN ('search_path=""', 'search_path='))
    FROM pg_proc AS p WHERE p.oid = 'public.get_report_watermark(uuid)'::regprocedure), 'hardening';
  ASSERT (SELECT bool_and(a.grantee IN ('postgres'::regrole, 'authenticated'::regrole) AND NOT (a.grantee = 'authenticated'::regrole AND a.is_grantable))
    FROM pg_proc AS p, aclexplode(p.proacl) AS a WHERE p.oid = 'public.get_report_watermark(uuid)'::regprocedure), 'grants';
  ASSERT has_function_privilege('authenticated', 'public.get_report_watermark(uuid)', 'EXECUTE') AND NOT has_function_privilege('anon', 'public.get_report_watermark(uuid)', 'EXECUTE')
    AND NOT has_function_privilege('service_role', 'public.get_report_watermark(uuid)', 'EXECUTE'), 'effective EXECUTE';
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $test$
DECLARE
  r jsonb;
  v_state text;
  v_hint text;
  v_message text;
BEGIN
  INSERT INTO public.products (id, business_id, sku, product_name, category, unit_cost, selling_price, current_stock)
  VALUES ('9a1e5100-0000-4000-8000-000000000671', '9a1e5100-0000-4000-8000-000000000201', 'S10-1', 'Test product', 'Test', 40, 55, 100);
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5100-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $test$
DECLARE
  r jsonb;
  v_state text;
  v_hint text;
  v_message text;
BEGIN
  ASSERT current_user = 'authenticated' AND auth.uid() = '9a1e5100-0000-4000-8000-000000000101', 'wrong identity';
  r := public.get_report_watermark('9a1e5100-0000-4000-8000-000000000201');
  ASSERT (r->>'sales_seq')::bigint = 0 AND (r->>'staff_seq')::bigint = 0 AND r->>'business_id' = '9a1e5100-0000-4000-8000-000000000201' AND r->>'rules_version' = 'stage10-rules-1' AND r->>'timezone' = 'Asia/Kolkata', 'a business without sales or staff';
  ASSERT (r->>'captured_at')::timestamptz = statement_timestamp() AND (SELECT count(*) FROM jsonb_object_keys(r)) = 6, 'capture time and fields';
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000401', 'Asha Patil', NULL, 'Cashier', '2020-01-01', 10000, false);
  PERFORM set_config('rtest.a1', r->>'employee_id', true);
  r := public.record_sale('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000402', 'cash', jsonb_build_array(jsonb_build_object('product_id', '9a1e5100-0000-4000-8000-000000000671', 'quantity', '2')));
  r := public.record_sale('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000403', 'cash', jsonb_build_array(jsonb_build_object('product_id', '9a1e5100-0000-4000-8000-000000000671', 'quantity', '1')));
  r := public.get_report_watermark('9a1e5100-0000-4000-8000-000000000201');
  ASSERT (r->>'sales_seq')::bigint = 2 AND (r->>'staff_seq')::bigint = 1, 'two sales and one staff change';
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000401', 'Asha Patil', NULL, 'Cashier', '2020-01-01', 10000, false);
  r := public.record_sale('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000402', 'cash', jsonb_build_array(jsonb_build_object('product_id', '9a1e5100-0000-4000-8000-000000000671', 'quantity', '2')));
  r := public.get_report_watermark('9a1e5100-0000-4000-8000-000000000201');
  ASSERT (r->>'sales_seq')::bigint = 2 AND (r->>'staff_seq')::bigint = 1, 'retries add nothing';
  BEGIN
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000404', 'Ravi Kumar', NULL, 'Cashier', '2020-01-01', 10000, false);
    r := public.record_sale('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000405', 'cash', jsonb_build_array(jsonb_build_object('product_id', '9a1e5100-0000-4000-8000-000000000671', 'quantity', '1')));
    r := public.get_report_watermark('9a1e5100-0000-4000-8000-000000000201');
    ASSERT (r->>'sales_seq')::bigint = 3 AND (r->>'staff_seq')::bigint = 2, 'visible to the same transaction';
    RAISE EXCEPTION USING ERRCODE = 'Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  r := public.get_report_watermark('9a1e5100-0000-4000-8000-000000000201');
  ASSERT (r->>'sales_seq')::bigint = 2 AND (r->>'staff_seq')::bigint = 1, 'a rolled-back change leaves no number behind';
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000406', 'Ravi Kumar', NULL, 'Cashier', '2020-01-01', 10000, false);
  r := public.get_report_watermark('9a1e5100-0000-4000-8000-000000000201');
  ASSERT (r->>'sales_seq')::bigint = 2 AND (r->>'staff_seq')::bigint = 2, 'the number is used again';
  BEGIN
    PERFORM 1 FROM public.business_staff_counters;
    ASSERT false, 'reading the counters directly: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_message LIKE 'permission denied for table %',
      'reading the counters directly: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.get_report_watermark('9a1e5100-0000-4000-8000-000000000202');
    ASSERT false, 'owner of A, BA: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_hint = 'access_denied' AND v_message LIKE 'Business not found or access denied.',
      'owner of A, BA: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.get_report_watermark('9a1e5100-0000-4000-8000-000000000203');
    ASSERT false, 'owner of A, BB: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_hint = 'access_denied' AND v_message LIKE 'Business not found or access denied.',
      'owner of A, BB: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.get_report_watermark(NULL);
    ASSERT false, 'owner of A, no business: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_hint = 'access_denied' AND v_message LIKE 'Business not found or access denied.',
      'owner of A, no business: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.get_report_watermark(gen_random_uuid());
    ASSERT false, 'owner of A, unknown business: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_hint = 'access_denied' AND v_message LIKE 'Business not found or access denied.',
      'owner of A, unknown business: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5100-0000-4000-8000-000000000102","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $test$
DECLARE
  r jsonb;
  v_state text;
  v_hint text;
  v_message text;
BEGIN
  ASSERT current_user = 'authenticated' AND auth.uid() = '9a1e5100-0000-4000-8000-000000000102', 'wrong identity';
  r := public.get_report_watermark('9a1e5100-0000-4000-8000-000000000202');
  ASSERT (r->>'sales_seq')::bigint = 0 AND (r->>'staff_seq')::bigint = 0, 'another business has its own numbers';
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000202', '9a1e5100-0000-4000-8000-000000000401', 'Bina Rao', NULL, 'Cashier', '2020-01-01', 10000, false);
  r := public.get_report_watermark('9a1e5100-0000-4000-8000-000000000202');
  ASSERT (r->>'sales_seq')::bigint = 0 AND (r->>'staff_seq')::bigint = 1, 'and counts its own changes';
  BEGIN
    PERFORM public.get_report_watermark('9a1e5100-0000-4000-8000-000000000201');
    ASSERT false, 'owner of B, BA: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_hint = 'access_denied' AND v_message LIKE 'Business not found or access denied.',
      'owner of B, BA: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.get_report_watermark(NULL);
    ASSERT false, 'owner of B, no business: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_hint = 'access_denied' AND v_message LIKE 'Business not found or access denied.',
      'owner of B, no business: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.get_report_watermark(gen_random_uuid());
    ASSERT false, 'owner of B, unknown business: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_hint = 'access_denied' AND v_message LIKE 'Business not found or access denied.',
      'owner of B, unknown business: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $test$
DECLARE
  r jsonb;
  v_state text;
  v_hint text;
  v_message text;
BEGIN
  ASSERT (SELECT c.last_ledger_seq = 2 FROM public.business_staff_counters AS c WHERE c.business_id = '9a1e5100-0000-4000-8000-000000000201'), 'staff number equals the counter';
  ASSERT (SELECT max(s.invoice_seq) = 2 FROM public.sales AS s WHERE s.business_id = '9a1e5100-0000-4000-8000-000000000201'), 'sales number equals the last invoice';
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5100-0000-4000-8000-000000000103","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $test$
DECLARE
  r jsonb;
  v_state text;
  v_hint text;
  v_message text;
BEGIN
  ASSERT current_user = 'authenticated' AND auth.uid() = '9a1e5100-0000-4000-8000-000000000103', 'wrong identity';
  BEGIN
    PERFORM public.get_report_watermark('9a1e5100-0000-4000-8000-000000000201');
    ASSERT false, 'investor, BA: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_hint = 'access_denied' AND v_message LIKE 'Business not found or access denied.',
      'investor, BA: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.get_report_watermark('9a1e5100-0000-4000-8000-000000000202');
    ASSERT false, 'investor, BB: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_hint = 'access_denied' AND v_message LIKE 'Business not found or access denied.',
      'investor, BB: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.get_report_watermark('9a1e5100-0000-4000-8000-000000000203');
    ASSERT false, 'investor, BX: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_hint = 'access_denied' AND v_message LIKE 'Business not found or access denied.',
      'investor, BX: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.get_report_watermark(NULL);
    ASSERT false, 'investor, no business: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_hint = 'access_denied' AND v_message LIKE 'Business not found or access denied.',
      'investor, no business: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.get_report_watermark(gen_random_uuid());
    ASSERT false, 'investor, unknown business: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_hint = 'access_denied' AND v_message LIKE 'Business not found or access denied.',
      'investor, unknown business: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5100-0000-4000-8000-000000000104","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $test$
DECLARE
  r jsonb;
  v_state text;
  v_hint text;
  v_message text;
BEGIN
  ASSERT current_user = 'authenticated' AND auth.uid() = '9a1e5100-0000-4000-8000-000000000104', 'wrong identity';
  BEGIN
    PERFORM public.get_report_watermark('9a1e5100-0000-4000-8000-000000000201');
    ASSERT false, 'retailer without a business, BA: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_hint = 'access_denied' AND v_message LIKE 'Business not found or access denied.',
      'retailer without a business, BA: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.get_report_watermark('9a1e5100-0000-4000-8000-000000000202');
    ASSERT false, 'retailer without a business, BB: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_hint = 'access_denied' AND v_message LIKE 'Business not found or access denied.',
      'retailer without a business, BB: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.get_report_watermark('9a1e5100-0000-4000-8000-000000000203');
    ASSERT false, 'retailer without a business, BX: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_hint = 'access_denied' AND v_message LIKE 'Business not found or access denied.',
      'retailer without a business, BX: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.get_report_watermark(NULL);
    ASSERT false, 'retailer without a business, no business: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_hint = 'access_denied' AND v_message LIKE 'Business not found or access denied.',
      'retailer without a business, no business: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.get_report_watermark(gen_random_uuid());
    ASSERT false, 'retailer without a business, unknown business: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_hint = 'access_denied' AND v_message LIKE 'Business not found or access denied.',
      'retailer without a business, unknown business: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $test$
DECLARE
  r jsonb;
  v_state text;
  v_hint text;
  v_message text;
BEGIN
  BEGIN
    PERFORM public.get_report_watermark('9a1e5100-0000-4000-8000-000000000201');
    ASSERT false, 'no user id, BA: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_hint = 'access_denied' AND v_message LIKE 'Business not found or access denied.',
      'no user id, BA: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.get_report_watermark('9a1e5100-0000-4000-8000-000000000202');
    ASSERT false, 'no user id, BB: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_hint = 'access_denied' AND v_message LIKE 'Business not found or access denied.',
      'no user id, BB: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.get_report_watermark('9a1e5100-0000-4000-8000-000000000203');
    ASSERT false, 'no user id, BX: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_hint = 'access_denied' AND v_message LIKE 'Business not found or access denied.',
      'no user id, BX: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.get_report_watermark(NULL);
    ASSERT false, 'no user id, no business: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_hint = 'access_denied' AND v_message LIKE 'Business not found or access denied.',
      'no user id, no business: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.get_report_watermark(gen_random_uuid());
    ASSERT false, 'no user id, unknown business: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_hint = 'access_denied' AND v_message LIKE 'Business not found or access denied.',
      'no user id, unknown business: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5100-0000-4000-8000-000000000101","role":"anon"}';
SET LOCAL ROLE anon;
DO $test$
DECLARE
  r jsonb;
  v_state text;
  v_hint text;
  v_message text;
BEGIN
  BEGIN
    PERFORM public.get_report_watermark('9a1e5100-0000-4000-8000-000000000201');
    ASSERT false, 'anon: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_message LIKE 'permission denied for function %',
      'anon: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{}';
SET LOCAL ROLE service_role;
DO $test$
DECLARE
  r jsonb;
  v_state text;
  v_hint text;
  v_message text;
BEGIN
  BEGIN
    PERFORM public.get_report_watermark('9a1e5100-0000-4000-8000-000000000201');
    ASSERT false, 'service_role: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_message LIKE 'permission denied for function %',
      'service_role: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $test$
DECLARE
  r jsonb;
  v_state text;
  v_hint text;
  v_message text;
BEGIN
  UPDATE public.businesses SET is_active = false, archived_at = now() WHERE id = '9a1e5100-0000-4000-8000-000000000201';
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5100-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $test$
DECLARE
  r jsonb;
  v_state text;
  v_hint text;
  v_message text;
BEGIN
  ASSERT current_user = 'authenticated' AND auth.uid() = '9a1e5100-0000-4000-8000-000000000101', 'wrong identity';
  BEGIN
    PERFORM public.get_report_watermark('9a1e5100-0000-4000-8000-000000000201');
    ASSERT false, 'owner after the archive, BA: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_hint = 'access_denied' AND v_message LIKE 'Business not found or access denied.',
      'owner after the archive, BA: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.get_report_watermark('9a1e5100-0000-4000-8000-000000000202');
    ASSERT false, 'owner after the archive, BB: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_hint = 'access_denied' AND v_message LIKE 'Business not found or access denied.',
      'owner after the archive, BB: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.get_report_watermark('9a1e5100-0000-4000-8000-000000000203');
    ASSERT false, 'owner after the archive, BX: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_hint = 'access_denied' AND v_message LIKE 'Business not found or access denied.',
      'owner after the archive, BX: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.get_report_watermark(NULL);
    ASSERT false, 'owner after the archive, no business: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_hint = 'access_denied' AND v_message LIKE 'Business not found or access denied.',
      'owner after the archive, no business: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.get_report_watermark(gen_random_uuid());
    ASSERT false, 'owner after the archive, unknown business: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_hint = 'access_denied' AND v_message LIKE 'Business not found or access denied.',
      'owner after the archive, unknown business: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $test$
BEGIN
  ASSERT current_setting('rtest.stage10_mode', true) = 'draft'
    AND current_setting('rtest.harness_txid', true) = txid_current()::text
    AND now() < statement_timestamp()
    AND current_user = 'postgres', 'requires the draft harness transaction';
  RAISE NOTICE 'PASS FILE K01_report_watermark';
END;
$test$;
