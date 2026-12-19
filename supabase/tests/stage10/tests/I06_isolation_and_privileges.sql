-- I06_isolation_and_privileges | cross-business access, other roles, function privileges and direct writes
-- Stage 10 draft only (migrations 005 to 010). The runner supplies fixtures and rolls back.
DO $test$
BEGIN
  IF current_setting('plpgsql.check_asserts') IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'plpgsql.check_asserts is off, so ASSERT would check nothing' USING ERRCODE = 'P0004';
  END IF;
  ASSERT current_setting('rtest.stage10_mode', true) = 'draft'
    AND current_setting('rtest.harness_txid', true) = txid_current()::text
    AND now() < statement_timestamp()
    AND current_user = 'postgres', 'requires the draft harness transaction';
  ASSERT to_regprocedure('public.reverse_reimbursement_payment(uuid,uuid,numeric,text,timestamptz)') IS NOT NULL,
    'migration 010 is not loaded in this transaction';
END;
$test$;
DO $test$
DECLARE
  fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY['public.record_staff_expense(uuid,uuid,uuid,text,text,numeric,date,text,timestamptz,text,text)',
      'public.decide_reimbursement_claim(uuid,text,numeric,text)',
      'public.withdraw_reimbursement_claim(uuid,text)',
      'public.void_staff_expense(uuid,text)',
      'public.record_business_expense_refund(uuid,uuid,numeric,timestamptz,text,text,text)',
      'public.void_business_expense_refund(uuid,text)',
      'public.record_reimbursement_payment(uuid,uuid,numeric,timestamptz,text,text)',
      'public.reverse_reimbursement_payment(uuid,uuid,numeric,text,timestamptz)'] LOOP
    ASSERT (SELECT p.prosecdef AND p.proowner = 'postgres'::regrole AND p.proconfig @> ARRAY['lock_timeout=5s']
        AND EXISTS (SELECT 1 FROM unnest(p.proconfig) AS s(v) WHERE s.v IN ('search_path=""', 'search_path='))
      FROM pg_proc AS p WHERE p.oid = fn::regprocedure), 'hardening: ' || fn;
    ASSERT (SELECT bool_and(a.grantee IN ('postgres'::regrole, 'authenticated'::regrole) AND NOT (a.grantee = 'authenticated'::regrole AND a.is_grantable)) FROM pg_proc AS p, aclexplode(p.proacl) AS a WHERE p.oid = fn::regprocedure), 'grants: ' || fn;
    ASSERT NOT has_function_privilege('anon', fn, 'EXECUTE') AND NOT has_function_privilege('service_role', fn, 'EXECUTE'), 'effective EXECUTE: ' || fn;
    ASSERT has_function_privilege('authenticated', fn, 'EXECUTE'), 'callable: ' || fn;
  END LOOP;
  FOREACH fn IN ARRAY ARRAY['public._stage10_lock_staff_expense(uuid,uuid)',
      'public._stage10_staff_expense_result(uuid)'] LOOP
    ASSERT (SELECT p.prosecdef AND p.proowner = 'postgres'::regrole AND p.proconfig @> ARRAY['lock_timeout=5s']
        AND EXISTS (SELECT 1 FROM unnest(p.proconfig) AS s(v) WHERE s.v IN ('search_path=""', 'search_path='))
      FROM pg_proc AS p WHERE p.oid = fn::regprocedure), 'hardening: ' || fn;
    ASSERT (SELECT bool_and(a.grantee = 'postgres'::regrole) FROM pg_proc AS p, aclexplode(p.proacl) AS a WHERE p.oid = fn::regprocedure), 'grants: ' || fn;
    ASSERT NOT has_function_privilege('anon', fn, 'EXECUTE') AND NOT has_function_privilege('service_role', fn, 'EXECUTE'), 'effective EXECUTE: ' || fn;
    ASSERT NOT has_function_privilege('authenticated', fn, 'EXECUTE'), 'private: ' || fn;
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
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000401', 'Store staff 1', NULL, 'Cashier', '2020-01-01', 15000, false);
  PERFORM set_config('rtest.a1', r->>'employee_id', true);
  r := public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000501', NULL, 'travel', NULL, 100, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash');
  ASSERT r->>'expense_number' = 'EXP-000001', 'own numbering, same key in each business';
  PERFORM set_config('rtest.x1', r->>'expense_id', true);
  r := public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000502', current_setting('rtest.a1')::uuid, 'travel', NULL, 100, '2020-03-10', 'employee_paid_reimbursable', NULL, NULL);
  PERFORM set_config('rtest.c1', r->>'expense_id', true);
  r := public.decide_reimbursement_claim(current_setting('rtest.c1')::uuid, 'approved', 100);
  r := public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000503', current_setting('rtest.a1')::uuid, 'travel', NULL, 100, '2020-03-10', 'employee_paid_reimbursable', NULL, NULL);
  PERFORM set_config('rtest.q1', r->>'expense_id', true);
  r := public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000504', 10, '2020-04-05 12:00+05:30', 'cash', 'Returned goods');
  ASSERT r->>'refund_number' = 'ERF-000001', 'own refund numbers';
  PERFORM set_config('rtest.f1', r->>'refund_id', true);
  r := public.record_reimbursement_payment(current_setting('rtest.c1')::uuid, '9a1e5100-0000-4000-8000-000000000505', 50, '2020-04-02 12:00+05:30', 'upi');
  ASSERT r->>'payment_number' = 'RMB-000001', 'own payment numbers';
  PERFORM set_config('rtest.p1', r->>'payment_id', true);
  r := public.reverse_reimbursement_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000506', 10, 'Wrong account');
  ASSERT r->>'reversal_number' = 'RRV-000001', 'own reversal numbers';
  PERFORM set_config('rtest.a9', gen_random_uuid()::text, true);
  PERFORM set_config('rtest.x9', gen_random_uuid()::text, true);
  PERFORM set_config('rtest.c9', gen_random_uuid()::text, true);
  PERFORM set_config('rtest.q9', gen_random_uuid()::text, true);
  PERFORM set_config('rtest.f9', gen_random_uuid()::text, true);
  PERFORM set_config('rtest.p9', gen_random_uuid()::text, true);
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
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000202', '9a1e5100-0000-4000-8000-000000000401', 'Store staff 2', NULL, 'Cashier', '2020-01-01', 15000, false);
  PERFORM set_config('rtest.a2', r->>'employee_id', true);
  r := public.record_staff_expense('9a1e5100-0000-4000-8000-000000000202', '9a1e5100-0000-4000-8000-000000000501', NULL, 'travel', NULL, 100, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash');
  ASSERT r->>'expense_number' = 'EXP-000001', 'own numbering, same key in each business';
  PERFORM set_config('rtest.x2', r->>'expense_id', true);
  r := public.record_staff_expense('9a1e5100-0000-4000-8000-000000000202', '9a1e5100-0000-4000-8000-000000000502', current_setting('rtest.a2')::uuid, 'travel', NULL, 100, '2020-03-10', 'employee_paid_reimbursable', NULL, NULL);
  PERFORM set_config('rtest.c2', r->>'expense_id', true);
  r := public.decide_reimbursement_claim(current_setting('rtest.c2')::uuid, 'approved', 100);
  r := public.record_staff_expense('9a1e5100-0000-4000-8000-000000000202', '9a1e5100-0000-4000-8000-000000000503', current_setting('rtest.a2')::uuid, 'travel', NULL, 100, '2020-03-10', 'employee_paid_reimbursable', NULL, NULL);
  PERFORM set_config('rtest.q2', r->>'expense_id', true);
  r := public.record_business_expense_refund(current_setting('rtest.x2')::uuid, '9a1e5100-0000-4000-8000-000000000504', 10, '2020-04-05 12:00+05:30', 'cash', 'Returned goods');
  ASSERT r->>'refund_number' = 'ERF-000001', 'own refund numbers';
  PERFORM set_config('rtest.f2', r->>'refund_id', true);
  r := public.record_reimbursement_payment(current_setting('rtest.c2')::uuid, '9a1e5100-0000-4000-8000-000000000505', 50, '2020-04-02 12:00+05:30', 'upi');
  ASSERT r->>'payment_number' = 'RMB-000001', 'own payment numbers';
  PERFORM set_config('rtest.p2', r->>'payment_id', true);
  r := public.reverse_reimbursement_payment(current_setting('rtest.p2')::uuid, '9a1e5100-0000-4000-8000-000000000506', 10, 'Wrong account');
  ASSERT r->>'reversal_number' = 'RRV-000001', 'own reversal numbers';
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
  INSERT INTO public.staff_expenses (id, business_id, expense_seq, expense_number, category, funding, amount, recognition_date, business_paid_at, business_payment_method, approval_status, ledger_seq, idempotency_key, request_fingerprint)
  VALUES ('9a1e5100-0000-4000-8000-000000000692', '9a1e5100-0000-4000-8000-000000000203', 1, 'EXP-000001', 'other', 'business_paid', 500, '2020-03-10', '2020-03-10 12:00+05:30', 'cash', 'not_required', 901, '9a1e5100-0000-4000-8000-000000000692', repeat('a', 64));
  PERFORM set_config('rtest.x3', '9a1e5100-0000-4000-8000-000000000692', true);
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
        'staff_expenses', (SELECT jsonb_agg(to_jsonb(x1) ORDER BY x1.id) FROM public.staff_expenses AS x1),
        'business_expense_refunds', (SELECT jsonb_agg(to_jsonb(x2) ORDER BY x2.id) FROM public.business_expense_refunds AS x2),
        'reimbursement_payments', (SELECT jsonb_agg(to_jsonb(x3) ORDER BY x3.id) FROM public.reimbursement_payments AS x3),
        'reimbursement_payment_reversals', (SELECT jsonb_agg(to_jsonb(x4) ORDER BY x4.id) FROM public.reimbursement_payment_reversals AS x4),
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
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000560', NULL, 'travel', NULL, 1, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash');
    ASSERT false, 'other owner: business-paid: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'other owner: business-paid: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'other owner: business-paid: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000561', current_setting('rtest.a1')::uuid, 'travel', NULL, 1, '2020-03-10', 'employee_paid_reimbursable', NULL, NULL);
    ASSERT false, 'other owner: claim: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'other owner: claim: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'other owner: claim: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.decide_reimbursement_claim(current_setting('rtest.q1')::uuid, 'approved', 1);
    ASSERT false, 'other owner: decide: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'other owner: decide: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'other owner: decide: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.withdraw_reimbursement_claim(current_setting('rtest.q1')::uuid, 'Not needed');
    ASSERT false, 'other owner: withdraw: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'other owner: withdraw: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'other owner: withdraw: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.void_staff_expense(current_setting('rtest.x1')::uuid, 'Entered twice');
    ASSERT false, 'other owner: void: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'other owner: void: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'other owner: void: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000562', 1, '2020-04-05 12:00+05:30', 'cash', 'Returned goods');
    ASSERT false, 'other owner: refund: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'other owner: refund: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'other owner: refund: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.void_business_expense_refund(current_setting('rtest.f1')::uuid, 'Wrong entry');
    ASSERT false, 'other owner: void refund: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'other owner: void refund: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'other owner: void refund: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_reimbursement_payment(current_setting('rtest.c1')::uuid, '9a1e5100-0000-4000-8000-000000000563', 1, '2020-04-02 12:00+05:30', 'upi');
    ASSERT false, 'other owner: reimburse: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'other owner: reimburse: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'other owner: reimburse: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.reverse_reimbursement_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000564', 1, 'Wrong account');
    ASSERT false, 'other owner: reverse: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'other owner: reverse: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'other owner: reverse: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000299', '9a1e5100-0000-4000-8000-000000000560', NULL, 'travel', NULL, 1, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash');
    ASSERT false, 'missing records: business-paid: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'missing records: business-paid: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'missing records: business-paid: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000299', '9a1e5100-0000-4000-8000-000000000561', current_setting('rtest.a9')::uuid, 'travel', NULL, 1, '2020-03-10', 'employee_paid_reimbursable', NULL, NULL);
    ASSERT false, 'missing records: claim: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'missing records: claim: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'missing records: claim: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.decide_reimbursement_claim(current_setting('rtest.q9')::uuid, 'approved', 1);
    ASSERT false, 'missing records: decide: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'missing records: decide: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'missing records: decide: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.withdraw_reimbursement_claim(current_setting('rtest.q9')::uuid, 'Not needed');
    ASSERT false, 'missing records: withdraw: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'missing records: withdraw: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'missing records: withdraw: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.void_staff_expense(current_setting('rtest.x9')::uuid, 'Entered twice');
    ASSERT false, 'missing records: void: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'missing records: void: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'missing records: void: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_business_expense_refund(current_setting('rtest.x9')::uuid, '9a1e5100-0000-4000-8000-000000000562', 1, '2020-04-05 12:00+05:30', 'cash', 'Returned goods');
    ASSERT false, 'missing records: refund: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'missing records: refund: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'missing records: refund: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.void_business_expense_refund(current_setting('rtest.f9')::uuid, 'Wrong entry');
    ASSERT false, 'missing records: void refund: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'missing records: void refund: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'missing records: void refund: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_reimbursement_payment(current_setting('rtest.c9')::uuid, '9a1e5100-0000-4000-8000-000000000563', 1, '2020-04-02 12:00+05:30', 'upi');
    ASSERT false, 'missing records: reimburse: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'missing records: reimburse: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'missing records: reimburse: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.reverse_reimbursement_payment(current_setting('rtest.p9')::uuid, '9a1e5100-0000-4000-8000-000000000564', 1, 'Wrong account');
    ASSERT false, 'missing records: reverse: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'missing records: reverse: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'missing records: reverse: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000202', '9a1e5100-0000-4000-8000-000000000565', current_setting('rtest.a1')::uuid, 'travel', NULL, 1, '2020-03-10', 'employee_paid_reimbursable', NULL, NULL);
    ASSERT false, 'claim for an employee of another business: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'claim for an employee of another business: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'claim for an employee of another business: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000202', '9a1e5100-0000-4000-8000-000000000565', current_setting('rtest.a1')::uuid, 'travel', NULL, 1, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash');
    ASSERT false, 'expense for an employee of another business: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'expense for an employee of another business: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'expense for an employee of another business: wrong message: ' || v_message;
  END;
  ASSERT (SELECT count(*) > 0 AND bool_and(t.business_id = '9a1e5100-0000-4000-8000-000000000202') FROM public.staff_expenses AS t), 'B sees only its own staff_expenses';
  ASSERT (SELECT count(*) > 0 AND bool_and(t.business_id = '9a1e5100-0000-4000-8000-000000000202') FROM public.business_expense_refunds AS t), 'B sees only its own business_expense_refunds';
  ASSERT (SELECT count(*) > 0 AND bool_and(t.business_id = '9a1e5100-0000-4000-8000-000000000202') FROM public.reimbursement_payments AS t), 'B sees only its own reimbursement_payments';
  ASSERT (SELECT count(*) > 0 AND bool_and(t.business_id = '9a1e5100-0000-4000-8000-000000000202') FROM public.reimbursement_payment_reversals AS t), 'B sees only its own reimbursement_payment_reversals';
  ASSERT (SELECT count(*) > 0 AND bool_and(t.business_id = '9a1e5100-0000-4000-8000-000000000202') FROM public.v_staff_expense_balances AS t), 'B sees only its own v_staff_expense_balances';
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
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000202', '9a1e5100-0000-4000-8000-000000000560', NULL, 'travel', NULL, 1, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash');
    ASSERT false, 'owner of A on B: business-paid: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'owner of A on B: business-paid: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'owner of A on B: business-paid: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000202', '9a1e5100-0000-4000-8000-000000000561', current_setting('rtest.a2')::uuid, 'travel', NULL, 1, '2020-03-10', 'employee_paid_reimbursable', NULL, NULL);
    ASSERT false, 'owner of A on B: claim: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'owner of A on B: claim: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'owner of A on B: claim: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.decide_reimbursement_claim(current_setting('rtest.q2')::uuid, 'approved', 1);
    ASSERT false, 'owner of A on B: decide: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'owner of A on B: decide: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'owner of A on B: decide: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.withdraw_reimbursement_claim(current_setting('rtest.q2')::uuid, 'Not needed');
    ASSERT false, 'owner of A on B: withdraw: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'owner of A on B: withdraw: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'owner of A on B: withdraw: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.void_staff_expense(current_setting('rtest.x2')::uuid, 'Entered twice');
    ASSERT false, 'owner of A on B: void: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'owner of A on B: void: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'owner of A on B: void: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_business_expense_refund(current_setting('rtest.x2')::uuid, '9a1e5100-0000-4000-8000-000000000562', 1, '2020-04-05 12:00+05:30', 'cash', 'Returned goods');
    ASSERT false, 'owner of A on B: refund: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'owner of A on B: refund: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'owner of A on B: refund: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.void_business_expense_refund(current_setting('rtest.f2')::uuid, 'Wrong entry');
    ASSERT false, 'owner of A on B: void refund: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'owner of A on B: void refund: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'owner of A on B: void refund: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_reimbursement_payment(current_setting('rtest.c2')::uuid, '9a1e5100-0000-4000-8000-000000000563', 1, '2020-04-02 12:00+05:30', 'upi');
    ASSERT false, 'owner of A on B: reimburse: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'owner of A on B: reimburse: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'owner of A on B: reimburse: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.reverse_reimbursement_payment(current_setting('rtest.p2')::uuid, '9a1e5100-0000-4000-8000-000000000564', 1, 'Wrong account');
    ASSERT false, 'owner of A on B: reverse: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'owner of A on B: reverse: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'owner of A on B: reverse: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000203', '9a1e5100-0000-4000-8000-000000000565', NULL, 'travel', NULL, 1, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash');
    ASSERT false, 'recording in an archived business: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'recording in an archived business: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'recording in an archived business: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.void_staff_expense(current_setting('rtest.x3')::uuid, 'Entered twice');
    ASSERT false, 'voiding in an archived business: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'voiding in an archived business: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'voiding in an archived business: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_business_expense_refund(current_setting('rtest.x3')::uuid, '9a1e5100-0000-4000-8000-000000000565', 1, '2020-04-05 12:00+05:30', 'cash', 'Returned goods');
    ASSERT false, 'refunding in an archived business: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'refunding in an archived business: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'refunding in an archived business: wrong message: ' || v_message;
  END;
  ASSERT (SELECT count(*) > 0 AND bool_and(t.business_id = '9a1e5100-0000-4000-8000-000000000201') FROM public.staff_expenses AS t), 'A sees only its own staff_expenses';
  ASSERT (SELECT count(*) > 0 AND bool_and(t.business_id = '9a1e5100-0000-4000-8000-000000000201') FROM public.business_expense_refunds AS t), 'A sees only its own business_expense_refunds';
  ASSERT (SELECT count(*) > 0 AND bool_and(t.business_id = '9a1e5100-0000-4000-8000-000000000201') FROM public.reimbursement_payments AS t), 'A sees only its own reimbursement_payments';
  ASSERT (SELECT count(*) > 0 AND bool_and(t.business_id = '9a1e5100-0000-4000-8000-000000000201') FROM public.reimbursement_payment_reversals AS t), 'A sees only its own reimbursement_payment_reversals';
  ASSERT (SELECT count(*) > 0 AND bool_and(t.business_id = '9a1e5100-0000-4000-8000-000000000201') FROM public.v_staff_expense_balances AS t), 'A sees only its own v_staff_expense_balances';
  BEGIN
    INSERT INTO public.staff_expenses DEFAULT VALUES;
    ASSERT false, 'INSERT INTO staff_expenses DEFAULT VALUES: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'INSERT INTO staff_expenses DEFAULT VALUES: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'INSERT INTO staff_expenses DEFAULT VALUES: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.staff_expenses SET amount = 1;
    ASSERT false, 'UPDATE staff_expenses SET amount = 1: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'UPDATE staff_expenses SET amount = 1: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'UPDATE staff_expenses SET amount = 1: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.staff_expenses;
    ASSERT false, 'DELETE FROM staff_expenses: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'DELETE FROM staff_expenses: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'DELETE FROM staff_expenses: wrong message: ' || v_message;
  END;
  BEGIN
    INSERT INTO public.business_expense_refunds DEFAULT VALUES;
    ASSERT false, 'INSERT INTO business_expense_refunds DEFAULT VALUES: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'INSERT INTO business_expense_refunds DEFAULT VALUES: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'INSERT INTO business_expense_refunds DEFAULT VALUES: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.business_expense_refunds SET amount = 1;
    ASSERT false, 'UPDATE business_expense_refunds SET amount = 1: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'UPDATE business_expense_refunds SET amount = 1: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'UPDATE business_expense_refunds SET amount = 1: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.business_expense_refunds;
    ASSERT false, 'DELETE FROM business_expense_refunds: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'DELETE FROM business_expense_refunds: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'DELETE FROM business_expense_refunds: wrong message: ' || v_message;
  END;
  BEGIN
    INSERT INTO public.reimbursement_payments DEFAULT VALUES;
    ASSERT false, 'INSERT INTO reimbursement_payments DEFAULT VALUES: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'INSERT INTO reimbursement_payments DEFAULT VALUES: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'INSERT INTO reimbursement_payments DEFAULT VALUES: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.reimbursement_payments SET amount = 1;
    ASSERT false, 'UPDATE reimbursement_payments SET amount = 1: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'UPDATE reimbursement_payments SET amount = 1: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'UPDATE reimbursement_payments SET amount = 1: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.reimbursement_payments;
    ASSERT false, 'DELETE FROM reimbursement_payments: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'DELETE FROM reimbursement_payments: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'DELETE FROM reimbursement_payments: wrong message: ' || v_message;
  END;
  BEGIN
    INSERT INTO public.reimbursement_payment_reversals DEFAULT VALUES;
    ASSERT false, 'INSERT INTO reimbursement_payment_reversals DEFAULT VALUES: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'INSERT INTO reimbursement_payment_reversals DEFAULT VALUES: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'INSERT INTO reimbursement_payment_reversals DEFAULT VALUES: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.reimbursement_payment_reversals SET amount = 1;
    ASSERT false, 'UPDATE reimbursement_payment_reversals SET amount = 1: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'UPDATE reimbursement_payment_reversals SET amount = 1: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'UPDATE reimbursement_payment_reversals SET amount = 1: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.reimbursement_payment_reversals;
    ASSERT false, 'DELETE FROM reimbursement_payment_reversals: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'DELETE FROM reimbursement_payment_reversals: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'DELETE FROM reimbursement_payment_reversals: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public._stage10_lock_staff_expense('9a1e5100-0000-4000-8000-000000000201', current_setting('rtest.x1')::uuid);
    ASSERT false, 'internal function 0: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'internal function 0: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'internal function 0: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public._stage10_staff_expense_result(current_setting('rtest.x1')::uuid);
    ASSERT false, 'internal function 1: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'internal function 1: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'internal function 1: wrong message: ' || v_message;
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
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000560', NULL, 'travel', NULL, 1, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash');
    ASSERT false, 'investor: business-paid: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'investor: business-paid: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'investor: business-paid: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000561', current_setting('rtest.a1')::uuid, 'travel', NULL, 1, '2020-03-10', 'employee_paid_reimbursable', NULL, NULL);
    ASSERT false, 'investor: claim: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'investor: claim: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'investor: claim: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.decide_reimbursement_claim(current_setting('rtest.q1')::uuid, 'approved', 1);
    ASSERT false, 'investor: decide: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'investor: decide: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'investor: decide: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.withdraw_reimbursement_claim(current_setting('rtest.q1')::uuid, 'Not needed');
    ASSERT false, 'investor: withdraw: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'investor: withdraw: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'investor: withdraw: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.void_staff_expense(current_setting('rtest.x1')::uuid, 'Entered twice');
    ASSERT false, 'investor: void: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'investor: void: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'investor: void: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000562', 1, '2020-04-05 12:00+05:30', 'cash', 'Returned goods');
    ASSERT false, 'investor: refund: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'investor: refund: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'investor: refund: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.void_business_expense_refund(current_setting('rtest.f1')::uuid, 'Wrong entry');
    ASSERT false, 'investor: void refund: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'investor: void refund: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'investor: void refund: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_reimbursement_payment(current_setting('rtest.c1')::uuid, '9a1e5100-0000-4000-8000-000000000563', 1, '2020-04-02 12:00+05:30', 'upi');
    ASSERT false, 'investor: reimburse: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'investor: reimburse: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'investor: reimburse: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.reverse_reimbursement_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000564', 1, 'Wrong account');
    ASSERT false, 'investor: reverse: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'investor: reverse: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'investor: reverse: wrong message: ' || v_message;
  END;
  ASSERT NOT EXISTS (SELECT 1 FROM public.staff_expenses), 'sees no staff_expenses';
  ASSERT NOT EXISTS (SELECT 1 FROM public.business_expense_refunds), 'sees no business_expense_refunds';
  ASSERT NOT EXISTS (SELECT 1 FROM public.reimbursement_payments), 'sees no reimbursement_payments';
  ASSERT NOT EXISTS (SELECT 1 FROM public.reimbursement_payment_reversals), 'sees no reimbursement_payment_reversals';
  ASSERT NOT EXISTS (SELECT 1 FROM public.v_staff_expense_balances), 'sees no v_staff_expense_balances';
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
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000560', NULL, 'travel', NULL, 1, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash');
    ASSERT false, 'retailer without a business: business-paid: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'retailer without a business: business-paid: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'retailer without a business: business-paid: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000561', current_setting('rtest.a1')::uuid, 'travel', NULL, 1, '2020-03-10', 'employee_paid_reimbursable', NULL, NULL);
    ASSERT false, 'retailer without a business: claim: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'retailer without a business: claim: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'retailer without a business: claim: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.decide_reimbursement_claim(current_setting('rtest.q1')::uuid, 'approved', 1);
    ASSERT false, 'retailer without a business: decide: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'retailer without a business: decide: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'retailer without a business: decide: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.withdraw_reimbursement_claim(current_setting('rtest.q1')::uuid, 'Not needed');
    ASSERT false, 'retailer without a business: withdraw: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'retailer without a business: withdraw: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'retailer without a business: withdraw: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.void_staff_expense(current_setting('rtest.x1')::uuid, 'Entered twice');
    ASSERT false, 'retailer without a business: void: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'retailer without a business: void: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'retailer without a business: void: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000562', 1, '2020-04-05 12:00+05:30', 'cash', 'Returned goods');
    ASSERT false, 'retailer without a business: refund: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'retailer without a business: refund: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'retailer without a business: refund: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.void_business_expense_refund(current_setting('rtest.f1')::uuid, 'Wrong entry');
    ASSERT false, 'retailer without a business: void refund: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'retailer without a business: void refund: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'retailer without a business: void refund: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_reimbursement_payment(current_setting('rtest.c1')::uuid, '9a1e5100-0000-4000-8000-000000000563', 1, '2020-04-02 12:00+05:30', 'upi');
    ASSERT false, 'retailer without a business: reimburse: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'retailer without a business: reimburse: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'retailer without a business: reimburse: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.reverse_reimbursement_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000564', 1, 'Wrong account');
    ASSERT false, 'retailer without a business: reverse: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'retailer without a business: reverse: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'retailer without a business: reverse: wrong message: ' || v_message;
  END;
  ASSERT NOT EXISTS (SELECT 1 FROM public.staff_expenses), 'sees no staff_expenses';
  ASSERT NOT EXISTS (SELECT 1 FROM public.business_expense_refunds), 'sees no business_expense_refunds';
  ASSERT NOT EXISTS (SELECT 1 FROM public.reimbursement_payments), 'sees no reimbursement_payments';
  ASSERT NOT EXISTS (SELECT 1 FROM public.reimbursement_payment_reversals), 'sees no reimbursement_payment_reversals';
  ASSERT NOT EXISTS (SELECT 1 FROM public.v_staff_expense_balances), 'sees no v_staff_expense_balances';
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
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000560', NULL, 'travel', NULL, 1, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash');
    ASSERT false, 'user without a profile: business-paid: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'user without a profile: business-paid: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'user without a profile: business-paid: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000561', current_setting('rtest.a1')::uuid, 'travel', NULL, 1, '2020-03-10', 'employee_paid_reimbursable', NULL, NULL);
    ASSERT false, 'user without a profile: claim: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'user without a profile: claim: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'user without a profile: claim: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.decide_reimbursement_claim(current_setting('rtest.q1')::uuid, 'approved', 1);
    ASSERT false, 'user without a profile: decide: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'user without a profile: decide: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'user without a profile: decide: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.withdraw_reimbursement_claim(current_setting('rtest.q1')::uuid, 'Not needed');
    ASSERT false, 'user without a profile: withdraw: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'user without a profile: withdraw: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'user without a profile: withdraw: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.void_staff_expense(current_setting('rtest.x1')::uuid, 'Entered twice');
    ASSERT false, 'user without a profile: void: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'user without a profile: void: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'user without a profile: void: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000562', 1, '2020-04-05 12:00+05:30', 'cash', 'Returned goods');
    ASSERT false, 'user without a profile: refund: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'user without a profile: refund: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'user without a profile: refund: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.void_business_expense_refund(current_setting('rtest.f1')::uuid, 'Wrong entry');
    ASSERT false, 'user without a profile: void refund: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'user without a profile: void refund: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'user without a profile: void refund: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_reimbursement_payment(current_setting('rtest.c1')::uuid, '9a1e5100-0000-4000-8000-000000000563', 1, '2020-04-02 12:00+05:30', 'upi');
    ASSERT false, 'user without a profile: reimburse: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'user without a profile: reimburse: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'user without a profile: reimburse: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.reverse_reimbursement_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000564', 1, 'Wrong account');
    ASSERT false, 'user without a profile: reverse: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'user without a profile: reverse: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'user without a profile: reverse: wrong message: ' || v_message;
  END;
  ASSERT NOT EXISTS (SELECT 1 FROM public.staff_expenses), 'sees no staff_expenses';
  ASSERT NOT EXISTS (SELECT 1 FROM public.business_expense_refunds), 'sees no business_expense_refunds';
  ASSERT NOT EXISTS (SELECT 1 FROM public.reimbursement_payments), 'sees no reimbursement_payments';
  ASSERT NOT EXISTS (SELECT 1 FROM public.reimbursement_payment_reversals), 'sees no reimbursement_payment_reversals';
  ASSERT NOT EXISTS (SELECT 1 FROM public.v_staff_expense_balances), 'sees no v_staff_expense_balances';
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
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000560', NULL, 'travel', NULL, 1, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash');
    ASSERT false, 'no user id: business-paid: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'no user id: business-paid: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'no user id: business-paid: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000561', current_setting('rtest.a1')::uuid, 'travel', NULL, 1, '2020-03-10', 'employee_paid_reimbursable', NULL, NULL);
    ASSERT false, 'no user id: claim: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'no user id: claim: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'no user id: claim: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.decide_reimbursement_claim(current_setting('rtest.q1')::uuid, 'approved', 1);
    ASSERT false, 'no user id: decide: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'no user id: decide: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'no user id: decide: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.withdraw_reimbursement_claim(current_setting('rtest.q1')::uuid, 'Not needed');
    ASSERT false, 'no user id: withdraw: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'no user id: withdraw: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'no user id: withdraw: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.void_staff_expense(current_setting('rtest.x1')::uuid, 'Entered twice');
    ASSERT false, 'no user id: void: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'no user id: void: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'no user id: void: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000562', 1, '2020-04-05 12:00+05:30', 'cash', 'Returned goods');
    ASSERT false, 'no user id: refund: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'no user id: refund: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'no user id: refund: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.void_business_expense_refund(current_setting('rtest.f1')::uuid, 'Wrong entry');
    ASSERT false, 'no user id: void refund: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'no user id: void refund: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'no user id: void refund: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_reimbursement_payment(current_setting('rtest.c1')::uuid, '9a1e5100-0000-4000-8000-000000000563', 1, '2020-04-02 12:00+05:30', 'upi');
    ASSERT false, 'no user id: reimburse: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'no user id: reimburse: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'no user id: reimburse: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.reverse_reimbursement_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000564', 1, 'Wrong account');
    ASSERT false, 'no user id: reverse: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'no user id: reverse: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'no user id: reverse: wrong message: ' || v_message;
  END;
  ASSERT NOT EXISTS (SELECT 1 FROM public.staff_expenses), 'sees no staff_expenses';
  ASSERT NOT EXISTS (SELECT 1 FROM public.business_expense_refunds), 'sees no business_expense_refunds';
  ASSERT NOT EXISTS (SELECT 1 FROM public.reimbursement_payments), 'sees no reimbursement_payments';
  ASSERT NOT EXISTS (SELECT 1 FROM public.reimbursement_payment_reversals), 'sees no reimbursement_payment_reversals';
  ASSERT NOT EXISTS (SELECT 1 FROM public.v_staff_expense_balances), 'sees no v_staff_expense_balances';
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
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000560', NULL, 'travel', NULL, 1, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash');
    ASSERT false, 'anon: business-paid: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'anon: business-paid: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'anon: business-paid: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000561', current_setting('rtest.a1')::uuid, 'travel', NULL, 1, '2020-03-10', 'employee_paid_reimbursable', NULL, NULL);
    ASSERT false, 'anon: claim: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'anon: claim: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'anon: claim: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.decide_reimbursement_claim(current_setting('rtest.q1')::uuid, 'approved', 1);
    ASSERT false, 'anon: decide: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'anon: decide: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'anon: decide: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.withdraw_reimbursement_claim(current_setting('rtest.q1')::uuid, 'Not needed');
    ASSERT false, 'anon: withdraw: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'anon: withdraw: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'anon: withdraw: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.void_staff_expense(current_setting('rtest.x1')::uuid, 'Entered twice');
    ASSERT false, 'anon: void: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'anon: void: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'anon: void: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000562', 1, '2020-04-05 12:00+05:30', 'cash', 'Returned goods');
    ASSERT false, 'anon: refund: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'anon: refund: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'anon: refund: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.void_business_expense_refund(current_setting('rtest.f1')::uuid, 'Wrong entry');
    ASSERT false, 'anon: void refund: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'anon: void refund: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'anon: void refund: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_reimbursement_payment(current_setting('rtest.c1')::uuid, '9a1e5100-0000-4000-8000-000000000563', 1, '2020-04-02 12:00+05:30', 'upi');
    ASSERT false, 'anon: reimburse: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'anon: reimburse: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'anon: reimburse: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.reverse_reimbursement_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000564', 1, 'Wrong account');
    ASSERT false, 'anon: reverse: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'anon: reverse: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'anon: reverse: wrong message: ' || v_message;
  END;
  BEGIN
    INSERT INTO public.staff_expenses DEFAULT VALUES;
    ASSERT false, 'INSERT INTO staff_expenses DEFAULT VALUES: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'INSERT INTO staff_expenses DEFAULT VALUES: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'INSERT INTO staff_expenses DEFAULT VALUES: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.staff_expenses SET amount = 1;
    ASSERT false, 'UPDATE staff_expenses SET amount = 1: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'UPDATE staff_expenses SET amount = 1: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'UPDATE staff_expenses SET amount = 1: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.staff_expenses;
    ASSERT false, 'DELETE FROM staff_expenses: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'DELETE FROM staff_expenses: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'DELETE FROM staff_expenses: wrong message: ' || v_message;
  END;
  BEGIN
    INSERT INTO public.business_expense_refunds DEFAULT VALUES;
    ASSERT false, 'INSERT INTO business_expense_refunds DEFAULT VALUES: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'INSERT INTO business_expense_refunds DEFAULT VALUES: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'INSERT INTO business_expense_refunds DEFAULT VALUES: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.business_expense_refunds SET amount = 1;
    ASSERT false, 'UPDATE business_expense_refunds SET amount = 1: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'UPDATE business_expense_refunds SET amount = 1: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'UPDATE business_expense_refunds SET amount = 1: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.business_expense_refunds;
    ASSERT false, 'DELETE FROM business_expense_refunds: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'DELETE FROM business_expense_refunds: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'DELETE FROM business_expense_refunds: wrong message: ' || v_message;
  END;
  BEGIN
    INSERT INTO public.reimbursement_payments DEFAULT VALUES;
    ASSERT false, 'INSERT INTO reimbursement_payments DEFAULT VALUES: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'INSERT INTO reimbursement_payments DEFAULT VALUES: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'INSERT INTO reimbursement_payments DEFAULT VALUES: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.reimbursement_payments SET amount = 1;
    ASSERT false, 'UPDATE reimbursement_payments SET amount = 1: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'UPDATE reimbursement_payments SET amount = 1: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'UPDATE reimbursement_payments SET amount = 1: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.reimbursement_payments;
    ASSERT false, 'DELETE FROM reimbursement_payments: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'DELETE FROM reimbursement_payments: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'DELETE FROM reimbursement_payments: wrong message: ' || v_message;
  END;
  BEGIN
    INSERT INTO public.reimbursement_payment_reversals DEFAULT VALUES;
    ASSERT false, 'INSERT INTO reimbursement_payment_reversals DEFAULT VALUES: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'INSERT INTO reimbursement_payment_reversals DEFAULT VALUES: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'INSERT INTO reimbursement_payment_reversals DEFAULT VALUES: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.reimbursement_payment_reversals SET amount = 1;
    ASSERT false, 'UPDATE reimbursement_payment_reversals SET amount = 1: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'UPDATE reimbursement_payment_reversals SET amount = 1: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'UPDATE reimbursement_payment_reversals SET amount = 1: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.reimbursement_payment_reversals;
    ASSERT false, 'DELETE FROM reimbursement_payment_reversals: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'DELETE FROM reimbursement_payment_reversals: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'DELETE FROM reimbursement_payment_reversals: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public._stage10_lock_staff_expense('9a1e5100-0000-4000-8000-000000000201', current_setting('rtest.x1')::uuid);
    ASSERT false, 'internal function 0: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'internal function 0: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'internal function 0: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public._stage10_staff_expense_result(current_setting('rtest.x1')::uuid);
    ASSERT false, 'internal function 1: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'internal function 1: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'internal function 1: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM 1 FROM public.staff_expenses;
    ASSERT false, 'anon read staff_expenses: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'anon read staff_expenses: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for %', 'anon read staff_expenses: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM 1 FROM public.business_expense_refunds;
    ASSERT false, 'anon read business_expense_refunds: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'anon read business_expense_refunds: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for %', 'anon read business_expense_refunds: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM 1 FROM public.reimbursement_payments;
    ASSERT false, 'anon read reimbursement_payments: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'anon read reimbursement_payments: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for %', 'anon read reimbursement_payments: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM 1 FROM public.reimbursement_payment_reversals;
    ASSERT false, 'anon read reimbursement_payment_reversals: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'anon read reimbursement_payment_reversals: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for %', 'anon read reimbursement_payment_reversals: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM 1 FROM public.v_staff_expense_balances;
    ASSERT false, 'anon read v_staff_expense_balances: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'anon read v_staff_expense_balances: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for %', 'anon read v_staff_expense_balances: wrong message: ' || v_message;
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
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000560', NULL, 'travel', NULL, 1, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash');
    ASSERT false, 'service_role: business-paid: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'service_role: business-paid: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'service_role: business-paid: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000561', current_setting('rtest.a1')::uuid, 'travel', NULL, 1, '2020-03-10', 'employee_paid_reimbursable', NULL, NULL);
    ASSERT false, 'service_role: claim: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'service_role: claim: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'service_role: claim: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.decide_reimbursement_claim(current_setting('rtest.q1')::uuid, 'approved', 1);
    ASSERT false, 'service_role: decide: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'service_role: decide: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'service_role: decide: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.withdraw_reimbursement_claim(current_setting('rtest.q1')::uuid, 'Not needed');
    ASSERT false, 'service_role: withdraw: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'service_role: withdraw: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'service_role: withdraw: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.void_staff_expense(current_setting('rtest.x1')::uuid, 'Entered twice');
    ASSERT false, 'service_role: void: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'service_role: void: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'service_role: void: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000562', 1, '2020-04-05 12:00+05:30', 'cash', 'Returned goods');
    ASSERT false, 'service_role: refund: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'service_role: refund: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'service_role: refund: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.void_business_expense_refund(current_setting('rtest.f1')::uuid, 'Wrong entry');
    ASSERT false, 'service_role: void refund: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'service_role: void refund: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'service_role: void refund: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_reimbursement_payment(current_setting('rtest.c1')::uuid, '9a1e5100-0000-4000-8000-000000000563', 1, '2020-04-02 12:00+05:30', 'upi');
    ASSERT false, 'service_role: reimburse: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'service_role: reimburse: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'service_role: reimburse: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.reverse_reimbursement_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000564', 1, 'Wrong account');
    ASSERT false, 'service_role: reverse: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'service_role: reverse: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'service_role: reverse: wrong message: ' || v_message;
  END;
  BEGIN
    INSERT INTO public.staff_expenses DEFAULT VALUES;
    ASSERT false, 'INSERT INTO staff_expenses DEFAULT VALUES: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'INSERT INTO staff_expenses DEFAULT VALUES: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'INSERT INTO staff_expenses DEFAULT VALUES: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.staff_expenses SET amount = 1;
    ASSERT false, 'UPDATE staff_expenses SET amount = 1: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'UPDATE staff_expenses SET amount = 1: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'UPDATE staff_expenses SET amount = 1: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.staff_expenses;
    ASSERT false, 'DELETE FROM staff_expenses: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'DELETE FROM staff_expenses: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'DELETE FROM staff_expenses: wrong message: ' || v_message;
  END;
  BEGIN
    INSERT INTO public.business_expense_refunds DEFAULT VALUES;
    ASSERT false, 'INSERT INTO business_expense_refunds DEFAULT VALUES: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'INSERT INTO business_expense_refunds DEFAULT VALUES: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'INSERT INTO business_expense_refunds DEFAULT VALUES: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.business_expense_refunds SET amount = 1;
    ASSERT false, 'UPDATE business_expense_refunds SET amount = 1: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'UPDATE business_expense_refunds SET amount = 1: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'UPDATE business_expense_refunds SET amount = 1: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.business_expense_refunds;
    ASSERT false, 'DELETE FROM business_expense_refunds: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'DELETE FROM business_expense_refunds: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'DELETE FROM business_expense_refunds: wrong message: ' || v_message;
  END;
  BEGIN
    INSERT INTO public.reimbursement_payments DEFAULT VALUES;
    ASSERT false, 'INSERT INTO reimbursement_payments DEFAULT VALUES: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'INSERT INTO reimbursement_payments DEFAULT VALUES: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'INSERT INTO reimbursement_payments DEFAULT VALUES: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.reimbursement_payments SET amount = 1;
    ASSERT false, 'UPDATE reimbursement_payments SET amount = 1: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'UPDATE reimbursement_payments SET amount = 1: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'UPDATE reimbursement_payments SET amount = 1: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.reimbursement_payments;
    ASSERT false, 'DELETE FROM reimbursement_payments: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'DELETE FROM reimbursement_payments: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'DELETE FROM reimbursement_payments: wrong message: ' || v_message;
  END;
  BEGIN
    INSERT INTO public.reimbursement_payment_reversals DEFAULT VALUES;
    ASSERT false, 'INSERT INTO reimbursement_payment_reversals DEFAULT VALUES: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'INSERT INTO reimbursement_payment_reversals DEFAULT VALUES: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'INSERT INTO reimbursement_payment_reversals DEFAULT VALUES: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.reimbursement_payment_reversals SET amount = 1;
    ASSERT false, 'UPDATE reimbursement_payment_reversals SET amount = 1: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'UPDATE reimbursement_payment_reversals SET amount = 1: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'UPDATE reimbursement_payment_reversals SET amount = 1: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.reimbursement_payment_reversals;
    ASSERT false, 'DELETE FROM reimbursement_payment_reversals: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'DELETE FROM reimbursement_payment_reversals: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'DELETE FROM reimbursement_payment_reversals: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public._stage10_lock_staff_expense('9a1e5100-0000-4000-8000-000000000201', current_setting('rtest.x1')::uuid);
    ASSERT false, 'internal function 0: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'internal function 0: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'internal function 0: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public._stage10_staff_expense_result(current_setting('rtest.x1')::uuid);
    ASSERT false, 'internal function 1: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'internal function 1: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'internal function 1: wrong message: ' || v_message;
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
        'staff_expenses', (SELECT jsonb_agg(to_jsonb(x1) ORDER BY x1.id) FROM public.staff_expenses AS x1),
        'business_expense_refunds', (SELECT jsonb_agg(to_jsonb(x2) ORDER BY x2.id) FROM public.business_expense_refunds AS x2),
        'reimbursement_payments', (SELECT jsonb_agg(to_jsonb(x3) ORDER BY x3.id) FROM public.reimbursement_payments AS x3),
        'reimbursement_payment_reversals', (SELECT jsonb_agg(to_jsonb(x4) ORDER BY x4.id) FROM public.reimbursement_payment_reversals AS x4),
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
  RAISE NOTICE 'PASS FILE I06_isolation_and_privileges';
END;
$test$;
