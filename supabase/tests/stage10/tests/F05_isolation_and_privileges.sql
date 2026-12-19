-- F05_isolation_and_privileges | cross-business access, other roles, function privileges and direct writes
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
DO $test$
DECLARE
  fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY['public.clock_in(uuid,uuid,timestamptz,text)',
      'public.clock_out(uuid,timestamptz)',
      'public.record_attendance_interval(uuid,uuid,timestamptz,timestamptz,text,text)',
      'public.correct_attendance_entry(uuid,uuid,timestamptz,timestamptz,text,text,text)',
      'public.void_attendance_entry(uuid,text)',
      'public.set_attendance_day_mark(uuid,uuid,date,text,text)'] LOOP
    ASSERT (SELECT p.prosecdef AND p.proowner = 'postgres'::regrole AND p.proconfig @> ARRAY['lock_timeout=5s']
        AND EXISTS (SELECT 1 FROM unnest(p.proconfig) AS s(v) WHERE s.v IN ('search_path=""', 'search_path='))
      FROM pg_proc AS p WHERE p.oid = fn::regprocedure), 'hardening: ' || fn;
    ASSERT (SELECT bool_and(a.grantee IN ('postgres'::regrole, 'authenticated'::regrole) AND NOT (a.grantee = 'authenticated'::regrole AND a.is_grantable)) FROM pg_proc AS p, aclexplode(p.proacl) AS a WHERE p.oid = fn::regprocedure), 'grants: ' || fn;
    ASSERT NOT has_function_privilege('anon', fn, 'EXECUTE') AND NOT has_function_privilege('service_role', fn, 'EXECUTE'), 'effective EXECUTE: ' || fn;
    ASSERT has_function_privilege('authenticated', fn, 'EXECUTE'), 'callable: ' || fn;
  END LOOP;
  FOREACH fn IN ARRAY ARRAY['public._stage10_lock_employee(uuid,uuid)',
      'public._stage10_check_shift(uuid,uuid,date,date,timestamptz,timestamptz,uuid)',
      'public._stage10_attendance_result(public.attendance_entries,boolean)'] LOOP
    ASSERT (SELECT p.prosecdef AND p.proowner = 'postgres'::regrole AND p.proconfig @> ARRAY['lock_timeout=5s']
        AND EXISTS (SELECT 1 FROM unnest(p.proconfig) AS s(v) WHERE s.v IN ('search_path=""', 'search_path='))
      FROM pg_proc AS p WHERE p.oid = fn::regprocedure), 'hardening: ' || fn;
    ASSERT (SELECT bool_and(a.grantee = 'postgres'::regrole) FROM pg_proc AS p, aclexplode(p.proacl) AS a WHERE p.oid = fn::regprocedure), 'grants: ' || fn;
    ASSERT NOT has_function_privilege('anon', fn, 'EXECUTE') AND NOT has_function_privilege('service_role', fn, 'EXECUTE'), 'effective EXECUTE: ' || fn;
    ASSERT NOT has_function_privilege('authenticated', fn, 'EXECUTE'), 'private: ' || fn;
  END LOOP;
  ASSERT (SELECT bool_and(c.relrowsecurity) FROM pg_class AS c WHERE c.oid IN ('public.attendance_entries'::regclass, 'public.attendance_day_marks'::regclass)), 'row security stays on';
  ASSERT (SELECT count(*) = 2 AND bool_and(p.cmd = 'SELECT' AND p.roles = ARRAY['authenticated']::name[]) FROM pg_policies AS p
    WHERE p.schemaname = 'public' AND p.tablename IN ('attendance_entries', 'attendance_day_marks')), 'only the owner read policies from 005';
  ASSERT (SELECT count(*) = 2 FROM pg_trigger AS t WHERE NOT t.tgisinternal AND t.tgenabled = 'O' AND t.tgrelid IN ('public.attendance_entries'::regclass, 'public.attendance_day_marks'::regclass)), 'guard triggers stay on';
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
  r := public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000501', '2020-03-02 09:00+05:30', '2020-03-02 17:00+05:30', NULL, NULL);
  ASSERT (r->>'replayed')::boolean IS FALSE, 'accepted';
  PERFORM set_config('rtest.s1', r->>'entry_id', true);
  r := public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000502', '2020-03-03', 'holiday', NULL);
  ASSERT (r->>'replayed')::boolean IS FALSE, 'accepted';
  PERFORM set_config('rtest.ghost', gen_random_uuid()::text, true);
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5100-0000-4000-8000-000000000102","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $test$
DECLARE
  r jsonb;
  v_state text;
  v_hint text;
  v_message text;
BEGIN
  ASSERT current_user = 'authenticated' AND auth.uid() = '9a1e5100-0000-4000-8000-000000000102', 'wrong identity';
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000202', '9a1e5100-0000-4000-8000-000000000401', 'Store B', NULL, 'Cashier', '2020-01-01', 15000, false);
  PERFORM set_config('rtest.b1', r->>'employee_id', true);
  r := public.record_attendance_interval(current_setting('rtest.b1')::uuid, '9a1e5100-0000-4000-8000-000000000501', '2020-03-02 09:00+05:30', '2020-03-02 17:00+05:30', NULL, NULL);
  ASSERT (r->>'replayed')::boolean IS FALSE, 'same time and key in another business';
  PERFORM set_config('rtest.t1', r->>'entry_id', true);
  r := public.set_attendance_day_mark(current_setting('rtest.b1')::uuid, '9a1e5100-0000-4000-8000-000000000502', '2020-03-03', 'holiday', NULL);
  ASSERT (r->>'replayed')::boolean IS FALSE, 'accepted';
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
  INSERT INTO public.employees (id, business_id, employee_seq, employee_code, full_name, designation, joined_on, ledger_seq, idempotency_key, request_fingerprint)
  VALUES ('9a1e5100-0000-4000-8000-000000000399', '9a1e5100-0000-4000-8000-000000000203', 1, 'EMP-000001', 'Archived Staff', 'Clerk', '2020-01-01', 1, '9a1e5100-0000-4000-8000-000000000499', repeat('a', 64));
  INSERT INTO public.attendance_entries (id, business_id, employee_id, started_at, ended_at, work_date, source, ledger_seq, idempotency_key, request_fingerprint)
  VALUES ('9a1e5100-0000-4000-8000-000000000398', '9a1e5100-0000-4000-8000-000000000203', '9a1e5100-0000-4000-8000-000000000399', '2020-03-02 09:00+05:30', '2020-03-02 17:00+05:30', '2020-03-02', 'manual', 2, '9a1e5100-0000-4000-8000-000000000498', repeat('a', 64));
  PERFORM set_config('rtest.x1', '9a1e5100-0000-4000-8000-000000000399', true);
  PERFORM set_config('rtest.xs', '9a1e5100-0000-4000-8000-000000000398', true);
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
SET LOCAL request.jwt.claims = '{"sub":"9a1e5100-0000-4000-8000-000000000102","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $test$
DECLARE
  r jsonb;
  v_state text;
  v_hint text;
  v_message text;
BEGIN
  ASSERT current_user = 'authenticated' AND auth.uid() = '9a1e5100-0000-4000-8000-000000000102', 'wrong identity';
  BEGIN
    PERFORM public.clock_in(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000560', '2020-05-01 09:00+05:30', NULL);
    ASSERT false, 'other owner: clock_in: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'other owner: clock_in: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'other owner: clock_in: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.clock_out(current_setting('rtest.s1')::uuid, '2020-03-02 12:00+05:30');
    ASSERT false, 'other owner: clock_out: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'other owner: clock_out: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'other owner: clock_out: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000561', '2020-05-02 09:00+05:30', '2020-05-02 10:00+05:30', NULL, NULL);
    ASSERT false, 'other owner: record: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'other owner: record: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'other owner: record: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.correct_attendance_entry(current_setting('rtest.s1')::uuid, '9a1e5100-0000-4000-8000-000000000562', '2020-03-02 08:00+05:30', '2020-03-02 12:00+05:30', 'Wrong time', NULL, NULL);
    ASSERT false, 'other owner: correct: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'other owner: correct: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'other owner: correct: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.void_attendance_entry(current_setting('rtest.s1')::uuid, 'Entered twice');
    ASSERT false, 'other owner: void: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'other owner: void: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'other owner: void: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000563', '2020-05-03', 'present', NULL);
    ASSERT false, 'other owner: mark: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'other owner: mark: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'other owner: mark: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.clock_in(current_setting('rtest.ghost')::uuid, '9a1e5100-0000-4000-8000-000000000560', '2020-05-01 09:00+05:30', NULL);
    ASSERT false, 'missing record: clock_in: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'missing record: clock_in: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'missing record: clock_in: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.clock_out(current_setting('rtest.ghost')::uuid, '2020-03-02 12:00+05:30');
    ASSERT false, 'missing record: clock_out: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'missing record: clock_out: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'missing record: clock_out: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_attendance_interval(current_setting('rtest.ghost')::uuid, '9a1e5100-0000-4000-8000-000000000561', '2020-05-02 09:00+05:30', '2020-05-02 10:00+05:30', NULL, NULL);
    ASSERT false, 'missing record: record: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'missing record: record: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'missing record: record: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.correct_attendance_entry(current_setting('rtest.ghost')::uuid, '9a1e5100-0000-4000-8000-000000000562', '2020-03-02 08:00+05:30', '2020-03-02 12:00+05:30', 'Wrong time', NULL, NULL);
    ASSERT false, 'missing record: correct: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'missing record: correct: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'missing record: correct: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.void_attendance_entry(current_setting('rtest.ghost')::uuid, 'Entered twice');
    ASSERT false, 'missing record: void: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'missing record: void: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'missing record: void: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.set_attendance_day_mark(current_setting('rtest.ghost')::uuid, '9a1e5100-0000-4000-8000-000000000563', '2020-05-03', 'present', NULL);
    ASSERT false, 'missing record: mark: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'missing record: mark: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'missing record: mark: wrong message: ' || v_message;
  END;
  ASSERT (SELECT count(*) = 1 AND bool_and(t.business_id = '9a1e5100-0000-4000-8000-000000000202') FROM public.attendance_entries AS t), 'B sees only its own attendance_entries';
  ASSERT (SELECT count(*) = 1 AND bool_and(t.business_id = '9a1e5100-0000-4000-8000-000000000202') FROM public.attendance_day_marks AS t), 'B sees only its own attendance_day_marks';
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
    PERFORM public.clock_in(current_setting('rtest.b1')::uuid, '9a1e5100-0000-4000-8000-000000000560', '2020-05-01 09:00+05:30', NULL);
    ASSERT false, 'owner of A on B: clock_in: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'owner of A on B: clock_in: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'owner of A on B: clock_in: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.clock_out(current_setting('rtest.t1')::uuid, '2020-03-02 12:00+05:30');
    ASSERT false, 'owner of A on B: clock_out: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'owner of A on B: clock_out: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'owner of A on B: clock_out: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_attendance_interval(current_setting('rtest.b1')::uuid, '9a1e5100-0000-4000-8000-000000000561', '2020-05-02 09:00+05:30', '2020-05-02 10:00+05:30', NULL, NULL);
    ASSERT false, 'owner of A on B: record: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'owner of A on B: record: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'owner of A on B: record: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.correct_attendance_entry(current_setting('rtest.t1')::uuid, '9a1e5100-0000-4000-8000-000000000562', '2020-03-02 08:00+05:30', '2020-03-02 12:00+05:30', 'Wrong time', NULL, NULL);
    ASSERT false, 'owner of A on B: correct: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'owner of A on B: correct: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'owner of A on B: correct: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.void_attendance_entry(current_setting('rtest.t1')::uuid, 'Entered twice');
    ASSERT false, 'owner of A on B: void: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'owner of A on B: void: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'owner of A on B: void: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.set_attendance_day_mark(current_setting('rtest.b1')::uuid, '9a1e5100-0000-4000-8000-000000000563', '2020-05-03', 'present', NULL);
    ASSERT false, 'owner of A on B: mark: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'owner of A on B: mark: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'owner of A on B: mark: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.clock_in(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000560', '2020-05-01 09:00+05:30', NULL);
    ASSERT false, 'own archived business: clock_in: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'own archived business: clock_in: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'own archived business: clock_in: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.clock_out(current_setting('rtest.xs')::uuid, '2020-03-02 12:00+05:30');
    ASSERT false, 'own archived business: clock_out: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'own archived business: clock_out: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'own archived business: clock_out: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_attendance_interval(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000561', '2020-05-02 09:00+05:30', '2020-05-02 10:00+05:30', NULL, NULL);
    ASSERT false, 'own archived business: record: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'own archived business: record: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'own archived business: record: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.correct_attendance_entry(current_setting('rtest.xs')::uuid, '9a1e5100-0000-4000-8000-000000000562', '2020-03-02 08:00+05:30', '2020-03-02 12:00+05:30', 'Wrong time', NULL, NULL);
    ASSERT false, 'own archived business: correct: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'own archived business: correct: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'own archived business: correct: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.void_attendance_entry(current_setting('rtest.xs')::uuid, 'Entered twice');
    ASSERT false, 'own archived business: void: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'own archived business: void: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'own archived business: void: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.set_attendance_day_mark(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000563', '2020-05-03', 'present', NULL);
    ASSERT false, 'own archived business: mark: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'own archived business: mark: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'own archived business: mark: wrong message: ' || v_message;
  END;
  ASSERT (SELECT count(*) = 1 AND bool_and(t.business_id = '9a1e5100-0000-4000-8000-000000000201') FROM public.attendance_entries AS t), 'A sees only its own';
  BEGIN
    INSERT INTO public.attendance_entries DEFAULT VALUES;
    ASSERT false, 'INSERT INTO attendance_entries DEFAULT VALUES: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'INSERT INTO attendance_entries DEFAULT VALUES: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'INSERT INTO attendance_entries DEFAULT VALUES: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.attendance_entries SET shift_label = 'Hacked';
    ASSERT false, 'UPDATE attendance_entries SET shift_label = Hacked: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'UPDATE attendance_entries SET shift_label = Hacked: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'UPDATE attendance_entries SET shift_label = Hacked: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.attendance_entries;
    ASSERT false, 'DELETE FROM attendance_entries: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'DELETE FROM attendance_entries: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'DELETE FROM attendance_entries: wrong message: ' || v_message;
  END;
  BEGIN
    TRUNCATE public.attendance_entries;
    ASSERT false, 'TRUNCATE attendance_entries: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'TRUNCATE attendance_entries: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'TRUNCATE attendance_entries: wrong message: ' || v_message;
  END;
  BEGIN
    INSERT INTO public.attendance_day_marks DEFAULT VALUES;
    ASSERT false, 'INSERT INTO attendance_day_marks DEFAULT VALUES: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'INSERT INTO attendance_day_marks DEFAULT VALUES: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'INSERT INTO attendance_day_marks DEFAULT VALUES: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.attendance_day_marks SET mark = 'present';
    ASSERT false, 'UPDATE attendance_day_marks SET mark = present: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'UPDATE attendance_day_marks SET mark = present: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'UPDATE attendance_day_marks SET mark = present: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.attendance_day_marks;
    ASSERT false, 'DELETE FROM attendance_day_marks: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'DELETE FROM attendance_day_marks: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'DELETE FROM attendance_day_marks: wrong message: ' || v_message;
  END;
  BEGIN
    TRUNCATE public.attendance_day_marks;
    ASSERT false, 'TRUNCATE attendance_day_marks: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'TRUNCATE attendance_day_marks: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'TRUNCATE attendance_day_marks: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public._stage10_lock_employee('9a1e5100-0000-4000-8000-000000000201', current_setting('rtest.a1')::uuid);
    ASSERT false, 'internal function: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'internal function: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'internal function: wrong message: ' || v_message;
  END;
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5100-0000-4000-8000-000000000103","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $test$
DECLARE
  r jsonb;
  v_state text;
  v_hint text;
  v_message text;
BEGIN
  ASSERT current_user = 'authenticated' AND auth.uid() = '9a1e5100-0000-4000-8000-000000000103', 'wrong identity';
  BEGIN
    PERFORM public.clock_in(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000560', '2020-05-01 09:00+05:30', NULL);
    ASSERT false, 'investor: clock_in: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'investor: clock_in: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'investor: clock_in: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.clock_out(current_setting('rtest.s1')::uuid, '2020-03-02 12:00+05:30');
    ASSERT false, 'investor: clock_out: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'investor: clock_out: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'investor: clock_out: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000561', '2020-05-02 09:00+05:30', '2020-05-02 10:00+05:30', NULL, NULL);
    ASSERT false, 'investor: record: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'investor: record: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'investor: record: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.correct_attendance_entry(current_setting('rtest.s1')::uuid, '9a1e5100-0000-4000-8000-000000000562', '2020-03-02 08:00+05:30', '2020-03-02 12:00+05:30', 'Wrong time', NULL, NULL);
    ASSERT false, 'investor: correct: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'investor: correct: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'investor: correct: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.void_attendance_entry(current_setting('rtest.s1')::uuid, 'Entered twice');
    ASSERT false, 'investor: void: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'investor: void: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'investor: void: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000563', '2020-05-03', 'present', NULL);
    ASSERT false, 'investor: mark: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'investor: mark: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'investor: mark: wrong message: ' || v_message;
  END;
  ASSERT NOT EXISTS (SELECT 1 FROM public.attendance_entries) AND NOT EXISTS (SELECT 1 FROM public.attendance_day_marks), 'investor sees nothing';
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5100-0000-4000-8000-000000000104","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $test$
DECLARE
  r jsonb;
  v_state text;
  v_hint text;
  v_message text;
BEGIN
  ASSERT current_user = 'authenticated' AND auth.uid() = '9a1e5100-0000-4000-8000-000000000104', 'wrong identity';
  BEGIN
    PERFORM public.clock_in(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000560', '2020-05-01 09:00+05:30', NULL);
    ASSERT false, 'retailer without a business: clock_in: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'retailer without a business: clock_in: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'retailer without a business: clock_in: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.clock_out(current_setting('rtest.s1')::uuid, '2020-03-02 12:00+05:30');
    ASSERT false, 'retailer without a business: clock_out: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'retailer without a business: clock_out: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'retailer without a business: clock_out: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000561', '2020-05-02 09:00+05:30', '2020-05-02 10:00+05:30', NULL, NULL);
    ASSERT false, 'retailer without a business: record: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'retailer without a business: record: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'retailer without a business: record: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.correct_attendance_entry(current_setting('rtest.s1')::uuid, '9a1e5100-0000-4000-8000-000000000562', '2020-03-02 08:00+05:30', '2020-03-02 12:00+05:30', 'Wrong time', NULL, NULL);
    ASSERT false, 'retailer without a business: correct: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'retailer without a business: correct: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'retailer without a business: correct: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.void_attendance_entry(current_setting('rtest.s1')::uuid, 'Entered twice');
    ASSERT false, 'retailer without a business: void: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'retailer without a business: void: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'retailer without a business: void: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000563', '2020-05-03', 'present', NULL);
    ASSERT false, 'retailer without a business: mark: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'retailer without a business: mark: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'retailer without a business: mark: wrong message: ' || v_message;
  END;
  ASSERT NOT EXISTS (SELECT 1 FROM public.attendance_entries) AND NOT EXISTS (SELECT 1 FROM public.attendance_day_marks), 'retailer without a business sees nothing';
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5100-0000-4000-8000-000000000199","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $test$
DECLARE
  r jsonb;
  v_state text;
  v_hint text;
  v_message text;
BEGIN
  ASSERT current_user = 'authenticated' AND auth.uid() = '9a1e5100-0000-4000-8000-000000000199', 'wrong identity';
  BEGIN
    PERFORM public.clock_in(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000560', '2020-05-01 09:00+05:30', NULL);
    ASSERT false, 'user without a profile: clock_in: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'user without a profile: clock_in: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'user without a profile: clock_in: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.clock_out(current_setting('rtest.s1')::uuid, '2020-03-02 12:00+05:30');
    ASSERT false, 'user without a profile: clock_out: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'user without a profile: clock_out: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'user without a profile: clock_out: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000561', '2020-05-02 09:00+05:30', '2020-05-02 10:00+05:30', NULL, NULL);
    ASSERT false, 'user without a profile: record: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'user without a profile: record: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'user without a profile: record: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.correct_attendance_entry(current_setting('rtest.s1')::uuid, '9a1e5100-0000-4000-8000-000000000562', '2020-03-02 08:00+05:30', '2020-03-02 12:00+05:30', 'Wrong time', NULL, NULL);
    ASSERT false, 'user without a profile: correct: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'user without a profile: correct: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'user without a profile: correct: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.void_attendance_entry(current_setting('rtest.s1')::uuid, 'Entered twice');
    ASSERT false, 'user without a profile: void: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'user without a profile: void: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'user without a profile: void: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000563', '2020-05-03', 'present', NULL);
    ASSERT false, 'user without a profile: mark: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'user without a profile: mark: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'user without a profile: mark: wrong message: ' || v_message;
  END;
  ASSERT NOT EXISTS (SELECT 1 FROM public.attendance_entries) AND NOT EXISTS (SELECT 1 FROM public.attendance_day_marks), 'user without a profile sees nothing';
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{}';
SET LOCAL ROLE authenticated;
DO $test$
DECLARE
  r jsonb;
  v_state text;
  v_hint text;
  v_message text;
BEGIN
  ASSERT current_user = 'authenticated' AND auth.uid() IS NULL, 'wrong identity';
  BEGIN
    PERFORM public.clock_in(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000560', '2020-05-01 09:00+05:30', NULL);
    ASSERT false, 'no user id: clock_in: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'no user id: clock_in: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'no user id: clock_in: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.clock_out(current_setting('rtest.s1')::uuid, '2020-03-02 12:00+05:30');
    ASSERT false, 'no user id: clock_out: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'no user id: clock_out: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'no user id: clock_out: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000561', '2020-05-02 09:00+05:30', '2020-05-02 10:00+05:30', NULL, NULL);
    ASSERT false, 'no user id: record: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'no user id: record: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'no user id: record: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.correct_attendance_entry(current_setting('rtest.s1')::uuid, '9a1e5100-0000-4000-8000-000000000562', '2020-03-02 08:00+05:30', '2020-03-02 12:00+05:30', 'Wrong time', NULL, NULL);
    ASSERT false, 'no user id: correct: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'no user id: correct: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'no user id: correct: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.void_attendance_entry(current_setting('rtest.s1')::uuid, 'Entered twice');
    ASSERT false, 'no user id: void: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'no user id: void: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'no user id: void: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000563', '2020-05-03', 'present', NULL);
    ASSERT false, 'no user id: mark: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'no user id: mark: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'no user id: mark: wrong message: ' || v_message;
  END;
  ASSERT NOT EXISTS (SELECT 1 FROM public.attendance_entries) AND NOT EXISTS (SELECT 1 FROM public.attendance_day_marks), 'no user id sees nothing';
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"role":"anon"}';
SET LOCAL ROLE anon;
DO $test$
DECLARE
  r jsonb;
  v_state text;
  v_hint text;
  v_message text;
BEGIN
  ASSERT current_user = 'anon', 'wrong role';
  BEGIN
    PERFORM public.clock_in(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000560', '2020-05-01 09:00+05:30', NULL);
    ASSERT false, 'anon: clock_in: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'anon: clock_in: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'anon: clock_in: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.clock_out(current_setting('rtest.s1')::uuid, '2020-03-02 12:00+05:30');
    ASSERT false, 'anon: clock_out: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'anon: clock_out: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'anon: clock_out: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000561', '2020-05-02 09:00+05:30', '2020-05-02 10:00+05:30', NULL, NULL);
    ASSERT false, 'anon: record: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'anon: record: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'anon: record: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.correct_attendance_entry(current_setting('rtest.s1')::uuid, '9a1e5100-0000-4000-8000-000000000562', '2020-03-02 08:00+05:30', '2020-03-02 12:00+05:30', 'Wrong time', NULL, NULL);
    ASSERT false, 'anon: correct: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'anon: correct: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'anon: correct: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.void_attendance_entry(current_setting('rtest.s1')::uuid, 'Entered twice');
    ASSERT false, 'anon: void: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'anon: void: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'anon: void: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000563', '2020-05-03', 'present', NULL);
    ASSERT false, 'anon: mark: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'anon: mark: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'anon: mark: wrong message: ' || v_message;
  END;
  BEGIN
    INSERT INTO public.attendance_entries DEFAULT VALUES;
    ASSERT false, 'INSERT INTO attendance_entries DEFAULT VALUES: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'INSERT INTO attendance_entries DEFAULT VALUES: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'INSERT INTO attendance_entries DEFAULT VALUES: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.attendance_entries SET shift_label = 'Hacked';
    ASSERT false, 'UPDATE attendance_entries SET shift_label = Hacked: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'UPDATE attendance_entries SET shift_label = Hacked: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'UPDATE attendance_entries SET shift_label = Hacked: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.attendance_entries;
    ASSERT false, 'DELETE FROM attendance_entries: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'DELETE FROM attendance_entries: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'DELETE FROM attendance_entries: wrong message: ' || v_message;
  END;
  BEGIN
    TRUNCATE public.attendance_entries;
    ASSERT false, 'TRUNCATE attendance_entries: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'TRUNCATE attendance_entries: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'TRUNCATE attendance_entries: wrong message: ' || v_message;
  END;
  BEGIN
    INSERT INTO public.attendance_day_marks DEFAULT VALUES;
    ASSERT false, 'INSERT INTO attendance_day_marks DEFAULT VALUES: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'INSERT INTO attendance_day_marks DEFAULT VALUES: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'INSERT INTO attendance_day_marks DEFAULT VALUES: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.attendance_day_marks SET mark = 'present';
    ASSERT false, 'UPDATE attendance_day_marks SET mark = present: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'UPDATE attendance_day_marks SET mark = present: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'UPDATE attendance_day_marks SET mark = present: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.attendance_day_marks;
    ASSERT false, 'DELETE FROM attendance_day_marks: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'DELETE FROM attendance_day_marks: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'DELETE FROM attendance_day_marks: wrong message: ' || v_message;
  END;
  BEGIN
    TRUNCATE public.attendance_day_marks;
    ASSERT false, 'TRUNCATE attendance_day_marks: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'TRUNCATE attendance_day_marks: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'TRUNCATE attendance_day_marks: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public._stage10_lock_employee('9a1e5100-0000-4000-8000-000000000201', current_setting('rtest.a1')::uuid);
    ASSERT false, 'internal function: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'internal function: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'internal function: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM 1 FROM public.attendance_entries;
    ASSERT false, 'anon read: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'anon read: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'anon read: wrong message: ' || v_message;
  END;
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{}';
SET LOCAL ROLE service_role;
DO $test$
DECLARE
  r jsonb;
  v_state text;
  v_hint text;
  v_message text;
BEGIN
  ASSERT current_user = 'service_role', 'wrong role';
  BEGIN
    PERFORM public.clock_in(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000560', '2020-05-01 09:00+05:30', NULL);
    ASSERT false, 'service_role: clock_in: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'service_role: clock_in: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'service_role: clock_in: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.clock_out(current_setting('rtest.s1')::uuid, '2020-03-02 12:00+05:30');
    ASSERT false, 'service_role: clock_out: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'service_role: clock_out: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'service_role: clock_out: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000561', '2020-05-02 09:00+05:30', '2020-05-02 10:00+05:30', NULL, NULL);
    ASSERT false, 'service_role: record: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'service_role: record: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'service_role: record: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.correct_attendance_entry(current_setting('rtest.s1')::uuid, '9a1e5100-0000-4000-8000-000000000562', '2020-03-02 08:00+05:30', '2020-03-02 12:00+05:30', 'Wrong time', NULL, NULL);
    ASSERT false, 'service_role: correct: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'service_role: correct: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'service_role: correct: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.void_attendance_entry(current_setting('rtest.s1')::uuid, 'Entered twice');
    ASSERT false, 'service_role: void: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'service_role: void: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'service_role: void: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000563', '2020-05-03', 'present', NULL);
    ASSERT false, 'service_role: mark: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'service_role: mark: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'service_role: mark: wrong message: ' || v_message;
  END;
  BEGIN
    INSERT INTO public.attendance_entries DEFAULT VALUES;
    ASSERT false, 'INSERT INTO attendance_entries DEFAULT VALUES: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'INSERT INTO attendance_entries DEFAULT VALUES: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'INSERT INTO attendance_entries DEFAULT VALUES: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.attendance_entries SET shift_label = 'Hacked';
    ASSERT false, 'UPDATE attendance_entries SET shift_label = Hacked: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'UPDATE attendance_entries SET shift_label = Hacked: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'UPDATE attendance_entries SET shift_label = Hacked: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.attendance_entries;
    ASSERT false, 'DELETE FROM attendance_entries: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'DELETE FROM attendance_entries: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'DELETE FROM attendance_entries: wrong message: ' || v_message;
  END;
  BEGIN
    TRUNCATE public.attendance_entries;
    ASSERT false, 'TRUNCATE attendance_entries: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'TRUNCATE attendance_entries: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'TRUNCATE attendance_entries: wrong message: ' || v_message;
  END;
  BEGIN
    INSERT INTO public.attendance_day_marks DEFAULT VALUES;
    ASSERT false, 'INSERT INTO attendance_day_marks DEFAULT VALUES: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'INSERT INTO attendance_day_marks DEFAULT VALUES: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'INSERT INTO attendance_day_marks DEFAULT VALUES: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.attendance_day_marks SET mark = 'present';
    ASSERT false, 'UPDATE attendance_day_marks SET mark = present: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'UPDATE attendance_day_marks SET mark = present: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'UPDATE attendance_day_marks SET mark = present: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.attendance_day_marks;
    ASSERT false, 'DELETE FROM attendance_day_marks: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'DELETE FROM attendance_day_marks: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'DELETE FROM attendance_day_marks: wrong message: ' || v_message;
  END;
  BEGIN
    TRUNCATE public.attendance_day_marks;
    ASSERT false, 'TRUNCATE attendance_day_marks: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'TRUNCATE attendance_day_marks: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'TRUNCATE attendance_day_marks: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public._stage10_lock_employee('9a1e5100-0000-4000-8000-000000000201', current_setting('rtest.a1')::uuid);
    ASSERT false, 'internal function: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'internal function: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'internal function: wrong message: ' || v_message;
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
      )::text), 'refused callers must change nothing';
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
  RAISE NOTICE 'PASS FILE F05_isolation_and_privileges';
END;
$test$;
