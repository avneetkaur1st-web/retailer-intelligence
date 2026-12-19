-- E04_deactivate_employee | deactivation rules and preserved history
-- Stage 10 draft only (migrations 005 + 006). The runner supplies fixtures and rolls back.
DO $test$
BEGIN
  IF current_setting('plpgsql.check_asserts') IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'plpgsql.check_asserts is off, so ASSERT would check nothing' USING ERRCODE = 'P0004';
  END IF;
  ASSERT current_setting('rtest.stage10_mode', true) = 'draft'
    AND current_setting('rtest.harness_txid', true) = txid_current()::text
    AND now() < statement_timestamp()
    AND current_user = 'postgres', 'requires the draft harness transaction';
  ASSERT to_regprocedure('public.create_employee(uuid,uuid,text,text,text,date,numeric,boolean)') IS NOT NULL,
    'migration 006 is not loaded in this transaction';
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
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000401', 'Asha Patil', NULL, 'Cashier', '2020-01-01', 1000, false);
  PERFORM set_config('rtest.a1', r->>'employee_id', true);
  r := public.set_employee_compensation(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000421', '2020-03-01', 2000, false, NULL);
  r := public.set_employee_compensation(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000422', '2020-09-01', 3000, false, NULL);
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000402', 'Open Shift', NULL, 'Cashier', '2020-01-01', 15000, false);
  PERFORM set_config('rtest.a2', r->>'employee_id', true);
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000403', 'Later Mark', NULL, 'Cashier', '2020-01-01', 15000, false);
  PERFORM set_config('rtest.a3', r->>'employee_id', true);
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000404', 'Later Shift', NULL, 'Cashier', '2020-01-01', 15000, false);
  PERFORM set_config('rtest.a4', r->>'employee_id', true);
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $test$
BEGIN
  INSERT INTO public.attendance_entries (business_id, employee_id, started_at, ended_at, work_date, source, ledger_seq, idempotency_key, request_fingerprint)
  VALUES ('9a1e5100-0000-4000-8000-000000000201', current_setting('rtest.a1')::uuid, '2020-06-30 20:00+05:30', '2020-07-01 04:00+05:30', '2020-06-30', 'manual', 901, '9a1e5100-0000-4000-8000-000000000440', repeat('a', 64));
  INSERT INTO public.attendance_day_marks (business_id, employee_id, work_date, revision, mark, ledger_seq, idempotency_key, request_fingerprint)
  VALUES ('9a1e5100-0000-4000-8000-000000000201', current_setting('rtest.a1')::uuid, '2020-06-29', 1, 'paid_leave', 902, '9a1e5100-0000-4000-8000-000000000441', repeat('a', 64));
  INSERT INTO public.attendance_entries (business_id, employee_id, started_at, ended_at, work_date, source, ledger_seq, idempotency_key, request_fingerprint)
  VALUES ('9a1e5100-0000-4000-8000-000000000201', current_setting('rtest.a2')::uuid, '2020-06-30 09:00+05:30', NULL, '2020-06-30', 'manual', 903, '9a1e5100-0000-4000-8000-000000000442', repeat('a', 64));
  INSERT INTO public.attendance_day_marks (business_id, employee_id, work_date, revision, mark, ledger_seq, idempotency_key, request_fingerprint)
  VALUES ('9a1e5100-0000-4000-8000-000000000201', current_setting('rtest.a3')::uuid, '2020-07-01', 1, 'present', 904, '9a1e5100-0000-4000-8000-000000000443', repeat('a', 64));
  INSERT INTO public.attendance_entries (business_id, employee_id, started_at, ended_at, work_date, source, ledger_seq, idempotency_key, request_fingerprint)
  VALUES ('9a1e5100-0000-4000-8000-000000000201', current_setting('rtest.a4')::uuid, '2020-07-01 09:00+05:30', '2020-07-01 17:00+05:30', '2020-07-01', 'manual', 905, '9a1e5100-0000-4000-8000-000000000444', repeat('a', 64));
  INSERT INTO public.payroll_runs (id, business_id, period_month, calculation_version, fingerprint, employee_count, total_base, total_deductions, total_net_payable)
  VALUES ('9a1e5100-0000-4000-8000-000000000501', '9a1e5100-0000-4000-8000-000000000201', '2020-05-01', 1, repeat('a', 64), 0, 0, 0, 0);
  UPDATE public.payroll_runs SET status = 'finalized', finalized_at = now(), finalized_seq = 906 WHERE id = '9a1e5100-0000-4000-8000-000000000501';
  ASSERT FOUND, 'payroll run not finalized';
  PERFORM set_config('rtest.hist', (SELECT jsonb_build_object(
        'compensation', (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM public.employee_compensation AS c),
        'attendance', (SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM public.attendance_entries AS a),
        'marks', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.attendance_day_marks AS m),
        'payroll', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.payroll_runs AS p),
        'employee', (SELECT jsonb_agg(to_jsonb(e) - ARRAY['status', 'deactivated_on', 'deactivation_reason', 'deactivated_seq', 'updated_at'] ORDER BY e.id) FROM public.employees AS e)
      )::text), true);
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $test$
BEGIN
  PERFORM set_config('rtest.snap', (SELECT jsonb_build_object(
        'employees', (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.id) FROM public.employees AS e),
        'compensation', (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM public.employee_compensation AS c),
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
    PERFORM public.deactivate_employee(current_setting('rtest.a1')::uuid, NULL, NULL);
    ASSERT false, 'no last day: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'no last day: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.deactivate_employee(current_setting('rtest.a1')::uuid, (now() AT TIME ZONE 'Asia/Kolkata')::date + 1, NULL);
    ASSERT false, 'future last day: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'future last day: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.deactivate_employee(current_setting('rtest.a1')::uuid, '2019-12-31', NULL);
    ASSERT false, 'last day before joining: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'last day before joining: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.deactivate_employee(current_setting('rtest.a1')::uuid, '2020-06-30', repeat('x', 301));
    ASSERT false, 'long reason: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'long reason: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.deactivate_employee(current_setting('rtest.a2')::uuid, '2020-06-30', NULL);
    ASSERT false, 'open shift: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'open shift: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.deactivate_employee(current_setting('rtest.a3')::uuid, '2020-06-30', NULL);
    ASSERT false, 'day mark after the last day: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'day mark after the last day: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.deactivate_employee(current_setting('rtest.a4')::uuid, '2020-06-30', NULL);
    ASSERT false, 'shift after the last day: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'shift after the last day: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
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
        'counters', (SELECT jsonb_agg(to_jsonb(n) ORDER BY n.business_id) FROM public.business_staff_counters AS n)
      )::text), 'refused deactivations must change nothing';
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
  r := public.deactivate_employee(current_setting('rtest.a1')::uuid, '2020-06-30', ' Moved away ');
  ASSERT r->>'status' = 'inactive' AND r->>'deactivated_on' = '2020-06-30' AND (r->>'replayed')::boolean IS FALSE, 'deactivated; the overnight shift belongs to the last day';
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $test$
BEGIN
  ASSERT current_setting('rtest.hist') = (SELECT jsonb_build_object(
        'compensation', (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM public.employee_compensation AS c),
        'attendance', (SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM public.attendance_entries AS a),
        'marks', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.attendance_day_marks AS m),
        'payroll', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.payroll_runs AS p),
        'employee', (SELECT jsonb_agg(to_jsonb(e) - ARRAY['status', 'deactivated_on', 'deactivation_reason', 'deactivated_seq', 'updated_at'] ORDER BY e.id) FROM public.employees AS e)
      )::text), 'salary, attendance, marks, payroll and employee details are all preserved';
  ASSERT (SELECT e.status = 'inactive' AND e.deactivated_on = '2020-06-30' AND e.deactivation_reason = 'Moved away'
    AND e.deactivated_seq = n.last_ledger_seq AND e.updated_at > e.created_at
    FROM public.employees AS e JOIN public.business_staff_counters AS n ON n.business_id = e.business_id WHERE e.id = current_setting('rtest.a1')::uuid), 'stored deactivation';
  ASSERT (SELECT count(*) = 3 FROM public.employees WHERE status = 'active'), 'other employees are untouched';
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $test$
BEGIN
  PERFORM set_config('rtest.snap', (SELECT jsonb_build_object(
        'employees', (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.id) FROM public.employees AS e),
        'compensation', (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM public.employee_compensation AS c),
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
  ASSERT (SELECT count(*) = 1 FROM public.employees WHERE id = current_setting('rtest.a1')::uuid) AND (SELECT count(*) = 3 FROM public.employee_compensation WHERE employee_id = current_setting('rtest.a1')::uuid), 'the owner still sees the employee and the salary history';
  r := public.deactivate_employee(current_setting('rtest.a1')::uuid, '2020-06-30', 'Moved away');
  ASSERT (r->>'replayed')::boolean IS TRUE, 'same deactivation again is a replay';
  BEGIN
    PERFORM public.deactivate_employee(current_setting('rtest.a1')::uuid, '2020-06-29', 'Moved away');
    ASSERT false, 'different last day: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'different last day: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.deactivate_employee(current_setting('rtest.a1')::uuid, '2020-06-30', 'Other');
    ASSERT false, 'different reason: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'different reason: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.set_employee_compensation(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000445', '2020-06-15', 9, false, NULL);
    ASSERT false, 'salary change after leaving: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'salary change after leaving: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.withdraw_employee_compensation(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000445', '2020-09-01', NULL);
    ASSERT false, 'withdrawal after leaving: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'withdrawal after leaving: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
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
        'counters', (SELECT jsonb_agg(to_jsonb(n) ORDER BY n.business_id) FROM public.business_staff_counters AS n)
      )::text), 'an inactive employee must stay unchanged';
END;
$test$;
DO $test$
DECLARE
  r jsonb;
  v_state text;
  v_hint text;
  v_message text;
BEGIN
  BEGIN
    UPDATE public.employees SET status = 'active', deactivated_on = NULL, deactivation_reason = NULL, deactivated_seq = NULL WHERE id = current_setting('rtest.a1')::uuid;
    ASSERT false, 'reactivation as postgres: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'immutable_change',
      'reactivation as postgres: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    DELETE FROM public.employees WHERE id = current_setting('rtest.a1')::uuid;
    ASSERT false, 'employee deleted as postgres: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'immutable_change',
      'employee deleted as postgres: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  INSERT INTO public.attendance_day_marks (business_id, employee_id, work_date, revision, mark, ledger_seq, idempotency_key, request_fingerprint)
  VALUES ('9a1e5100-0000-4000-8000-000000000201', current_setting('rtest.a3')::uuid, '2020-07-01', 2, 'cleared', 907, '9a1e5100-0000-4000-8000-000000000446', repeat('a', 64));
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
  r := public.deactivate_employee(current_setting('rtest.a3')::uuid, '2020-06-30', NULL);
  ASSERT r->>'status' = 'inactive', 'a cleared mark no longer blocks';
  r := public.update_employee_details(current_setting('rtest.a1')::uuid, 'Asha Corrected', NULL, 'Cashier', (SELECT e.updated_at FROM public.employees AS e WHERE e.id = current_setting('rtest.a1')::uuid));
  ASSERT (r->>'replayed')::boolean IS FALSE, 'details of a former employee can be corrected';
  r := public.deactivate_employee(current_setting('rtest.a4')::uuid, (now() AT TIME ZONE 'Asia/Kolkata')::date, NULL);
  ASSERT r->>'status' = 'inactive', 'today is an allowed last day';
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
  RAISE NOTICE 'PASS FILE E04_deactivate_employee';
END;
$test$;
