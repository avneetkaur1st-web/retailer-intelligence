-- G01_calculation | calendar-day proration, salary changes, joining, leaving, absences and rounding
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
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000401', 'Staff p01', NULL, 'Cashier', '2020-01-01', 15000, false);
  PERFORM set_config('rtest.p01', r->>'employee_id', true);
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000402', 'Staff p02', NULL, 'Cashier', '2020-01-01', 31000, true);
  PERFORM set_config('rtest.p02', r->>'employee_id', true);
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000403', 'Staff p03', NULL, 'Cashier', '2020-03-10', 10000, false);
  PERFORM set_config('rtest.p03', r->>'employee_id', true);
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000404', 'Staff p04', NULL, 'Cashier', '2020-01-01', 10000, false);
  PERFORM set_config('rtest.p04', r->>'employee_id', true);
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000405', 'Staff p05', NULL, 'Cashier', '2020-01-01', 0, false);
  PERFORM set_config('rtest.p05', r->>'employee_id', true);
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000406', 'Staff p06', NULL, 'Cashier', '2020-04-30', 0.15, false);
  PERFORM set_config('rtest.p06', r->>'employee_id', true);
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000407', 'Staff p07', NULL, 'Cashier', '2020-01-01', 15000, false);
  PERFORM set_config('rtest.p07', r->>'employee_id', true);
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000409', 'Staff p09', NULL, 'Cashier', '2020-01-01', 12000, false);
  PERFORM set_config('rtest.p09', r->>'employee_id', true);
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000410', 'Staff p10', NULL, 'Cashier', '2020-01-01', 31000, true);
  PERFORM set_config('rtest.p10', r->>'employee_id', true);
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000411', 'Staff p11', NULL, 'Cashier', '2020-03-30', 10000, true);
  PERFORM set_config('rtest.p11', r->>'employee_id', true);
  r := public.set_employee_compensation(current_setting('rtest.p02')::uuid, '9a1e5100-0000-4000-8000-000000000451', '2020-03-16', 62000, true, 'Raise');
  r := public.set_employee_compensation(current_setting('rtest.p09')::uuid, '9a1e5100-0000-4000-8000-000000000452', '2020-03-16', 20000, false, 'Raise');
  r := public.withdraw_employee_compensation(current_setting('rtest.p09')::uuid, '9a1e5100-0000-4000-8000-000000000453', '2020-03-16', 'Cancelled');
  r := public.set_employee_compensation(current_setting('rtest.p10')::uuid, '9a1e5100-0000-4000-8000-000000000454', '2020-03-16', 31000, false, 'No deductions');
  r := public.set_employee_compensation(current_setting('rtest.p01')::uuid, '9a1e5100-0000-4000-8000-000000000455', '2020-04-16', 30000, false, 'Later raise');
  r := public.deactivate_employee(current_setting('rtest.p04')::uuid, '2020-03-05', NULL);
  r := public.deactivate_employee(current_setting('rtest.p07')::uuid, '2020-02-29', NULL);
  r := public.set_attendance_day_mark(current_setting('rtest.p01')::uuid, '9a1e5100-0000-4000-8000-000000000500', '2020-03-10', 'absent_unpaid', NULL);
  r := public.set_attendance_day_mark(current_setting('rtest.p01')::uuid, '9a1e5100-0000-4000-8000-000000000501', '2020-03-11', 'absent_unpaid', NULL);
  r := public.set_attendance_day_mark(current_setting('rtest.p02')::uuid, '9a1e5100-0000-4000-8000-000000000502', '2020-03-10', 'absent_unpaid', NULL);
  r := public.set_attendance_day_mark(current_setting('rtest.p02')::uuid, '9a1e5100-0000-4000-8000-000000000503', '2020-03-20', 'absent_unpaid', NULL);
  r := public.set_attendance_day_mark(current_setting('rtest.p02')::uuid, '9a1e5100-0000-4000-8000-000000000504', '2020-03-11', 'half_day', NULL);
  r := public.set_attendance_day_mark(current_setting('rtest.p02')::uuid, '9a1e5100-0000-4000-8000-000000000505', '2020-03-12', 'paid_leave', NULL);
  r := public.set_attendance_day_mark(current_setting('rtest.p02')::uuid, '9a1e5100-0000-4000-8000-000000000506', '2020-03-13', 'holiday', NULL);
  r := public.set_attendance_day_mark(current_setting('rtest.p02')::uuid, '9a1e5100-0000-4000-8000-000000000507', '2020-03-14', 'weekly_off', NULL);
  r := public.set_attendance_day_mark(current_setting('rtest.p02')::uuid, '9a1e5100-0000-4000-8000-000000000508', '2020-03-17', 'present', NULL);
  r := public.set_attendance_day_mark(current_setting('rtest.p02')::uuid, '9a1e5100-0000-4000-8000-000000000509', '2020-03-18', 'absent_unpaid', NULL);
  r := public.set_attendance_day_mark(current_setting('rtest.p02')::uuid, '9a1e5100-0000-4000-8000-000000000510', '2020-03-19', 'absent_unpaid', NULL);
  r := public.set_attendance_day_mark(current_setting('rtest.p10')::uuid, '9a1e5100-0000-4000-8000-000000000511', '2020-03-10', 'absent_unpaid', NULL);
  r := public.set_attendance_day_mark(current_setting('rtest.p10')::uuid, '9a1e5100-0000-4000-8000-000000000512', '2020-03-20', 'absent_unpaid', NULL);
  r := public.set_attendance_day_mark(current_setting('rtest.p11')::uuid, '9a1e5100-0000-4000-8000-000000000513', '2020-03-30', 'absent_unpaid', NULL);
  r := public.set_attendance_day_mark(current_setting('rtest.p11')::uuid, '9a1e5100-0000-4000-8000-000000000514', '2020-03-31', 'absent_unpaid', NULL);
  r := public.set_attendance_day_mark(current_setting('rtest.p02')::uuid, '9a1e5100-0000-4000-8000-000000000515', '2020-04-01', 'absent_unpaid', NULL);
  r := public.set_attendance_day_mark(current_setting('rtest.p02')::uuid, '9a1e5100-0000-4000-8000-000000000530', '2020-03-18', 'cleared', 'Came in');
  r := public.set_attendance_day_mark(current_setting('rtest.p02')::uuid, '9a1e5100-0000-4000-8000-000000000531', '2020-03-19', 'half_day', 'Left early');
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
  ASSERT r->>'status' = 'draft' AND r->>'employee_count' = '8' AND (r->>'total_base')::numeric = 114354.83 AND (r->>'total_deductions')::numeric = 4645.16
    AND (r->>'total_net_payable')::numeric = 109709.67 AND r->>'recalculated' = 'false' AND r->'conflicts' = '[]'::jsonb AND r->'open_shifts' = '[]'::jsonb AND jsonb_array_length(r->'lines') = 8, 'March totals';
  PERFORM set_config('rtest.run', r->>'run_id', true);
  PERFORM set_config('rtest.fp_run', r->>'fingerprint', true);
  ASSERT (r->>'fingerprint') ~ '^[0-9a-f]{64}$' AND (SELECT count(*) = 8 AND bool_and(v.business_id = '9a1e5100-0000-4000-8000-000000000201') FROM public.payroll_lines AS v), 'the owner can review the draft';
  ASSERT NOT EXISTS (SELECT 1 FROM public.v_payroll_employee_balances), 'a draft owes nothing';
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
  ASSERT (SELECT string_agg(concat_ws('|', l.employee_name_snapshot, l.eligible_from, l.eligible_to, l.eligible_days, l.absent_unpaid_days, l.base_amount, l.attendance_deduction, l.net_payable), ',' ORDER BY l.employee_code_snapshot)
    FROM public.payroll_lines AS l WHERE l.payroll_run_id = current_setting('rtest.run')::uuid) =
    'Staff p01|2020-03-01|2020-03-31|31|2|15000.00|0.00|15000.00,Staff p02|2020-03-01|2020-03-31|31|2|47000.00|3000.00|44000.00,'
    || 'Staff p03|2020-03-10|2020-03-31|22|0|7096.77|0.00|7096.77,Staff p04|2020-03-01|2020-03-05|5|0|1612.90|0.00|1612.90,'
    || 'Staff p05|2020-03-01|2020-03-31|31|0|0.00|0.00|0.00,Staff p09|2020-03-01|2020-03-31|31|0|12000.00|0.00|12000.00,'
    || 'Staff p10|2020-03-01|2020-03-31|31|2|31000.00|1000.00|30000.00,Staff p11|2020-03-30|2020-03-31|2|2|645.16|645.16|0.00', 'every March line; later joiner and earlier leaver have none';
  ASSERT (SELECT string_agg(concat_ws('|', g.segment_no, g.segment_from, g.segment_to, g.days, g.absent_unpaid_days, g.monthly_salary, g.base_numerator, g.deduction_numerator), ',' ORDER BY g.segment_no)
    FROM public.payroll_line_segments AS g JOIN public.payroll_lines AS l ON l.id = g.payroll_line_id WHERE l.payroll_run_id = current_setting('rtest.run')::uuid AND l.employee_id = current_setting('rtest.p02')::uuid) =
    '1|2020-03-01|2020-03-15|15|1|31000.00|465000.00|31000.00,2|2020-03-16|2020-03-31|16|1|62000.00|992000.00|62000.00', 'a raise splits the month';
  ASSERT (SELECT string_agg(concat_ws('|', g.segment_no, g.segment_from, g.segment_to, g.days, g.absent_unpaid_days, g.monthly_salary, g.base_numerator, g.deduction_numerator), ',' ORDER BY g.segment_no)
    FROM public.payroll_line_segments AS g JOIN public.payroll_lines AS l ON l.id = g.payroll_line_id WHERE l.payroll_run_id = current_setting('rtest.run')::uuid AND l.employee_id = current_setting('rtest.p09')::uuid) = '1|2020-03-01|2020-03-31|31|0|12000.00|372000.00|0.00', 'a withdrawn raise changes nothing';
  ASSERT (SELECT string_agg(concat_ws('|', g.segment_no, g.segment_from, g.segment_to, g.days, g.absent_unpaid_days, g.monthly_salary, g.base_numerator, g.deduction_numerator), ',' ORDER BY g.segment_no)
    FROM public.payroll_line_segments AS g JOIN public.payroll_lines AS l ON l.id = g.payroll_line_id WHERE l.payroll_run_id = current_setting('rtest.run')::uuid AND l.employee_id = current_setting('rtest.p10')::uuid) =
    '1|2020-03-01|2020-03-15|15|1|31000.00|465000.00|31000.00,2|2020-03-16|2020-03-31|16|1|31000.00|496000.00|0.00', 'deductions follow the salary in effect that day';
  ASSERT (SELECT bool_and(g.compensation_id = c.id AND g.compensation_revision = c.revision AND g.monthly_salary = c.monthly_salary AND c.employee_id = g.employee_id)
    FROM public.payroll_line_segments AS g JOIN public.employee_compensation AS c ON c.id = g.compensation_id), 'segments point to the salary they used';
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
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-04-01');
  ASSERT r->>'employee_count' = '8' AND (r->>'total_base')::numeric = 147500.01 AND (r->>'total_deductions')::numeric = 2066.67, 'April totals';
  PERFORM set_config('rtest.apr', r->>'run_id', true);
  PERFORM set_config('rtest.fp_apr', r->>'fingerprint', true);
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
  ASSERT (SELECT string_agg(concat_ws('|', l.employee_name_snapshot, l.eligible_from, l.eligible_to, l.eligible_days, l.absent_unpaid_days, l.base_amount, l.attendance_deduction, l.net_payable), ',' ORDER BY l.employee_code_snapshot)
    FROM public.payroll_lines AS l WHERE l.payroll_run_id = current_setting('rtest.apr')::uuid) =
    'Staff p01|2020-04-01|2020-04-30|30|0|22500.00|0.00|22500.00,Staff p02|2020-04-01|2020-04-30|30|1|62000.00|2066.67|59933.33,'
    || 'Staff p03|2020-04-01|2020-04-30|30|0|10000.00|0.00|10000.00,Staff p05|2020-04-01|2020-04-30|30|0|0.00|0.00|0.00,'
    || 'Staff p06|2020-04-30|2020-04-30|1|0|0.01|0.00|0.01,Staff p09|2020-04-01|2020-04-30|30|0|12000.00|0.00|12000.00,'
    || 'Staff p10|2020-04-01|2020-04-30|30|0|31000.00|0.00|31000.00,Staff p11|2020-04-01|2020-04-30|30|0|10000.00|0.00|10000.00', 'April; exactly half a paisa rounds up';
  INSERT INTO public.employees (id, business_id, employee_seq, employee_code, full_name, designation, joined_on, ledger_seq, idempotency_key, request_fingerprint)
  VALUES ('9a1e5100-0000-4000-8000-000000000398', '9a1e5100-0000-4000-8000-000000000201', 900, 'EMP-000900', 'No Salary Row', 'Clerk', '2020-01-01', 900, '9a1e5100-0000-4000-8000-000000000498', repeat('a', 64));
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
    PERFORM public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-04-01');
    ASSERT false, 'missing salary history is refused, never paid as zero: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'missing salary history is refused, never paid as zero: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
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
  RAISE NOTICE 'PASS FILE G01_calculation';
END;
$test$;
