-- F03_day_marks | day marks, mandatory reasons, absence conflicts and no effect on salary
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
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000401', 'Asha Patil', NULL, 'Cashier', '2020-01-01', 15000, true);
  PERFORM set_config('rtest.a1', r->>'employee_id', true);
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000402', 'Leaver', NULL, 'Cashier', '2020-01-01', 15000, false);
  PERFORM set_config('rtest.a2', r->>'employee_id', true);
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
  PERFORM set_config('rtest.salary', (SELECT jsonb_build_object('rows', (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM public.employee_compensation AS c),
        'effective', (SELECT jsonb_agg(to_jsonb(v) ORDER BY v.employee_id, v.effective_from) FROM public.v_employee_compensation_effective AS v))::text), true);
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
  r := public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000501', '2020-03-01', 'present', NULL);
  ASSERT r->>'mark' = 'present' AND (r->>'revision')::integer = 1 AND (r->>'replayed')::boolean IS FALSE, 'mark present';
  r := public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000502', '2020-03-02', 'absent_unpaid', NULL);
  ASSERT r->>'mark' = 'absent_unpaid' AND (r->>'revision')::integer = 1 AND (r->>'replayed')::boolean IS FALSE, 'mark absent_unpaid';
  r := public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000503', '2020-03-03', 'half_day', NULL);
  ASSERT r->>'mark' = 'half_day' AND (r->>'revision')::integer = 1 AND (r->>'replayed')::boolean IS FALSE, 'mark half_day';
  r := public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000504', '2020-03-04', 'paid_leave', NULL);
  ASSERT r->>'mark' = 'paid_leave' AND (r->>'revision')::integer = 1 AND (r->>'replayed')::boolean IS FALSE, 'mark paid_leave';
  r := public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000505', '2020-03-05', 'holiday', NULL);
  ASSERT r->>'mark' = 'holiday' AND (r->>'revision')::integer = 1 AND (r->>'replayed')::boolean IS FALSE, 'mark holiday';
  r := public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000506', '2020-03-06', 'weekly_off', NULL);
  ASSERT r->>'mark' = 'weekly_off' AND (r->>'revision')::integer = 1 AND (r->>'replayed')::boolean IS FALSE, 'mark weekly_off';
  r := public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000501', '2020-03-01', 'present', NULL);
  ASSERT (r->>'replayed')::boolean IS TRUE, 'mark retry';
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
    PERFORM public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000510', '2020-03-01', 'half_day', NULL);
    ASSERT false, 'change without a reason: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'change without a reason: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000510', '2020-03-01', 'half_day', '  ');
    ASSERT false, 'change with a blank reason: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'change with a blank reason: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000510', '2020-03-01', 'cleared', NULL);
    ASSERT false, 'clearing without a reason: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'clearing without a reason: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000510', '2020-03-20', 'cleared', 'None');
    ASSERT false, 'nothing to clear: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'nothing to clear: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000510', '2020-03-20', 'late', NULL);
    ASSERT false, 'unknown mark: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'unknown mark: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000510', '2020-03-20', 'present', repeat('x', 301));
    ASSERT false, 'long reason: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'long reason: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000510', (now() AT TIME ZONE 'Asia/Kolkata')::date + 1, 'holiday', NULL);
    ASSERT false, 'future date: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'future date: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000510', '2019-12-31', 'present', NULL);
    ASSERT false, 'before joining: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'before joining: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000510', NULL, 'present', NULL);
    ASSERT false, 'no date: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'no date: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000510', 'infinity', 'present', NULL);
    ASSERT false, 'infinite date: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'infinite date: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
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
      )::text), 'refused marks must change nothing';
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
  r := public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000511', '2020-03-01', 'half_day', ' Left at noon ');
  ASSERT (r->>'revision')::integer = 2, 'changed with a reason';
  r := public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000512', '2020-03-01', 'cleared', 'Wrong day');
  ASSERT (r->>'revision')::integer = 3, 'cleared';
  BEGIN
    PERFORM public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000513', '2020-03-01', 'cleared', 'Again');
    ASSERT false, 'already cleared: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'already cleared: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  r := public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000513', '2020-03-01', 'present', 'Checked');
  ASSERT (r->>'revision')::integer = 4, 'marked again';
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
  ASSERT (SELECT string_agg(concat_ws('|', m.revision, m.mark, COALESCE(m.reason, 'none')), ',' ORDER BY m.revision) FROM public.attendance_day_marks AS m
    WHERE m.employee_id = current_setting('rtest.a1')::uuid AND m.work_date = '2020-03-01') = '1|present|none,2|half_day|Left at noon,3|cleared|Wrong day,4|present|Checked', 'every revision and reason is kept';
  BEGIN
    UPDATE public.attendance_day_marks SET mark = 'holiday' WHERE revision = 1;
    ASSERT false, 'mark edited as postgres: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'immutable_change',
      'mark edited as postgres: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    DELETE FROM public.attendance_day_marks WHERE revision = 1;
    ASSERT false, 'mark deleted as postgres: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'immutable_change',
      'mark deleted as postgres: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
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
  r := public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000520', '2020-03-20 22:00+05:30', '2020-03-21 06:00+05:30', NULL, NULL);
  ASSERT (r->>'replayed')::boolean IS FALSE, 'accepted';
  PERFORM set_config('rtest.night', r->>'entry_id', true);
  BEGIN
    PERFORM public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000521', '2020-03-20', 'absent_unpaid', NULL);
    ASSERT false, 'absent on the start day of a night shift: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'conflicts_with_absence_mark',
      'absent on the start day of a night shift: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000521', '2020-03-21', 'absent_unpaid', NULL);
    ASSERT false, 'absent on the end day of a night shift: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'conflicts_with_absence_mark',
      'absent on the end day of a night shift: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  r := public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000521', '2020-03-20', 'half_day', NULL);
  ASSERT (r->>'replayed')::boolean IS FALSE, 'half day beside worked time';
  r := public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000522', '2020-03-25', 'absent_unpaid', NULL);
  ASSERT (r->>'replayed')::boolean IS FALSE, 'accepted';
  BEGIN
    PERFORM public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000523', '2020-03-25 09:00+05:30', '2020-03-25 10:00+05:30', NULL, NULL);
    ASSERT false, 'work on an absent day: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'conflicts_with_absence_mark',
      'work on an absent day: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000523', '2020-03-24 22:00+05:30', '2020-03-25 00:00:01+05:30', NULL, NULL);
    ASSERT false, 'night shift into an absent day: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'conflicts_with_absence_mark',
      'night shift into an absent day: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.clock_in(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000523', '2020-03-24 09:00+05:30', NULL);
    ASSERT false, 'open shift across an absent day: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'conflicts_with_absence_mark',
      'open shift across an absent day: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.correct_attendance_entry(current_setting('rtest.night')::uuid, '9a1e5100-0000-4000-8000-000000000523', '2020-03-24 22:00+05:30', '2020-03-25 06:00+05:30', 'Wrong time', NULL, NULL);
    ASSERT false, 'correction into an absent day: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'conflicts_with_absence_mark',
      'correction into an absent day: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  r := public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000523', '2020-03-24 22:00+05:30', '2020-03-25 00:00+05:30', NULL, NULL);
  ASSERT (r->>'replayed')::boolean IS FALSE, 'ending at midnight stays clear of the next day';
  r := public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000524', '2020-03-25', 'cleared', 'Came in after all');
  ASSERT (r->>'replayed')::boolean IS FALSE, 'accepted';
  r := public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000525', '2020-03-25 09:00+05:30', '2020-03-25 10:00+05:30', NULL, NULL);
  ASSERT (r->>'replayed')::boolean IS FALSE, 'allowed once the mark is cleared';
  r := public.clock_in(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000526', '2020-04-10 09:00+05:30', NULL);
  ASSERT (r->>'replayed')::boolean IS FALSE, 'accepted';
  PERFORM set_config('rtest.open', r->>'entry_id', true);
  BEGIN
    PERFORM public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000527', '2020-04-11', 'absent_unpaid', NULL);
    ASSERT false, 'absent while a shift is open: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'conflicts_with_absence_mark',
      'absent while a shift is open: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  r := public.void_attendance_entry(current_setting('rtest.open')::uuid, 'Never came');
  ASSERT (r->>'replayed')::boolean IS FALSE, 'accepted';
  r := public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000527', '2020-04-11', 'absent_unpaid', NULL);
  ASSERT (r->>'replayed')::boolean IS FALSE, 'a voided shift no longer counts';
  ASSERT NOT EXISTS (SELECT 1 FROM public.v_attendance_day_conflicts), 'no conflict exists';
  r := public.set_attendance_day_mark(current_setting('rtest.a2')::uuid, '9a1e5100-0000-4000-8000-000000000530', '2020-05-01', 'half_day', NULL);
  ASSERT (r->>'replayed')::boolean IS FALSE, 'accepted';
  r := public.deactivate_employee(current_setting('rtest.a2')::uuid, '2020-06-30', NULL);
  r := public.set_attendance_day_mark(current_setting('rtest.a2')::uuid, '9a1e5100-0000-4000-8000-000000000531', '2020-06-30', 'paid_leave', NULL);
  ASSERT (r->>'replayed')::boolean IS FALSE, 'the last working day of a former employee';
  BEGIN
    PERFORM public.set_attendance_day_mark(current_setting('rtest.a2')::uuid, '9a1e5100-0000-4000-8000-000000000532', '2020-07-01', 'present', NULL);
    ASSERT false, 'after the last working day: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'after the last working day: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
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
  ASSERT current_setting('rtest.salary') = (SELECT jsonb_build_object('rows', (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM public.employee_compensation AS c),
        'effective', (SELECT jsonb_agg(to_jsonb(v) ORDER BY v.employee_id, v.effective_from) FROM public.v_employee_compensation_effective AS v))::text), 'attendance never changes a salary, deductions on or off';
  ASSERT NOT EXISTS (SELECT 1 FROM public.payroll_runs) AND NOT EXISTS (SELECT 1 FROM public.payroll_lines), 'attendance creates no payroll';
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
  RAISE NOTICE 'PASS FILE F03_day_marks';
END;
$test$;
