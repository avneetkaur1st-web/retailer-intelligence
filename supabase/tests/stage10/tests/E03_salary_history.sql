-- E03_salary_history | salary history, effective dates and withdrawal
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
  r := public.set_employee_compensation(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000421', '2020-03-01', 2000, true, ' Raise ');
  ASSERT (r->>'revision')::integer = 1 AND (r->>'replayed')::boolean IS FALSE, 'first change';
  ASSERT (SELECT string_agg(concat_ws('|', v.effective_from, COALESCE(v.effective_to::text, 'open'), v.monthly_salary), ',' ORDER BY v.effective_from)
    FROM public.v_employee_compensation_effective AS v WHERE v.employee_id = current_setting('rtest.a1')::uuid) = '2020-01-01|2020-02-29|1000.00,2020-03-01|open|2000.00', 'old salary ends the day before';
  r := public.set_employee_compensation(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000422', '2020-03-01', 2500.25, false, NULL);
  ASSERT (r->>'revision')::integer = 2, 'second change on the same date';
  ASSERT (SELECT string_agg(concat_ws('|', v.effective_from, COALESCE(v.effective_to::text, 'open'), v.monthly_salary), ',' ORDER BY v.effective_from)
    FROM public.v_employee_compensation_effective AS v WHERE v.employee_id = current_setting('rtest.a1')::uuid) = '2020-01-01|2020-02-29|1000.00,2020-03-01|open|2500.25', 'the highest revision wins';
  r := public.set_employee_compensation(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000423', (now() AT TIME ZONE 'Asia/Kolkata')::date + 30, 3000, false, NULL);
  ASSERT (SELECT v.monthly_salary = 2500.25 FROM public.v_employee_compensation_effective AS v
    WHERE v.employee_id = current_setting('rtest.a1')::uuid AND v.effective_from <= (now() AT TIME ZONE 'Asia/Kolkata')::date AND (v.effective_to IS NULL OR v.effective_to >= (now() AT TIME ZONE 'Asia/Kolkata')::date)), 'a future raise does not apply today';
  r := public.withdraw_employee_compensation(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000424', (now() AT TIME ZONE 'Asia/Kolkata')::date + 30, NULL);
  ASSERT (r->>'revision')::integer = 2, 'withdrawal is a new revision';
  ASSERT (SELECT string_agg(concat_ws('|', v.effective_from, COALESCE(v.effective_to::text, 'open'), v.monthly_salary), ',' ORDER BY v.effective_from)
    FROM public.v_employee_compensation_effective AS v WHERE v.employee_id = current_setting('rtest.a1')::uuid) = '2020-01-01|2020-02-29|1000.00,2020-03-01|open|2500.25', 'withdrawing the future raise';
  r := public.withdraw_employee_compensation(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000425', '2020-03-01', NULL);
  ASSERT (SELECT string_agg(concat_ws('|', v.effective_from, COALESCE(v.effective_to::text, 'open'), v.monthly_salary), ',' ORDER BY v.effective_from)
    FROM public.v_employee_compensation_effective AS v WHERE v.employee_id = current_setting('rtest.a1')::uuid) = '2020-01-01|open|1000.00', 'withdrawing falls back to the previous salary';
  r := public.set_employee_compensation(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000426', '2020-03-01', 2600, false, NULL);
  ASSERT (r->>'revision')::integer = 4, 'a withdrawn date can be set again';
  r := public.set_employee_compensation(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000427', '2020-01-01', 1100, false, NULL);
  ASSERT (SELECT string_agg(concat_ws('|', v.effective_from, COALESCE(v.effective_to::text, 'open'), v.monthly_salary), ',' ORDER BY v.effective_from)
    FROM public.v_employee_compensation_effective AS v WHERE v.employee_id = current_setting('rtest.a1')::uuid) = '2020-01-01|2020-02-29|1100.00,2020-03-01|open|2600.00', 'the joining-date salary can be corrected';
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $test$
BEGIN
  ASSERT (SELECT string_agg(concat_ws('|', c.idempotency_key::text, c.revision, c.kind, COALESCE(c.monthly_salary::text, 'none'), c.ledger_seq), ',' ORDER BY c.ledger_seq)
    FROM public.employee_compensation AS c WHERE c.employee_id = current_setting('rtest.a1')::uuid) =
    '9a1e5100-0000-4000-8000-000000000401|1|set|1000.00|1,9a1e5100-0000-4000-8000-000000000421|1|set|2000.00|2,9a1e5100-0000-4000-8000-000000000422|2|set|2500.25|3,9a1e5100-0000-4000-8000-000000000423|1|set|3000.00|4,9a1e5100-0000-4000-8000-000000000424|2|withdrawn|none|5,9a1e5100-0000-4000-8000-000000000425|3|withdrawn|none|6,9a1e5100-0000-4000-8000-000000000426|4|set|2600.00|7,9a1e5100-0000-4000-8000-000000000427|2|set|1100.00|8', 'every step is kept, in order';
  ASSERT (SELECT reason = 'Raise' AND attendance_deductions_enabled AND created_by = '9a1e5100-0000-4000-8000-000000000101' FROM public.employee_compensation WHERE idempotency_key = '9a1e5100-0000-4000-8000-000000000421'), 'reason, deductions and author stored';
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
    PERFORM public.set_employee_compensation(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000430', '2019-12-31', 1, false, NULL);
    ASSERT false, 'before the joining date: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'before the joining date: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.set_employee_compensation(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000430', NULL, 1, false, NULL);
    ASSERT false, 'no date: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'no date: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.set_employee_compensation(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000430', '2020-05-01', -1, false, NULL);
    ASSERT false, 'negative salary: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'negative salary: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.set_employee_compensation(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000430', '2020-05-01', 1.005, false, NULL);
    ASSERT false, 'three decimals: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'three decimals: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.set_employee_compensation(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000430', '2020-05-01', 1, false, repeat('x', 301));
    ASSERT false, 'long reason: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'long reason: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.withdraw_employee_compensation(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000430', '2020-01-01', NULL);
    ASSERT false, 'withdrawing the joining-date salary: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'withdrawing the joining-date salary: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.withdraw_employee_compensation(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000430', '2020-06-01', NULL);
    ASSERT false, 'nothing to withdraw: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'nothing to withdraw: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.withdraw_employee_compensation(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000430', (now() AT TIME ZONE 'Asia/Kolkata')::date + 30, NULL);
    ASSERT false, 'already withdrawn: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'already withdrawn: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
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
      )::text), 'refused salary changes must change nothing';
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
    UPDATE public.employee_compensation SET monthly_salary = 1 WHERE idempotency_key = '9a1e5100-0000-4000-8000-000000000401';
    ASSERT false, 'salary history edited as postgres: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'immutable_change',
      'salary history edited as postgres: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    DELETE FROM public.employee_compensation WHERE idempotency_key = '9a1e5100-0000-4000-8000-000000000421';
    ASSERT false, 'salary history deleted as postgres: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'immutable_change',
      'salary history deleted as postgres: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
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
  RAISE NOTICE 'PASS FILE E03_salary_history';
END;
$test$;
