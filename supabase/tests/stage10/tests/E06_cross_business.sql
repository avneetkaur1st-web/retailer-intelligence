-- E06_cross_business | one business can never read or change another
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
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000401', 'Asha Patil', NULL, 'Cashier', '2020-01-01', 15000, false);
  PERFORM set_config('rtest.a1', r->>'employee_id', true);
  r := public.set_employee_compensation(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000421', '2020-02-01', 2000, false, NULL);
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
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $test$
BEGIN
  INSERT INTO public.employees (id, business_id, employee_seq, employee_code, full_name, designation, joined_on, ledger_seq, idempotency_key, request_fingerprint)
  VALUES ('9a1e5100-0000-4000-8000-000000000399', '9a1e5100-0000-4000-8000-000000000203', 1, 'EMP-000001', 'Archived Staff', 'Clerk', '2020-01-01', 1, '9a1e5100-0000-4000-8000-000000000499', repeat('a', 64));
  PERFORM set_config('rtest.x1', '9a1e5100-0000-4000-8000-000000000399', true);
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
    PERFORM public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000460', 'Asha Patil', NULL, 'Cashier', '2020-01-01', 15000, false);
    ASSERT false, 'other owner: create: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'other owner: create: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'other owner: create: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.update_employee_details(current_setting('rtest.a1')::uuid, 'Hacked', NULL, 'Hacked', now());
    ASSERT false, 'other owner: edit: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'other owner: edit: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'other owner: edit: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.deactivate_employee(current_setting('rtest.a1')::uuid, '2020-06-30', NULL);
    ASSERT false, 'other owner: deactivate: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'other owner: deactivate: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'other owner: deactivate: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.set_employee_compensation(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000461', '2020-03-01', 1, false, NULL);
    ASSERT false, 'other owner: set salary: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'other owner: set salary: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'other owner: set salary: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.withdraw_employee_compensation(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000462', '2020-02-01', NULL);
    ASSERT false, 'other owner: withdraw salary: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'other owner: withdraw salary: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'other owner: withdraw salary: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.create_employee('9a1e5100-0000-4000-8000-000000000299', '9a1e5100-0000-4000-8000-000000000460', 'Asha Patil', NULL, 'Cashier', '2020-01-01', 15000, false);
    ASSERT false, 'missing record: create: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'missing record: create: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'missing record: create: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.update_employee_details(current_setting('rtest.ghost')::uuid, 'Hacked', NULL, 'Hacked', now());
    ASSERT false, 'missing record: edit: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'missing record: edit: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'missing record: edit: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.deactivate_employee(current_setting('rtest.ghost')::uuid, '2020-06-30', NULL);
    ASSERT false, 'missing record: deactivate: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'missing record: deactivate: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'missing record: deactivate: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.set_employee_compensation(current_setting('rtest.ghost')::uuid, '9a1e5100-0000-4000-8000-000000000461', '2020-03-01', 1, false, NULL);
    ASSERT false, 'missing record: set salary: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'missing record: set salary: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'missing record: set salary: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.withdraw_employee_compensation(current_setting('rtest.ghost')::uuid, '9a1e5100-0000-4000-8000-000000000462', '2020-02-01', NULL);
    ASSERT false, 'missing record: withdraw salary: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'missing record: withdraw salary: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'missing record: withdraw salary: wrong message: ' || v_message;
  END;
  ASSERT (SELECT count(*) = 1 AND bool_and(t.business_id = '9a1e5100-0000-4000-8000-000000000202') FROM public.employees AS t), 'B sees only its own employees';
  ASSERT (SELECT count(*) = 1 AND bool_and(t.business_id = '9a1e5100-0000-4000-8000-000000000202') FROM public.employee_compensation AS t), 'B sees only its own employee_compensation';
  ASSERT (SELECT count(*) = 1 AND bool_and(t.business_id = '9a1e5100-0000-4000-8000-000000000202') FROM public.v_employee_compensation_effective AS t), 'B sees only its own v_employee_compensation_effective';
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
    PERFORM public.create_employee('9a1e5100-0000-4000-8000-000000000202', '9a1e5100-0000-4000-8000-000000000460', 'Asha Patil', NULL, 'Cashier', '2020-01-01', 15000, false);
    ASSERT false, 'owner of A on B: create: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'owner of A on B: create: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'owner of A on B: create: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.update_employee_details(current_setting('rtest.b1')::uuid, 'Hacked', NULL, 'Hacked', now());
    ASSERT false, 'owner of A on B: edit: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'owner of A on B: edit: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'owner of A on B: edit: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.deactivate_employee(current_setting('rtest.b1')::uuid, '2020-06-30', NULL);
    ASSERT false, 'owner of A on B: deactivate: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'owner of A on B: deactivate: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'owner of A on B: deactivate: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.set_employee_compensation(current_setting('rtest.b1')::uuid, '9a1e5100-0000-4000-8000-000000000461', '2020-03-01', 1, false, NULL);
    ASSERT false, 'owner of A on B: set salary: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'owner of A on B: set salary: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'owner of A on B: set salary: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.withdraw_employee_compensation(current_setting('rtest.b1')::uuid, '9a1e5100-0000-4000-8000-000000000462', '2020-02-01', NULL);
    ASSERT false, 'owner of A on B: withdraw salary: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'owner of A on B: withdraw salary: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'owner of A on B: withdraw salary: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.create_employee('9a1e5100-0000-4000-8000-000000000203', '9a1e5100-0000-4000-8000-000000000460', 'Asha Patil', NULL, 'Cashier', '2020-01-01', 15000, false);
    ASSERT false, 'own archived business: create: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'own archived business: create: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'own archived business: create: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.update_employee_details(current_setting('rtest.x1')::uuid, 'Hacked', NULL, 'Hacked', now());
    ASSERT false, 'own archived business: edit: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'own archived business: edit: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'own archived business: edit: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.deactivate_employee(current_setting('rtest.x1')::uuid, '2020-06-30', NULL);
    ASSERT false, 'own archived business: deactivate: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'own archived business: deactivate: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'own archived business: deactivate: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.set_employee_compensation(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000461', '2020-03-01', 1, false, NULL);
    ASSERT false, 'own archived business: set salary: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'own archived business: set salary: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'own archived business: set salary: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.withdraw_employee_compensation(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000462', '2020-02-01', NULL);
    ASSERT false, 'own archived business: withdraw salary: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'own archived business: withdraw salary: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'own archived business: withdraw salary: wrong message: ' || v_message;
  END;
  ASSERT (SELECT count(*) = 1 AND bool_and(e.business_id = '9a1e5100-0000-4000-8000-000000000201') FROM public.employees AS e), 'A sees only its own active business';
  ASSERT (SELECT count(*) = 2 AND bool_and(c.business_id = '9a1e5100-0000-4000-8000-000000000201') FROM public.employee_compensation AS c), 'A sees only its own salaries';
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
      )::text), 'refused cross-business calls must change nothing';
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
  RAISE NOTICE 'PASS FILE E06_cross_business';
END;
$test$;
