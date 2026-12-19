-- F04_corrections_and_voids | corrections and voids with mandatory reasons and linked history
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
  r := public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000501', '2020-03-02 09:00+05:30', '2020-03-02 17:00+05:30', 'Till 2', 'Day');
  ASSERT (r->>'replayed')::boolean IS FALSE, 'accepted';
  PERFORM set_config('rtest.e1', r->>'entry_id', true);
  r := public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000502', '2020-03-02 19:00+05:30', '2020-03-02 21:00+05:30', NULL, NULL);
  ASSERT (r->>'replayed')::boolean IS FALSE, 'accepted';
  PERFORM set_config('rtest.e2', r->>'entry_id', true);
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
    PERFORM public.correct_attendance_entry(current_setting('rtest.e1')::uuid, '9a1e5100-0000-4000-8000-000000000510', '2020-03-02 10:00+05:30', '2020-03-02 18:00+05:30', NULL, NULL, NULL);
    ASSERT false, 'no reason: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'no reason: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.correct_attendance_entry(current_setting('rtest.e1')::uuid, '9a1e5100-0000-4000-8000-000000000510', '2020-03-02 10:00+05:30', '2020-03-02 18:00+05:30', '  ', NULL, NULL);
    ASSERT false, 'blank reason: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'blank reason: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.correct_attendance_entry(current_setting('rtest.e1')::uuid, '9a1e5100-0000-4000-8000-000000000510', '2020-03-02 10:00+05:30', '2020-03-02 18:00+05:30', repeat('x', 301), NULL, NULL);
    ASSERT false, 'long reason: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'long reason: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.correct_attendance_entry(current_setting('rtest.e1')::uuid, '9a1e5100-0000-4000-8000-000000000510', '2020-03-02 10:00+05:30', '2020-03-02 20:00+05:30', 'Wrong time', NULL, NULL);
    ASSERT false, 'correction into another shift: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '23P01' AND COALESCE(v_hint, '') = 'overlap',
      'correction into another shift: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.correct_attendance_entry(current_setting('rtest.e1')::uuid, '9a1e5100-0000-4000-8000-000000000510', '2020-03-02 10:00+05:30', NULL, 'Wrong time', NULL, NULL);
    ASSERT false, 'finished shift without an end: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'finished shift without an end: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.correct_attendance_entry(current_setting('rtest.e1')::uuid, '9a1e5100-0000-4000-8000-000000000510', '2020-03-02 10:00+05:30', '2020-03-02 09:00+05:30', 'Wrong time', NULL, NULL);
    ASSERT false, 'end before start: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'end before start: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.correct_attendance_entry(current_setting('rtest.e1')::uuid, '9a1e5100-0000-4000-8000-000000000502', '2020-03-02 10:00+05:30', '2020-03-02 18:00+05:30', 'Wrong time', NULL, NULL);
    ASSERT false, 'key of another entry: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'idempotency_key_conflict',
      'key of another entry: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.void_attendance_entry(current_setting('rtest.e1')::uuid, NULL);
    ASSERT false, 'void without a reason: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'void without a reason: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.void_attendance_entry(current_setting('rtest.e1')::uuid, ' ');
    ASSERT false, 'void with a blank reason: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'void with a blank reason: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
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
      )::text), 'a refused correction leaves the old entry active and unchanged';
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
  r := public.correct_attendance_entry(current_setting('rtest.e1')::uuid, '9a1e5100-0000-4000-8000-000000000511', '2020-03-02 10:00+05:30', '2020-03-02 18:00+05:30', ' Came late ', NULL, NULL);
  ASSERT (r->>'replayed')::boolean IS FALSE AND r->>'replaces_entry_id' = current_setting('rtest.e1') AND r->>'shift_label' = 'Day', 'corrected; may overlap its own old time';
  PERFORM set_config('rtest.c1', r->>'entry_id', true);
  r := public.correct_attendance_entry(current_setting('rtest.e1')::uuid, '9a1e5100-0000-4000-8000-000000000511', '2020-03-02 10:00+05:30', '2020-03-02 18:00+05:30', 'Came late', NULL, NULL);
  ASSERT (r->>'replayed')::boolean IS TRUE AND r->>'entry_id' = current_setting('rtest.c1'), 'correction retry';
  BEGIN
    PERFORM public.correct_attendance_entry(current_setting('rtest.e1')::uuid, '9a1e5100-0000-4000-8000-000000000511', '2020-03-02 10:00+05:30', '2020-03-02 18:30+05:30', 'Came late', NULL, NULL);
    ASSERT false, 'same key, other time: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'idempotency_key_conflict',
      'same key, other time: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.correct_attendance_entry(current_setting('rtest.e1')::uuid, '9a1e5100-0000-4000-8000-000000000512', '2020-03-02 11:00+05:30', '2020-03-02 18:00+05:30', 'Wrong time', NULL, NULL);
    ASSERT false, 'correcting an already corrected entry: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'correcting an already corrected entry: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.void_attendance_entry(current_setting('rtest.e1')::uuid, 'Came late');
    ASSERT false, 'voiding an already corrected entry: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'voiding an already corrected entry: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  r := public.correct_attendance_entry(current_setting('rtest.c1')::uuid, '9a1e5100-0000-4000-8000-000000000513', '2020-03-03 22:00+05:30', '2020-03-04 06:00+05:30', 'Was the night shift', '', 'Night');
  ASSERT r->>'work_date' = '2020-03-03' AND r->>'shift_label' = 'Night', 'a correction can be corrected, moving the date';
  PERFORM set_config('rtest.c2', r->>'entry_id', true);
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
  ASSERT (SELECT o.status = 'voided' AND o.void_reason = 'Came late' AND o.voided_by = '9a1e5100-0000-4000-8000-000000000101' AND o.voided_at IS NOT NULL AND o.started_at = '2020-03-02 09:00+05:30'
      AND o.ended_at = '2020-03-02 17:00+05:30' AND o.note = 'Till 2' AND n.source = 'correction' AND n.note = 'Till 2' AND n.ledger_seq = o.voided_seq
    FROM public.attendance_entries AS o JOIN public.attendance_entries AS n ON n.replaces_entry_id = o.id WHERE o.id = current_setting('rtest.e1')::uuid), 'the original is kept; void and replacement share one ledger step';
  ASSERT (SELECT a.status = 'active' AND a.note IS NULL AND a.replaces_entry_id = current_setting('rtest.c1')::uuid FROM public.attendance_entries AS a WHERE a.id = current_setting('rtest.c2')::uuid), 'chain e1, c1, c2; the note was removed on request';
  ASSERT (SELECT count(*) = 4 AND count(*) FILTER (WHERE status = 'active') = 2 FROM public.attendance_entries), 'four rows kept, two active';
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
  r := public.void_attendance_entry(current_setting('rtest.e2')::uuid, ' Entered twice ');
  ASSERT r->>'status' = 'voided' AND (r->>'replayed')::boolean IS FALSE, 'voided';
  r := public.void_attendance_entry(current_setting('rtest.e2')::uuid, 'Entered twice');
  ASSERT (r->>'replayed')::boolean IS TRUE, 'void retry';
  BEGIN
    PERFORM public.void_attendance_entry(current_setting('rtest.e2')::uuid, 'Other');
    ASSERT false, 'void again with another reason: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'void again with another reason: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.correct_attendance_entry(current_setting('rtest.e2')::uuid, '9a1e5100-0000-4000-8000-000000000514', '2020-03-02 19:00+05:30', '2020-03-02 20:00+05:30', 'Wrong time', NULL, NULL);
    ASSERT false, 'correcting a voided entry: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'correcting a voided entry: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  r := public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000515', '2020-03-02 19:00+05:30', '2020-03-02 21:00+05:30', NULL, NULL);
  ASSERT (r->>'replayed')::boolean IS FALSE, 'the time is free after a void';
  r := public.clock_in(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000516', '2020-03-10 09:00+05:30', NULL);
  ASSERT (r->>'replayed')::boolean IS FALSE, 'accepted';
  PERFORM set_config('rtest.o1', r->>'entry_id', true);
  r := public.correct_attendance_entry(current_setting('rtest.o1')::uuid, '9a1e5100-0000-4000-8000-000000000517', '2020-03-10 08:30+05:30', NULL, 'Started earlier', NULL, NULL);
  ASSERT r->>'ended_at' IS NULL, 'an open shift stays open when its start is corrected';
  PERFORM set_config('rtest.o2', r->>'entry_id', true);
  BEGIN
    PERFORM public.clock_out(current_setting('rtest.o1')::uuid, '2020-03-10 12:00+05:30');
    ASSERT false, 'closing a voided shift: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'closing a voided shift: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  r := public.clock_out(current_setting('rtest.o2')::uuid, '2020-03-10 12:00+05:30');
  ASSERT (r->>'replayed')::boolean IS FALSE, 'closing the corrected shift';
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
    UPDATE public.attendance_entries SET started_at = started_at - interval '1 hour' WHERE id = current_setting('rtest.c2')::uuid;
    ASSERT false, 'as postgres: start edited: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'immutable_change',
      'as postgres: start edited: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    UPDATE public.attendance_entries SET shift_label = 'Other' WHERE id = current_setting('rtest.c2')::uuid;
    ASSERT false, 'as postgres: label edited: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'immutable_change',
      'as postgres: label edited: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    UPDATE public.attendance_entries SET void_reason = 'Other' WHERE id = current_setting('rtest.e1')::uuid;
    ASSERT false, 'as postgres: void reason edited: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'immutable_change',
      'as postgres: void reason edited: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    UPDATE public.attendance_entries SET status = 'active', voided_at = NULL, voided_by = NULL, voided_seq = NULL, void_reason = NULL WHERE id = current_setting('rtest.e1')::uuid;
    ASSERT false, 'as postgres: void undone: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'immutable_change',
      'as postgres: void undone: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    DELETE FROM public.attendance_entries WHERE id = current_setting('rtest.e1')::uuid;
    ASSERT false, 'entry deleted as postgres: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'immutable_change',
      'entry deleted as postgres: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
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
  RAISE NOTICE 'PASS FILE F04_corrections_and_voids';
END;
$test$;
