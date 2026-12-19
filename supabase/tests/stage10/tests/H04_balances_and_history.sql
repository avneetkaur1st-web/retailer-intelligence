-- H04_balances_and_history | payments, reversals and adjustments together, invalid balances and locked history
-- Stage 10 draft only (migrations 005 to 009). The runner supplies fixtures and rolls back.
DO $test$
BEGIN
  IF current_setting('plpgsql.check_asserts') IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'plpgsql.check_asserts is off, so ASSERT would check nothing' USING ERRCODE = 'P0004';
  END IF;
  ASSERT current_setting('rtest.stage10_mode', true) = 'draft'
    AND current_setting('rtest.harness_txid', true) = txid_current()::text
    AND now() < statement_timestamp()
    AND current_user = 'postgres', 'requires the draft harness transaction';
  ASSERT to_regprocedure('public.reverse_salary_payment(uuid,uuid,numeric,text,timestamptz)') IS NOT NULL,
    'migration 009 is not loaded in this transaction';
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
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000401', 'Staff a1', NULL, 'Cashier', '2020-01-01', 10000, false);
  PERFORM set_config('rtest.a1', r->>'employee_id', true);
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000402', 'Staff a2', NULL, 'Cashier', '2020-01-01', 10000, false);
  PERFORM set_config('rtest.a2', r->>'employee_id', true);
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000403', 'Staff a3', NULL, 'Cashier', '2020-01-01', 0, false);
  PERFORM set_config('rtest.a3', r->>'employee_id', true);
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-03-01');
  PERFORM set_config('rtest.run', r->>'run_id', true);
  PERFORM set_config('rtest.fp_run', r->>'fingerprint', true);
  r := public.finalize_payroll_run(current_setting('rtest.run')::uuid, current_setting('rtest.fp_run'));
  ASSERT r->>'status' = 'finalized' AND (r->>'replayed')::boolean IS FALSE, 'finalized';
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
  PERFORM set_config('rtest.frozen', (SELECT jsonb_build_object(
        'runs', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.payroll_runs AS p),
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
  r := public.add_payroll_adjustment(current_setting('rtest.run')::uuid, current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000501', 500, 'Festival bonus');
  BEGIN
    PERFORM public.record_salary_payment(current_setting('rtest.run')::uuid, current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000510', 10500.01, '2020-03-31 18:00+05:30', 'cash');
    ASSERT false, 'more than salary and bonus: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'exceeds_outstanding',
      'more than salary and bonus: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  r := public.record_salary_payment(current_setting('rtest.run')::uuid, current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000510', 10500, '2020-03-31 18:00+05:30', 'cash');
  PERFORM set_config('rtest.p1', r->>'payment_id', true);
  ASSERT (SELECT concat_ws('|', b.net_payable, b.adjustments_total, b.entitlement, b.paid_total, b.reversed_total, b.net_paid, b.outstanding, b.payment_status) FROM public.v_payroll_employee_balances AS b WHERE b.employee_id = current_setting('rtest.a1')::uuid AND b.payroll_run_id = current_setting('rtest.run')::uuid) = '10000.00|500.00|10500.00|10500.00|0|10500.00|0.00|paid', 'salary and bonus paid';
  BEGIN
    PERFORM public.add_payroll_adjustment(current_setting('rtest.run')::uuid, current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000502', -500, 'Festival bonus');
    ASSERT false, 'reducing a paid salary: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'exceeds_outstanding',
      'reducing a paid salary: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  r := public.reverse_salary_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000520', 500, 'Sent twice');
  ASSERT (SELECT concat_ws('|', b.net_payable, b.adjustments_total, b.entitlement, b.paid_total, b.reversed_total, b.net_paid, b.outstanding, b.payment_status) FROM public.v_payroll_employee_balances AS b WHERE b.employee_id = current_setting('rtest.a1')::uuid AND b.payroll_run_id = current_setting('rtest.run')::uuid) = '10000.00|500.00|10500.00|10500.00|500.00|10000.00|500.00|partially_paid', 'what was reversed is owed';
  r := public.add_payroll_adjustment(current_setting('rtest.run')::uuid, current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000502', -500, 'Festival bonus');
  ASSERT (SELECT concat_ws('|', b.net_payable, b.adjustments_total, b.entitlement, b.paid_total, b.reversed_total, b.net_paid, b.outstanding, b.payment_status) FROM public.v_payroll_employee_balances AS b WHERE b.employee_id = current_setting('rtest.a1')::uuid AND b.payroll_run_id = current_setting('rtest.run')::uuid) = '10000.00|0.00|10000.00|10500.00|500.00|10000.00|0.00|paid', 'reversal first, then the bonus can be taken back';
  BEGIN
    PERFORM public.record_salary_payment(current_setting('rtest.run')::uuid, current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000511', 500, '2020-03-31 18:00+05:30', 'cash');
    ASSERT false, 'paying the cancelled bonus: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'exceeds_outstanding',
      'paying the cancelled bonus: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  r := public.add_payroll_adjustment(current_setting('rtest.run')::uuid, current_setting('rtest.a3')::uuid, '9a1e5100-0000-4000-8000-000000000503', 250, 'Festival bonus');
  r := public.record_salary_payment(current_setting('rtest.run')::uuid, current_setting('rtest.a3')::uuid, '9a1e5100-0000-4000-8000-000000000512', 250, '2020-03-31 18:00+05:30', 'cash');
  ASSERT r->>'payment_status' = 'paid', 'only a bonus, no salary';
  r := public.record_salary_payment(current_setting('rtest.run')::uuid, current_setting('rtest.a2')::uuid, '9a1e5100-0000-4000-8000-000000000513', 3000, '2020-03-31 18:00+05:30', 'cash');
  PERFORM set_config('rtest.p2', r->>'payment_id', true);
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
  INSERT INTO public.salary_payments (id, business_id, payment_seq, payment_number, payroll_run_id, employee_id, amount, paid_at, method, ledger_seq, idempotency_key, request_fingerprint)
  VALUES ('9a1e5100-0000-4000-8000-000000000690', '9a1e5100-0000-4000-8000-000000000201', 90, 'PAY-000090', current_setting('rtest.run')::uuid, current_setting('rtest.a2')::uuid, 8000, '2020-03-31 18:00+05:30', 'cash', 990, '9a1e5100-0000-4000-8000-000000000690', repeat('a', 64));
  PERFORM set_config('rtest.bad', '9a1e5100-0000-4000-8000-000000000690', true);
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
  ASSERT (SELECT concat_ws('|', b.net_payable, b.adjustments_total, b.entitlement, b.paid_total, b.reversed_total, b.net_paid, b.outstanding, b.payment_status) FROM public.v_payroll_employee_balances AS b WHERE b.employee_id = current_setting('rtest.a2')::uuid AND b.payroll_run_id = current_setting('rtest.run')::uuid) = '10000.00|0|10000.00|11000.00|0|11000.00|-1000.00|invalid_balance', 'an overpayment written around the functions is reported';
  BEGIN
    PERFORM public.record_salary_payment(current_setting('rtest.run')::uuid, current_setting('rtest.a2')::uuid, '9a1e5100-0000-4000-8000-000000000514', 0.01, '2020-03-31 18:00+05:30', 'cash');
    ASSERT false, 'paying into an invalid balance: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'paying into an invalid balance: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  r := public.reverse_salary_payment(current_setting('rtest.bad')::uuid, '9a1e5100-0000-4000-8000-000000000521', 1000, 'Sent twice');
  ASSERT (r->>'outstanding')::numeric = 0 AND r->>'payment_status' = 'paid', 'a reversal can repair it';
  ASSERT (SELECT sum(b.paid_total) = (SELECT sum(p.amount) FROM public.salary_payments AS p) AND sum(b.reversed_total) = (SELECT sum(v.amount) FROM public.salary_payment_reversals AS v)
    AND bool_and(b.outstanding = b.entitlement - b.net_paid AND b.net_paid BETWEEN 0 AND b.entitlement) FROM public.v_payroll_employee_balances AS b), 'the view adds up to the records';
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
  ASSERT current_setting('rtest.frozen') = (SELECT jsonb_build_object(
        'runs', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.payroll_runs AS p),
        'lines', (SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM public.payroll_lines AS l),
        'segments', (SELECT jsonb_agg(to_jsonb(g) ORDER BY g.id) FROM public.payroll_line_segments AS g))::text), 'finalized payroll never changes';
  BEGIN
    UPDATE public.salary_payments SET amount = amount + 1;
    ASSERT false, 'as postgres: payment amount: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'immutable_change',
      'as postgres: payment amount: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    UPDATE public.salary_payments SET paid_at = now();
    ASSERT false, 'as postgres: payment date: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'immutable_change',
      'as postgres: payment date: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    UPDATE public.salary_payments SET transaction_ref = 'x';
    ASSERT false, 'as postgres: payment reference: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'immutable_change',
      'as postgres: payment reference: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    DELETE FROM public.salary_payments WHERE id NOT IN (SELECT v.salary_payment_id FROM public.salary_payment_reversals AS v);
    ASSERT false, 'as postgres: payment deleted: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'immutable_change',
      'as postgres: payment deleted: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    UPDATE public.salary_payment_reversals SET amount = amount + 1;
    ASSERT false, 'as postgres: reversal amount: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'immutable_change',
      'as postgres: reversal amount: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    UPDATE public.salary_payment_reversals SET reason = 'x';
    ASSERT false, 'as postgres: reversal reason: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'immutable_change',
      'as postgres: reversal reason: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    DELETE FROM public.salary_payment_reversals;
    ASSERT false, 'as postgres: reversal deleted: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'immutable_change',
      'as postgres: reversal deleted: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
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
  RAISE NOTICE 'PASS FILE H04_balances_and_history';
END;
$test$;
