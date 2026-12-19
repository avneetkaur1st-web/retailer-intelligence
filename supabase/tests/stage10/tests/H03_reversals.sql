-- H03_reversals | reasons, partial and full reversals, limits, retries and numbering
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
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000401', 'Staff a1', NULL, 'Cashier', '2020-01-01', 10000, false);
  PERFORM set_config('rtest.a1', r->>'employee_id', true);
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000402', 'Staff a2', NULL, 'Cashier', '2020-01-01', 10000, false);
  PERFORM set_config('rtest.a2', r->>'employee_id', true);
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-03-01');
  PERFORM set_config('rtest.run', r->>'run_id', true);
  PERFORM set_config('rtest.fp_run', r->>'fingerprint', true);
  r := public.finalize_payroll_run(current_setting('rtest.run')::uuid, current_setting('rtest.fp_run'));
  ASSERT r->>'status' = 'finalized' AND (r->>'replayed')::boolean IS FALSE, 'finalized';
  r := public.record_salary_payment(current_setting('rtest.run')::uuid, current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000510', 4000, '2020-03-31 18:00+05:30', 'cash');
  PERFORM set_config('rtest.p1', r->>'payment_id', true);
  r := public.record_salary_payment(current_setting('rtest.run')::uuid, current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000511', 6000, '2020-03-31 18:00+05:30', 'upi', 'UTR1');
  PERFORM set_config('rtest.p2', r->>'payment_id', true);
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
  PERFORM set_config('rtest.paid', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id)::text FROM public.salary_payments AS p), true);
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
    PERFORM public.reverse_salary_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000520', 100, NULL);
    ASSERT false, 'no reason: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'no reason: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.reverse_salary_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000520', 100, '  ');
    ASSERT false, 'blank reason: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'blank reason: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.reverse_salary_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000520', 100, repeat('x', 301));
    ASSERT false, 'long reason: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'long reason: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.reverse_salary_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000520', 0, 'Sent twice');
    ASSERT false, 'zero: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'zero: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.reverse_salary_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000520', -1, 'Sent twice');
    ASSERT false, 'negative: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'negative: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.reverse_salary_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000520', NULL, 'Sent twice');
    ASSERT false, 'no amount: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'no amount: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.reverse_salary_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000520', 'NaN', 'Sent twice');
    ASSERT false, 'not a number: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'not a number: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.reverse_salary_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000520', 1.001, 'Sent twice');
    ASSERT false, 'three decimals: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'three decimals: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.reverse_salary_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000520', 1000000000, 'Sent twice');
    ASSERT false, 'too large: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'too large: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.reverse_salary_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000520', 100, 'Sent twice', '2020-03-31 17:59:59+05:30');
    ASSERT false, 'before the payment: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'before the payment: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.reverse_salary_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000520', 100, 'Sent twice', now() + interval '20 minutes');
    ASSERT false, 'in the future: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'in the future: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.reverse_salary_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000520', 100, 'Sent twice', 'infinity');
    ASSERT false, 'infinite date: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'infinite date: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.reverse_salary_payment(current_setting('rtest.p1')::uuid, NULL, 100, 'Sent twice');
    ASSERT false, 'no key: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'no key: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.reverse_salary_payment(NULL, '9a1e5100-0000-4000-8000-000000000520', 100, 'Sent twice');
    ASSERT false, 'no payment: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'no payment: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.reverse_salary_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000520', 4000.01, 'Sent twice');
    ASSERT false, 'more than the payment, although more was paid in all: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'exceeds_outstanding',
      'more than the payment, although more was paid in all: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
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
      )::text), 'refused reversals must change nothing';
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
  r := public.reverse_salary_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000530', 1500, ' Sent twice ');
  ASSERT (r->>'replayed')::boolean IS FALSE AND r->>'reversal_number' = 'REV-000001' AND r->>'payment_number' = 'PAY-000001' AND r->>'reason' = 'Sent twice' AND (r->>'payment_reversed')::numeric = 1500 AND (r->>'payment_remaining')::numeric = 2500
    AND (r->>'net_paid')::numeric = 8500 AND (r->>'outstanding')::numeric = 1500 AND r->>'payment_status' = 'partially_paid', 'part reversal';
  PERFORM set_config('rtest.v1', r->>'reversal_id', true);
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
  r := public.reverse_salary_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000530', 1500.00, 'Sent twice');
  ASSERT (r->>'replayed')::boolean IS TRUE AND r->>'reversal_id' = current_setting('rtest.v1') AND (r->>'payment_reversed')::numeric = 1500 AND (r->>'outstanding')::numeric = 1500, 'retry without a date';
  BEGIN
    PERFORM public.reverse_salary_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000530', 1500.01, 'Sent twice');
    ASSERT false, 'same key, other amount: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'idempotency_key_conflict',
      'same key, other amount: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.reverse_salary_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000530', 1500, 'Other');
    ASSERT false, 'same key, other reason: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'idempotency_key_conflict',
      'same key, other reason: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.reverse_salary_payment(current_setting('rtest.p2')::uuid, '9a1e5100-0000-4000-8000-000000000530', 1500, 'Sent twice');
    ASSERT false, 'same key, other payment: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'idempotency_key_conflict',
      'same key, other payment: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.reverse_salary_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000530', 1500, 'Sent twice', now());
    ASSERT false, 'same key, now with a date: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'idempotency_key_conflict',
      'same key, now with a date: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.reverse_salary_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000531', 2500.01, 'Sent twice');
    ASSERT false, 'more than what is left of the payment: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'exceeds_outstanding',
      'more than what is left of the payment: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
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
  r := public.reverse_salary_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000531', 2500, 'Sent twice', '2020-03-31 18:00+05:30');
  ASSERT r->>'reversal_number' = 'REV-000002' AND (r->>'payment_remaining')::numeric = 0 AND (r->>'outstanding')::numeric = 4000, 'the rest, at the same moment as the payment';
  BEGIN
    PERFORM public.reverse_salary_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000532', 0.01, 'Sent twice');
    ASSERT false, 'a fully reversed payment: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'exceeds_outstanding',
      'a fully reversed payment: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.reverse_salary_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000532', 2500, 'Sent twice', '2020-03-31 18:00+05:30');
    ASSERT false, 'the same reversal again with a new key: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'exceeds_outstanding',
      'the same reversal again with a new key: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  r := public.reverse_salary_payment(current_setting('rtest.p2')::uuid, '9a1e5100-0000-4000-8000-000000000533', 6000, 'Sent twice');
  ASSERT r->>'reversal_number' = 'REV-000003' AND (r->>'net_paid')::numeric = 0 AND (r->>'outstanding')::numeric = 10000 AND r->>'payment_status' = 'unpaid', 'full reversal: everything is owed again';
  r := public.record_salary_payment(current_setting('rtest.run')::uuid, current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000540', 10000, '2020-03-31 18:00+05:30', 'cash');
  ASSERT r->>'payment_number' = 'PAY-000003' AND (r->>'outstanding')::numeric = 0 AND r->>'payment_status' = 'paid', 'and can be paid again';
  r := public.reverse_salary_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000530', 1500, 'Sent twice');
  ASSERT (r->>'replayed')::boolean IS TRUE AND (r->>'payment_reversed')::numeric = 4000 AND (r->>'outstanding')::numeric = 0, 'a late retry changes nothing';
  r := public.record_salary_payment(current_setting('rtest.run')::uuid, current_setting('rtest.a2')::uuid, '9a1e5100-0000-4000-8000-000000000541', 100, now() + interval '4 minutes', 'cash');
  PERFORM set_config('rtest.p4', r->>'payment_id', true);
  r := public.reverse_salary_payment(current_setting('rtest.p4')::uuid, '9a1e5100-0000-4000-8000-000000000542', 100, 'Sent twice');
  ASSERT (r->>'reversed_at')::timestamptz >= now() + interval '4 minutes', 'a payment dated slightly ahead can be reversed at once';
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
  ASSERT (SELECT string_agg(concat_ws('|', v.reversal_seq, v.reversal_number, v.amount, v.reason), ',' ORDER BY v.reversal_seq) FROM public.salary_payment_reversals AS v) =
    '1|REV-000001|1500.00|Sent twice,2|REV-000002|2500.00|Sent twice,3|REV-000003|6000.00|Sent twice,4|REV-000004|100.00|Sent twice', 'stored reversals, no gaps';
  ASSERT (SELECT count(*) = 4 AND bool_and(v.created_by = '9a1e5100-0000-4000-8000-000000000101' AND v.created_at IS NOT NULL) AND count(DISTINCT v.ledger_seq) = 4 FROM public.salary_payment_reversals AS v), 'who reversed them';
  ASSERT (SELECT c.last_salary_payment_seq = 4 AND c.last_salary_reversal_seq = 4 FROM public.business_staff_counters AS c WHERE c.business_id = '9a1e5100-0000-4000-8000-000000000201'), 'each kind has its own counter';
  ASSERT current_setting('rtest.paid') = (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id)::text FROM public.salary_payments AS p WHERE p.id IN (current_setting('rtest.p1')::uuid, current_setting('rtest.p2')::uuid)), 'the original payments are exactly as recorded';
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
  RAISE NOTICE 'PASS FILE H03_reversals';
END;
$test$;
