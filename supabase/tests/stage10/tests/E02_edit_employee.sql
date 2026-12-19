-- E02_edit_employee | editing, stale-update rejection and anonymized records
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
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000401', 'Asha Patil', '9876543210', 'Cashier', '2020-01-01', 15000, false);
  PERFORM set_config('rtest.a1', r->>'employee_id', true);
  PERFORM set_config('rtest.ts0', (SELECT e.updated_at::text FROM public.employees AS e WHERE e.id = current_setting('rtest.a1')::uuid), true);
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $test$
BEGIN
  PERFORM set_config('rtest.fixed', (SELECT (to_jsonb(e) - ARRAY['full_name', 'phone', 'designation', 'updated_at'])::text FROM public.employees AS e WHERE e.id = current_setting('rtest.a1')::uuid), true);
  PERFORM set_config('rtest.comp', (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id)::text FROM public.employee_compensation AS c), true);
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
  r := public.update_employee_details(current_setting('rtest.a1')::uuid, ' Asha Shah ', ' ', 'Manager', current_setting('rtest.ts0')::timestamptz);
  ASSERT (r->>'replayed')::boolean IS FALSE AND (r->>'updated_at')::timestamptz > current_setting('rtest.ts0')::timestamptz, 'edit saved with a later timestamp';
  PERFORM set_config('rtest.ts1', r->>'updated_at', true);
  ASSERT (SELECT e.full_name = 'Asha Shah' AND e.phone IS NULL AND e.designation = 'Manager' AND e.updated_at = current_setting('rtest.ts1')::timestamptz FROM public.employees AS e WHERE e.id = current_setting('rtest.a1')::uuid), 'stored edit';
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $test$
BEGIN
  ASSERT current_setting('rtest.fixed') = (SELECT (to_jsonb(e) - ARRAY['full_name', 'phone', 'designation', 'updated_at'])::text FROM public.employees AS e WHERE e.id = current_setting('rtest.a1')::uuid), 'an edit changes nothing else';
  ASSERT current_setting('rtest.comp') = (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id)::text FROM public.employee_compensation AS c), 'an edit never touches salary history';
  ASSERT (SELECT last_ledger_seq = 2 AND last_employee_seq = 1 FROM public.business_staff_counters WHERE business_id = '9a1e5100-0000-4000-8000-000000000201'), 'one ledger step per edit';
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
  r := public.update_employee_details(current_setting('rtest.a1')::uuid, 'Asha Shah', NULL, 'Manager', current_setting('rtest.ts0')::timestamptz);
  ASSERT (r->>'replayed')::boolean IS TRUE AND (r->>'updated_at')::timestamptz = current_setting('rtest.ts1')::timestamptz, 'repeating the same edit is a replay';
  BEGIN
    PERFORM public.update_employee_details(current_setting('rtest.a1')::uuid, 'Someone Else', NULL, 'Manager', current_setting('rtest.ts0')::timestamptz);
    ASSERT false, 'stale edit: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'stale edit: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.update_employee_details(current_setting('rtest.a1')::uuid, 'Someone Else', NULL, 'Manager', current_setting('rtest.ts1')::timestamptz + interval '1 microsecond');
    ASSERT false, 'timestamp off by one microsecond: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'timestamp off by one microsecond: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.update_employee_details(current_setting('rtest.a1')::uuid, 'Someone Else', NULL, 'Manager', NULL);
    ASSERT false, 'no expected timestamp: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'no expected timestamp: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.update_employee_details(current_setting('rtest.a1')::uuid, ' ', NULL, 'Manager', current_setting('rtest.ts1')::timestamptz);
    ASSERT false, 'blank name: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'blank name: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.update_employee_details(current_setting('rtest.a1')::uuid, 'Asha', 'x', 'Manager', current_setting('rtest.ts1')::timestamptz);
    ASSERT false, 'bad phone: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'bad phone: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  BEGIN
    PERFORM public.update_employee_details(current_setting('rtest.a1')::uuid, 'Asha', NULL, repeat('x', 81), current_setting('rtest.ts1')::timestamptz);
    ASSERT false, 'long designation: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = '',
      'long designation: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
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
      )::text), 'a replayed, stale or invalid edit must change nothing';
END;
$test$;
DO $test$
BEGIN
  UPDATE public.employees SET full_name = 'Former employee', phone = NULL, deactivation_reason = NULL,
    is_anonymized = true, anonymized_at = now() WHERE id = current_setting('rtest.a1')::uuid;
  ASSERT FOUND, 'not anonymized';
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
    PERFORM public.update_employee_details(current_setting('rtest.a1')::uuid, 'Asha Shah', NULL, 'Manager', current_setting('rtest.ts1')::timestamptz);
    ASSERT false, 'edit after anonymization: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '22023' AND COALESCE(v_hint, '') = 'state_conflict',
      'edit after anonymization: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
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
  RAISE NOTICE 'PASS FILE E02_edit_employee';
END;
$test$;
