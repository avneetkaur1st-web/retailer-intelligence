-- G03_finalize_and_lock | stale drafts, blockers, finalizing and locked history
-- Stage 10 draft only (migrations 005 to 008). The runner supplies fixtures and rolls back.
DO $test$
BEGIN
  IF current_setting('plpgsql.check_asserts') IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'plpgsql.check_asserts is off, so ASSERT would check nothing' USING ERRCODE = 'P0004';
  END IF;
  ASSERT current_setting('rtest.stage10_mode', true) = 'draft'
    AND current_setting('rtest.harness_txid', true) = txid_current()::text
    AND now() < statement_timestamp()
    AND current_user = 'postgres', 'requires the draft harness transaction';
  ASSERT to_regprocedure('public.compute_payroll_draft(uuid,date)') IS NOT NULL,
    'migration 008 is not loaded in this transaction';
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
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000401', 'Staff a1', NULL, 'Cashier', '2020-01-01', 15000, true);
  PERFORM set_config('rtest.a1', r->>'employee_id', true);
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000402', 'Staff a2', NULL, 'Cashier', '2020-01-01', 15000, false);
  PERFORM set_config('rtest.a2', r->>'employee_id', true);
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000403', 'Staff a3', NULL, 'Cashier', '2020-01-01', 15000, false);
  PERFORM set_config('rtest.a3', r->>'employee_id', true);
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-03-01');
  PERFORM set_config('rtest.run', r->>'run_id', true);
  PERFORM set_config('rtest.fp_run', r->>'fingerprint', true);
  r := public.set_employee_compensation(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000450', '2020-03-16', 18000, true, 'Raise');
  BEGIN
    PERFORM public.finalize_payroll_run(current_setting('rtest.run')::uuid, current_setting('rtest.fp_run'));
    ASSERT false, 'salary change: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'stale_draft',
      'salary change: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-03-01');
  PERFORM set_config('rtest.run', r->>'run_id', true);
  PERFORM set_config('rtest.fp_run', r->>'fingerprint', true);
  r := public.withdraw_employee_compensation(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000451', '2020-03-16', 'Cancelled');
  BEGIN
    PERFORM public.finalize_payroll_run(current_setting('rtest.run')::uuid, current_setting('rtest.fp_run'));
    ASSERT false, 'salary change withdrawn: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'stale_draft',
      'salary change withdrawn: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-03-01');
  PERFORM set_config('rtest.run', r->>'run_id', true);
  PERFORM set_config('rtest.fp_run', r->>'fingerprint', true);
  r := public.update_employee_details(current_setting('rtest.a2')::uuid, 'New Name', NULL, 'Cashier', (SELECT updated_at FROM public.employees WHERE id = current_setting('rtest.a2')::uuid));
  BEGIN
    PERFORM public.finalize_payroll_run(current_setting('rtest.run')::uuid, current_setting('rtest.fp_run'));
    ASSERT false, 'name change: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'stale_draft',
      'name change: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-03-01');
  PERFORM set_config('rtest.run', r->>'run_id', true);
  PERFORM set_config('rtest.fp_run', r->>'fingerprint', true);
  r := public.deactivate_employee(current_setting('rtest.a3')::uuid, '2020-03-20', NULL);
  BEGIN
    PERFORM public.finalize_payroll_run(current_setting('rtest.run')::uuid, current_setting('rtest.fp_run'));
    ASSERT false, 'employee left: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'stale_draft',
      'employee left: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-03-01');
  PERFORM set_config('rtest.run', r->>'run_id', true);
  PERFORM set_config('rtest.fp_run', r->>'fingerprint', true);
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000404', 'Staff a4', NULL, 'Cashier', '2020-03-31', 15000, false);
  PERFORM set_config('rtest.a4', r->>'employee_id', true);
  BEGIN
    PERFORM public.finalize_payroll_run(current_setting('rtest.run')::uuid, current_setting('rtest.fp_run'));
    ASSERT false, 'employee joined: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'stale_draft',
      'employee joined: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-03-01');
  PERFORM set_config('rtest.run', r->>'run_id', true);
  PERFORM set_config('rtest.fp_run', r->>'fingerprint', true);
  r := public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000510', '2020-03-10', 'absent_unpaid', NULL);
  BEGIN
    PERFORM public.finalize_payroll_run(current_setting('rtest.run')::uuid, current_setting('rtest.fp_run'));
    ASSERT false, 'absence marked: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'stale_draft',
      'absence marked: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-03-01');
  PERFORM set_config('rtest.run', r->>'run_id', true);
  PERFORM set_config('rtest.fp_run', r->>'fingerprint', true);
  r := public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000511', '2020-03-10', 'half_day', 'Half');
  BEGIN
    PERFORM public.finalize_payroll_run(current_setting('rtest.run')::uuid, current_setting('rtest.fp_run'));
    ASSERT false, 'mark changed: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'stale_draft',
      'mark changed: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-03-01');
  PERFORM set_config('rtest.run', r->>'run_id', true);
  PERFORM set_config('rtest.fp_run', r->>'fingerprint', true);
  r := public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000520', '2020-03-31 22:00+05:30', '2020-04-01 06:00+05:30', NULL, NULL);
  PERFORM set_config('rtest.sh', r->>'entry_id', true);
  BEGIN
    PERFORM public.finalize_payroll_run(current_setting('rtest.run')::uuid, current_setting('rtest.fp_run'));
    ASSERT false, 'shift added: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'stale_draft',
      'shift added: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-03-01');
  PERFORM set_config('rtest.run', r->>'run_id', true);
  PERFORM set_config('rtest.fp_run', r->>'fingerprint', true);
  r := public.correct_attendance_entry(current_setting('rtest.sh')::uuid, '9a1e5100-0000-4000-8000-000000000521', '2020-03-31 21:00+05:30', '2020-04-01 06:00+05:30', 'Wrong time', NULL, NULL);
  PERFORM set_config('rtest.sh', r->>'entry_id', true);
  BEGIN
    PERFORM public.finalize_payroll_run(current_setting('rtest.run')::uuid, current_setting('rtest.fp_run'));
    ASSERT false, 'shift corrected: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'stale_draft',
      'shift corrected: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-03-01');
  PERFORM set_config('rtest.run', r->>'run_id', true);
  PERFORM set_config('rtest.fp_run', r->>'fingerprint', true);
  r := public.void_attendance_entry(current_setting('rtest.sh')::uuid, 'Entered twice');
  BEGIN
    PERFORM public.finalize_payroll_run(current_setting('rtest.run')::uuid, current_setting('rtest.fp_run'));
    ASSERT false, 'shift voided: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'stale_draft',
      'shift voided: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-03-01');
  PERFORM set_config('rtest.run', r->>'run_id', true);
  PERFORM set_config('rtest.fp_run', r->>'fingerprint', true);
  r := public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000522', '2020-02-29 22:00+05:30', '2020-03-01 06:00+05:30', NULL, NULL);
  BEGIN
    PERFORM public.finalize_payroll_run(current_setting('rtest.run')::uuid, current_setting('rtest.fp_run'));
    ASSERT false, 'a shift from the last night of February: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'stale_draft',
      'a shift from the last night of February: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-03-01');
  PERFORM set_config('rtest.run', r->>'run_id', true);
  PERFORM set_config('rtest.fp_run', r->>'fingerprint', true);
  r := public.set_employee_compensation(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000452', '2020-04-01', 20000, true, 'Next month');
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-03-01');
  ASSERT r->>'fingerprint' = current_setting('rtest.fp_run'), 'a salary from next month does not matter';
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-03-01');
  PERFORM set_config('rtest.run', r->>'run_id', true);
  PERFORM set_config('rtest.fp_run', r->>'fingerprint', true);
  r := public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000512', '2020-04-01', 'absent_unpaid', NULL);
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-03-01');
  ASSERT r->>'fingerprint' = current_setting('rtest.fp_run'), 'a mark in the next month does not matter';
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-03-01');
  PERFORM set_config('rtest.run', r->>'run_id', true);
  PERFORM set_config('rtest.fp_run', r->>'fingerprint', true);
  r := public.record_attendance_interval(current_setting('rtest.a2')::uuid, '9a1e5100-0000-4000-8000-000000000523', '2020-04-01 00:00+05:30', '2020-04-01 10:00+05:30', NULL, NULL);
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-03-01');
  ASSERT r->>'fingerprint' = current_setting('rtest.fp_run'), 'a shift from midnight on the 1st does not matter';
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-03-01');
  PERFORM set_config('rtest.run', r->>'run_id', true);
  PERFORM set_config('rtest.fp_run', r->>'fingerprint', true);
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000405', 'Staff a5', NULL, 'Cashier', '2020-04-01', 15000, false);
  PERFORM set_config('rtest.a5', r->>'employee_id', true);
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-03-01');
  ASSERT r->>'fingerprint' = current_setting('rtest.fp_run'), 'a later joiner does not matter';
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-03-01');
  PERFORM set_config('rtest.run', r->>'run_id', true);
  PERFORM set_config('rtest.fp_run', r->>'fingerprint', true);
  BEGIN
    PERFORM public.finalize_payroll_run(current_setting('rtest.run')::uuid, repeat('b', 64));
    ASSERT false, 'a fingerprint nobody reviewed: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'stale_draft',
      'a fingerprint nobody reviewed: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.finalize_payroll_run(current_setting('rtest.run')::uuid, 'abc');
    ASSERT false, 'a malformed fingerprint: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'a malformed fingerprint: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.finalize_payroll_run(current_setting('rtest.run')::uuid, NULL);
    ASSERT false, 'no fingerprint: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'no fingerprint: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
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
  UPDATE public.payroll_lines SET base_amount = base_amount + 1, net_payable = net_payable + 1 WHERE payroll_run_id = current_setting('rtest.run')::uuid AND employee_id = current_setting('rtest.a1')::uuid;
  ASSERT FOUND, 'line not changed';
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
    PERFORM public.finalize_payroll_run(current_setting('rtest.run')::uuid, current_setting('rtest.fp_run'));
    ASSERT false, 'stored lines that differ from the calculation: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'stale_draft',
      'stored lines that differ from the calculation: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-03-01');
  ASSERT r->>'fingerprint' = current_setting('rtest.fp_run') AND r->>'run_id' = current_setting('rtest.run'), 'recalculating repairs them';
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
  INSERT INTO public.attendance_day_marks (business_id, employee_id, work_date, revision, mark, ledger_seq, idempotency_key, request_fingerprint)
  SELECT '9a1e5100-0000-4000-8000-000000000201', current_setting('rtest.a1')::uuid, d, 1, 'absent_unpaid', 900, gen_random_uuid(), repeat('a', 64) FROM unnest(ARRAY['2020-03-01', '2020-03-12']::date[]) AS x(d);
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
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-03-01');
  ASSERT r->'conflicts' = jsonb_build_array(jsonb_build_object('employee_id', current_setting('rtest.a1')::uuid, 'work_date', '2020-03-01')) AND (SELECT l.absent_unpaid_days = 1 AND l.attendance_deduction = 483.87
    FROM public.payroll_lines AS l WHERE l.employee_id = current_setting('rtest.a1')::uuid), 'a worked day is listed as a conflict and not deducted';
  PERFORM set_config('rtest.run', r->>'run_id', true);
  PERFORM set_config('rtest.fp_run', r->>'fingerprint', true);
  BEGIN
    PERFORM public.finalize_payroll_run(current_setting('rtest.run')::uuid, current_setting('rtest.fp_run'));
    ASSERT false, 'finalizing with a conflict: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'conflicts_with_absence_mark',
      'finalizing with a conflict: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  r := public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000540', '2020-03-01', 'cleared', 'Worked');
  r := public.clock_in(current_setting('rtest.a2')::uuid, '9a1e5100-0000-4000-8000-000000000541', '2020-04-01 12:00+05:30', NULL);
  PERFORM set_config('rtest.late', r->>'entry_id', true);
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-03-01');
  ASSERT r->'open_shifts' = '[]'::jsonb, 'a shift opened after the month does not block';
  r := public.void_attendance_entry(current_setting('rtest.late')::uuid, 'Entered twice');
  r := public.void_attendance_entry((SELECT id FROM public.attendance_entries WHERE employee_id = current_setting('rtest.a2')::uuid AND status = 'active'), 'Make room');
  r := public.clock_in(current_setting('rtest.a2')::uuid, '9a1e5100-0000-4000-8000-000000000542', '2020-03-31 20:00+05:30', NULL);
  PERFORM set_config('rtest.os', r->>'entry_id', true);
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-03-01');
  ASSERT jsonb_array_length(r->'open_shifts') = 1 AND r->'conflicts' = '[]'::jsonb, 'the open shift is listed';
  PERFORM set_config('rtest.run', r->>'run_id', true);
  PERFORM set_config('rtest.fp_run', r->>'fingerprint', true);
  BEGIN
    PERFORM public.finalize_payroll_run(current_setting('rtest.run')::uuid, current_setting('rtest.fp_run'));
    ASSERT false, 'finalizing with an open shift: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'finalizing with an open shift: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  r := public.clock_out(current_setting('rtest.os')::uuid, '2020-03-31 23:00+05:30');
  BEGIN
    PERFORM public.finalize_payroll_run(current_setting('rtest.run')::uuid, current_setting('rtest.fp_run'));
    ASSERT false, 'closing it needs a new review: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'stale_draft',
      'closing it needs a new review: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-03-01');
  PERFORM set_config('rtest.run', r->>'run_id', true);
  PERFORM set_config('rtest.fp_run', r->>'fingerprint', true);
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
  PERFORM set_config('rtest.draft', (SELECT jsonb_build_object(
        'lines', (SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM public.payroll_lines AS l),
        'segments', (SELECT jsonb_agg(to_jsonb(g) ORDER BY g.id) FROM public.payroll_line_segments AS g))::text), true);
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
  r := public.finalize_payroll_run(current_setting('rtest.run')::uuid, current_setting('rtest.fp_run'));
  ASSERT r->>'status' = 'finalized' AND (r->>'replayed')::boolean IS FALSE, 'finalized';
  r := public.finalize_payroll_run(current_setting('rtest.run')::uuid, current_setting('rtest.fp_run'));
  ASSERT (r->>'replayed')::boolean IS TRUE AND r->>'fingerprint' = current_setting('rtest.fp_run'), 'finalize retry';
  BEGIN
    PERFORM public.finalize_payroll_run(current_setting('rtest.run')::uuid, repeat('b', 64));
    ASSERT false, 'finalizing again with another fingerprint: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'finalizing again with another fingerprint: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-03-01');
    ASSERT false, 'recalculating a finalized month: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'period_finalized',
      'recalculating a finalized month: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.discard_payroll_draft(current_setting('rtest.run')::uuid);
    ASSERT false, 'discarding a finalized month: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'period_finalized',
      'discarding a finalized month: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.set_employee_compensation(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000460', '2020-03-20', 1, false, 'x');
    ASSERT false, 'salary inside the finalized month: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'period_finalized',
      'salary inside the finalized month: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000561', '2020-03-31', 'present', NULL);
    ASSERT false, 'mark inside the finalized month: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'period_finalized',
      'mark inside the finalized month: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000562', '2020-03-20 09:00+05:30', '2020-03-20 10:00+05:30', NULL, NULL);
    ASSERT false, 'shift inside the finalized month: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'period_finalized',
      'shift inside the finalized month: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  ASSERT (SELECT count(*) = 4 AND bool_and(b.payment_status = 'unpaid' AND b.outstanding = b.net_payable) FROM public.v_payroll_employee_balances AS b), 'finalized salary is owed';
  r := public.set_employee_compensation(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000463', '2020-04-01', 99999, true, 'Later');
  r := public.update_employee_details(current_setting('rtest.a2')::uuid, 'Another Name', NULL, 'Manager', (SELECT updated_at FROM public.employees WHERE id = current_setting('rtest.a2')::uuid));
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
  ASSERT current_setting('rtest.draft') = (SELECT jsonb_build_object(
        'lines', (SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM public.payroll_lines AS l),
        'segments', (SELECT jsonb_agg(to_jsonb(g) ORDER BY g.id) FROM public.payroll_line_segments AS g))::text), 'lines and segments are exactly what was reviewed, and later changes never reach them';
  ASSERT (SELECT p.finalized_by = '9a1e5100-0000-4000-8000-000000000101' AND p.finalized_at IS NOT NULL AND p.finalized_seq IS NOT NULL AND p.fingerprint = current_setting('rtest.fp_run') FROM public.payroll_runs AS p WHERE p.id = current_setting('rtest.run')::uuid), 'who and when stored';
  BEGIN
    UPDATE public.payroll_runs SET total_base = total_base + 1, total_net_payable = total_net_payable + 1 WHERE id = current_setting('rtest.run')::uuid;
    ASSERT false, 'as postgres: run totals: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'immutable_change',
      'as postgres: run totals: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    UPDATE public.payroll_runs SET status = 'draft', finalized_at = NULL, finalized_by = NULL, finalized_seq = NULL WHERE id = current_setting('rtest.run')::uuid;
    ASSERT false, 'as postgres: un-finalize: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'immutable_change',
      'as postgres: un-finalize: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    DELETE FROM public.payroll_runs WHERE id = current_setting('rtest.run')::uuid;
    ASSERT false, 'as postgres: run deleted: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'immutable_change',
      'as postgres: run deleted: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    UPDATE public.payroll_lines SET net_payable = 0, attendance_deduction = base_amount;
    ASSERT false, 'as postgres: line amount: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'immutable_change',
      'as postgres: line amount: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    DELETE FROM public.payroll_lines;
    ASSERT false, 'as postgres: lines deleted: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'immutable_change',
      'as postgres: lines deleted: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    UPDATE public.payroll_line_segments SET segment_no = segment_no + 10;
    ASSERT false, 'as postgres: segment: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'immutable_change',
      'as postgres: segment: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    DELETE FROM public.payroll_line_segments;
    ASSERT false, 'as postgres: segments deleted: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'immutable_change',
      'as postgres: segments deleted: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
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
  RAISE NOTICE 'PASS FILE G03_finalize_and_lock';
END;
$test$;
