-- F06_keys_finalized_deactivated | key conflicts, finalized payroll months and history after deactivation
-- Stage 10 draft only (migrations 005 + 006 + 007). The runner supplies fixtures and rolls back.
DO $test$
BEGIN
  IF current_setting('plpgsql.check_asserts') IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'plpgsql.check_asserts is off, so ASSERT would check nothing' USING ERRCODE = 'P0004';
  END IF;
  ASSERT current_setting('rtest.stage10_mode', true) = 'draft'
    AND current_setting('rtest.harness_txid', true) = txid_current()::text
    AND now() < statement_timestamp()
    AND current_user = 'postgres', 'requires the draft harness transaction';
  ASSERT to_regprocedure('public.clock_in(uuid,uuid,timestamptz,text)') IS NOT NULL,
    'migration 007 is not loaded in this transaction';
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
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000401', 'Asha Patil', NULL, 'Cashier', '2020-01-01', 15000, false);
  PERFORM set_config('rtest.a1', r->>'employee_id', true);
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000402', 'Leaver', NULL, 'Cashier', '2020-01-01', 15000, false);
  PERFORM set_config('rtest.a2', r->>'employee_id', true);
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000403', 'Forgot To Clock Out', NULL, 'Cashier', '2020-01-01', 15000, false);
  PERFORM set_config('rtest.a3', r->>'employee_id', true);
  r := public.clock_in(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000501', '2020-02-10 09:00+05:30', 'Day');
  ASSERT (r->>'replayed')::boolean IS FALSE, 'accepted';
  PERFORM set_config('rtest.f1', r->>'entry_id', true);
  r := public.clock_out(current_setting('rtest.f1')::uuid, '2020-02-10 17:00+05:30');
  ASSERT (r->>'replayed')::boolean IS FALSE, 'accepted';
  r := public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000502', '2020-03-02 09:00+05:30', '2020-03-02 17:00+05:30', NULL, NULL);
  ASSERT (r->>'replayed')::boolean IS FALSE, 'accepted';
  PERFORM set_config('rtest.m1', r->>'entry_id', true);
  r := public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000503', '2020-02-11', 'holiday', NULL);
  ASSERT (r->>'replayed')::boolean IS FALSE, 'accepted';
  r := public.clock_in(current_setting('rtest.a3')::uuid, '9a1e5100-0000-4000-8000-000000000504', '2020-02-12 09:00+05:30', NULL);
  ASSERT (r->>'replayed')::boolean IS FALSE, 'accepted';
  PERFORM set_config('rtest.open', r->>'entry_id', true);
  r := public.record_attendance_interval(current_setting('rtest.a2')::uuid, '9a1e5100-0000-4000-8000-000000000505', '2020-03-30 22:00+05:30', '2020-03-31 06:00+05:30', NULL, NULL);
  ASSERT (r->>'replayed')::boolean IS FALSE, 'accepted';
  PERFORM set_config('rtest.l1', r->>'entry_id', true);
  r := public.set_attendance_day_mark(current_setting('rtest.a2')::uuid, '9a1e5100-0000-4000-8000-000000000506', '2020-03-29', 'half_day', NULL);
  ASSERT (r->>'replayed')::boolean IS FALSE, 'accepted';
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
    PERFORM public.clock_in(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000501', '2020-02-10 09:30+05:30', 'Day');
    ASSERT false, 'clock-in key, other time: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'idempotency_key_conflict',
      'clock-in key, other time: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.clock_in(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000501', '2020-02-10 09:00+05:30', 'Night');
    ASSERT false, 'clock-in key, other label: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'idempotency_key_conflict',
      'clock-in key, other label: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.clock_in(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000501', NULL, 'Day');
    ASSERT false, 'clock-in key, no time: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'idempotency_key_conflict',
      'clock-in key, no time: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.clock_in(current_setting('rtest.a2')::uuid, '9a1e5100-0000-4000-8000-000000000501', '2020-02-10 09:00+05:30', 'Day');
    ASSERT false, 'clock-in key, other employee: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'idempotency_key_conflict',
      'clock-in key, other employee: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000501', '2020-02-10 09:00+05:30', '2020-02-10 17:00+05:30', NULL, NULL);
    ASSERT false, 'clock-in key used to record: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'idempotency_key_conflict',
      'clock-in key used to record: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000502', '2020-03-02 09:00+05:30', '2020-03-02 18:00+05:30', NULL, NULL);
    ASSERT false, 'record key, other end: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'idempotency_key_conflict',
      'record key, other end: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000503', '2020-02-11', 'half_day', NULL);
    ASSERT false, 'mark key, other mark: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'idempotency_key_conflict',
      'mark key, other mark: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000503', '2020-02-12', 'holiday', NULL);
    ASSERT false, 'mark key, other date: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'idempotency_key_conflict',
      'mark key, other date: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  r := public.clock_in(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000501', '2020-02-10 03:30:00+00', 'Day');
  ASSERT (r->>'replayed')::boolean IS TRUE, 'the same moment written in another time zone is the same request';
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
        'counters', (SELECT jsonb_agg(to_jsonb(n) ORDER BY n.business_id) FROM public.business_staff_counters AS n)
      )::text), 'key conflicts and retries must change nothing';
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
  VALUES ('9a1e5100-0000-4000-8000-000000000501', '9a1e5100-0000-4000-8000-000000000201', '2020-02-01', 1, repeat('a', 64), 0, 0, 0, 0);
  UPDATE public.payroll_runs SET status = 'finalized', finalized_at = now(), finalized_seq = 901 WHERE id = '9a1e5100-0000-4000-8000-000000000501';
  ASSERT FOUND, 'payroll run not finalized';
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
    PERFORM public.clock_out(current_setting('rtest.open')::uuid, '2020-02-12 18:00+05:30');
    ASSERT false, 'closing a frozen shift: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'period_finalized',
      'closing a frozen shift: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.correct_attendance_entry(current_setting('rtest.f1')::uuid, '9a1e5100-0000-4000-8000-000000000510', '2020-02-10 09:00+05:30', '2020-02-10 18:00+05:30', 'Wrong time', NULL, NULL);
    ASSERT false, 'correcting a frozen shift: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'period_finalized',
      'correcting a frozen shift: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.correct_attendance_entry(current_setting('rtest.f1')::uuid, '9a1e5100-0000-4000-8000-000000000510', '2020-03-05 09:00+05:30', '2020-03-05 18:00+05:30', 'Wrong time', NULL, NULL);
    ASSERT false, 'moving a frozen shift out: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'period_finalized',
      'moving a frozen shift out: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.correct_attendance_entry(current_setting('rtest.m1')::uuid, '9a1e5100-0000-4000-8000-000000000510', '2020-02-20 09:00+05:30', '2020-02-20 17:00+05:30', 'Wrong time', NULL, NULL);
    ASSERT false, 'moving a shift into a frozen month: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'period_finalized',
      'moving a shift into a frozen month: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.void_attendance_entry(current_setting('rtest.f1')::uuid, 'Entered twice');
    ASSERT false, 'voiding a frozen shift: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'period_finalized',
      'voiding a frozen shift: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000510', '2020-02-29 22:00+05:30', '2020-03-01 06:00+05:30', NULL, NULL);
    ASSERT false, 'night shift starting on the last frozen day: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'period_finalized',
      'night shift starting on the last frozen day: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.clock_in(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000510', '2020-02-29 23:59:59+05:30', NULL);
    ASSERT false, 'clock-in on the last frozen day: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'period_finalized',
      'clock-in on the last frozen day: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000510', '2020-02-29', 'present', NULL);
    ASSERT false, 'mark on the last frozen day: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'period_finalized',
      'mark on the last frozen day: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000510', '2020-02-11', 'cleared', 'x');
    ASSERT false, 'clearing a frozen mark: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'period_finalized',
      'clearing a frozen mark: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  r := public.clock_in(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000501', '2020-02-10 09:00+05:30', 'Day');
  ASSERT (r->>'replayed')::boolean IS TRUE, 'retry after finalization';
  r := public.clock_out(current_setting('rtest.f1')::uuid, '2020-02-10 17:00+05:30');
  ASSERT (r->>'replayed')::boolean IS TRUE, 'clock-out retry after finalization';
  r := public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000503', '2020-02-11', 'holiday', NULL);
  ASSERT (r->>'replayed')::boolean IS TRUE, 'mark retry after finalization';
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
        'counters', (SELECT jsonb_agg(to_jsonb(n) ORDER BY n.business_id) FROM public.business_staff_counters AS n)
      )::text), 'refusals and retries in a finalized month must change nothing';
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
  r := public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000511', '2020-03-01 00:00+05:30', '2020-03-01 06:00+05:30', NULL, NULL);
  ASSERT (r->>'replayed')::boolean IS FALSE, 'the first open moment';
  r := public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000512', '2020-03-01', 'half_day', NULL);
  ASSERT (r->>'replayed')::boolean IS FALSE, 'the first open day';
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
  PERFORM set_config('rtest.hist', (SELECT jsonb_build_object('attendance', (SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM public.attendance_entries AS a),
        'marks', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.attendance_day_marks AS m))::text), true);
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
  r := public.deactivate_employee(current_setting('rtest.a2')::uuid, '2020-03-30', NULL);
  ASSERT r->>'status' = 'inactive', 'deactivated; the night shift belongs to the last day';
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
  ASSERT current_setting('rtest.hist') = (SELECT jsonb_build_object('attendance', (SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM public.attendance_entries AS a),
        'marks', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.attendance_day_marks AS m))::text), 'deactivation keeps all attendance and marks';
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
  ASSERT (SELECT count(*) = 1 FROM public.attendance_entries WHERE employee_id = current_setting('rtest.a2')::uuid) AND (SELECT count(*) = 1 FROM public.attendance_day_marks WHERE employee_id = current_setting('rtest.a2')::uuid), 'the owner still sees the history';
  BEGIN
    PERFORM public.clock_in(current_setting('rtest.a2')::uuid, '9a1e5100-0000-4000-8000-000000000520', '2020-03-20 09:00+05:30', NULL);
    ASSERT false, 'clock-in after leaving: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'clock-in after leaving: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_attendance_interval(current_setting('rtest.a2')::uuid, '9a1e5100-0000-4000-8000-000000000520', '2020-03-20 09:00+05:30', '2020-03-20 17:00+05:30', NULL, NULL);
    ASSERT false, 'recording after leaving: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'recording after leaving: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.correct_attendance_entry(current_setting('rtest.l1')::uuid, '9a1e5100-0000-4000-8000-000000000520', '2020-03-31 09:00+05:30', '2020-03-31 17:00+05:30', 'Wrong time', NULL, NULL);
    ASSERT false, 'moving a shift past the last day: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'moving a shift past the last day: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  r := public.record_attendance_interval(current_setting('rtest.a2')::uuid, '9a1e5100-0000-4000-8000-000000000505', '2020-03-30 22:00+05:30', '2020-03-31 06:00+05:30', NULL, NULL);
  ASSERT (r->>'replayed')::boolean IS TRUE, 'retry after leaving';
  r := public.correct_attendance_entry(current_setting('rtest.l1')::uuid, '9a1e5100-0000-4000-8000-000000000521', '2020-03-30 21:00+05:30', '2020-03-31 05:00+05:30', 'Wrong time', NULL, NULL);
  ASSERT (r->>'replayed')::boolean IS FALSE, 'past attendance can still be corrected';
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
  UPDATE public.employees SET full_name = 'Former employee', phone = NULL, deactivation_reason = NULL, is_anonymized = true, anonymized_at = now() WHERE id = current_setting('rtest.a2')::uuid;
  ASSERT FOUND, 'not anonymized';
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
    PERFORM public.set_attendance_day_mark(current_setting('rtest.a2')::uuid, '9a1e5100-0000-4000-8000-000000000522', '2020-03-28', 'present', NULL);
    ASSERT false, 'an anonymized record can no longer be changed: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'an anonymized record can no longer be changed: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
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
  RAISE NOTICE 'PASS FILE F06_keys_finalized_deactivated';
END;
$test$;
