-- G05_isolation_and_privileges | cross-business access, other roles, function privileges and direct writes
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
DO $test$
DECLARE
  fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY['public.compute_payroll_draft(uuid,date)',
      'public.discard_payroll_draft(uuid)',
      'public.finalize_payroll_run(uuid,text)',
      'public.add_payroll_adjustment(uuid,uuid,uuid,numeric,text)'] LOOP
    ASSERT (SELECT p.prosecdef AND p.proowner = 'postgres'::regrole AND p.proconfig @> ARRAY['lock_timeout=5s']
        AND EXISTS (SELECT 1 FROM unnest(p.proconfig) AS s(v) WHERE s.v IN ('search_path=""', 'search_path='))
      FROM pg_proc AS p WHERE p.oid = fn::regprocedure), 'hardening: ' || fn;
    ASSERT (SELECT bool_and(a.grantee IN ('postgres'::regrole, 'authenticated'::regrole) AND NOT (a.grantee = 'authenticated'::regrole AND a.is_grantable)) FROM pg_proc AS p, aclexplode(p.proacl) AS a WHERE p.oid = fn::regprocedure), 'grants: ' || fn;
    ASSERT NOT has_function_privilege('anon', fn, 'EXECUTE') AND NOT has_function_privilege('service_role', fn, 'EXECUTE'), 'effective EXECUTE: ' || fn;
    ASSERT has_function_privilege('authenticated', fn, 'EXECUTE'), 'callable: ' || fn;
  END LOOP;
  FOREACH fn IN ARRAY ARRAY['public._stage10_lock_payroll_run(uuid,uuid)',
      'public._stage10_calculate_payroll(uuid,date)',
      'public._stage10_stored_payroll_lines(uuid)',
      'public._stage10_payroll_result(public.payroll_runs)'] LOOP
    ASSERT (SELECT p.prosecdef AND p.proowner = 'postgres'::regrole AND p.proconfig @> ARRAY['lock_timeout=5s']
        AND EXISTS (SELECT 1 FROM unnest(p.proconfig) AS s(v) WHERE s.v IN ('search_path=""', 'search_path='))
      FROM pg_proc AS p WHERE p.oid = fn::regprocedure), 'hardening: ' || fn;
    ASSERT (SELECT bool_and(a.grantee = 'postgres'::regrole) FROM pg_proc AS p, aclexplode(p.proacl) AS a WHERE p.oid = fn::regprocedure), 'grants: ' || fn;
    ASSERT NOT has_function_privilege('anon', fn, 'EXECUTE') AND NOT has_function_privilege('service_role', fn, 'EXECUTE'), 'effective EXECUTE: ' || fn;
    ASSERT NOT has_function_privilege('authenticated', fn, 'EXECUTE'), 'private: ' || fn;
  END LOOP;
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
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000401', 'Store a1', NULL, 'Cashier', '2020-01-01', 15000, false);
  PERFORM set_config('rtest.a1', r->>'employee_id', true);
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-03-01');
  PERFORM set_config('rtest.run', r->>'run_id', true);
  PERFORM set_config('rtest.fp_run', r->>'fingerprint', true);
  r := public.finalize_payroll_run(current_setting('rtest.run')::uuid, current_setting('rtest.fp_run'));
  ASSERT r->>'status' = 'finalized' AND (r->>'replayed')::boolean IS FALSE, 'finalized';
  r := public.add_payroll_adjustment(current_setting('rtest.run')::uuid, current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000501', 100, 'Festival bonus');
  ASSERT (r->>'replayed')::boolean IS FALSE, 'accepted';
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-04-01');
  PERFORM set_config('rtest.rund', r->>'run_id', true);
  PERFORM set_config('rtest.fp_rund', r->>'fingerprint', true);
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
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000202', '9a1e5100-0000-4000-8000-000000000401', 'Store b1', NULL, 'Cashier', '2020-01-01', 15000, false);
  PERFORM set_config('rtest.b1', r->>'employee_id', true);
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000202', '2020-03-01');
  PERFORM set_config('rtest.brun', r->>'run_id', true);
  PERFORM set_config('rtest.fp_brun', r->>'fingerprint', true);
  r := public.finalize_payroll_run(current_setting('rtest.brun')::uuid, current_setting('rtest.fp_brun'));
  ASSERT r->>'status' = 'finalized' AND (r->>'replayed')::boolean IS FALSE, 'finalized';
  r := public.add_payroll_adjustment(current_setting('rtest.brun')::uuid, current_setting('rtest.b1')::uuid, '9a1e5100-0000-4000-8000-000000000501', 100, 'Festival bonus');
  ASSERT (r->>'replayed')::boolean IS FALSE, 'accepted';
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000202', '2020-04-01');
  PERFORM set_config('rtest.brund', r->>'run_id', true);
  PERFORM set_config('rtest.fp_brund', r->>'fingerprint', true);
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
  INSERT INTO public.payroll_runs (id, business_id, period_month, calculation_version, fingerprint, employee_count, total_base, total_deductions, total_net_payable)
  VALUES ('9a1e5100-0000-4000-8000-000000000502', '9a1e5100-0000-4000-8000-000000000203', '2020-03-01', 1, repeat('a', 64), 0, 0, 0, 0);
  UPDATE public.payroll_runs SET status = 'finalized', finalized_at = now(), finalized_seq = 901 WHERE id = '9a1e5100-0000-4000-8000-000000000502';
  ASSERT FOUND, 'payroll run not finalized';
  PERFORM set_config('rtest.xrun', '9a1e5100-0000-4000-8000-000000000502', true);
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
        'runs', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.payroll_runs AS p),
        'lines', (SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM public.payroll_lines AS l),
        'segments', (SELECT jsonb_agg(to_jsonb(g) ORDER BY g.id) FROM public.payroll_line_segments AS g),
        'adjustments', (SELECT jsonb_agg(to_jsonb(j) ORDER BY j.id) FROM public.payroll_adjustments AS j),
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
    PERFORM public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-05-01');
    ASSERT false, 'other owner, finalized: compute: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'other owner, finalized: compute: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'other owner, finalized: compute: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.discard_payroll_draft(current_setting('rtest.run')::uuid);
    ASSERT false, 'other owner, finalized: discard: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'other owner, finalized: discard: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'other owner, finalized: discard: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.finalize_payroll_run(current_setting('rtest.run')::uuid, repeat('b', 64));
    ASSERT false, 'other owner, finalized: finalize: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'other owner, finalized: finalize: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'other owner, finalized: finalize: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.add_payroll_adjustment(current_setting('rtest.run')::uuid, current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000560', 100, 'Festival bonus');
    ASSERT false, 'other owner, finalized: adjust: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'other owner, finalized: adjust: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'other owner, finalized: adjust: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-05-01');
    ASSERT false, 'other owner, draft: compute: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'other owner, draft: compute: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'other owner, draft: compute: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.discard_payroll_draft(current_setting('rtest.rund')::uuid);
    ASSERT false, 'other owner, draft: discard: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'other owner, draft: discard: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'other owner, draft: discard: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.finalize_payroll_run(current_setting('rtest.rund')::uuid, repeat('b', 64));
    ASSERT false, 'other owner, draft: finalize: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'other owner, draft: finalize: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'other owner, draft: finalize: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.add_payroll_adjustment(current_setting('rtest.rund')::uuid, current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000560', 100, 'Festival bonus');
    ASSERT false, 'other owner, draft: adjust: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'other owner, draft: adjust: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'other owner, draft: adjust: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.finalize_payroll_run(current_setting('rtest.run')::uuid, current_setting('rtest.fp_run'));
    ASSERT false, 'even with the right fingerprint: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'even with the right fingerprint: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'even with the right fingerprint: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000299', '2020-05-01');
    ASSERT false, 'missing records: compute: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'missing records: compute: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'missing records: compute: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.discard_payroll_draft(current_setting('rtest.ghost')::uuid);
    ASSERT false, 'missing records: discard: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'missing records: discard: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'missing records: discard: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.finalize_payroll_run(current_setting('rtest.ghost')::uuid, repeat('b', 64));
    ASSERT false, 'missing records: finalize: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'missing records: finalize: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'missing records: finalize: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.add_payroll_adjustment(current_setting('rtest.ghost')::uuid, current_setting('rtest.ghost')::uuid, '9a1e5100-0000-4000-8000-000000000560', 100, 'Festival bonus');
    ASSERT false, 'missing records: adjust: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'missing records: adjust: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'missing records: adjust: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.add_payroll_adjustment(current_setting('rtest.brun')::uuid, current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000561', 100, 'Festival bonus');
    ASSERT false, 'own run, employee of another business: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'own run, employee of another business: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'own run, employee of another business: wrong message: ' || v_message;
  END;
  ASSERT (SELECT count(*) > 0 AND bool_and(t.business_id = '9a1e5100-0000-4000-8000-000000000202') FROM public.payroll_runs AS t), 'B sees only its own payroll_runs';
  ASSERT (SELECT count(*) > 0 AND bool_and(t.business_id = '9a1e5100-0000-4000-8000-000000000202') FROM public.payroll_lines AS t), 'B sees only its own payroll_lines';
  ASSERT (SELECT count(*) > 0 AND bool_and(t.business_id = '9a1e5100-0000-4000-8000-000000000202') FROM public.payroll_line_segments AS t), 'B sees only its own payroll_line_segments';
  ASSERT (SELECT count(*) > 0 AND bool_and(t.business_id = '9a1e5100-0000-4000-8000-000000000202') FROM public.payroll_adjustments AS t), 'B sees only its own payroll_adjustments';
  ASSERT (SELECT count(*) > 0 AND bool_and(t.business_id = '9a1e5100-0000-4000-8000-000000000202') FROM public.v_payroll_employee_balances AS t), 'B sees only its own v_payroll_employee_balances';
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
    PERFORM public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000202', '2020-05-01');
    ASSERT false, 'owner of A on B: compute: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'owner of A on B: compute: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'owner of A on B: compute: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.discard_payroll_draft(current_setting('rtest.brun')::uuid);
    ASSERT false, 'owner of A on B: discard: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'owner of A on B: discard: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'owner of A on B: discard: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.finalize_payroll_run(current_setting('rtest.brun')::uuid, repeat('b', 64));
    ASSERT false, 'owner of A on B: finalize: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'owner of A on B: finalize: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'owner of A on B: finalize: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.add_payroll_adjustment(current_setting('rtest.brun')::uuid, current_setting('rtest.b1')::uuid, '9a1e5100-0000-4000-8000-000000000560', 100, 'Festival bonus');
    ASSERT false, 'owner of A on B: adjust: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'owner of A on B: adjust: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'owner of A on B: adjust: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000203', '2020-05-01');
    ASSERT false, 'own archived business: compute: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'own archived business: compute: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'own archived business: compute: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.discard_payroll_draft(current_setting('rtest.xrun')::uuid);
    ASSERT false, 'own archived business: discard: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'own archived business: discard: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'own archived business: discard: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.finalize_payroll_run(current_setting('rtest.xrun')::uuid, repeat('b', 64));
    ASSERT false, 'own archived business: finalize: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'own archived business: finalize: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'own archived business: finalize: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.add_payroll_adjustment(current_setting('rtest.xrun')::uuid, current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000560', 100, 'Festival bonus');
    ASSERT false, 'own archived business: adjust: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'own archived business: adjust: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'own archived business: adjust: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.add_payroll_adjustment(current_setting('rtest.run')::uuid, current_setting('rtest.b1')::uuid, '9a1e5100-0000-4000-8000-000000000561', 100, 'Festival bonus');
    ASSERT false, 'own run, employee of B: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'own run, employee of B: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'own run, employee of B: wrong message: ' || v_message;
  END;
  ASSERT (SELECT count(*) > 0 AND bool_and(t.business_id = '9a1e5100-0000-4000-8000-000000000201') FROM public.payroll_runs AS t), 'A sees only its own payroll_runs';
  ASSERT (SELECT count(*) > 0 AND bool_and(t.business_id = '9a1e5100-0000-4000-8000-000000000201') FROM public.payroll_lines AS t), 'A sees only its own payroll_lines';
  ASSERT (SELECT count(*) > 0 AND bool_and(t.business_id = '9a1e5100-0000-4000-8000-000000000201') FROM public.payroll_line_segments AS t), 'A sees only its own payroll_line_segments';
  ASSERT (SELECT count(*) > 0 AND bool_and(t.business_id = '9a1e5100-0000-4000-8000-000000000201') FROM public.payroll_adjustments AS t), 'A sees only its own payroll_adjustments';
  ASSERT (SELECT count(*) > 0 AND bool_and(t.business_id = '9a1e5100-0000-4000-8000-000000000201') FROM public.v_payroll_employee_balances AS t), 'A sees only its own v_payroll_employee_balances';
  BEGIN
    INSERT INTO public.payroll_runs DEFAULT VALUES;
    ASSERT false, 'INSERT INTO payroll_runs DEFAULT VALUES: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'INSERT INTO payroll_runs DEFAULT VALUES: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'INSERT INTO payroll_runs DEFAULT VALUES: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.payroll_runs SET total_base = 0;
    ASSERT false, 'UPDATE payroll_runs SET total_base = 0: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'UPDATE payroll_runs SET total_base = 0: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'UPDATE payroll_runs SET total_base = 0: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.payroll_runs;
    ASSERT false, 'DELETE FROM payroll_runs: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'DELETE FROM payroll_runs: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'DELETE FROM payroll_runs: wrong message: ' || v_message;
  END;
  BEGIN
    INSERT INTO public.payroll_lines DEFAULT VALUES;
    ASSERT false, 'INSERT INTO payroll_lines DEFAULT VALUES: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'INSERT INTO payroll_lines DEFAULT VALUES: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'INSERT INTO payroll_lines DEFAULT VALUES: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.payroll_lines SET net_payable = 0;
    ASSERT false, 'UPDATE payroll_lines SET net_payable = 0: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'UPDATE payroll_lines SET net_payable = 0: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'UPDATE payroll_lines SET net_payable = 0: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.payroll_lines;
    ASSERT false, 'DELETE FROM payroll_lines: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'DELETE FROM payroll_lines: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'DELETE FROM payroll_lines: wrong message: ' || v_message;
  END;
  BEGIN
    INSERT INTO public.payroll_line_segments DEFAULT VALUES;
    ASSERT false, 'INSERT INTO payroll_line_segments DEFAULT VALUES: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'INSERT INTO payroll_line_segments DEFAULT VALUES: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'INSERT INTO payroll_line_segments DEFAULT VALUES: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.payroll_line_segments SET days = 1;
    ASSERT false, 'UPDATE payroll_line_segments SET days = 1: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'UPDATE payroll_line_segments SET days = 1: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'UPDATE payroll_line_segments SET days = 1: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.payroll_line_segments;
    ASSERT false, 'DELETE FROM payroll_line_segments: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'DELETE FROM payroll_line_segments: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'DELETE FROM payroll_line_segments: wrong message: ' || v_message;
  END;
  BEGIN
    INSERT INTO public.payroll_adjustments DEFAULT VALUES;
    ASSERT false, 'INSERT INTO payroll_adjustments DEFAULT VALUES: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'INSERT INTO payroll_adjustments DEFAULT VALUES: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'INSERT INTO payroll_adjustments DEFAULT VALUES: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.payroll_adjustments SET amount = 1;
    ASSERT false, 'UPDATE payroll_adjustments SET amount = 1: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'UPDATE payroll_adjustments SET amount = 1: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'UPDATE payroll_adjustments SET amount = 1: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.payroll_adjustments;
    ASSERT false, 'DELETE FROM payroll_adjustments: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'DELETE FROM payroll_adjustments: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'DELETE FROM payroll_adjustments: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public._stage10_calculate_payroll('9a1e5100-0000-4000-8000-000000000201', '2020-03-01');
    ASSERT false, 'internal function 0: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'internal function 0: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'internal function 0: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public._stage10_stored_payroll_lines(current_setting('rtest.run')::uuid);
    ASSERT false, 'internal function 1: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'internal function 1: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'internal function 1: wrong message: ' || v_message;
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
    PERFORM public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-05-01');
    ASSERT false, 'investor: compute: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'investor: compute: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'investor: compute: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.discard_payroll_draft(current_setting('rtest.run')::uuid);
    ASSERT false, 'investor: discard: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'investor: discard: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'investor: discard: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.finalize_payroll_run(current_setting('rtest.run')::uuid, repeat('b', 64));
    ASSERT false, 'investor: finalize: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'investor: finalize: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'investor: finalize: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.add_payroll_adjustment(current_setting('rtest.run')::uuid, current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000560', 100, 'Festival bonus');
    ASSERT false, 'investor: adjust: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'investor: adjust: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'investor: adjust: wrong message: ' || v_message;
  END;
  ASSERT NOT EXISTS (SELECT 1 FROM public.payroll_runs), 'sees no payroll_runs';
  ASSERT NOT EXISTS (SELECT 1 FROM public.payroll_lines), 'sees no payroll_lines';
  ASSERT NOT EXISTS (SELECT 1 FROM public.payroll_line_segments), 'sees no payroll_line_segments';
  ASSERT NOT EXISTS (SELECT 1 FROM public.payroll_adjustments), 'sees no payroll_adjustments';
  ASSERT NOT EXISTS (SELECT 1 FROM public.v_payroll_employee_balances), 'sees no v_payroll_employee_balances';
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
    PERFORM public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-05-01');
    ASSERT false, 'retailer without a business: compute: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'retailer without a business: compute: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'retailer without a business: compute: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.discard_payroll_draft(current_setting('rtest.run')::uuid);
    ASSERT false, 'retailer without a business: discard: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'retailer without a business: discard: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'retailer without a business: discard: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.finalize_payroll_run(current_setting('rtest.run')::uuid, repeat('b', 64));
    ASSERT false, 'retailer without a business: finalize: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'retailer without a business: finalize: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'retailer without a business: finalize: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.add_payroll_adjustment(current_setting('rtest.run')::uuid, current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000560', 100, 'Festival bonus');
    ASSERT false, 'retailer without a business: adjust: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'retailer without a business: adjust: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'retailer without a business: adjust: wrong message: ' || v_message;
  END;
  ASSERT NOT EXISTS (SELECT 1 FROM public.payroll_runs), 'sees no payroll_runs';
  ASSERT NOT EXISTS (SELECT 1 FROM public.payroll_lines), 'sees no payroll_lines';
  ASSERT NOT EXISTS (SELECT 1 FROM public.payroll_line_segments), 'sees no payroll_line_segments';
  ASSERT NOT EXISTS (SELECT 1 FROM public.payroll_adjustments), 'sees no payroll_adjustments';
  ASSERT NOT EXISTS (SELECT 1 FROM public.v_payroll_employee_balances), 'sees no v_payroll_employee_balances';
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
    PERFORM public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-05-01');
    ASSERT false, 'user without a profile: compute: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'user without a profile: compute: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'user without a profile: compute: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.discard_payroll_draft(current_setting('rtest.run')::uuid);
    ASSERT false, 'user without a profile: discard: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'user without a profile: discard: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'user without a profile: discard: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.finalize_payroll_run(current_setting('rtest.run')::uuid, repeat('b', 64));
    ASSERT false, 'user without a profile: finalize: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'user without a profile: finalize: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'user without a profile: finalize: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.add_payroll_adjustment(current_setting('rtest.run')::uuid, current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000560', 100, 'Festival bonus');
    ASSERT false, 'user without a profile: adjust: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'user without a profile: adjust: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'user without a profile: adjust: wrong message: ' || v_message;
  END;
  ASSERT NOT EXISTS (SELECT 1 FROM public.payroll_runs), 'sees no payroll_runs';
  ASSERT NOT EXISTS (SELECT 1 FROM public.payroll_lines), 'sees no payroll_lines';
  ASSERT NOT EXISTS (SELECT 1 FROM public.payroll_line_segments), 'sees no payroll_line_segments';
  ASSERT NOT EXISTS (SELECT 1 FROM public.payroll_adjustments), 'sees no payroll_adjustments';
  ASSERT NOT EXISTS (SELECT 1 FROM public.v_payroll_employee_balances), 'sees no v_payroll_employee_balances';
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
    PERFORM public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-05-01');
    ASSERT false, 'no user id: compute: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'no user id: compute: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'no user id: compute: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.discard_payroll_draft(current_setting('rtest.run')::uuid);
    ASSERT false, 'no user id: discard: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'no user id: discard: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'no user id: discard: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.finalize_payroll_run(current_setting('rtest.run')::uuid, repeat('b', 64));
    ASSERT false, 'no user id: finalize: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'no user id: finalize: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'no user id: finalize: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.add_payroll_adjustment(current_setting('rtest.run')::uuid, current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000560', 100, 'Festival bonus');
    ASSERT false, 'no user id: adjust: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND COALESCE(v_hint, '') = 'access_denied',
      'no user id: adjust: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'Business not found or access denied.', 'no user id: adjust: wrong message: ' || v_message;
  END;
  ASSERT NOT EXISTS (SELECT 1 FROM public.payroll_runs), 'sees no payroll_runs';
  ASSERT NOT EXISTS (SELECT 1 FROM public.payroll_lines), 'sees no payroll_lines';
  ASSERT NOT EXISTS (SELECT 1 FROM public.payroll_line_segments), 'sees no payroll_line_segments';
  ASSERT NOT EXISTS (SELECT 1 FROM public.payroll_adjustments), 'sees no payroll_adjustments';
  ASSERT NOT EXISTS (SELECT 1 FROM public.v_payroll_employee_balances), 'sees no v_payroll_employee_balances';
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
    PERFORM public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-05-01');
    ASSERT false, 'anon: compute: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'anon: compute: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'anon: compute: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.discard_payroll_draft(current_setting('rtest.run')::uuid);
    ASSERT false, 'anon: discard: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'anon: discard: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'anon: discard: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.finalize_payroll_run(current_setting('rtest.run')::uuid, repeat('b', 64));
    ASSERT false, 'anon: finalize: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'anon: finalize: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'anon: finalize: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.add_payroll_adjustment(current_setting('rtest.run')::uuid, current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000560', 100, 'Festival bonus');
    ASSERT false, 'anon: adjust: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'anon: adjust: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'anon: adjust: wrong message: ' || v_message;
  END;
  BEGIN
    INSERT INTO public.payroll_runs DEFAULT VALUES;
    ASSERT false, 'INSERT INTO payroll_runs DEFAULT VALUES: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'INSERT INTO payroll_runs DEFAULT VALUES: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'INSERT INTO payroll_runs DEFAULT VALUES: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.payroll_runs SET total_base = 0;
    ASSERT false, 'UPDATE payroll_runs SET total_base = 0: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'UPDATE payroll_runs SET total_base = 0: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'UPDATE payroll_runs SET total_base = 0: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.payroll_runs;
    ASSERT false, 'DELETE FROM payroll_runs: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'DELETE FROM payroll_runs: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'DELETE FROM payroll_runs: wrong message: ' || v_message;
  END;
  BEGIN
    INSERT INTO public.payroll_lines DEFAULT VALUES;
    ASSERT false, 'INSERT INTO payroll_lines DEFAULT VALUES: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'INSERT INTO payroll_lines DEFAULT VALUES: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'INSERT INTO payroll_lines DEFAULT VALUES: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.payroll_lines SET net_payable = 0;
    ASSERT false, 'UPDATE payroll_lines SET net_payable = 0: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'UPDATE payroll_lines SET net_payable = 0: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'UPDATE payroll_lines SET net_payable = 0: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.payroll_lines;
    ASSERT false, 'DELETE FROM payroll_lines: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'DELETE FROM payroll_lines: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'DELETE FROM payroll_lines: wrong message: ' || v_message;
  END;
  BEGIN
    INSERT INTO public.payroll_line_segments DEFAULT VALUES;
    ASSERT false, 'INSERT INTO payroll_line_segments DEFAULT VALUES: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'INSERT INTO payroll_line_segments DEFAULT VALUES: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'INSERT INTO payroll_line_segments DEFAULT VALUES: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.payroll_line_segments SET days = 1;
    ASSERT false, 'UPDATE payroll_line_segments SET days = 1: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'UPDATE payroll_line_segments SET days = 1: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'UPDATE payroll_line_segments SET days = 1: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.payroll_line_segments;
    ASSERT false, 'DELETE FROM payroll_line_segments: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'DELETE FROM payroll_line_segments: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'DELETE FROM payroll_line_segments: wrong message: ' || v_message;
  END;
  BEGIN
    INSERT INTO public.payroll_adjustments DEFAULT VALUES;
    ASSERT false, 'INSERT INTO payroll_adjustments DEFAULT VALUES: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'INSERT INTO payroll_adjustments DEFAULT VALUES: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'INSERT INTO payroll_adjustments DEFAULT VALUES: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.payroll_adjustments SET amount = 1;
    ASSERT false, 'UPDATE payroll_adjustments SET amount = 1: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'UPDATE payroll_adjustments SET amount = 1: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'UPDATE payroll_adjustments SET amount = 1: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.payroll_adjustments;
    ASSERT false, 'DELETE FROM payroll_adjustments: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'DELETE FROM payroll_adjustments: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'DELETE FROM payroll_adjustments: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public._stage10_calculate_payroll('9a1e5100-0000-4000-8000-000000000201', '2020-03-01');
    ASSERT false, 'internal function 0: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'internal function 0: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'internal function 0: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public._stage10_stored_payroll_lines(current_setting('rtest.run')::uuid);
    ASSERT false, 'internal function 1: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'internal function 1: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'internal function 1: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM 1 FROM public.payroll_runs;
    ASSERT false, 'anon read payroll_runs: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'anon read payroll_runs: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for %', 'anon read payroll_runs: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM 1 FROM public.payroll_lines;
    ASSERT false, 'anon read payroll_lines: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'anon read payroll_lines: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for %', 'anon read payroll_lines: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM 1 FROM public.payroll_line_segments;
    ASSERT false, 'anon read payroll_line_segments: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'anon read payroll_line_segments: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for %', 'anon read payroll_line_segments: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM 1 FROM public.payroll_adjustments;
    ASSERT false, 'anon read payroll_adjustments: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'anon read payroll_adjustments: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for %', 'anon read payroll_adjustments: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM 1 FROM public.v_payroll_employee_balances;
    ASSERT false, 'anon read v_payroll_employee_balances: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'anon read v_payroll_employee_balances: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for %', 'anon read v_payroll_employee_balances: wrong message: ' || v_message;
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
    PERFORM public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-05-01');
    ASSERT false, 'service_role: compute: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'service_role: compute: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'service_role: compute: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.discard_payroll_draft(current_setting('rtest.run')::uuid);
    ASSERT false, 'service_role: discard: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'service_role: discard: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'service_role: discard: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.finalize_payroll_run(current_setting('rtest.run')::uuid, repeat('b', 64));
    ASSERT false, 'service_role: finalize: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'service_role: finalize: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'service_role: finalize: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public.add_payroll_adjustment(current_setting('rtest.run')::uuid, current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000560', 100, 'Festival bonus');
    ASSERT false, 'service_role: adjust: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'service_role: adjust: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'service_role: adjust: wrong message: ' || v_message;
  END;
  BEGIN
    INSERT INTO public.payroll_runs DEFAULT VALUES;
    ASSERT false, 'INSERT INTO payroll_runs DEFAULT VALUES: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'INSERT INTO payroll_runs DEFAULT VALUES: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'INSERT INTO payroll_runs DEFAULT VALUES: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.payroll_runs SET total_base = 0;
    ASSERT false, 'UPDATE payroll_runs SET total_base = 0: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'UPDATE payroll_runs SET total_base = 0: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'UPDATE payroll_runs SET total_base = 0: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.payroll_runs;
    ASSERT false, 'DELETE FROM payroll_runs: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'DELETE FROM payroll_runs: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'DELETE FROM payroll_runs: wrong message: ' || v_message;
  END;
  BEGIN
    INSERT INTO public.payroll_lines DEFAULT VALUES;
    ASSERT false, 'INSERT INTO payroll_lines DEFAULT VALUES: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'INSERT INTO payroll_lines DEFAULT VALUES: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'INSERT INTO payroll_lines DEFAULT VALUES: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.payroll_lines SET net_payable = 0;
    ASSERT false, 'UPDATE payroll_lines SET net_payable = 0: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'UPDATE payroll_lines SET net_payable = 0: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'UPDATE payroll_lines SET net_payable = 0: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.payroll_lines;
    ASSERT false, 'DELETE FROM payroll_lines: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'DELETE FROM payroll_lines: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'DELETE FROM payroll_lines: wrong message: ' || v_message;
  END;
  BEGIN
    INSERT INTO public.payroll_line_segments DEFAULT VALUES;
    ASSERT false, 'INSERT INTO payroll_line_segments DEFAULT VALUES: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'INSERT INTO payroll_line_segments DEFAULT VALUES: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'INSERT INTO payroll_line_segments DEFAULT VALUES: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.payroll_line_segments SET days = 1;
    ASSERT false, 'UPDATE payroll_line_segments SET days = 1: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'UPDATE payroll_line_segments SET days = 1: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'UPDATE payroll_line_segments SET days = 1: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.payroll_line_segments;
    ASSERT false, 'DELETE FROM payroll_line_segments: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'DELETE FROM payroll_line_segments: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'DELETE FROM payroll_line_segments: wrong message: ' || v_message;
  END;
  BEGIN
    INSERT INTO public.payroll_adjustments DEFAULT VALUES;
    ASSERT false, 'INSERT INTO payroll_adjustments DEFAULT VALUES: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'INSERT INTO payroll_adjustments DEFAULT VALUES: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'INSERT INTO payroll_adjustments DEFAULT VALUES: wrong message: ' || v_message;
  END;
  BEGIN
    UPDATE public.payroll_adjustments SET amount = 1;
    ASSERT false, 'UPDATE payroll_adjustments SET amount = 1: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'UPDATE payroll_adjustments SET amount = 1: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'UPDATE payroll_adjustments SET amount = 1: wrong message: ' || v_message;
  END;
  BEGIN
    DELETE FROM public.payroll_adjustments;
    ASSERT false, 'DELETE FROM payroll_adjustments: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'DELETE FROM payroll_adjustments: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for table %', 'DELETE FROM payroll_adjustments: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public._stage10_calculate_payroll('9a1e5100-0000-4000-8000-000000000201', '2020-03-01');
    ASSERT false, 'internal function 0: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'internal function 0: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'internal function 0: wrong message: ' || v_message;
  END;
  BEGIN
    PERFORM public._stage10_stored_payroll_lines(current_setting('rtest.run')::uuid);
    ASSERT false, 'internal function 1: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501',
      'internal function 1: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
    ASSERT v_message LIKE 'permission denied for function %', 'internal function 1: wrong message: ' || v_message;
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
        'runs', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.payroll_runs AS p),
        'lines', (SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM public.payroll_lines AS l),
        'segments', (SELECT jsonb_agg(to_jsonb(g) ORDER BY g.id) FROM public.payroll_line_segments AS g),
        'adjustments', (SELECT jsonb_agg(to_jsonb(j) ORDER BY j.id) FROM public.payroll_adjustments AS j),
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
  RAISE NOTICE 'PASS FILE G05_isolation_and_privileges';
END;
$test$;
