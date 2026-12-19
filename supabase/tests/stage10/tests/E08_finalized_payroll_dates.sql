-- E08_finalized_payroll_dates | dates inside finalized payroll months are refused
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
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000402', 'Leaver', NULL, 'Cashier', '2020-01-01', 15000, false);
  PERFORM set_config('rtest.a2', r->>'employee_id', true);
  r := public.set_employee_compensation(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000421', '2020-02-15', 2000, false, NULL);
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $test$
BEGIN
  ASSERT public._stage10_frozen_through('9a1e5100-0000-4000-8000-000000000201') IS NULL, 'nothing finalized yet';
  INSERT INTO public.payroll_runs (id, business_id, period_month, calculation_version, fingerprint, employee_count, total_base, total_deductions, total_net_payable)
  VALUES ('9a1e5100-0000-4000-8000-000000000501', '9a1e5100-0000-4000-8000-000000000201', '2020-02-01', 1, repeat('a', 64), 0, 0, 0, 0);
  ASSERT public._stage10_frozen_through('9a1e5100-0000-4000-8000-000000000201') IS NULL, 'a draft freezes nothing';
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
  r := public.set_employee_compensation(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000422', '2020-02-20', 2100, false, NULL);
  ASSERT (r->>'replayed')::boolean IS FALSE, 'a draft month stays open';
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $test$
BEGIN
  UPDATE public.payroll_runs SET status = 'finalized', finalized_at = now(), finalized_seq = 901 WHERE id = '9a1e5100-0000-4000-8000-000000000501';
  ASSERT FOUND, 'not finalized';
  ASSERT public._stage10_frozen_through('9a1e5100-0000-4000-8000-000000000201') = '2020-02-29', 'frozen to the end of a leap-year February';
  INSERT INTO public.payroll_runs (id, business_id, period_month, calculation_version, fingerprint, employee_count, total_base, total_deductions, total_net_payable)
  VALUES ('9a1e5100-0000-4000-8000-000000000502', '9a1e5100-0000-4000-8000-000000000201', '2020-03-01', 1, repeat('a', 64), 0, 0, 0, 0);
  UPDATE public.payroll_runs SET status = 'finalized', finalized_at = now(), finalized_seq = 902 WHERE id = '9a1e5100-0000-4000-8000-000000000502';
  ASSERT FOUND, 'payroll run not finalized';
  INSERT INTO public.payroll_runs (id, business_id, period_month, calculation_version, fingerprint, employee_count, total_base, total_deductions, total_net_payable)
  VALUES ('9a1e5100-0000-4000-8000-000000000503', '9a1e5100-0000-4000-8000-000000000201', '2020-04-01', 1, repeat('a', 64), 0, 0, 0, 0);
  ASSERT public._stage10_frozen_through('9a1e5100-0000-4000-8000-000000000201') = '2020-03-31' AND public._stage10_frozen_through('9a1e5100-0000-4000-8000-000000000202') IS NULL, 'latest finalized month, per business';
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
    PERFORM public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000430', 'Asha Patil', NULL, 'Cashier', '2020-03-31', 15000, false);
    ASSERT false, 'joining on the last frozen day: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'period_finalized',
      'joining on the last frozen day: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000430', 'Asha Patil', NULL, 'Cashier', '2020-01-15', 15000, false);
    ASSERT false, 'joining in an older month: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'period_finalized',
      'joining in an older month: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.set_employee_compensation(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000430', '2020-03-31', 5, false, NULL);
    ASSERT false, 'salary on the last frozen day: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'period_finalized',
      'salary on the last frozen day: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.set_employee_compensation(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000430', '2020-01-01', 5, false, NULL);
    ASSERT false, 'correcting a frozen joining-date salary: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'period_finalized',
      'correcting a frozen joining-date salary: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.withdraw_employee_compensation(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000430', '2020-02-15', NULL);
    ASSERT false, 'withdrawing a frozen change: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'period_finalized',
      'withdrawing a frozen change: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.deactivate_employee(current_setting('rtest.a2')::uuid, '2020-03-30', NULL);
    ASSERT false, 'leaving before the last frozen day: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'period_finalized',
      'leaving before the last frozen day: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  r := public.set_employee_compensation(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000421', '2020-02-15', 2000, false, NULL);
  ASSERT (r->>'replayed')::boolean IS TRUE, 'a retry still returns its result after finalization';
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000401', 'Asha Patil', NULL, 'Cashier', '2020-01-01', 1000, false);
  ASSERT (r->>'replayed')::boolean IS TRUE, 'creation retry after finalization';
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
      )::text), 'refused dates and retries must change nothing';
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
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000431', 'Asha Patil', NULL, 'Cashier', '2020-04-01', 15000, false);
  ASSERT r->>'employee_code' = 'EMP-000003', 'joining the day after; refusals used no number';
  r := public.set_employee_compensation(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000432', '2020-04-01', 2500, false, NULL);
  ASSERT (r->>'replayed')::boolean IS FALSE, 'salary from the day after';
  r := public.withdraw_employee_compensation(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000433', '2020-04-01', NULL);
  ASSERT (r->>'replayed')::boolean IS FALSE, 'withdrawal in an open month';
  r := public.deactivate_employee(current_setting('rtest.a2')::uuid, '2020-03-31', NULL);
  ASSERT r->>'status' = 'inactive', 'leaving on the last frozen day';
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
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000202', '9a1e5100-0000-4000-8000-000000000401', 'Asha Patil', NULL, 'Cashier', '2020-01-15', 15000, false);
  ASSERT (r->>'replayed')::boolean IS FALSE, 'another business is not frozen';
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
  RAISE NOTICE 'PASS FILE E08_finalized_payroll_dates';
END;
$test$;
