-- J02_after_anonymization | what is refused and what still works after anonymization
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
  r := public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000410', '2020-03-02 09:00+05:30', '2020-03-02 17:00+05:30', NULL, NULL);
  PERFORM set_config('rtest.n1', r->>'entry_id', true);
  r := public.deactivate_employee(current_setting('rtest.a1')::uuid, '2020-03-31', NULL);
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-03-01');
  PERFORM set_config('rtest.run', r->>'run_id', true);
  PERFORM set_config('rtest.fp_run', r->>'fingerprint', true);
  r := public.finalize_payroll_run(current_setting('rtest.run')::uuid, current_setting('rtest.fp_run'));
  ASSERT r->>'status' = 'finalized' AND (r->>'replayed')::boolean IS FALSE, 'finalized';
  r := public.record_salary_payment(current_setting('rtest.run')::uuid, current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000420', 10000, '2020-03-31 18:00+05:30', 'cash');
  PERFORM set_config('rtest.s1', r->>'payment_id', true);
  r := public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000430', current_setting('rtest.a1')::uuid, 'travel', NULL, 300, '2020-03-10', 'employee_paid_reimbursable', NULL, NULL);
  PERFORM set_config('rtest.c1', r->>'expense_id', true);
  r := public.decide_reimbursement_claim(current_setting('rtest.c1')::uuid, 'approved', 300);
  r := public.record_reimbursement_payment(current_setting('rtest.c1')::uuid, '9a1e5100-0000-4000-8000-000000000431', 300, '2020-04-02 12:00+05:30', 'upi');
  PERFORM set_config('rtest.m1', r->>'payment_id', true);
  r := public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000432', current_setting('rtest.a1')::uuid, 'travel', NULL, 40, '2020-03-10', 'employee_paid_reimbursable', NULL, NULL);
  PERFORM set_config('rtest.c2', r->>'expense_id', true);
  r := public.decide_reimbursement_claim(current_setting('rtest.c2')::uuid, 'rejected', NULL);
  r := public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000433', current_setting('rtest.a1')::uuid, 'travel', NULL, 500, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash');
  PERFORM set_config('rtest.x1', r->>'expense_id', true);
  r := public.anonymize_former_employee(current_setting('rtest.a1')::uuid);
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
    PERFORM public.update_employee_details(current_setting('rtest.a1')::uuid, 'Asha Patil', '9876543210', 'Cashier', now());
    ASSERT false, 'restoring the details: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'restoring the details: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE '%anonymized%', 'restoring the details: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.deactivate_employee(current_setting('rtest.a1')::uuid, '2020-03-30', NULL);
    ASSERT false, 'another last day: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'another last day: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.set_employee_compensation(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000501', '2020-05-01', 20000, false, NULL);
    ASSERT false, 'new salary: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'new salary: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.withdraw_employee_compensation(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000502', '2020-05-01', NULL);
    ASSERT false, 'withdrawing a salary: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'withdrawing a salary: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.clock_in(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000503', NULL, NULL);
    ASSERT false, 'clock in: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'clock in: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE '%anonymized%', 'clock in: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.clock_out(current_setting('rtest.n1')::uuid, NULL);
    ASSERT false, 'clock out: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'clock out: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE '%anonymized%', 'clock out: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000504', '2020-04-02 09:00+05:30', '2020-04-02 17:00+05:30', NULL, NULL);
    ASSERT false, 'shift: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'shift: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE '%anonymized%', 'shift: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.correct_attendance_entry(current_setting('rtest.n1')::uuid, '9a1e5100-0000-4000-8000-000000000505', '2020-03-02 10:00+05:30', '2020-03-02 17:00+05:30', 'Wrong time', NULL, NULL);
    ASSERT false, 'shift correction: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'shift correction: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE '%anonymized%', 'shift correction: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.void_attendance_entry(current_setting('rtest.n1')::uuid, 'Entered twice');
    ASSERT false, 'shift void: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'shift void: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE '%anonymized%', 'shift void: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000506', '2020-04-03', 'present', NULL);
    ASSERT false, 'day mark: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'day mark: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE '%anonymized%', 'day mark: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.add_payroll_adjustment(current_setting('rtest.run')::uuid, current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000507', 100, 'Festival bonus');
    ASSERT false, 'payroll adjustment: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'payroll adjustment: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE '%anonymized%', 'payroll adjustment: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_salary_payment(current_setting('rtest.run')::uuid, current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000508', 1, '2020-03-31 18:00+05:30', 'cash');
    ASSERT false, 'salary payment: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'salary payment: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE '%anonymized%', 'salary payment: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.reverse_salary_payment(current_setting('rtest.s1')::uuid, '9a1e5100-0000-4000-8000-000000000509', 1, 'Sent twice');
    ASSERT false, 'salary reversal: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'salary reversal: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE '%anonymized%', 'salary reversal: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_salary_payment(current_setting('rtest.run')::uuid, current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000420', 10000, '2020-03-31 18:00+05:30', 'cash');
    ASSERT false, 'the earlier salary payment sent again: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'the earlier salary payment sent again: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE '%anonymized%', 'the earlier salary payment sent again: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000510', current_setting('rtest.a1')::uuid, 'travel', NULL, 10, '2020-03-10', 'employee_paid_reimbursable', NULL, NULL);
    ASSERT false, 'new claim: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'new claim: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE '%anonymized%', 'new claim: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000511', current_setting('rtest.a1')::uuid, 'travel', NULL, 10, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash');
    ASSERT false, 'new expense for this employee: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'new expense for this employee: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE '%anonymized%', 'new expense for this employee: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.decide_reimbursement_claim(current_setting('rtest.c2')::uuid, 'approved', 40);
    ASSERT false, 'deciding a claim: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'deciding a claim: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE '%anonymized%', 'deciding a claim: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.withdraw_reimbursement_claim(current_setting('rtest.c2')::uuid, 'Not needed');
    ASSERT false, 'withdrawing a claim: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'withdrawing a claim: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE '%anonymized%', 'withdrawing a claim: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_reimbursement_payment(current_setting('rtest.c1')::uuid, '9a1e5100-0000-4000-8000-000000000512', 1, '2020-04-02 12:00+05:30', 'upi');
    ASSERT false, 'reimbursement: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'reimbursement: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE '%anonymized%', 'reimbursement: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.reverse_reimbursement_payment(current_setting('rtest.m1')::uuid, '9a1e5100-0000-4000-8000-000000000513', 1, 'Wrong account');
    ASSERT false, 'reimbursement reversal: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'reimbursement reversal: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE '%anonymized%', 'reimbursement reversal: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_reimbursement_payment(current_setting('rtest.c1')::uuid, '9a1e5100-0000-4000-8000-000000000431', 300, '2020-04-02 12:00+05:30', 'upi');
    ASSERT false, 'the earlier reimbursement sent again: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'the earlier reimbursement sent again: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE '%anonymized%', 'the earlier reimbursement sent again: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.void_staff_expense(current_setting('rtest.c1')::uuid, 'Entered twice');
    ASSERT false, 'voiding the paid claim: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'has_unreversed_payments',
      'voiding the paid claim: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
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
      )::text), 'refused operations must change nothing';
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
  BEGIN
    UPDATE public.employees SET full_name = 'Asha Patil' WHERE id = current_setting('rtest.a1')::uuid;
    ASSERT false, 'as postgres: name back: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'immutable_change',
      'as postgres: name back: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    UPDATE public.employees SET phone = '9876543210' WHERE id = current_setting('rtest.a1')::uuid;
    ASSERT false, 'as postgres: phone back: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'immutable_change',
      'as postgres: phone back: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    UPDATE public.employees SET is_anonymized = false, anonymized_at = NULL, anonymized_by = NULL WHERE id = current_setting('rtest.a1')::uuid;
    ASSERT false, 'as postgres: undone: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'immutable_change',
      'as postgres: undone: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    UPDATE public.employees SET anonymized_by = '9a1e5100-0000-4000-8000-000000000102' WHERE id = current_setting('rtest.a1')::uuid;
    ASSERT false, 'as postgres: another actor: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'immutable_change',
      'as postgres: another actor: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    UPDATE public.employees SET anonymized_by = NULL, designation = 'x' WHERE id = current_setting('rtest.a1')::uuid;
    ASSERT false, 'as postgres: clearing the actor with another change: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'immutable_change',
      'as postgres: clearing the actor with another change: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    UPDATE public.employees SET full_name = 'Someone', is_anonymized = true, anonymized_at = now() WHERE id = current_setting('rtest.a2')::uuid;
    ASSERT false, 'as postgres: another masked name: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'immutable_change',
      'as postgres: another masked name: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    UPDATE public.employees SET full_name = 'Former employee', phone = NULL, is_anonymized = true, anonymized_at = now(), designation = 'x' WHERE id = current_setting('rtest.a2')::uuid;
    ASSERT false, 'as postgres: masking with another change: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'immutable_change',
      'as postgres: masking with another change: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    UPDATE public.payroll_lines SET employee_name_snapshot = 'Asha Patil', name_anonymized = false WHERE employee_id = current_setting('rtest.a1')::uuid;
    ASSERT false, 'as postgres: payroll name back: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'immutable_change',
      'as postgres: payroll name back: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    DELETE FROM public.employees WHERE id = current_setting('rtest.a1')::uuid;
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
      )::text), 'the guards must keep every record';
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $test$
BEGIN
  PERFORM set_config('rtest.row', (SELECT to_jsonb(e)::text FROM public.employees AS e WHERE e.id = current_setting('rtest.a1')::uuid), true);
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
  r := public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000520', 100, '2020-04-05 12:00+05:30', 'cash', 'Returned goods');
  ASSERT (r->>'net_business_paid')::numeric = 400, 'money back for a business-paid expense';
  PERFORM set_config('rtest.f1', r->>'refund_id', true);
  r := public.void_business_expense_refund(current_setting('rtest.f1')::uuid, 'Wrong entry');
  r := public.void_staff_expense(current_setting('rtest.x1')::uuid, 'Entered twice');
  ASSERT r->>'is_voided' = 'true', 'a business-paid entry voided';
  r := public.record_salary_payment(current_setting('rtest.run')::uuid, current_setting('rtest.a2')::uuid, '9a1e5100-0000-4000-8000-000000000521', 10000, '2020-03-31 18:00+05:30', 'cash');
  ASSERT r->>'payment_status' = 'paid', 'other staff are paid as usual';
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-04-01');
  ASSERT r->>'employee_count' = '1', 'the next payroll leaves the former employee out';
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
  ASSERT current_setting('rtest.row') = (SELECT to_jsonb(e)::text FROM public.employees AS e WHERE e.id = current_setting('rtest.a1')::uuid), 'the masked record is untouched';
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
  RAISE NOTICE 'PASS FILE J02_after_anonymization';
END;
$test$;
