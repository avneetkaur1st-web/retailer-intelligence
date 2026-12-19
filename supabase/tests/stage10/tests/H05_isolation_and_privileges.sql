-- H05_isolation_and_privileges | cross-business access, other roles, function privileges and direct writes
-- Stage 10 draft only (migrations 005 to 009). The runner supplies fixtures and rolls back.
DO $test$
BEGIN
  IF current_setting('plpgsql.check_asserts') IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'plpgsql.check_asserts is off, so ASSERT would check nothing' USING ERRCODE = 'P0004';
  END IF;
  ASSERT current_setting('rtest.stage10_mode', true) = 'draft'
    AND current_setting('rtest.harness_txid', true) = txid_current()::text
    AND now() < statement_timestamp()
    AND current_user = 'postgres', 'requires the draft harness transaction';
  ASSERT to_regprocedure('public.reverse_salary_payment(uuid,uuid,numeric,text,timestamptz)') IS NOT NULL,
    'migration 009 is not loaded in this transaction';
END;
$test$;
DO $test$
DECLARE
  fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY['public.record_salary_payment(uuid,uuid,uuid,numeric,timestamptz,text,text)',
      'public.reverse_salary_payment(uuid,uuid,numeric,text,timestamptz)'] LOOP
    ASSERT (SELECT p.prosecdef AND p.proowner = 'postgres'::regrole AND p.proconfig @> ARRAY['lock_timeout=5s']
        AND EXISTS (SELECT 1 FROM unnest(p.proconfig) AS s(v) WHERE s.v IN ('search_path=""', 'search_path='))
      FROM pg_proc AS p WHERE p.oid = fn::regprocedure), 'hardening: ' || fn;
    ASSERT (SELECT bool_and(a.grantee IN ('postgres'::regrole, 'authenticated'::regrole) AND NOT (a.grantee = 'authenticated'::regrole AND a.is_grantable)) FROM pg_proc AS p, aclexplode(p.proacl) AS a WHERE p.oid = fn::regprocedure), 'grants: ' || fn;
    ASSERT NOT has_function_privilege('anon', fn, 'EXECUTE') AND NOT has_function_privilege('service_role', fn, 'EXECUTE'), 'effective EXECUTE: ' || fn;
    ASSERT has_function_privilege('authenticated', fn, 'EXECUTE'), 'callable: ' || fn;
  END LOOP;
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
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000401', 'Store a1', NULL, 'Cashier', '2020-01-01', 15000, false);
  PERFORM set_config('rtest.a1', r->>'employee_id', true);
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-03-01');
  PERFORM set_config('rtest.run', r->>'run_id', true);
  PERFORM set_config('rtest.fp_run', r->>'fingerprint', true);
  r := public.finalize_payroll_run(current_setting('rtest.run')::uuid, current_setting('rtest.fp_run'));
  ASSERT r->>'status' = 'finalized' AND (r->>'replayed')::boolean IS FALSE, 'finalized';
  r := public.record_salary_payment(current_setting('rtest.run')::uuid, current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000501', 1000, '2020-03-31 18:00+05:30', 'cash');
  ASSERT r->>'payment_number' = 'PAY-000001', 'own numbering, same key in each business';
  PERFORM set_config('rtest.p1', r->>'payment_id', true);
  r := public.reverse_salary_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000502', 400, 'Sent twice');
  ASSERT r->>'reversal_number' = 'REV-000001', 'own reversal numbering';
  PERFORM set_config('rtest.ghost', gen_random_uuid()::text, true);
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
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000202', '9a1e5100-0000-4000-8000-000000000401', 'Store b1', NULL, 'Cashier', '2020-01-01', 15000, false);
  PERFORM set_config('rtest.b1', r->>'employee_id', true);
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000202', '2020-03-01');
  PERFORM set_config('rtest.brun', r->>'run_id', true);
  PERFORM set_config('rtest.fp_brun', r->>'fingerprint', true);
  r := public.finalize_payroll_run(current_setting('rtest.brun')::uuid, current_setting('rtest.fp_brun'));
  ASSERT r->>'status' = 'finalized' AND (r->>'replayed')::boolean IS FALSE, 'finalized';
  r := public.record_salary_payment(current_setting('rtest.brun')::uuid, current_setting('rtest.b1')::uuid, '9a1e5100-0000-4000-8000-000000000501', 1000, '2020-03-31 18:00+05:30', 'cash');
  ASSERT r->>'payment_number' = 'PAY-000001', 'own numbering, same key in each business';
  PERFORM set_config('rtest.p2', r->>'payment_id', true);
  r := public.reverse_salary_payment(current_setting('rtest.p2')::uuid, '9a1e5100-0000-4000-8000-000000000502', 400, 'Sent twice');
  ASSERT r->>'reversal_number' = 'REV-000001', 'own reversal numbering';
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
  INSERT INTO public.payroll_runs (id, business_id, period_month, calculation_version, fingerprint, employee_count, total_base, total_deductions, total_net_payable)
  VALUES ('9a1e5100-0000-4000-8000-000000000502', '9a1e5100-0000-4000-8000-000000000203', '2020-03-01', 1, repeat('a', 64), 0, 0, 0, 0);
  UPDATE public.payroll_runs SET status = 'finalized', finalized_at = now(), finalized_seq = 901 WHERE id = '9a1e5100-0000-4000-8000-000000000502';
  ASSERT FOUND, 'payroll run not finalized';
  INSERT INTO public.employees (id, business_id, employee_seq, employee_code, full_name, designation, joined_on, ledger_seq, idempotency_key, request_fingerprint)
  VALUES ('9a1e5100-0000-4000-8000-000000000398', '9a1e5100-0000-4000-8000-000000000203', 900, 'EMP-000900', 'Archived Store Staff', 'Clerk', '2020-01-01', 900, '9a1e5100-0000-4000-8000-000000000498', repeat('a', 64));
  INSERT INTO public.salary_payments (id, business_id, payment_seq, payment_number, payroll_run_id, employee_id, amount, paid_at, method, ledger_seq, idempotency_key, request_fingerprint)
  VALUES ('9a1e5100-0000-4000-8000-000000000691', '9a1e5100-0000-4000-8000-000000000203', 1, 'PAY-000001', '9a1e5100-0000-4000-8000-000000000502', '9a1e5100-0000-4000-8000-000000000398', 500, '2020-03-31 18:00+05:30', 'cash', 902, '9a1e5100-0000-4000-8000-000000000691', repeat('a', 64));
  PERFORM set_config('rtest.xrun', '9a1e5100-0000-4000-8000-000000000502', true), set_config('rtest.x1', '9a1e5100-0000-4000-8000-000000000398', true), set_config('rtest.px', '9a1e5100-0000-4000-8000-000000000691', true);
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $test$
BEGIN
  PERFORM set_config('rtest.snap', (SELECT jsonb_build_object(
        'employees', (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.id) FROM public.employees AS e),
        'compensation', (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM public.employee_compensation AS c),
        'attendance', (SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM public.attendance_entries AS a),
        'marks', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.attendance_day_marks AS m),
        'runs', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.payroll_runs AS p),
        'lines', (SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM public.payroll_lines AS l),
        'segments', (SELECT jsonb_agg(to_jsonb(g) ORDER BY g.id) FROM public.payroll_line_segments AS g),
        'adjustments', (SELECT jsonb_agg(to_jsonb(j) ORDER BY j.id) FROM public.payroll_adjustments AS j),
        'payments', (SELECT jsonb_agg(to_jsonb(sp) ORDER BY sp.id) FROM public.salary_payments AS sp),
        'reversals', (SELECT jsonb_agg(to_jsonb(sv) ORDER BY sv.id) FROM public.salary_payment_reversals AS sv),
        'counters', (SELECT jsonb_agg(to_jsonb(n) ORDER BY n.business_id) FROM public.business_staff_counters AS n)
      )::text), true);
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
  BEGIN
    PERFORM public.record_salary_payment(current_setting('rtest.run')::uuid, current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000560', 100, '2020-03-31 18:00+05:30', 'cash');
    ASSERT false, 'other owner: pay: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'other owner: pay: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'other owner: pay: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.reverse_salary_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000561', 100, 'Sent twice');
    ASSERT false, 'other owner: reverse: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'other owner: reverse: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'other owner: reverse: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_salary_payment(current_setting('rtest.ghost')::uuid, current_setting('rtest.ghost')::uuid, '9a1e5100-0000-4000-8000-000000000560', 100, '2020-03-31 18:00+05:30', 'cash');
    ASSERT false, 'missing records: pay: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'missing records: pay: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'missing records: pay: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.reverse_salary_payment(current_setting('rtest.ghost')::uuid, '9a1e5100-0000-4000-8000-000000000561', 100, 'Sent twice');
    ASSERT false, 'missing records: reverse: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'missing records: reverse: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'missing records: reverse: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_salary_payment(current_setting('rtest.brun')::uuid, current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000562', 100, '2020-03-31 18:00+05:30', 'cash');
    ASSERT false, 'own payroll, employee of another business: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'own payroll, employee of another business: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'own payroll, employee of another business: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_salary_payment(current_setting('rtest.run')::uuid, current_setting('rtest.b1')::uuid, '9a1e5100-0000-4000-8000-000000000562', 100, '2020-03-31 18:00+05:30', 'cash');
    ASSERT false, 'own employee, payroll of another business: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'own employee, payroll of another business: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'own employee, payroll of another business: wrong message: ' || v_message;
  END;
  ASSERT (SELECT count(*) = 1 AND bool_and(t.business_id = '9a1e5100-0000-4000-8000-000000000202') FROM public.salary_payments AS t), 'B sees only its own salary_payments';
  ASSERT (SELECT count(*) = 1 AND bool_and(t.business_id = '9a1e5100-0000-4000-8000-000000000202') FROM public.salary_payment_reversals AS t), 'B sees only its own salary_payment_reversals';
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
    PERFORM public.record_salary_payment(current_setting('rtest.brun')::uuid, current_setting('rtest.b1')::uuid, '9a1e5100-0000-4000-8000-000000000560', 100, '2020-03-31 18:00+05:30', 'cash');
    ASSERT false, 'owner of A on B: pay: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'owner of A on B: pay: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'owner of A on B: pay: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.reverse_salary_payment(current_setting('rtest.p2')::uuid, '9a1e5100-0000-4000-8000-000000000561', 100, 'Sent twice');
    ASSERT false, 'owner of A on B: reverse: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'owner of A on B: reverse: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'owner of A on B: reverse: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_salary_payment(current_setting('rtest.xrun')::uuid, current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000560', 100, '2020-03-31 18:00+05:30', 'cash');
    ASSERT false, 'own archived business: pay: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'own archived business: pay: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'own archived business: pay: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.reverse_salary_payment(current_setting('rtest.px')::uuid, '9a1e5100-0000-4000-8000-000000000561', 100, 'Sent twice');
    ASSERT false, 'own archived business: reverse: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'own archived business: reverse: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'own archived business: reverse: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_salary_payment(current_setting('rtest.run')::uuid, current_setting('rtest.b1')::uuid, '9a1e5100-0000-4000-8000-000000000562', 100, '2020-03-31 18:00+05:30', 'cash');
    ASSERT false, 'own payroll, employee of B: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'own payroll, employee of B: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'own payroll, employee of B: wrong message: ' || v_message;
  END;
  ASSERT (SELECT count(*) = 1 AND bool_and(t.business_id = '9a1e5100-0000-4000-8000-000000000201') FROM public.salary_payments AS t), 'A sees only its own salary_payments';
  ASSERT (SELECT count(*) = 1 AND bool_and(t.business_id = '9a1e5100-0000-4000-8000-000000000201') FROM public.salary_payment_reversals AS t), 'A sees only its own salary_payment_reversals';
  BEGIN
    INSERT INTO public.salary_payments DEFAULT VALUES;
    ASSERT false, 'INSERT INTO salary_payments DEFAULT VALUES: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'INSERT INTO salary_payments DEFAULT VALUES: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'INSERT INTO salary_payments DEFAULT VALUES: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.salary_payments SET amount = 1;
    ASSERT false, 'UPDATE salary_payments SET amount = 1: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'UPDATE salary_payments SET amount = 1: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'UPDATE salary_payments SET amount = 1: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.salary_payments;
    ASSERT false, 'DELETE FROM salary_payments: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'DELETE FROM salary_payments: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'DELETE FROM salary_payments: wrong message: ' || v_message;
  END;
  BEGIN
    INSERT INTO public.salary_payment_reversals DEFAULT VALUES;
    ASSERT false, 'INSERT INTO salary_payment_reversals DEFAULT VALUES: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'INSERT INTO salary_payment_reversals DEFAULT VALUES: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'INSERT INTO salary_payment_reversals DEFAULT VALUES: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.salary_payment_reversals SET amount = 1;
    ASSERT false, 'UPDATE salary_payment_reversals SET amount = 1: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'UPDATE salary_payment_reversals SET amount = 1: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'UPDATE salary_payment_reversals SET amount = 1: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.salary_payment_reversals;
    ASSERT false, 'DELETE FROM salary_payment_reversals: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'DELETE FROM salary_payment_reversals: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'DELETE FROM salary_payment_reversals: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.business_staff_counters SET last_salary_payment_seq = 0;
    ASSERT false, 'UPDATE business_staff_counters: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'UPDATE business_staff_counters: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'UPDATE business_staff_counters: wrong message: ' || v_message;
  END;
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
    PERFORM public.record_salary_payment(current_setting('rtest.run')::uuid, current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000560', 100, '2020-03-31 18:00+05:30', 'cash');
    ASSERT false, 'investor: pay: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'investor: pay: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'investor: pay: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.reverse_salary_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000561', 100, 'Sent twice');
    ASSERT false, 'investor: reverse: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'investor: reverse: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'investor: reverse: wrong message: ' || v_message;
  END;
  ASSERT NOT EXISTS (SELECT 1 FROM public.salary_payments), 'sees no salary_payments';
  ASSERT NOT EXISTS (SELECT 1 FROM public.salary_payment_reversals), 'sees no salary_payment_reversals';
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
    PERFORM public.record_salary_payment(current_setting('rtest.run')::uuid, current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000560', 100, '2020-03-31 18:00+05:30', 'cash');
    ASSERT false, 'retailer without a business: pay: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'retailer without a business: pay: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'retailer without a business: pay: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.reverse_salary_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000561', 100, 'Sent twice');
    ASSERT false, 'retailer without a business: reverse: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'retailer without a business: reverse: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'retailer without a business: reverse: wrong message: ' || v_message;
  END;
  ASSERT NOT EXISTS (SELECT 1 FROM public.salary_payments), 'sees no salary_payments';
  ASSERT NOT EXISTS (SELECT 1 FROM public.salary_payment_reversals), 'sees no salary_payment_reversals';
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5100-0000-4000-8000-000000000199","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $test$
DECLARE
  r jsonb;
  v_state text;
  v_hint text;
  v_message text;
BEGIN
  ASSERT current_user = 'authenticated' AND auth.uid() = '9a1e5100-0000-4000-8000-000000000199', 'wrong identity';
  BEGIN
    PERFORM public.record_salary_payment(current_setting('rtest.run')::uuid, current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000560', 100, '2020-03-31 18:00+05:30', 'cash');
    ASSERT false, 'user without a profile: pay: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'user without a profile: pay: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'user without a profile: pay: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.reverse_salary_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000561', 100, 'Sent twice');
    ASSERT false, 'user without a profile: reverse: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'user without a profile: reverse: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'user without a profile: reverse: wrong message: ' || v_message;
  END;
  ASSERT NOT EXISTS (SELECT 1 FROM public.salary_payments), 'sees no salary_payments';
  ASSERT NOT EXISTS (SELECT 1 FROM public.salary_payment_reversals), 'sees no salary_payment_reversals';
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{}';
SET LOCAL ROLE authenticated;
DO $test$
DECLARE
  r jsonb;
  v_state text;
  v_hint text;
  v_message text;
BEGIN
  ASSERT current_user = 'authenticated' AND auth.uid() IS NULL, 'wrong identity';
  BEGIN
    PERFORM public.record_salary_payment(current_setting('rtest.run')::uuid, current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000560', 100, '2020-03-31 18:00+05:30', 'cash');
    ASSERT false, 'no user id: pay: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'no user id: pay: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'no user id: pay: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.reverse_salary_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000561', 100, 'Sent twice');
    ASSERT false, 'no user id: reverse: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'no user id: reverse: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'no user id: reverse: wrong message: ' || v_message;
  END;
  ASSERT NOT EXISTS (SELECT 1 FROM public.salary_payments), 'sees no salary_payments';
  ASSERT NOT EXISTS (SELECT 1 FROM public.salary_payment_reversals), 'sees no salary_payment_reversals';
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"role":"anon"}';
SET LOCAL ROLE anon;
DO $test$
DECLARE
  r jsonb;
  v_state text;
  v_hint text;
  v_message text;
BEGIN
  ASSERT current_user = 'anon', 'wrong role';
  BEGIN
    PERFORM public.record_salary_payment(current_setting('rtest.run')::uuid, current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000560', 100, '2020-03-31 18:00+05:30', 'cash');
    ASSERT false, 'anon: pay: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'anon: pay: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'anon: pay: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.reverse_salary_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000561', 100, 'Sent twice');
    ASSERT false, 'anon: reverse: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'anon: reverse: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'anon: reverse: wrong message: ' || v_message;
  END;
  BEGIN
    INSERT INTO public.salary_payments DEFAULT VALUES;
    ASSERT false, 'INSERT INTO salary_payments DEFAULT VALUES: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'INSERT INTO salary_payments DEFAULT VALUES: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'INSERT INTO salary_payments DEFAULT VALUES: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.salary_payments SET amount = 1;
    ASSERT false, 'UPDATE salary_payments SET amount = 1: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'UPDATE salary_payments SET amount = 1: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'UPDATE salary_payments SET amount = 1: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.salary_payments;
    ASSERT false, 'DELETE FROM salary_payments: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'DELETE FROM salary_payments: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'DELETE FROM salary_payments: wrong message: ' || v_message;
  END;
  BEGIN
    INSERT INTO public.salary_payment_reversals DEFAULT VALUES;
    ASSERT false, 'INSERT INTO salary_payment_reversals DEFAULT VALUES: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'INSERT INTO salary_payment_reversals DEFAULT VALUES: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'INSERT INTO salary_payment_reversals DEFAULT VALUES: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.salary_payment_reversals SET amount = 1;
    ASSERT false, 'UPDATE salary_payment_reversals SET amount = 1: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'UPDATE salary_payment_reversals SET amount = 1: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'UPDATE salary_payment_reversals SET amount = 1: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.salary_payment_reversals;
    ASSERT false, 'DELETE FROM salary_payment_reversals: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'DELETE FROM salary_payment_reversals: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'DELETE FROM salary_payment_reversals: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.business_staff_counters SET last_salary_payment_seq = 0;
    ASSERT false, 'UPDATE business_staff_counters: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'UPDATE business_staff_counters: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'UPDATE business_staff_counters: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM 1 FROM public.salary_payments;
    ASSERT false, 'anon read salary_payments: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'anon read salary_payments: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for %', 'anon read salary_payments: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM 1 FROM public.salary_payment_reversals;
    ASSERT false, 'anon read salary_payment_reversals: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'anon read salary_payment_reversals: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for %', 'anon read salary_payment_reversals: wrong message: ' || v_message;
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
  ASSERT current_user = 'service_role', 'wrong role';
  BEGIN
    PERFORM public.record_salary_payment(current_setting('rtest.run')::uuid, current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000560', 100, '2020-03-31 18:00+05:30', 'cash');
    ASSERT false, 'service_role: pay: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'service_role: pay: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'service_role: pay: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.reverse_salary_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000561', 100, 'Sent twice');
    ASSERT false, 'service_role: reverse: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'service_role: reverse: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'service_role: reverse: wrong message: ' || v_message;
  END;
  BEGIN
    INSERT INTO public.salary_payments DEFAULT VALUES;
    ASSERT false, 'INSERT INTO salary_payments DEFAULT VALUES: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'INSERT INTO salary_payments DEFAULT VALUES: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'INSERT INTO salary_payments DEFAULT VALUES: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.salary_payments SET amount = 1;
    ASSERT false, 'UPDATE salary_payments SET amount = 1: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'UPDATE salary_payments SET amount = 1: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'UPDATE salary_payments SET amount = 1: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.salary_payments;
    ASSERT false, 'DELETE FROM salary_payments: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'DELETE FROM salary_payments: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'DELETE FROM salary_payments: wrong message: ' || v_message;
  END;
  BEGIN
    INSERT INTO public.salary_payment_reversals DEFAULT VALUES;
    ASSERT false, 'INSERT INTO salary_payment_reversals DEFAULT VALUES: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'INSERT INTO salary_payment_reversals DEFAULT VALUES: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'INSERT INTO salary_payment_reversals DEFAULT VALUES: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.salary_payment_reversals SET amount = 1;
    ASSERT false, 'UPDATE salary_payment_reversals SET amount = 1: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'UPDATE salary_payment_reversals SET amount = 1: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'UPDATE salary_payment_reversals SET amount = 1: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.salary_payment_reversals;
    ASSERT false, 'DELETE FROM salary_payment_reversals: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'DELETE FROM salary_payment_reversals: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'DELETE FROM salary_payment_reversals: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.business_staff_counters SET last_salary_payment_seq = 0;
    ASSERT false, 'UPDATE business_staff_counters: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'UPDATE business_staff_counters: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'UPDATE business_staff_counters: wrong message: ' || v_message;
  END;
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $test$
BEGIN
  ASSERT current_setting('rtest.snap') = (SELECT jsonb_build_object(
        'employees', (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.id) FROM public.employees AS e),
        'compensation', (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM public.employee_compensation AS c),
        'attendance', (SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM public.attendance_entries AS a),
        'marks', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.attendance_day_marks AS m),
        'runs', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.payroll_runs AS p),
        'lines', (SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM public.payroll_lines AS l),
        'segments', (SELECT jsonb_agg(to_jsonb(g) ORDER BY g.id) FROM public.payroll_line_segments AS g),
        'adjustments', (SELECT jsonb_agg(to_jsonb(j) ORDER BY j.id) FROM public.payroll_adjustments AS j),
        'payments', (SELECT jsonb_agg(to_jsonb(sp) ORDER BY sp.id) FROM public.salary_payments AS sp),
        'reversals', (SELECT jsonb_agg(to_jsonb(sv) ORDER BY sv.id) FROM public.salary_payment_reversals AS sv),
        'counters', (SELECT jsonb_agg(to_jsonb(n) ORDER BY n.business_id) FROM public.business_staff_counters AS n)
      )::text), 'refused callers must change nothing';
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
  RAISE NOTICE 'PASS FILE H05_isolation_and_privileges';
END;
$test$;
