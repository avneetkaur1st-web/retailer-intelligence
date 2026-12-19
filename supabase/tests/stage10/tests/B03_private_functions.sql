-- B03_private_functions | Stage 10 draft only. Runner supplies fixtures and rolls back.
DO $test$
BEGIN
  IF (current_setting('rtest.stage10_mode',true) = 'draft' AND current_setting('rtest.harness_txid',true)=txid_current()::text AND now() < statement_timestamp() AND current_user='postgres') IS NOT TRUE THEN RAISE EXCEPTION 'Requires draft harness' USING ERRCODE = 'P0004'; END IF;
END;
$test$;

DO $test$
DECLARE
  fn text;
BEGIN
  IF ((SELECT count(*)=15 AND bool_and(relowner='postgres'::regrole) FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='r' AND relname::text=ANY(ARRAY['business_staff_counters','employees','employee_compensation','attendance_entries','attendance_day_marks','payroll_runs','payroll_lines','payroll_line_segments','payroll_adjustments','salary_payments','salary_payment_reversals','staff_expenses','business_expense_refunds','reimbursement_payments','reimbursement_payment_reversals']))) IS NOT TRUE THEN RAISE EXCEPTION 'Stage 10 table ownership' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*) FROM pg_proc WHERE pronamespace='public'::regnamespace AND left(proname,9)='_stage10_')=21) IS NOT TRUE THEN RAISE EXCEPTION 'Unexpected private function count' USING ERRCODE = 'P0004'; END IF;
  FOREACH fn IN ARRAY ARRAY['_stage10_fail','_stage10_begin','_stage10_next_number','_stage10_next_ledger_seq','_stage10_idempotency_check','_stage10_only_refs_cleared','_stage10_guard_business_staff_counters','_stage10_guard_employees','_stage10_guard_employee_compensation','_stage10_guard_attendance_entries','_stage10_guard_attendance_day_marks','_stage10_guard_payroll_runs','_stage10_guard_payroll_lines','_stage10_guard_payroll_line_segments','_stage10_guard_payroll_adjustments','_stage10_guard_salary_payments','_stage10_guard_salary_payment_reversals','_stage10_guard_staff_expenses','_stage10_guard_business_expense_refunds','_stage10_guard_reimbursement_payments','_stage10_guard_reimbursement_payment_reversals'] LOOP
    IF ((SELECT count(*)=1 AND bool_and(
        pg_get_userbyid(p.proowner)='postgres'
        AND 'search_path=""'=ANY(p.proconfig)
        AND CASE WHEN fn=ANY(ARRAY['_stage10_fail','_stage10_begin','_stage10_next_number','_stage10_next_ledger_seq','_stage10_idempotency_check','_stage10_only_refs_cleared'])
            THEN p.prosecdef AND 'lock_timeout=5s'=ANY(p.proconfig)
            ELSE NOT p.prosecdef AND p.prorettype='trigger'::regtype END
        AND NOT has_function_privilege('authenticated',p.oid,'EXECUTE')
        AND NOT has_function_privilege('anon',p.oid,'EXECUTE')
        AND NOT has_function_privilege('service_role',p.oid,'EXECUTE')
        AND NOT EXISTS (SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl WHERE acl.grantee=0 AND acl.privilege_type='EXECUTE')
        AND p.proconfig IS NOT NULL)
      FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname=fn)) IS NOT TRUE THEN RAISE EXCEPTION 'Private function contract' USING ERRCODE = 'P0004'; END IF;
  END LOOP;
  IF ((SELECT count(*)=1 FROM pg_trigger WHERE tgrelid='public.business_staff_counters'::regclass AND tgfoid='public._stage10_guard_business_staff_counters()'::regprocedure AND tgenabled='O' AND tgtype=27)) IS NOT TRUE THEN RAISE EXCEPTION 'Guard business_staff_counters' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 FROM pg_trigger WHERE tgrelid='public.employees'::regclass AND tgfoid='public._stage10_guard_employees()'::regprocedure AND tgenabled='O' AND tgtype=27)) IS NOT TRUE THEN RAISE EXCEPTION 'Guard employees' USING ERRCODE = 'P0004'; END IF;
  -- pg_get_triggerdef resolves OLD and NEW in their trigger context.
  -- Compare the entire WHEN clause, keeping the scope of NOT explicit.
  IF (SELECT count(*) FROM pg_trigger t
      JOIN pg_proc p ON p.oid=t.tgfoid
      WHERE t.tgrelid='public.employees'::regclass
        AND t.tgname='trg_stage10_scrub_employee_snapshots'
        AND t.tgfoid='public._stage10_guard_employees()'::regprocedure
        AND t.tgenabled='O' AND t.tgtype=17 AND NOT t.tgisinternal
        AND t.tgattr::text='' AND t.tgqual IS NOT NULL
        AND NOT p.prosecdef AND p.provolatile='v'
        AND 'search_path=""'=ANY(p.proconfig)
        AND 'row_security=off'=ANY(p.proconfig)
        AND regexp_replace(lower(split_part(split_part(
              pg_get_triggerdef(t.oid,false),' WHEN ',2),' EXECUTE ',1)),
              '[[:space:]]+',' ','g') IN (
          '(((not old.is_anonymized) and new.is_anonymized))',
          '((not old.is_anonymized) and new.is_anonymized)',
          '((not old.is_anonymized and new.is_anonymized))',
          '(not old.is_anonymized and new.is_anonymized)'
        )) <> 1 THEN
    RAISE EXCEPTION 'Invalid employee scrub trigger predicate or execution settings' USING ERRCODE='P0004';
  END IF;
  IF ((SELECT count(*)=1 FROM pg_trigger WHERE tgrelid='public.employee_compensation'::regclass AND tgfoid='public._stage10_guard_employee_compensation()'::regprocedure AND tgenabled='O' AND tgtype=27)) IS NOT TRUE THEN RAISE EXCEPTION 'Guard employee_compensation' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 FROM pg_trigger WHERE tgrelid='public.attendance_entries'::regclass AND tgfoid='public._stage10_guard_attendance_entries()'::regprocedure AND tgenabled='O' AND tgtype=27)) IS NOT TRUE THEN RAISE EXCEPTION 'Guard attendance_entries' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 FROM pg_trigger WHERE tgrelid='public.attendance_day_marks'::regclass AND tgfoid='public._stage10_guard_attendance_day_marks()'::regprocedure AND tgenabled='O' AND tgtype=27)) IS NOT TRUE THEN RAISE EXCEPTION 'Guard attendance_day_marks' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 FROM pg_trigger WHERE tgrelid='public.payroll_runs'::regclass AND tgfoid='public._stage10_guard_payroll_runs()'::regprocedure AND tgenabled='O' AND tgtype=27)) IS NOT TRUE THEN RAISE EXCEPTION 'Guard payroll_runs' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 FROM pg_trigger WHERE tgrelid='public.payroll_lines'::regclass AND tgfoid='public._stage10_guard_payroll_lines()'::regprocedure AND tgenabled='O' AND tgtype=31)) IS NOT TRUE THEN RAISE EXCEPTION 'Guard payroll_lines' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 FROM pg_trigger WHERE tgrelid='public.payroll_line_segments'::regclass AND tgfoid='public._stage10_guard_payroll_line_segments()'::regprocedure AND tgenabled='O' AND tgtype=31)) IS NOT TRUE THEN RAISE EXCEPTION 'Guard payroll_line_segments' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 FROM pg_trigger WHERE tgrelid='public.payroll_adjustments'::regclass AND tgfoid='public._stage10_guard_payroll_adjustments()'::regprocedure AND tgenabled='O' AND tgtype=27)) IS NOT TRUE THEN RAISE EXCEPTION 'Guard payroll_adjustments' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 FROM pg_trigger WHERE tgrelid='public.salary_payments'::regclass AND tgfoid='public._stage10_guard_salary_payments()'::regprocedure AND tgenabled='O' AND tgtype=27)) IS NOT TRUE THEN RAISE EXCEPTION 'Guard salary_payments' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 FROM pg_trigger WHERE tgrelid='public.salary_payment_reversals'::regclass AND tgfoid='public._stage10_guard_salary_payment_reversals()'::regprocedure AND tgenabled='O' AND tgtype=27)) IS NOT TRUE THEN RAISE EXCEPTION 'Guard salary_payment_reversals' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 FROM pg_trigger WHERE tgrelid='public.staff_expenses'::regclass AND tgfoid='public._stage10_guard_staff_expenses()'::regprocedure AND tgenabled='O' AND tgtype=27)) IS NOT TRUE THEN RAISE EXCEPTION 'Guard staff_expenses' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 FROM pg_trigger WHERE tgrelid='public.business_expense_refunds'::regclass AND tgfoid='public._stage10_guard_business_expense_refunds()'::regprocedure AND tgenabled='O' AND tgtype=27)) IS NOT TRUE THEN RAISE EXCEPTION 'Guard business_expense_refunds' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 FROM pg_trigger WHERE tgrelid='public.reimbursement_payments'::regclass AND tgfoid='public._stage10_guard_reimbursement_payments()'::regprocedure AND tgenabled='O' AND tgtype=27)) IS NOT TRUE THEN RAISE EXCEPTION 'Guard reimbursement_payments' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 FROM pg_trigger WHERE tgrelid='public.reimbursement_payment_reversals'::regclass AND tgfoid='public._stage10_guard_reimbursement_payment_reversals()'::regprocedure AND tgenabled='O' AND tgtype=27)) IS NOT TRUE THEN RAISE EXCEPTION 'Guard reimbursement_payment_reversals' USING ERRCODE = 'P0004'; END IF;
END;
$test$;

SET LOCAL request.jwt.claims = '{"sub":"9a1e5100-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $test$
BEGIN
  IF (current_user='authenticated' AND auth.uid() ='9a1e5100-0000-4000-8000-000000000101' AND current_setting('request.jwt.claims')::jsonb='{"sub":"9a1e5100-0000-4000-8000-000000000101","role":"authenticated"}'::jsonb) IS NOT TRUE THEN RAISE EXCEPTION 'Identity authenticated' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    PERFORM public._stage10_begin('9a1e5100-0000-4000-8000-000000000201');
    RAISE EXCEPTION 'Unexpected success: PERFORM public._stage10_begin(''9a1e5100-0000-4000-8000-000000000201'')' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for function %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    PERFORM public._stage10_fail('42501','access_denied','Unexpected helper entry');
    RAISE EXCEPTION 'Unexpected success: PERFORM public._stage10_fail(''42501'',''access_denied'',''Unexpected helper' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for function %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    PERFORM public._stage10_next_number('9a1e5100-0000-4000-8000-000000000201','EMP');
    RAISE EXCEPTION 'Unexpected success: PERFORM public._stage10_next_number(''9a1e5100-0000-4000-8000-000000000201'',''EMP'')' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for function %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    PERFORM public._stage10_next_ledger_seq('9a1e5100-0000-4000-8000-000000000201');
    RAISE EXCEPTION 'Unexpected success: PERFORM public._stage10_next_ledger_seq(''9a1e5100-0000-4000-8000-000000000201'')' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for function %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    PERFORM public._stage10_idempotency_check(NULL,repeat('a',64));
    RAISE EXCEPTION 'Unexpected success: PERFORM public._stage10_idempotency_check(NULL,repeat(''a'',64))' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for function %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    PERFORM public._stage10_only_refs_cleared('{}'::jsonb,'{}'::jsonb,ARRAY['created_by']);
    RAISE EXCEPTION 'Unexpected success: PERFORM public._stage10_only_refs_cleared(''{}''::jsonb,''{}''::jsonb,ARRAY[''created_by''])' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for function %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"role":"anon"}';
SET LOCAL ROLE anon;
DO $test$
BEGIN
  IF (current_user='anon' AND auth.uid() IS NULL AND current_setting('request.jwt.claims')::jsonb='{"role":"anon"}'::jsonb) IS NOT TRUE THEN RAISE EXCEPTION 'Identity anon' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    PERFORM public._stage10_begin('9a1e5100-0000-4000-8000-000000000201');
    RAISE EXCEPTION 'Unexpected success: PERFORM public._stage10_begin(''9a1e5100-0000-4000-8000-000000000201'')' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for function %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    PERFORM public._stage10_fail('42501','access_denied','Unexpected helper entry');
    RAISE EXCEPTION 'Unexpected success: PERFORM public._stage10_fail(''42501'',''access_denied'',''Unexpected helper' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for function %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    PERFORM public._stage10_next_number('9a1e5100-0000-4000-8000-000000000201','EMP');
    RAISE EXCEPTION 'Unexpected success: PERFORM public._stage10_next_number(''9a1e5100-0000-4000-8000-000000000201'',''EMP'')' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for function %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    PERFORM public._stage10_next_ledger_seq('9a1e5100-0000-4000-8000-000000000201');
    RAISE EXCEPTION 'Unexpected success: PERFORM public._stage10_next_ledger_seq(''9a1e5100-0000-4000-8000-000000000201'')' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for function %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    PERFORM public._stage10_idempotency_check(NULL,repeat('a',64));
    RAISE EXCEPTION 'Unexpected success: PERFORM public._stage10_idempotency_check(NULL,repeat(''a'',64))' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for function %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    PERFORM public._stage10_only_refs_cleared('{}'::jsonb,'{}'::jsonb,ARRAY['created_by']);
    RAISE EXCEPTION 'Unexpected success: PERFORM public._stage10_only_refs_cleared(''{}''::jsonb,''{}''::jsonb,ARRAY[''created_by''])' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for function %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{}';
SET LOCAL ROLE service_role;
DO $test$
BEGIN
  IF (current_user='service_role' AND auth.uid() IS NULL AND current_setting('request.jwt.claims')::jsonb='{}'::jsonb) IS NOT TRUE THEN RAISE EXCEPTION 'Identity service_role' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    PERFORM public._stage10_begin('9a1e5100-0000-4000-8000-000000000201');
    RAISE EXCEPTION 'Unexpected success: PERFORM public._stage10_begin(''9a1e5100-0000-4000-8000-000000000201'')' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for function %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    PERFORM public._stage10_fail('42501','access_denied','Unexpected helper entry');
    RAISE EXCEPTION 'Unexpected success: PERFORM public._stage10_fail(''42501'',''access_denied'',''Unexpected helper' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for function %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    PERFORM public._stage10_next_number('9a1e5100-0000-4000-8000-000000000201','EMP');
    RAISE EXCEPTION 'Unexpected success: PERFORM public._stage10_next_number(''9a1e5100-0000-4000-8000-000000000201'',''EMP'')' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for function %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    PERFORM public._stage10_next_ledger_seq('9a1e5100-0000-4000-8000-000000000201');
    RAISE EXCEPTION 'Unexpected success: PERFORM public._stage10_next_ledger_seq(''9a1e5100-0000-4000-8000-000000000201'')' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for function %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    PERFORM public._stage10_idempotency_check(NULL,repeat('a',64));
    RAISE EXCEPTION 'Unexpected success: PERFORM public._stage10_idempotency_check(NULL,repeat(''a'',64))' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for function %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    PERFORM public._stage10_only_refs_cleared('{}'::jsonb,'{}'::jsonb,ARRAY['created_by']);
    RAISE EXCEPTION 'Unexpected success: PERFORM public._stage10_only_refs_cleared(''{}''::jsonb,''{}''::jsonb,ARRAY[''created_by''])' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for function %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5100-0000-4000-8000-000000000101","role":"authenticated"}';
DO $test$
BEGIN
  BEGIN
    PERFORM public._stage10_next_number('9a1e5100-0000-4000-8000-000000000201','EMP');
    RAISE EXCEPTION 'Unexpected success: PERFORM public._stage10_next_number(''9a1e5100-0000-4000-8000-000000000201'',''EMP'')' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF (SQLERRM LIKE 'Stage 10 internal error: no counters row%') IS NOT TRUE THEN RAISE EXCEPTION 'Incorrect internal error' USING ERRCODE = 'P0004'; END IF;
  
  END;
  BEGIN
    PERFORM public._stage10_next_ledger_seq('9a1e5100-0000-4000-8000-000000000201');
    RAISE EXCEPTION 'Unexpected success: PERFORM public._stage10_next_ledger_seq(''9a1e5100-0000-4000-8000-000000000201'')' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF (SQLERRM LIKE 'Stage 10 internal error: no counters row%') IS NOT TRUE THEN RAISE EXCEPTION 'Incorrect internal error' USING ERRCODE = 'P0004'; END IF;
  
  END;
  BEGIN
    PERFORM public._stage10_next_number('9a1e5100-0000-4000-8000-000000000201','BAD');
    RAISE EXCEPTION 'Unexpected success: PERFORM public._stage10_next_number(''9a1e5100-0000-4000-8000-000000000201'',''BAD'')' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF (SQLERRM LIKE 'Stage 10 internal error: unknown number prefix%') IS NOT TRUE THEN RAISE EXCEPTION 'Incorrect internal error' USING ERRCODE = 'P0004'; END IF;
  
  END;
  BEGIN
    PERFORM public._stage10_next_number('9a1e5100-0000-4000-8000-000000000201',NULL);
    RAISE EXCEPTION 'Unexpected success: PERFORM public._stage10_next_number(''9a1e5100-0000-4000-8000-000000000201'',NULL)' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF (SQLERRM LIKE 'Stage 10 internal error: unknown number prefix%') IS NOT TRUE THEN RAISE EXCEPTION 'Incorrect internal error' USING ERRCODE = 'P0004'; END IF;
  
  END;
  BEGIN
    PERFORM public._stage10_idempotency_check(NULL,NULL);
    RAISE EXCEPTION 'Unexpected success: PERFORM public._stage10_idempotency_check(NULL,NULL)' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF (SQLERRM LIKE 'Stage 10 internal error: invalid request fingerprint%') IS NOT TRUE THEN RAISE EXCEPTION 'Incorrect internal error' USING ERRCODE = 'P0004'; END IF;
  
  END;
  BEGIN
    PERFORM public._stage10_idempotency_check(NULL,repeat('G',64));
    RAISE EXCEPTION 'Unexpected success: PERFORM public._stage10_idempotency_check(NULL,repeat(''G'',64))' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF (SQLERRM LIKE 'Stage 10 internal error: invalid request fingerprint%') IS NOT TRUE THEN RAISE EXCEPTION 'Incorrect internal error' USING ERRCODE = 'P0004'; END IF;
  
  END;
  BEGIN
    PERFORM public._stage10_fail('00000','access_denied','bad');
    RAISE EXCEPTION 'Unexpected success: PERFORM public._stage10_fail(''00000'',''access_denied'',''bad'')' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF (SQLERRM LIKE 'Stage 10 internal error: unknown error code%') IS NOT TRUE THEN RAISE EXCEPTION 'Incorrect internal error' USING ERRCODE = 'P0004'; END IF;
  
  END;
  BEGIN
    PERFORM public._stage10_fail('42501','bad','bad');
    RAISE EXCEPTION 'Unexpected success: PERFORM public._stage10_fail(''42501'',''bad'',''bad'')' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF (SQLERRM LIKE 'Stage 10 internal error: unknown error hint%') IS NOT TRUE THEN RAISE EXCEPTION 'Incorrect internal error' USING ERRCODE = 'P0004'; END IF;
  
  END;
  BEGIN
    PERFORM public._stage10_fail('42501','access_denied','');
    RAISE EXCEPTION 'Unexpected success: PERFORM public._stage10_fail(''42501'',''access_denied'','''')' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF (SQLERRM LIKE 'Stage 10 internal error: empty error message%') IS NOT TRUE THEN RAISE EXCEPTION 'Incorrect internal error' USING ERRCODE = 'P0004'; END IF;
  
  END;
  IF (public._stage10_only_refs_cleared(NULL,'{}',ARRAY['created_by']) IS FALSE AND public._stage10_only_refs_cleared('{}','{}',ARRAY[]::text[]) IS FALSE AND public._stage10_only_refs_cleared('{}','{}',ARRAY['missing']) IS FALSE) IS NOT TRUE THEN RAISE EXCEPTION 'Invalid reference inputs' USING ERRCODE = 'P0004'; END IF;
END;
$test$;

SET LOCAL request.jwt.claims = '{}';
DO $test$
DECLARE
  why text;
BEGIN
  BEGIN
    PERFORM public._stage10_begin('9a1e5100-0000-4000-8000-000000000201');
    RAISE EXCEPTION 'Unexpected success: PERFORM public._stage10_begin(''9a1e5100-0000-4000-8000-000000000201'')' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'access_denied' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
END;
$test$;

SET LOCAL request.jwt.claims = '{"sub":"9a1e5100-0000-4000-8000-000000000102","role":"authenticated"}';
DO $test$
DECLARE
  why text;
BEGIN
  BEGIN
    PERFORM public._stage10_begin('9a1e5100-0000-4000-8000-000000000201');
    RAISE EXCEPTION 'Unexpected success: PERFORM public._stage10_begin(''9a1e5100-0000-4000-8000-000000000201'')' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'access_denied' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
END;
$test$;

SET LOCAL request.jwt.claims = '{"sub":"9a1e5100-0000-4000-8000-000000000103","role":"authenticated"}';
DO $test$
DECLARE
  why text;
BEGIN
  BEGIN
    PERFORM public._stage10_begin('9a1e5100-0000-4000-8000-000000000201');
    RAISE EXCEPTION 'Unexpected success: PERFORM public._stage10_begin(''9a1e5100-0000-4000-8000-000000000201'')' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'access_denied' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
END;
$test$;

SET LOCAL request.jwt.claims = '{"sub":"9a1e5100-0000-4000-8000-000000000104","role":"authenticated"}';
DO $test$
DECLARE
  why text;
BEGIN
  BEGIN
    PERFORM public._stage10_begin('9a1e5100-0000-4000-8000-000000000201');
    RAISE EXCEPTION 'Unexpected success: PERFORM public._stage10_begin(''9a1e5100-0000-4000-8000-000000000201'')' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'access_denied' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
END;
$test$;

SET LOCAL request.jwt.claims = '{"sub":"9a1e5100-0000-4000-8000-000000000101","role":"authenticated"}';
DO $test$
DECLARE
  why text;
BEGIN
  BEGIN
    PERFORM public._stage10_begin('9a1e5100-0000-4000-8000-000000000202');
    RAISE EXCEPTION 'Unexpected success: PERFORM public._stage10_begin(''9a1e5100-0000-4000-8000-000000000202'')' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'access_denied' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
END;
$test$;

SET LOCAL request.jwt.claims = '{"sub":"9a1e5100-0000-4000-8000-000000000101","role":"authenticated"}';
DO $test$
DECLARE
  why text;
BEGIN
  BEGIN
    PERFORM public._stage10_begin('9a1e5100-0000-4000-8000-000000000203');
    RAISE EXCEPTION 'Unexpected success: PERFORM public._stage10_begin(''9a1e5100-0000-4000-8000-000000000203'')' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'access_denied' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
END;
$test$;

SET LOCAL request.jwt.claims = '{"sub":"9a1e5100-0000-4000-8000-000000000101","role":"authenticated"}';
DO $test$
DECLARE
  why text;
BEGIN
  BEGIN
    PERFORM public._stage10_begin('9a1e5100-0000-4000-8000-000000000299');
    RAISE EXCEPTION 'Unexpected success: PERFORM public._stage10_begin(''9a1e5100-0000-4000-8000-000000000299'')' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'access_denied' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
END;
$test$;

SET LOCAL request.jwt.claims = '{"sub":"9a1e5100-0000-4000-8000-000000000101","role":"authenticated"}';
DO $test$
DECLARE
  why text;
BEGIN
  BEGIN
    PERFORM public._stage10_begin(NULL);
    RAISE EXCEPTION 'Unexpected success: PERFORM public._stage10_begin(NULL)' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'access_denied' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
END;
$test$;

SET LOCAL request.jwt.claims = '{"sub":"9a1e5100-0000-4000-8000-000000000101","role":"authenticated"}';
DO $test$
DECLARE
  biz uuid := '9a1e5100-0000-4000-8000-000000000201'; doc record; fp text := repeat('a',64); why text;
BEGIN
  IF (NOT EXISTS (SELECT FROM public.business_staff_counters)) IS NOT TRUE THEN RAISE EXCEPTION 'Denied call created counters' USING ERRCODE = 'P0004'; END IF;
  IF (public._stage10_begin(biz)='9a1e5100-0000-4000-8000-000000000101') IS NOT TRUE THEN RAISE EXCEPTION 'Caller' USING ERRCODE = 'P0004'; END IF;
  SELECT * INTO doc FROM public._stage10_next_number(biz,'EMP');
  IF (doc.o_seq=1 AND doc.o_number='EMP-000001' AND (SELECT last_employee_seq=1 FROM public.business_staff_counters WHERE business_id=biz)) IS NOT TRUE THEN RAISE EXCEPTION 'EMP 1' USING ERRCODE = 'P0004'; END IF;
  SELECT * INTO doc FROM public._stage10_next_number(biz,'EMP');
  IF (doc.o_seq=2 AND doc.o_number='EMP-000002' AND (SELECT last_employee_seq=2 FROM public.business_staff_counters WHERE business_id=biz)) IS NOT TRUE THEN RAISE EXCEPTION 'EMP 2' USING ERRCODE = 'P0004'; END IF;
  SELECT * INTO doc FROM public._stage10_next_number(biz,'PAY');
  IF (doc.o_seq=1 AND doc.o_number='PAY-000001' AND (SELECT last_salary_payment_seq=1 FROM public.business_staff_counters WHERE business_id=biz)) IS NOT TRUE THEN RAISE EXCEPTION 'PAY 1' USING ERRCODE = 'P0004'; END IF;
  SELECT * INTO doc FROM public._stage10_next_number(biz,'PAY');
  IF (doc.o_seq=2 AND doc.o_number='PAY-000002' AND (SELECT last_salary_payment_seq=2 FROM public.business_staff_counters WHERE business_id=biz)) IS NOT TRUE THEN RAISE EXCEPTION 'PAY 2' USING ERRCODE = 'P0004'; END IF;
  SELECT * INTO doc FROM public._stage10_next_number(biz,'REV');
  IF (doc.o_seq=1 AND doc.o_number='REV-000001' AND (SELECT last_salary_reversal_seq=1 FROM public.business_staff_counters WHERE business_id=biz)) IS NOT TRUE THEN RAISE EXCEPTION 'REV 1' USING ERRCODE = 'P0004'; END IF;
  SELECT * INTO doc FROM public._stage10_next_number(biz,'REV');
  IF (doc.o_seq=2 AND doc.o_number='REV-000002' AND (SELECT last_salary_reversal_seq=2 FROM public.business_staff_counters WHERE business_id=biz)) IS NOT TRUE THEN RAISE EXCEPTION 'REV 2' USING ERRCODE = 'P0004'; END IF;
  SELECT * INTO doc FROM public._stage10_next_number(biz,'EXP');
  IF (doc.o_seq=1 AND doc.o_number='EXP-000001' AND (SELECT last_expense_seq=1 FROM public.business_staff_counters WHERE business_id=biz)) IS NOT TRUE THEN RAISE EXCEPTION 'EXP 1' USING ERRCODE = 'P0004'; END IF;
  SELECT * INTO doc FROM public._stage10_next_number(biz,'EXP');
  IF (doc.o_seq=2 AND doc.o_number='EXP-000002' AND (SELECT last_expense_seq=2 FROM public.business_staff_counters WHERE business_id=biz)) IS NOT TRUE THEN RAISE EXCEPTION 'EXP 2' USING ERRCODE = 'P0004'; END IF;
  SELECT * INTO doc FROM public._stage10_next_number(biz,'ERF');
  IF (doc.o_seq=1 AND doc.o_number='ERF-000001' AND (SELECT last_expense_refund_seq=1 FROM public.business_staff_counters WHERE business_id=biz)) IS NOT TRUE THEN RAISE EXCEPTION 'ERF 1' USING ERRCODE = 'P0004'; END IF;
  SELECT * INTO doc FROM public._stage10_next_number(biz,'ERF');
  IF (doc.o_seq=2 AND doc.o_number='ERF-000002' AND (SELECT last_expense_refund_seq=2 FROM public.business_staff_counters WHERE business_id=biz)) IS NOT TRUE THEN RAISE EXCEPTION 'ERF 2' USING ERRCODE = 'P0004'; END IF;
  SELECT * INTO doc FROM public._stage10_next_number(biz,'RMB');
  IF (doc.o_seq=1 AND doc.o_number='RMB-000001' AND (SELECT last_reimbursement_seq=1 FROM public.business_staff_counters WHERE business_id=biz)) IS NOT TRUE THEN RAISE EXCEPTION 'RMB 1' USING ERRCODE = 'P0004'; END IF;
  SELECT * INTO doc FROM public._stage10_next_number(biz,'RMB');
  IF (doc.o_seq=2 AND doc.o_number='RMB-000002' AND (SELECT last_reimbursement_seq=2 FROM public.business_staff_counters WHERE business_id=biz)) IS NOT TRUE THEN RAISE EXCEPTION 'RMB 2' USING ERRCODE = 'P0004'; END IF;
  SELECT * INTO doc FROM public._stage10_next_number(biz,'RRV');
  IF (doc.o_seq=1 AND doc.o_number='RRV-000001' AND (SELECT last_reimbursement_reversal_seq=1 FROM public.business_staff_counters WHERE business_id=biz)) IS NOT TRUE THEN RAISE EXCEPTION 'RRV 1' USING ERRCODE = 'P0004'; END IF;
  SELECT * INTO doc FROM public._stage10_next_number(biz,'RRV');
  IF (doc.o_seq=2 AND doc.o_number='RRV-000002' AND (SELECT last_reimbursement_reversal_seq=2 FROM public.business_staff_counters WHERE business_id=biz)) IS NOT TRUE THEN RAISE EXCEPTION 'RRV 2' USING ERRCODE = 'P0004'; END IF;
  IF (public._stage10_next_ledger_seq(biz)=1) IS NOT TRUE THEN RAISE EXCEPTION 'Ledger first' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    PERFORM public._stage10_next_ledger_seq(biz);
    PERFORM public._stage10_next_number(biz,'EMP');
    RAISE EXCEPTION USING ERRCODE='Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  IF ((SELECT last_employee_seq=2 AND last_ledger_seq=1 FROM public.business_staff_counters WHERE business_id=biz)) IS NOT TRUE THEN RAISE EXCEPTION 'Counter undo' USING ERRCODE = 'P0004'; END IF;
  IF (public._stage10_next_ledger_seq(biz)=2) IS NOT TRUE THEN RAISE EXCEPTION 'Ledger retry' USING ERRCODE = 'P0004'; END IF;
  UPDATE public.business_staff_counters SET last_employee_seq=999999 WHERE business_id=biz;
  IF ((SELECT o_number='EMP-1000000' FROM public._stage10_next_number(biz,'EMP'))) IS NOT TRUE THEN RAISE EXCEPTION 'Rollover' USING ERRCODE = 'P0004'; END IF;
  IF (public._stage10_idempotency_check(NULL,fp)=false AND public._stage10_idempotency_check(fp,fp)) IS NOT TRUE THEN RAISE EXCEPTION 'Replay' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    PERFORM public._stage10_idempotency_check(fp,repeat('b',64));
    RAISE EXCEPTION 'Unexpected success: PERFORM public._stage10_idempotency_check(fp,repeat(''b'',64))' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'idempotency_key_conflict' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
END;
$test$;

DO $test$
BEGIN
  IF ((SELECT last_employee_seq=1000000 AND last_ledger_seq=2 FROM public.business_staff_counters WHERE business_id='9a1e5100-0000-4000-8000-000000000201')) IS NOT TRUE THEN RAISE EXCEPTION 'Persist across statements' USING ERRCODE = 'P0004'; END IF;
END;
$test$;

SET LOCAL request.jwt.claims = '{"sub":"9a1e5100-0000-4000-8000-000000000102","role":"authenticated"}';
DO $test$
BEGIN
  IF (public._stage10_begin('9a1e5100-0000-4000-8000-000000000202')='9a1e5100-0000-4000-8000-000000000102') IS NOT TRUE THEN RAISE EXCEPTION 'Second owner' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT o_seq=1 FROM public._stage10_next_number('9a1e5100-0000-4000-8000-000000000202','EMP'))) IS NOT TRUE THEN RAISE EXCEPTION 'Second business number' USING ERRCODE = 'P0004'; END IF;
  IF (public._stage10_next_ledger_seq('9a1e5100-0000-4000-8000-000000000202')=1) IS NOT TRUE THEN RAISE EXCEPTION 'Second business ledger' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT last_employee_seq=1000000 AND last_ledger_seq=2 FROM public.business_staff_counters WHERE business_id='9a1e5100-0000-4000-8000-000000000201')) IS NOT TRUE THEN RAISE EXCEPTION 'Business isolation' USING ERRCODE = 'P0004'; END IF;
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{}';
-- A real, unmasked draft must survive ordinary updates unchanged.
DO $ordinary$
DECLARE
  biz uuid := '9a1e5100-0000-4000-8000-000000000201';
  emp uuid;
  run_id uuid;
  original_line jsonb;
BEGIN
  INSERT INTO public.employees
    (business_id,employee_seq,employee_code,full_name,designation,joined_on,
     ledger_seq,idempotency_key,request_fingerprint)
    VALUES (biz,1,'EMP-000001','Sample','Clerk','2026-01-01',1,gen_random_uuid(),repeat('a',64))
    RETURNING id INTO emp;
  INSERT INTO public.payroll_runs
    (business_id,period_month,calculation_version,fingerprint,employee_count,
     total_base,total_deductions,total_net_payable)
    VALUES (biz,'2026-01-01',1,repeat('a',64),1,100,0,100) RETURNING id INTO run_id;
  INSERT INTO public.payroll_lines
    (business_id,payroll_run_id,employee_id,employee_code_snapshot,employee_name_snapshot,
     designation_snapshot,joined_on_snapshot,days_in_month,eligible_from,eligible_to,
     eligible_days,absent_unpaid_days,base_amount,attendance_deduction,net_payable)
    VALUES (biz,run_id,emp,'EMP-000001','Sample','Clerk','2026-01-01',31,
            '2026-01-01','2026-01-31',31,0,100,0,100);
  SELECT to_jsonb(l) INTO STRICT original_line FROM public.payroll_lines l
    WHERE employee_id=emp AND NOT name_anonymized AND employee_name_snapshot='Sample';

  UPDATE public.employees SET full_name='Edited',designation='Manager' WHERE id=emp;
  IF NOT FOUND OR (SELECT to_jsonb(l) FROM public.payroll_lines l WHERE employee_id=emp)
       IS DISTINCT FROM original_line THEN
    RAISE EXCEPTION 'Detail edit failed or changed the payroll snapshot' USING ERRCODE='P0004';
  END IF;
  UPDATE public.employees SET status='inactive',deactivated_on='2026-02-01',
    deactivated_seq=2,deactivation_reason='Moved' WHERE id=emp;
  IF NOT FOUND OR (SELECT to_jsonb(l) FROM public.payroll_lines l WHERE employee_id=emp)
       IS DISTINCT FROM original_line THEN
    RAISE EXCEPTION 'Deactivation failed or changed the payroll snapshot' USING ERRCODE='P0004';
  END IF;
END;
$ordinary$;

DO $test$
BEGIN
  RAISE NOTICE 'PASS FILE B03_private_functions';
END;
$test$;

