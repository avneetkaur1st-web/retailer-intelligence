-- I03_refunds | refunds of business-paid expenses: limits, voids and retries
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
  r := public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000410', NULL, 'travel', NULL, 1000, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash');
  PERFORM set_config('rtest.x1', r->>'expense_id', true);
  r := public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000411', NULL, 'travel', NULL, 300, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash');
  PERFORM set_config('rtest.x2', r->>'expense_id', true);
  r := public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000412', current_setting('rtest.a1')::uuid, 'travel', NULL, 500, '2020-03-10', 'employee_paid_reimbursable', NULL, NULL);
  PERFORM set_config('rtest.c1', r->>'expense_id', true);
  r := public.decide_reimbursement_claim(current_setting('rtest.c1')::uuid, 'approved', 500);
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
    PERFORM public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000501', 0, '2020-04-05 12:00+05:30', 'cash', 'Returned goods');
    ASSERT false, 'zero: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'zero: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000501', -1, '2020-04-05 12:00+05:30', 'cash', 'Returned goods');
    ASSERT false, 'negative: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'negative: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000501', NULL, '2020-04-05 12:00+05:30', 'cash', 'Returned goods');
    ASSERT false, 'no amount: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'no amount: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000501', 'NaN', '2020-04-05 12:00+05:30', 'cash', 'Returned goods');
    ASSERT false, 'not a number: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'not a number: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000501', 1.001, '2020-04-05 12:00+05:30', 'cash', 'Returned goods');
    ASSERT false, 'three decimals: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'three decimals: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000501', 1000000000, '2020-04-05 12:00+05:30', 'cash', 'Returned goods');
    ASSERT false, 'too large: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'too large: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000501', 10, NULL, 'cash', 'Returned goods');
    ASSERT false, 'no date: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'no date: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000501', 10, '2020-03-10 11:59:59+05:30', 'cash', 'Returned goods');
    ASSERT false, 'before the expense was paid: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'before the expense was paid: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000501', 10, now() + interval '20 minutes', 'cash', 'Returned goods');
    ASSERT false, 'in the future: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'in the future: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000501', 10, 'infinity', 'cash', 'Returned goods');
    ASSERT false, 'infinite date: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'infinite date: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000501', 10, '2020-04-05 12:00+05:30', NULL, 'Returned goods');
    ASSERT false, 'no method: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'no method: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000501', 10, '2020-04-05 12:00+05:30', 'card', 'Returned goods');
    ASSERT false, 'unknown method: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'unknown method: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000501', 10, '2020-04-05 12:00+05:30', 'cash', NULL);
    ASSERT false, 'no reason: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'no reason: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000501', 10, '2020-04-05 12:00+05:30', 'cash', '  ');
    ASSERT false, 'blank reason: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'blank reason: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000501', 10, '2020-04-05 12:00+05:30', 'cash', repeat('x', 301));
    ASSERT false, 'long reason: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'long reason: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000501', 10, '2020-04-05 12:00+05:30', 'cash', 'Returned goods', repeat('x', 65));
    ASSERT false, 'long reference: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'long reference: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_business_expense_refund(current_setting('rtest.x1')::uuid, NULL, 10, '2020-04-05 12:00+05:30', 'cash', 'Returned goods');
    ASSERT false, 'no key: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'no key: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_business_expense_refund(NULL, '9a1e5100-0000-4000-8000-000000000501', 10, '2020-04-05 12:00+05:30', 'cash', 'Returned goods');
    ASSERT false, 'no expense: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'no expense: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000501', 1000.01, '2020-04-05 12:00+05:30', 'cash', 'Returned goods');
    ASSERT false, 'more than the expense: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'exceeds_outstanding',
      'more than the expense: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_business_expense_refund(current_setting('rtest.c1')::uuid, '9a1e5100-0000-4000-8000-000000000501', 10, '2020-04-05 12:00+05:30', 'cash', 'Returned goods');
    ASSERT false, 'refunding a claim: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'refunding a claim: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.void_business_expense_refund(current_setting('rtest.x1')::uuid, NULL);
    ASSERT false, 'void: no reason: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'void: no reason: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.void_business_expense_refund(current_setting('rtest.x1')::uuid, '  ');
    ASSERT false, 'void: blank reason: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'void: blank reason: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.void_business_expense_refund(NULL, 'Wrong entry');
    ASSERT false, 'void: no refund: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'void: no refund: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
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
      )::text), 'refused refunds must change nothing';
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
  r := public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000510', 400, '2020-04-05 12:00+05:30', 'cash', 'Returned goods', ' UTR1 ');
  ASSERT (r->>'replayed')::boolean IS FALSE AND r->>'refund_number' = 'ERF-000001' AND (r->>'refund_amount')::numeric = 400 AND r->>'refund_reason' = 'Returned goods' AND r->>'refund_transaction_ref' = 'UTR1' AND (r->>'amount')::numeric = 1000 AND (r->>'refunded_total')::numeric = 400 AND (r->>'net_business_paid')::numeric = 600, 'part refund; the expense keeps its amount';
  PERFORM set_config('rtest.f1', r->>'refund_id', true);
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
  r := public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000510', 400.00, '2020-04-05 06:30+00', 'cash', 'Returned goods', 'UTR1');
  ASSERT (r->>'replayed')::boolean IS TRUE AND r->>'refund_id' = current_setting('rtest.f1'), 'retry written differently';
  BEGIN
    PERFORM public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000510', 401, '2020-04-05 12:00+05:30', 'cash', 'Returned goods', 'UTR1');
    ASSERT false, 'same key, other amount: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'idempotency_key_conflict',
      'same key, other amount: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000510', 400, '2020-04-05 12:00+05:30', 'upi', 'Returned goods', 'UTR1');
    ASSERT false, 'same key, other method: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'idempotency_key_conflict',
      'same key, other method: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000510', 400, '2020-04-05 12:00+05:30', 'cash', 'Other', 'UTR1');
    ASSERT false, 'same key, other reason: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'idempotency_key_conflict',
      'same key, other reason: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000510', 400, '2020-04-05 12:00+05:30', 'cash', 'Returned goods');
    ASSERT false, 'same key, other reference: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'idempotency_key_conflict',
      'same key, other reference: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000510', 400, '2020-04-06 12:00+05:30', 'cash', 'Returned goods', 'UTR1');
    ASSERT false, 'same key, other date: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'idempotency_key_conflict',
      'same key, other date: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_business_expense_refund(current_setting('rtest.x2')::uuid, '9a1e5100-0000-4000-8000-000000000510', 400, '2020-04-05 12:00+05:30', 'cash', 'Returned goods', 'UTR1');
    ASSERT false, 'same key, other expense: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'idempotency_key_conflict',
      'same key, other expense: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000511', 600.01, '2020-04-05 12:00+05:30', 'cash', 'Returned goods');
    ASSERT false, 'more than what is left: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'exceeds_outstanding',
      'more than what is left: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.void_staff_expense(current_setting('rtest.x1')::uuid, 'Entered twice');
    ASSERT false, 'voiding a refunded expense: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'voiding a refunded expense: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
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
  r := public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000511', 600, '2020-03-10 12:00+05:30', 'cash', 'Returned goods');
  ASSERT r->>'refund_number' = 'ERF-000002' AND (r->>'net_business_paid')::numeric = 0, 'the rest, at the moment of payment';
  PERFORM set_config('rtest.f2', r->>'refund_id', true);
  BEGIN
    PERFORM public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000512', 0.01, '2020-04-05 12:00+05:30', 'cash', 'Returned goods');
    ASSERT false, 'a fully refunded expense: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'exceeds_outstanding',
      'a fully refunded expense: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000512', 600, '2020-03-10 12:00+05:30', 'cash', 'Returned goods');
    ASSERT false, 'the same refund again with a new key: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'exceeds_outstanding',
      'the same refund again with a new key: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  r := public.void_business_expense_refund(current_setting('rtest.f2')::uuid, ' Wrong entry ');
  ASSERT (r->>'replayed')::boolean IS FALSE AND r->>'refund_voided' = 'true' AND r->>'refund_void_reason' = 'Wrong entry' AND (r->>'refunded_total')::numeric = 400 AND (r->>'net_business_paid')::numeric = 600, 'a refund voided counts no more';
  r := public.void_business_expense_refund(current_setting('rtest.f2')::uuid, 'Wrong entry');
  ASSERT (r->>'replayed')::boolean IS TRUE, 'void retry';
  BEGIN
    PERFORM public.void_business_expense_refund(current_setting('rtest.f2')::uuid, 'Other');
    ASSERT false, 'voiding again for another reason: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'voiding again for another reason: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  r := public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000511', 600, '2020-03-10 12:00+05:30', 'cash', 'Returned goods');
  ASSERT (r->>'replayed')::boolean IS TRUE AND r->>'refund_voided' = 'true', 'a late retry does not bring it back';
  r := public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000513', 100, '2020-04-05 12:00+05:30', 'cash', 'Returned goods');
  ASSERT r->>'refund_number' = 'ERF-000003' AND (r->>'net_business_paid')::numeric = 500, 'the voided amount can be refunded properly';
  PERFORM set_config('rtest.f3', r->>'refund_id', true);
  r := public.void_business_expense_refund(current_setting('rtest.f1')::uuid, 'Wrong entry');
  r := public.void_business_expense_refund(current_setting('rtest.f3')::uuid, 'Wrong entry');
  r := public.void_staff_expense(current_setting('rtest.x1')::uuid, 'Entered twice');
  ASSERT r->>'is_voided' = 'true' AND (r->>'net_business_paid')::numeric = 0, 'without active refunds the expense can be voided';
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
  ASSERT (SELECT (c.last_expense_seq, c.last_expense_refund_seq, c.last_reimbursement_seq, c.last_reimbursement_reversal_seq) = (3, 3, 0, 0) FROM public.business_staff_counters AS c WHERE c.business_id = '9a1e5100-0000-4000-8000-000000000201'), 'refund counter';
  ASSERT (SELECT count(*) = 3 AND bool_and(f.created_by = '9a1e5100-0000-4000-8000-000000000101' AND f.voided_by = '9a1e5100-0000-4000-8000-000000000101' AND f.voided_seq > f.ledger_seq) AND sum(f.amount) = 1100 FROM public.business_expense_refunds AS f), 'every refund stays on record';
  BEGIN
    UPDATE public.business_expense_refunds SET amount = 1;
    ASSERT false, 'as postgres: amount: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'immutable_change',
      'as postgres: amount: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    UPDATE public.business_expense_refunds SET reason = 'x';
    ASSERT false, 'as postgres: reason: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'immutable_change',
      'as postgres: reason: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    UPDATE public.business_expense_refunds SET voided_at = NULL, voided_by = NULL, voided_seq = NULL, void_reason = NULL;
    ASSERT false, 'as postgres: undo a void: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'immutable_change',
      'as postgres: undo a void: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    DELETE FROM public.business_expense_refunds;
    ASSERT false, 'as postgres: deleted: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'immutable_change',
      'as postgres: deleted: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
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
  RAISE NOTICE 'PASS FILE I03_refunds';
END;
$test$;
