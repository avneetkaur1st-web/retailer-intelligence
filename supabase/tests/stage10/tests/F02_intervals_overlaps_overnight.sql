-- F02_intervals_overlaps_overnight | invalid intervals, overlaps, overnight shifts and India dates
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
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000402', 'Ravi', NULL, 'Cashier', '2020-01-01', 15000, false);
  PERFORM set_config('rtest.a2', r->>'employee_id', true);
  r := public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000501', '2020-03-02 09:00+05:30', '2020-03-02 17:00+05:30', ' Stock count ', 'Day');
  ASSERT r->>'work_date' = '2020-03-02', 'accepted';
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
  BEGIN
    PERFORM public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000510', '2020-03-02 09:00+05:30', '2020-03-02 17:00+05:30', NULL, NULL);
    ASSERT false, 'identical: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '23P01' AND COALESCE(v_hint, '') = 'overlap',
      'identical: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000510', '2020-03-02 10:00+05:30', '2020-03-02 11:00+05:30', NULL, NULL);
    ASSERT false, 'inside: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '23P01' AND COALESCE(v_hint, '') = 'overlap',
      'inside: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000510', '2020-03-02 08:00+05:30', '2020-03-02 18:00+05:30', NULL, NULL);
    ASSERT false, 'around: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '23P01' AND COALESCE(v_hint, '') = 'overlap',
      'around: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000510', '2020-03-02 08:00+05:30', '2020-03-02 09:00:01+05:30', NULL, NULL);
    ASSERT false, 'over the start: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '23P01' AND COALESCE(v_hint, '') = 'overlap',
      'over the start: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000510', '2020-03-02 16:59:59+05:30', '2020-03-02 20:00+05:30', NULL, NULL);
    ASSERT false, 'over the end: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '23P01' AND COALESCE(v_hint, '') = 'overlap',
      'over the end: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000510', '2020-03-03 09:00+05:30', NULL, NULL, NULL);
    ASSERT false, 'no end: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'no end: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000510', '2020-03-03 09:00+05:30', '2020-03-03 09:00+05:30', NULL, NULL);
    ASSERT false, 'empty interval: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'empty interval: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000510', '2020-03-03 09:00+05:30', '2020-03-03 08:00+05:30', NULL, NULL);
    ASSERT false, 'end before start: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'end before start: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000510', '2020-03-03 09:00+05:30', '2020-03-04 09:00:00.000001+05:30', NULL, NULL);
    ASSERT false, 'just over 24 hours: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'just over 24 hours: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000510', now() - interval '1 hour', now() + interval '1 hour', NULL, NULL);
    ASSERT false, 'future end: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'future end: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000510', '2019-12-31 22:00+05:30', '2020-01-01 06:00+05:30', NULL, NULL);
    ASSERT false, 'starts before joining: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'starts before joining: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000510', '2020-03-03 09:00+05:30', 'infinity', NULL, NULL);
    ASSERT false, 'infinite end: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'infinite end: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000510', '2020-03-03 09:00+05:30', '2020-03-03 10:00+05:30', repeat('x', 301), NULL);
    ASSERT false, 'long note: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'long note: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000510', '2020-03-03 09:00+05:30', '2020-03-03 10:00+05:30', NULL, repeat('x', 41));
    ASSERT false, 'long label: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'long label: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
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
      )::text), 'refused intervals must change nothing';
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
  r := public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000502', '2020-03-02 06:00+05:30', '2020-03-02 09:00+05:30', NULL, NULL);
  ASSERT (r->>'replayed')::boolean IS FALSE, 'back-to-back before';
  r := public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000503', '2020-03-02 17:00+05:30', '2020-03-02 20:00+05:30', NULL, NULL);
  ASSERT (r->>'replayed')::boolean IS FALSE, 'back-to-back after';
  r := public.record_attendance_interval(current_setting('rtest.a2')::uuid, '9a1e5100-0000-4000-8000-000000000504', '2020-03-02 09:00+05:30', '2020-03-02 17:00+05:30', NULL, NULL);
  ASSERT (r->>'replayed')::boolean IS FALSE, 'another employee at the same time';
  r := public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000505', '2020-03-10 00:00+05:30', '2020-03-11 00:00+05:30', NULL, NULL);
  ASSERT (r->>'replayed')::boolean IS FALSE, 'exactly 24 hours';
  r := public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000506', '2020-03-05 22:00+05:30', '2020-03-06 06:00+05:30', NULL, NULL);
  ASSERT r->>'work_date' = '2020-03-05', 'an overnight shift belongs to its start date';
  BEGIN
    PERFORM public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000507', '2020-03-06 05:00+05:30', '2020-03-06 09:00+05:30', NULL, NULL);
    ASSERT false, 'the morning after overlaps the night shift: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '23P01' AND COALESCE(v_hint, '') = 'overlap',
      'the morning after overlaps the night shift: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  r := public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000507', '2020-03-06 06:00+05:30', '2020-03-06 09:00+05:30', NULL, NULL);
  ASSERT r->>'work_date' = '2020-03-06', 'next shift after the night shift';
  r := public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000508', '2020-03-07 18:29:59+00', '2020-03-07 18:30:00+00', NULL, NULL);
  ASSERT r->>'work_date' = '2020-03-07', 'one second before midnight in India';
  r := public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000509', '2020-03-07 18:30:00+00', '2020-03-07 19:30:00+00', NULL, NULL);
  ASSERT r->>'work_date' = '2020-03-08', 'midnight in India is the next date';
  r := public.clock_in(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000520', '2020-04-01 09:00+05:30', NULL);
  ASSERT (r->>'replayed')::boolean IS FALSE, 'accepted';
  PERFORM set_config('rtest.open', r->>'entry_id', true);
  BEGIN
    PERFORM public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000521', '2020-04-02 09:00+05:30', '2020-04-02 10:00+05:30', NULL, NULL);
    ASSERT false, 'after an open shift: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '23P01' AND COALESCE(v_hint, '') = 'overlap',
      'after an open shift: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000521', '2020-03-31 22:00+05:30', '2020-04-01 10:00+05:30', NULL, NULL);
    ASSERT false, 'running into an open shift: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '23P01' AND COALESCE(v_hint, '') = 'overlap',
      'running into an open shift: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  r := public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000521', '2020-03-31 22:00+05:30', '2020-04-01 09:00+05:30', NULL, NULL);
  ASSERT r->>'work_date' = '2020-03-31', 'ending exactly when the open shift starts';
  r := public.clock_out(current_setting('rtest.open')::uuid, '2020-04-02 02:00+05:30');
  ASSERT r->>'work_date' = '2020-04-01', 'an overnight clock-out keeps the start date';
  r := public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000522', '2020-04-02 09:00+05:30', '2020-04-02 10:00+05:30', NULL, NULL);
  ASSERT (r->>'replayed')::boolean IS FALSE, 'free again after closing';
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
  ASSERT (SELECT a.note = 'Stock count' AND a.shift_label = 'Day' AND a.source = 'manual' AND a.closed_at IS NULL FROM public.attendance_entries AS a WHERE a.id = current_setting('rtest.s1')::uuid), 'stored manual entry';
  BEGIN
    INSERT INTO public.attendance_entries (business_id, employee_id, started_at, ended_at, work_date, source, ledger_seq, idempotency_key, request_fingerprint) VALUES ('9a1e5100-0000-4000-8000-000000000201', current_setting('rtest.a1')::uuid, '2020-03-02 10:00+05:30', '2020-03-02 11:00+05:30', '2020-03-02', 'manual', 999, '9a1e5100-0000-4000-8000-000000000599', repeat('a', 64));
    ASSERT false, 'the table itself refuses an overlap: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '23P01',
      'the table itself refuses an overlap: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    INSERT INTO public.attendance_entries (business_id, employee_id, started_at, ended_at, work_date, source, shift_label, ledger_seq, idempotency_key, request_fingerprint) VALUES ('9a1e5100-0000-4000-8000-000000000201', current_setting('rtest.a1')::uuid, '2020-05-02 10:00+05:30', '2020-05-02 11:00+05:30', '2020-05-02', 'manual', '', 999, '9a1e5100-0000-4000-8000-000000000599', repeat('a', 64));
    ASSERT false, 'the table refuses an empty label: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '23514',
      'the table refuses an empty label: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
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
  RAISE NOTICE 'PASS FILE F02_intervals_overlaps_overnight';
END;
$test$;
