-- F01_clock_in_out | clock-in, clock-out, several shifts a day and retries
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
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000402', 'Left Already', NULL, 'Cashier', '2020-01-01', 15000, false);
  PERFORM set_config('rtest.a2', r->>'employee_id', true);
  r := public.deactivate_employee(current_setting('rtest.a2')::uuid, '2020-06-30', NULL);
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
  r := public.clock_in(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000501', '2020-03-02 09:00+05:30', '  Morning ');
  ASSERT r->>'work_date' = '2020-03-02' AND r->>'ended_at' IS NULL AND r->>'shift_label' = 'Morning' AND r->>'status' = 'active' AND (r->>'replayed')::boolean IS FALSE, 'shift opened';
  PERFORM set_config('rtest.s1', r->>'entry_id', true);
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
  r := public.clock_in(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000501', '2020-03-02 09:00+05:30', 'Morning');
  ASSERT (r->>'replayed')::boolean IS TRUE AND r->>'entry_id' = current_setting('rtest.s1'), 'clock-in retry';
  BEGIN
    PERFORM public.clock_in(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000502', '2020-03-02 14:00+05:30', NULL);
    ASSERT false, 'second open shift: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '23P01' AND COALESCE(v_hint, '') = 'overlap',
      'second open shift: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.clock_in(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000502', '2020-03-02 08:00+05:30', NULL);
    ASSERT false, 'open shift starting before an open one: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '23P01' AND COALESCE(v_hint, '') = 'overlap',
      'open shift starting before an open one: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.clock_in(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000502', NULL, NULL);
    ASSERT false, 'clock-in now while a shift is open: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '23P01' AND COALESCE(v_hint, '') = 'overlap',
      'clock-in now while a shift is open: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.clock_in(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000502', now() + interval '1 hour', NULL);
    ASSERT false, 'future start: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'future start: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.clock_in(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000502', '2019-12-31 23:59:59+05:30', NULL);
    ASSERT false, 'before the joining date: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'before the joining date: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.clock_in(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000502', 'infinity', NULL);
    ASSERT false, 'infinite start: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'infinite start: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.clock_in(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000502', '-infinity', NULL);
    ASSERT false, 'minus infinite start: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'minus infinite start: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.clock_in(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000502', '2020-01-05 09:00+05:30', 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx');
    ASSERT false, 'long label: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'long label: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.clock_in(current_setting('rtest.a2')::uuid, '9a1e5100-0000-4000-8000-000000000502', '2020-03-02 09:00+05:30', NULL);
    ASSERT false, 'inactive employee: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'inactive employee: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.clock_in(current_setting('rtest.a1')::uuid, NULL);
    ASSERT false, 'no key: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'no key: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.clock_out(current_setting('rtest.s1')::uuid, '2020-03-02 09:00+05:30');
    ASSERT false, 'end equal to start: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'end equal to start: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.clock_out(current_setting('rtest.s1')::uuid, '2020-03-02 08:00+05:30');
    ASSERT false, 'end before start: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'end before start: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.clock_out(current_setting('rtest.s1')::uuid, '2020-03-03 09:00:01+05:30');
    ASSERT false, 'longer than 24 hours: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'longer than 24 hours: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.clock_out(current_setting('rtest.s1')::uuid, NULL);
    ASSERT false, 'ending now, years later: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'ending now, years later: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.clock_out(current_setting('rtest.s1')::uuid, now() + interval '1 hour');
    ASSERT false, 'future end: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'future end: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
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
        'counters', (SELECT jsonb_agg(to_jsonb(n) ORDER BY n.business_id) FROM public.business_staff_counters AS n)
      )::text), 'refused clock-ins and clock-outs must change nothing';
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
  r := public.clock_out(current_setting('rtest.s1')::uuid, '2020-03-02 13:00+05:30');
  ASSERT (r->>'replayed')::boolean IS FALSE AND (r->>'ended_at')::timestamptz = '2020-03-02 13:00+05:30', 'shift closed';
  r := public.clock_out(current_setting('rtest.s1')::uuid, '2020-03-02 13:00+05:30');
  ASSERT (r->>'replayed')::boolean IS TRUE, 'clock-out retry';
  r := public.clock_out(current_setting('rtest.s1')::uuid, NULL);
  ASSERT (r->>'replayed')::boolean IS TRUE, 'clock-out retry without a time';
  BEGIN
    PERFORM public.clock_out(current_setting('rtest.s1')::uuid, '2020-03-02 13:30+05:30');
    ASSERT false, 'a different end after closing: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'a different end after closing: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  r := public.clock_in(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000503', '2020-03-02 13:00+05:30', 'Evening');
  ASSERT r->>'work_date' = '2020-03-02' AND (r->>'replayed')::boolean IS FALSE, 'second, back-to-back shift the same day';
  PERFORM set_config('rtest.s2', r->>'entry_id', true);
  r := public.clock_out(current_setting('rtest.s2')::uuid, '2020-03-02 18:00+05:30');
  ASSERT (r->>'replayed')::boolean IS FALSE, 'accepted';
  r := public.clock_in(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000504', NULL, NULL);
  ASSERT (r->>'replayed')::boolean IS FALSE AND (r->>'started_at')::timestamptz BETWEEN now() AND clock_timestamp(), 'clock-in without a time starts now';
  PERFORM set_config('rtest.s3', r->>'entry_id', true);
  PERFORM set_config('rtest.start3', r->>'started_at', true);
  r := public.clock_in(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000504', NULL, NULL);
  ASSERT (r->>'replayed')::boolean IS TRUE AND r->>'entry_id' = current_setting('rtest.s3') AND r->>'started_at' = current_setting('rtest.start3'), 'retry without a time finds the same shift';
  r := public.clock_out(current_setting('rtest.s3')::uuid, NULL);
  ASSERT (r->>'replayed')::boolean IS FALSE, 'accepted';
  r := public.clock_out(current_setting('rtest.s3')::uuid, NULL);
  ASSERT (r->>'replayed')::boolean IS TRUE, 'retry of ending now';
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
  ASSERT (SELECT string_agg(concat_ws('|', a.shift_label, a.source, a.ledger_seq, a.closed_seq), ',' ORDER BY a.ledger_seq)
    FROM public.attendance_entries AS a WHERE a.employee_id = current_setting('rtest.a1')::uuid) = 'Morning|clock|4|5,Evening|clock|6|7,clock|8|9', 'one ledger step per write, retries none';
  ASSERT (SELECT bool_and(a.created_by = '9a1e5100-0000-4000-8000-000000000101' AND a.closed_by = '9a1e5100-0000-4000-8000-000000000101' AND a.closed_at IS NOT NULL AND a.business_id = '9a1e5100-0000-4000-8000-000000000201' AND a.status = 'active') FROM public.attendance_entries AS a), 'who and when stored';
  ASSERT (SELECT last_ledger_seq = 9 FROM public.business_staff_counters WHERE business_id = '9a1e5100-0000-4000-8000-000000000201'), 'ledger total';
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
  RAISE NOTICE 'PASS FILE F01_clock_in_out';
END;
$test$;
