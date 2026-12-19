-- I01_expenses_and_claims | business-paid expenses and claims: validation, numbering and retries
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
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000401', 'Staff a1', NULL, 'Cashier', '2020-01-01', 15000, false);
  PERFORM set_config('rtest.a1', r->>'employee_id', true);
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000402', 'Staff a2', NULL, 'Cashier', '2020-01-01', 15000, false);
  PERFORM set_config('rtest.a2', r->>'employee_id', true);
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
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000501', NULL, 'travel', NULL, 0, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash');
    ASSERT false, 'zero: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'zero: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000501', NULL, 'travel', NULL, -1, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash');
    ASSERT false, 'negative: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'negative: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000501', NULL, 'travel', NULL, NULL, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash');
    ASSERT false, 'no amount: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'no amount: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000501', NULL, 'travel', NULL, 'NaN', '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash');
    ASSERT false, 'not a number: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'not a number: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000501', NULL, 'travel', NULL, 1.001, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash');
    ASSERT false, 'three decimals: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'three decimals: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000501', NULL, 'travel', NULL, 1000000000, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash');
    ASSERT false, 'too large: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'too large: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000501', NULL, NULL, NULL, 100, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash');
    ASSERT false, 'no category: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'no category: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000501', NULL, 'salary', NULL, 100, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash');
    ASSERT false, 'unknown category: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'unknown category: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000501', NULL, 'travel', NULL, 100, NULL, 'business_paid', '2020-03-10 12:00+05:30', 'cash');
    ASSERT false, 'no date: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'no date: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000501', NULL, 'travel', NULL, 100, (now() AT TIME ZONE 'Asia/Kolkata')::date + 1, 'business_paid', '2020-03-10 12:00+05:30', 'cash');
    ASSERT false, 'tomorrow: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'tomorrow: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000501', NULL, 'travel', NULL, 100, 'infinity', 'business_paid', '2020-03-10 12:00+05:30', 'cash');
    ASSERT false, 'infinite date: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'infinite date: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000501', NULL, 'travel', NULL, 100, '1899-12-31', 'business_paid', '2020-03-10 12:00+05:30', 'cash');
    ASSERT false, 'too old: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'too old: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000501', NULL, 'travel', NULL, 100, '2020-03-10', 'business_paid', NULL, 'cash');
    ASSERT false, 'business-paid without a payment date: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'business-paid without a payment date: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000501', NULL, 'travel', NULL, 100, '2020-03-10', 'business_paid', now() + interval '20 minutes', 'cash');
    ASSERT false, 'paid in the future: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'paid in the future: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000501', NULL, 'travel', NULL, 100, '2020-03-10', 'business_paid', 'infinity', 'cash');
    ASSERT false, 'paid at infinity: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'paid at infinity: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000501', NULL, 'travel', NULL, 100, '2020-03-10', 'business_paid', '-infinity', 'cash');
    ASSERT false, 'paid at minus infinity: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'paid at minus infinity: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000501', NULL, 'travel', NULL, 100, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', NULL);
    ASSERT false, 'business-paid without a method: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'business-paid without a method: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000501', NULL, 'travel', NULL, 100, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'card');
    ASSERT false, 'unknown method: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'unknown method: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000501', NULL, 'travel', NULL, 100, '2020-03-10', NULL, '2020-03-10 12:00+05:30', 'cash');
    ASSERT false, 'no funding: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'no funding: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000501', NULL, 'travel', NULL, 100, '2020-03-10', 'gift', '2020-03-10 12:00+05:30', 'cash');
    ASSERT false, 'unknown funding: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'unknown funding: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000501', NULL, 'travel', repeat('x', 301), 100, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash');
    ASSERT false, 'long description: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'long description: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000501', NULL, 'travel', NULL, 100, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash', repeat('x', 65));
    ASSERT false, 'long receipt reference: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'long receipt reference: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', NULL, NULL, 'travel', NULL, 100, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash');
    ASSERT false, 'no key: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'no key: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense(NULL, '9a1e5100-0000-4000-8000-000000000501', NULL, 'travel', NULL, 100, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash');
    ASSERT false, 'no business: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'no business: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000501', NULL, 'travel', NULL, 100, '2020-03-10', 'employee_paid_reimbursable', NULL, NULL);
    ASSERT false, 'a claim without an employee: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'a claim without an employee: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000501', current_setting('rtest.a1')::uuid, 'travel', NULL, 100, '2020-03-10', 'employee_paid_reimbursable', '2020-03-10 12:00+05:30', NULL);
    ASSERT false, 'a claim with a business payment date: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'a claim with a business payment date: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000501', current_setting('rtest.a1')::uuid, 'travel', NULL, 100, '2020-03-10', 'employee_paid_reimbursable', NULL, 'cash');
    ASSERT false, 'a claim with a business payment method: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'a claim with a business payment method: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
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
      )::text), 'refused expenses must change nothing';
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
  r := public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000510', NULL, 'uniform', ' Aprons ', 1200.50, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash', ' BILL-77 ');
  ASSERT (r->>'replayed')::boolean IS FALSE AND r->>'expense_number' = 'EXP-000001' AND r->>'funding' = 'business_paid' AND r->>'approval_status' = 'not_required' AND r->'employee_id' = 'null'::jsonb
    AND r->>'description' = 'Aprons' AND r->>'receipt_ref' = 'BILL-77' AND (r->>'net_business_paid')::numeric = 1200.50 AND (r->>'reimbursement_outstanding')::numeric = 0 AND r->>'payment_status' = 'not_payable', 'business-paid, no employee';
  PERFORM set_config('rtest.x1', r->>'expense_id', true);
  r := public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000511', current_setting('rtest.a1')::uuid, 'travel', NULL, 300, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'other', '  ');
  ASSERT r->>'expense_number' = 'EXP-000002' AND r->>'employee_id' = current_setting('rtest.a1') AND r->'receipt_ref' = 'null'::jsonb AND r->>'payment_status' = 'not_payable', 'business-paid for one employee; a blank receipt is none';
  r := public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000512', current_setting('rtest.a1')::uuid, 'travel', NULL, 450, '2020-03-10', 'employee_paid_reimbursable', NULL, NULL, 'TAXI-9');
  ASSERT r->>'expense_number' = 'EXP-000003' AND r->>'approval_status' = 'pending' AND r->'approved_amount' = 'null'::jsonb AND r->'business_paid_at' = 'null'::jsonb AND r->'net_business_paid' = 'null'::jsonb
    AND (r->>'reimbursement_outstanding')::numeric = 0 AND r->>'payment_status' = 'awaiting_approval', 'a claim is pending and not owed yet';
  PERFORM set_config('rtest.c1', r->>'expense_id', true);
  r := public.deactivate_employee(current_setting('rtest.a2')::uuid, '2020-06-30', NULL);
  r := public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000513', current_setting('rtest.a2')::uuid, 'travel', NULL, 10, (now() AT TIME ZONE 'Asia/Kolkata')::date, 'employee_paid_reimbursable', NULL, NULL);
  ASSERT r->>'expense_number' = 'EXP-000004', 'a former employee, dated today';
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
  r := public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000510', NULL, 'uniform', 'Aprons', 1200.5, '2020-03-10', 'business_paid', '2020-03-10 06:30+00', 'cash', 'BILL-77');
  ASSERT (r->>'replayed')::boolean IS TRUE AND r->>'expense_id' = current_setting('rtest.x1') AND r->>'expense_number' = 'EXP-000001', 'retry written differently';
  r := public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000512', current_setting('rtest.a1')::uuid, 'travel', NULL, 450, '2020-03-10', 'employee_paid_reimbursable', NULL, NULL, 'TAXI-9');
  ASSERT (r->>'replayed')::boolean IS TRUE AND r->>'expense_id' = current_setting('rtest.c1'), 'claim retry';
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000510', NULL, 'uniform', 'Aprons', 1200.51, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash', 'BILL-77');
    ASSERT false, 'same key, other amount: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'idempotency_key_conflict',
      'same key, other amount: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000510', NULL, 'travel', 'Aprons', 1200.50, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash', 'BILL-77');
    ASSERT false, 'same key, other category: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'idempotency_key_conflict',
      'same key, other category: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000510', NULL, 'uniform', 'Caps', 1200.50, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash', 'BILL-77');
    ASSERT false, 'same key, other description: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'idempotency_key_conflict',
      'same key, other description: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000510', NULL, 'uniform', 'Aprons', 1200.50, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash');
    ASSERT false, 'same key, other receipt: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'idempotency_key_conflict',
      'same key, other receipt: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000510', NULL, 'uniform', 'Aprons', 1200.50, '2020-03-11', 'business_paid', '2020-03-10 12:00+05:30', 'cash', 'BILL-77');
    ASSERT false, 'same key, other expense date: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'idempotency_key_conflict',
      'same key, other expense date: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000510', NULL, 'uniform', 'Aprons', 1200.50, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'upi', 'BILL-77');
    ASSERT false, 'same key, other method: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'idempotency_key_conflict',
      'same key, other method: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000510', current_setting('rtest.a1')::uuid, 'uniform', 'Aprons', 1200.50, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash', 'BILL-77');
    ASSERT false, 'same key, other employee: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'idempotency_key_conflict',
      'same key, other employee: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000510', current_setting('rtest.a1')::uuid, 'uniform', 'Aprons', 1200.50, '2020-03-10', 'employee_paid_reimbursable', NULL, NULL, 'BILL-77');
    ASSERT false, 'same key, other funding: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'idempotency_key_conflict',
      'same key, other funding: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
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
      )::text), 'retries and conflicts must change nothing';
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
  ASSERT (SELECT (c.last_expense_seq, c.last_expense_refund_seq, c.last_reimbursement_seq, c.last_reimbursement_reversal_seq) = (4, 0, 0, 0) FROM public.business_staff_counters AS c WHERE c.business_id = '9a1e5100-0000-4000-8000-000000000201'), 'only the expense counter moved';
  ASSERT (SELECT count(*) = 4 AND bool_and(e.created_by = '9a1e5100-0000-4000-8000-000000000101') AND count(DISTINCT e.ledger_seq) = 4 AND array_agg(e.expense_seq ORDER BY e.ledger_seq) = ARRAY[1, 2, 3, 4]::bigint[] FROM public.staff_expenses AS e), 'who recorded them, no gaps';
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
  RAISE NOTICE 'PASS FILE I01_expenses_and_claims';
END;
$test$;
