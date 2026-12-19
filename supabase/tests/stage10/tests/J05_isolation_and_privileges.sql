-- J05_isolation_and_privileges | cross-business access, other roles, function privileges and direct writes
-- Stage 10 draft only (migrations 005 to 011). The runner supplies fixtures and rolls back.
DO $test$
BEGIN
  IF current_setting('plpgsql.check_asserts') IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'plpgsql.check_asserts is off, so ASSERT would check nothing' USING ERRCODE = 'P0004';
  END IF;
  ASSERT current_setting('rtest.stage10_mode', true) = 'draft'
    AND current_setting('rtest.harness_txid', true) = txid_current()::text
    AND now() < statement_timestamp()
    AND current_user = 'postgres', 'requires the draft harness transaction';
  ASSERT to_regprocedure('public.anonymize_former_employee(uuid)') IS NOT NULL,
    'migration 011 is not loaded in this transaction';
END;
$test$;
DO $test$
BEGIN
    ASSERT (SELECT p.prosecdef AND p.proowner = 'postgres'::regrole AND p.proconfig @> ARRAY['lock_timeout=5s']
        AND EXISTS (SELECT 1 FROM unnest(p.proconfig) AS s(v) WHERE s.v IN ('search_path=""', 'search_path='))
      FROM pg_proc AS p WHERE p.oid = 'public.anonymize_former_employee(uuid)'::regprocedure), 'hardening: ' || 'public.anonymize_former_employee(uuid)';
    ASSERT (SELECT bool_and(a.grantee IN ('postgres'::regrole, 'authenticated'::regrole) AND NOT (a.grantee = 'authenticated'::regrole AND a.is_grantable)) FROM pg_proc AS p, aclexplode(p.proacl) AS a WHERE p.oid = 'public.anonymize_former_employee(uuid)'::regprocedure), 'grants: ' || 'public.anonymize_former_employee(uuid)';
    ASSERT NOT has_function_privilege('anon', 'public.anonymize_former_employee(uuid)', 'EXECUTE') AND NOT has_function_privilege('service_role', 'public.anonymize_former_employee(uuid)', 'EXECUTE'), 'effective EXECUTE: ' || 'public.anonymize_former_employee(uuid)';
  ASSERT has_function_privilege('authenticated', 'public.anonymize_former_employee(uuid)', 'EXECUTE'), 'callable';
    ASSERT (SELECT p.prosecdef AND p.proowner = 'postgres'::regrole AND p.proconfig @> ARRAY['lock_timeout=5s']
        AND EXISTS (SELECT 1 FROM unnest(p.proconfig) AS s(v) WHERE s.v IN ('search_path=""', 'search_path='))
      FROM pg_proc AS p WHERE p.oid = 'public.anonymize_staff_on_business_archive()'::regprocedure), 'hardening: ' || 'public.anonymize_staff_on_business_archive()';
    ASSERT (SELECT bool_and(a.grantee = 'postgres'::regrole) FROM pg_proc AS p, aclexplode(p.proacl) AS a WHERE p.oid = 'public.anonymize_staff_on_business_archive()'::regprocedure), 'grants: ' || 'public.anonymize_staff_on_business_archive()';
    ASSERT NOT has_function_privilege('anon', 'public.anonymize_staff_on_business_archive()', 'EXECUTE') AND NOT has_function_privilege('service_role', 'public.anonymize_staff_on_business_archive()', 'EXECUTE'), 'effective EXECUTE: ' || 'public.anonymize_staff_on_business_archive()';
  ASSERT NOT has_function_privilege('authenticated', 'public.anonymize_staff_on_business_archive()', 'EXECUTE'), 'the trigger function is private';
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
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000401', 'Asha Patil', '9876543210', 'Cashier', '2020-01-01', 10000, false);
  PERFORM set_config('rtest.a1', r->>'employee_id', true);
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000402', 'Ravi Kumar', '9876543210', 'Cashier', '2020-01-01', 10000, false);
  PERFORM set_config('rtest.a2', r->>'employee_id', true);
  r := public.deactivate_employee(current_setting('rtest.a1')::uuid, '2020-03-31', NULL);
  r := public.deactivate_employee(current_setting('rtest.a2')::uuid, '2020-03-31', NULL);
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-03-01');
  PERFORM set_config('rtest.run', r->>'run_id', true);
  PERFORM set_config('rtest.fp_run', r->>'fingerprint', true);
  r := public.finalize_payroll_run(current_setting('rtest.run')::uuid, current_setting('rtest.fp_run'));
  ASSERT r->>'status' = 'finalized' AND (r->>'replayed')::boolean IS FALSE, 'finalized';
  r := public.record_salary_payment(current_setting('rtest.run')::uuid, current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000410', 10000, '2020-03-31 18:00+05:30', 'cash');
  r := public.record_salary_payment(current_setting('rtest.run')::uuid, current_setting('rtest.a2')::uuid, '9a1e5100-0000-4000-8000-000000000411', 10000, '2020-03-31 18:00+05:30', 'cash');
  r := public.anonymize_former_employee(current_setting('rtest.a2')::uuid);
  PERFORM set_config('rtest.g9', gen_random_uuid()::text, true);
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
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000202', '9a1e5100-0000-4000-8000-000000000401', 'Bina Rao', '9876543210', 'Cashier', '2020-01-01', 10000, false);
  PERFORM set_config('rtest.b1', r->>'employee_id', true);
  r := public.deactivate_employee(current_setting('rtest.b1')::uuid, '2020-03-31', 'Left');
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000202', '2020-03-01');
  PERFORM set_config('rtest.brun', r->>'run_id', true);
  PERFORM set_config('rtest.fp_brun', r->>'fingerprint', true);
  r := public.finalize_payroll_run(current_setting('rtest.brun')::uuid, current_setting('rtest.fp_brun'));
  ASSERT r->>'status' = 'finalized' AND (r->>'replayed')::boolean IS FALSE, 'finalized';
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
  INSERT INTO public.employees (id, business_id, employee_seq, employee_code, full_name, designation, joined_on, status, deactivated_on, deactivated_seq, ledger_seq, idempotency_key, request_fingerprint)
  VALUES ('9a1e5100-0000-4000-8000-000000000691', '9a1e5100-0000-4000-8000-000000000203', 1, 'EMP-000001', 'Old Staff', 'Cashier', '2020-01-01', 'inactive', '2020-01-31', 2, 1, '9a1e5100-0000-4000-8000-000000000691', repeat('a', 64));
  PERFORM set_config('rtest.x9', '9a1e5100-0000-4000-8000-000000000691', true);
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
    PERFORM public.anonymize_former_employee(current_setting('rtest.a1')::uuid);
    ASSERT false, 'other owner: a1: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'other owner: a1: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'other owner: a1: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.anonymize_former_employee(current_setting('rtest.a2')::uuid);
    ASSERT false, 'other owner: a2: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'other owner: a2: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'other owner: a2: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.anonymize_former_employee(current_setting('rtest.g9')::uuid);
    ASSERT false, 'other owner: g9: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'other owner: g9: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'other owner: g9: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.anonymize_former_employee(current_setting('rtest.x9')::uuid);
    ASSERT false, 'other owner: x9: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'other owner: x9: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'other owner: x9: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.employees SET full_name = 'Former employee', phone = NULL, is_anonymized = true, anonymized_at = now();
    ASSERT false, 'employees: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'employees: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'employees: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.payroll_lines SET employee_name_snapshot = 'Former employee', name_anonymized = true;
    ASSERT false, 'payroll names: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'payroll names: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'payroll names: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.employees;
    ASSERT false, 'delete: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'delete: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'delete: wrong message: ' || v_message;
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
    PERFORM public.anonymize_former_employee(current_setting('rtest.a1')::uuid);
    ASSERT false, 'investor: a1: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'investor: a1: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'investor: a1: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.anonymize_former_employee(current_setting('rtest.a2')::uuid);
    ASSERT false, 'investor: a2: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'investor: a2: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'investor: a2: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.anonymize_former_employee(current_setting('rtest.g9')::uuid);
    ASSERT false, 'investor: g9: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'investor: g9: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'investor: g9: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.anonymize_former_employee(current_setting('rtest.x9')::uuid);
    ASSERT false, 'investor: x9: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'investor: x9: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'investor: x9: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.employees SET full_name = 'Former employee', phone = NULL, is_anonymized = true, anonymized_at = now();
    ASSERT false, 'employees: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'employees: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'employees: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.payroll_lines SET employee_name_snapshot = 'Former employee', name_anonymized = true;
    ASSERT false, 'payroll names: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'payroll names: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'payroll names: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.employees;
    ASSERT false, 'delete: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'delete: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'delete: wrong message: ' || v_message;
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
    PERFORM public.anonymize_former_employee(current_setting('rtest.a1')::uuid);
    ASSERT false, 'retailer without a business: a1: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'retailer without a business: a1: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'retailer without a business: a1: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.anonymize_former_employee(current_setting('rtest.a2')::uuid);
    ASSERT false, 'retailer without a business: a2: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'retailer without a business: a2: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'retailer without a business: a2: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.anonymize_former_employee(current_setting('rtest.g9')::uuid);
    ASSERT false, 'retailer without a business: g9: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'retailer without a business: g9: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'retailer without a business: g9: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.anonymize_former_employee(current_setting('rtest.x9')::uuid);
    ASSERT false, 'retailer without a business: x9: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'retailer without a business: x9: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'retailer without a business: x9: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.employees SET full_name = 'Former employee', phone = NULL, is_anonymized = true, anonymized_at = now();
    ASSERT false, 'employees: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'employees: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'employees: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.payroll_lines SET employee_name_snapshot = 'Former employee', name_anonymized = true;
    ASSERT false, 'payroll names: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'payroll names: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'payroll names: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.employees;
    ASSERT false, 'delete: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'delete: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'delete: wrong message: ' || v_message;
  END;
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
    PERFORM public.anonymize_former_employee(current_setting('rtest.a1')::uuid);
    ASSERT false, 'user without a profile: a1: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'user without a profile: a1: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'user without a profile: a1: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.anonymize_former_employee(current_setting('rtest.a2')::uuid);
    ASSERT false, 'user without a profile: a2: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'user without a profile: a2: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'user without a profile: a2: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.anonymize_former_employee(current_setting('rtest.g9')::uuid);
    ASSERT false, 'user without a profile: g9: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'user without a profile: g9: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'user without a profile: g9: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.anonymize_former_employee(current_setting('rtest.x9')::uuid);
    ASSERT false, 'user without a profile: x9: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'user without a profile: x9: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'user without a profile: x9: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.employees SET full_name = 'Former employee', phone = NULL, is_anonymized = true, anonymized_at = now();
    ASSERT false, 'employees: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'employees: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'employees: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.payroll_lines SET employee_name_snapshot = 'Former employee', name_anonymized = true;
    ASSERT false, 'payroll names: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'payroll names: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'payroll names: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.employees;
    ASSERT false, 'delete: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'delete: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'delete: wrong message: ' || v_message;
  END;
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
    PERFORM public.anonymize_former_employee(current_setting('rtest.a1')::uuid);
    ASSERT false, 'no user id: a1: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'no user id: a1: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'no user id: a1: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.anonymize_former_employee(current_setting('rtest.a2')::uuid);
    ASSERT false, 'no user id: a2: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'no user id: a2: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'no user id: a2: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.anonymize_former_employee(current_setting('rtest.g9')::uuid);
    ASSERT false, 'no user id: g9: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'no user id: g9: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'no user id: g9: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.anonymize_former_employee(current_setting('rtest.x9')::uuid);
    ASSERT false, 'no user id: x9: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'no user id: x9: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'no user id: x9: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.employees SET full_name = 'Former employee', phone = NULL, is_anonymized = true, anonymized_at = now();
    ASSERT false, 'employees: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'employees: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'employees: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.payroll_lines SET employee_name_snapshot = 'Former employee', name_anonymized = true;
    ASSERT false, 'payroll names: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'payroll names: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'payroll names: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.employees;
    ASSERT false, 'delete: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'delete: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'delete: wrong message: ' || v_message;
  END;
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
    PERFORM public.anonymize_former_employee(current_setting('rtest.b1')::uuid);
    ASSERT false, 'owner of A: b1: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'owner of A: b1: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'owner of A: b1: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.anonymize_former_employee(current_setting('rtest.g9')::uuid);
    ASSERT false, 'owner of A: g9: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'owner of A: g9: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'owner of A: g9: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.anonymize_former_employee(current_setting('rtest.x9')::uuid);
    ASSERT false, 'owner of A: x9: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'owner of A: x9: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'owner of A: x9: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.employees SET full_name = 'Former employee', phone = NULL, is_anonymized = true, anonymized_at = now();
    ASSERT false, 'employees: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'employees: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'employees: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.payroll_lines SET employee_name_snapshot = 'Former employee', name_anonymized = true;
    ASSERT false, 'payroll names: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'payroll names: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'payroll names: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.employees;
    ASSERT false, 'delete: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'delete: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'delete: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.businesses SET is_active = false, archived_at = now() WHERE id = '9a1e5100-0000-4000-8000-000000000201';
    ASSERT false, 'archiving directly: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'archiving directly: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.anonymize_staff_on_business_archive();
    ASSERT false, 'calling the trigger function: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'calling the trigger function: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'calling the trigger function: wrong message: ' || v_message;
  END;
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
    PERFORM public.anonymize_former_employee(current_setting('rtest.a1')::uuid);
    ASSERT false, 'anon: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'anon: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'anon: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.employees SET full_name = 'Former employee', phone = NULL, is_anonymized = true, anonymized_at = now();
    ASSERT false, 'employees: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'employees: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'employees: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.payroll_lines SET employee_name_snapshot = 'Former employee', name_anonymized = true;
    ASSERT false, 'payroll names: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'payroll names: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'payroll names: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.employees;
    ASSERT false, 'delete: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'delete: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'delete: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.businesses SET is_active = false, archived_at = now() WHERE id = '9a1e5100-0000-4000-8000-000000000201';
    ASSERT false, 'archiving directly: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'archiving directly: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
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
    PERFORM public.anonymize_former_employee(current_setting('rtest.a1')::uuid);
    ASSERT false, 'service_role: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'service_role: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'service_role: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.employees SET full_name = 'Former employee', phone = NULL, is_anonymized = true, anonymized_at = now();
    ASSERT false, 'employees: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'employees: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'employees: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.payroll_lines SET employee_name_snapshot = 'Former employee', name_anonymized = true;
    ASSERT false, 'payroll names: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'payroll names: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'payroll names: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.employees;
    ASSERT false, 'delete: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'delete: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'delete: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.businesses SET is_active = false, archived_at = now() WHERE id = '9a1e5100-0000-4000-8000-000000000201';
    ASSERT false, 'archiving directly: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'archiving directly: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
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
  r := public.anonymize_former_employee(current_setting('rtest.a1')::uuid);
  ASSERT (r->>'replayed')::boolean IS FALSE, 'the owner can';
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
  ASSERT (SELECT count(*) = 1 AND bool_and(NOT l.name_anonymized AND l.employee_name_snapshot = 'Bina Rao') FROM public.payroll_lines AS l WHERE l.employee_id = current_setting('rtest.b1')::uuid), 'the other business keeps its names';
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
  RAISE NOTICE 'PASS FILE J05_isolation_and_privileges';
END;
$test$;
