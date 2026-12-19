-- B02_visibility | Stage 10 draft only. Runner supplies fixtures and rolls back.
DO $test$
BEGIN
  IF (current_setting('rtest.stage10_mode',true) = 'draft' AND current_setting('rtest.harness_txid',true)=txid_current()::text AND now() < statement_timestamp() AND current_user='postgres') IS NOT TRUE THEN RAISE EXCEPTION 'Requires draft harness' USING ERRCODE = 'P0004'; END IF;
END;
$test$;

DO $test$
BEGIN
  IF ((SELECT count(*) FROM pg_policies WHERE schemaname='public' AND tablename::text=ANY(ARRAY['business_staff_counters','employees','employee_compensation','attendance_entries','attendance_day_marks','payroll_runs','payroll_lines','payroll_line_segments','payroll_adjustments','salary_payments','salary_payment_reversals','staff_expenses','business_expense_refunds','reimbursement_payments','reimbursement_payment_reversals']))=14) IS NOT TRUE THEN RAISE EXCEPTION 'Expected 14 policies' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT relrowsecurity FROM pg_class WHERE oid='public.employees'::regclass) AND EXISTS (SELECT FROM pg_policies WHERE schemaname='public' AND tablename='employees' AND cmd='SELECT' AND roles=ARRAY['authenticated']::name[] AND permissive='PERMISSIVE' AND with_check IS NULL AND qual IN ('is_business_owner(business_id)','public.is_business_owner(business_id)') AND policyname='employees_select_own')) IS NOT TRUE THEN RAISE EXCEPTION 'Policy employees' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT relrowsecurity FROM pg_class WHERE oid='public.employee_compensation'::regclass) AND EXISTS (SELECT FROM pg_policies WHERE schemaname='public' AND tablename='employee_compensation' AND cmd='SELECT' AND roles=ARRAY['authenticated']::name[] AND permissive='PERMISSIVE' AND with_check IS NULL AND qual IN ('is_business_owner(business_id)','public.is_business_owner(business_id)') AND policyname='employee_compensation_select_own')) IS NOT TRUE THEN RAISE EXCEPTION 'Policy employee_compensation' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT relrowsecurity FROM pg_class WHERE oid='public.attendance_entries'::regclass) AND EXISTS (SELECT FROM pg_policies WHERE schemaname='public' AND tablename='attendance_entries' AND cmd='SELECT' AND roles=ARRAY['authenticated']::name[] AND permissive='PERMISSIVE' AND with_check IS NULL AND qual IN ('is_business_owner(business_id)','public.is_business_owner(business_id)') AND policyname='attendance_entries_select_own')) IS NOT TRUE THEN RAISE EXCEPTION 'Policy attendance_entries' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT relrowsecurity FROM pg_class WHERE oid='public.attendance_day_marks'::regclass) AND EXISTS (SELECT FROM pg_policies WHERE schemaname='public' AND tablename='attendance_day_marks' AND cmd='SELECT' AND roles=ARRAY['authenticated']::name[] AND permissive='PERMISSIVE' AND with_check IS NULL AND qual IN ('is_business_owner(business_id)','public.is_business_owner(business_id)') AND policyname='attendance_day_marks_select_own')) IS NOT TRUE THEN RAISE EXCEPTION 'Policy attendance_day_marks' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT relrowsecurity FROM pg_class WHERE oid='public.payroll_runs'::regclass) AND EXISTS (SELECT FROM pg_policies WHERE schemaname='public' AND tablename='payroll_runs' AND cmd='SELECT' AND roles=ARRAY['authenticated']::name[] AND permissive='PERMISSIVE' AND with_check IS NULL AND qual IN ('is_business_owner(business_id)','public.is_business_owner(business_id)') AND policyname='payroll_runs_select_own')) IS NOT TRUE THEN RAISE EXCEPTION 'Policy payroll_runs' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT relrowsecurity FROM pg_class WHERE oid='public.payroll_lines'::regclass) AND EXISTS (SELECT FROM pg_policies WHERE schemaname='public' AND tablename='payroll_lines' AND cmd='SELECT' AND roles=ARRAY['authenticated']::name[] AND permissive='PERMISSIVE' AND with_check IS NULL AND qual IN ('is_business_owner(business_id)','public.is_business_owner(business_id)') AND policyname='payroll_lines_select_own')) IS NOT TRUE THEN RAISE EXCEPTION 'Policy payroll_lines' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT relrowsecurity FROM pg_class WHERE oid='public.payroll_line_segments'::regclass) AND EXISTS (SELECT FROM pg_policies WHERE schemaname='public' AND tablename='payroll_line_segments' AND cmd='SELECT' AND roles=ARRAY['authenticated']::name[] AND permissive='PERMISSIVE' AND with_check IS NULL AND qual IN ('is_business_owner(business_id)','public.is_business_owner(business_id)') AND policyname='payroll_line_segments_select_own')) IS NOT TRUE THEN RAISE EXCEPTION 'Policy payroll_line_segments' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT relrowsecurity FROM pg_class WHERE oid='public.payroll_adjustments'::regclass) AND EXISTS (SELECT FROM pg_policies WHERE schemaname='public' AND tablename='payroll_adjustments' AND cmd='SELECT' AND roles=ARRAY['authenticated']::name[] AND permissive='PERMISSIVE' AND with_check IS NULL AND qual IN ('is_business_owner(business_id)','public.is_business_owner(business_id)') AND policyname='payroll_adjustments_select_own')) IS NOT TRUE THEN RAISE EXCEPTION 'Policy payroll_adjustments' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT relrowsecurity FROM pg_class WHERE oid='public.salary_payments'::regclass) AND EXISTS (SELECT FROM pg_policies WHERE schemaname='public' AND tablename='salary_payments' AND cmd='SELECT' AND roles=ARRAY['authenticated']::name[] AND permissive='PERMISSIVE' AND with_check IS NULL AND qual IN ('is_business_owner(business_id)','public.is_business_owner(business_id)') AND policyname='salary_payments_select_own')) IS NOT TRUE THEN RAISE EXCEPTION 'Policy salary_payments' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT relrowsecurity FROM pg_class WHERE oid='public.salary_payment_reversals'::regclass) AND EXISTS (SELECT FROM pg_policies WHERE schemaname='public' AND tablename='salary_payment_reversals' AND cmd='SELECT' AND roles=ARRAY['authenticated']::name[] AND permissive='PERMISSIVE' AND with_check IS NULL AND qual IN ('is_business_owner(business_id)','public.is_business_owner(business_id)') AND policyname='salary_payment_reversals_select_own')) IS NOT TRUE THEN RAISE EXCEPTION 'Policy salary_payment_reversals' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT relrowsecurity FROM pg_class WHERE oid='public.staff_expenses'::regclass) AND EXISTS (SELECT FROM pg_policies WHERE schemaname='public' AND tablename='staff_expenses' AND cmd='SELECT' AND roles=ARRAY['authenticated']::name[] AND permissive='PERMISSIVE' AND with_check IS NULL AND qual IN ('is_business_owner(business_id)','public.is_business_owner(business_id)') AND policyname='staff_expenses_select_own')) IS NOT TRUE THEN RAISE EXCEPTION 'Policy staff_expenses' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT relrowsecurity FROM pg_class WHERE oid='public.business_expense_refunds'::regclass) AND EXISTS (SELECT FROM pg_policies WHERE schemaname='public' AND tablename='business_expense_refunds' AND cmd='SELECT' AND roles=ARRAY['authenticated']::name[] AND permissive='PERMISSIVE' AND with_check IS NULL AND qual IN ('is_business_owner(business_id)','public.is_business_owner(business_id)') AND policyname='business_expense_refunds_select_own')) IS NOT TRUE THEN RAISE EXCEPTION 'Policy business_expense_refunds' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT relrowsecurity FROM pg_class WHERE oid='public.reimbursement_payments'::regclass) AND EXISTS (SELECT FROM pg_policies WHERE schemaname='public' AND tablename='reimbursement_payments' AND cmd='SELECT' AND roles=ARRAY['authenticated']::name[] AND permissive='PERMISSIVE' AND with_check IS NULL AND qual IN ('is_business_owner(business_id)','public.is_business_owner(business_id)') AND policyname='reimbursement_payments_select_own')) IS NOT TRUE THEN RAISE EXCEPTION 'Policy reimbursement_payments' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT relrowsecurity FROM pg_class WHERE oid='public.reimbursement_payment_reversals'::regclass) AND EXISTS (SELECT FROM pg_policies WHERE schemaname='public' AND tablename='reimbursement_payment_reversals' AND cmd='SELECT' AND roles=ARRAY['authenticated']::name[] AND permissive='PERMISSIVE' AND with_check IS NULL AND qual IN ('is_business_owner(business_id)','public.is_business_owner(business_id)') AND policyname='reimbursement_payment_reversals_select_own')) IS NOT TRUE THEN RAISE EXCEPTION 'Policy reimbursement_payment_reversals' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT relrowsecurity FROM pg_class WHERE oid='public.business_staff_counters'::regclass)) IS NOT TRUE THEN RAISE EXCEPTION 'Counters RLS' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT 'security_invoker=true'=ANY(reloptions) FROM pg_class WHERE oid='public.v_employee_compensation_effective'::regclass)) IS NOT TRUE THEN RAISE EXCEPTION 'Invoker v_employee_compensation_effective' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT 'security_invoker=true'=ANY(reloptions) FROM pg_class WHERE oid='public.v_payroll_employee_balances'::regclass)) IS NOT TRUE THEN RAISE EXCEPTION 'Invoker v_payroll_employee_balances' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT 'security_invoker=true'=ANY(reloptions) FROM pg_class WHERE oid='public.v_staff_expense_balances'::regclass)) IS NOT TRUE THEN RAISE EXCEPTION 'Invoker v_staff_expense_balances' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT 'security_invoker=true'=ANY(reloptions) FROM pg_class WHERE oid='public.v_attendance_day_conflicts'::regclass)) IS NOT TRUE THEN RAISE EXCEPTION 'Invoker v_attendance_day_conflicts' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=15 AND bool_and(relowner='postgres'::regrole) FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='r' AND relname::text=ANY(ARRAY['business_staff_counters','employees','employee_compensation','attendance_entries','attendance_day_marks','payroll_runs','payroll_lines','payroll_line_segments','payroll_adjustments','salary_payments','salary_payment_reversals','staff_expenses','business_expense_refunds','reimbursement_payments','reimbursement_payment_reversals']))) IS NOT TRUE THEN RAISE EXCEPTION 'Stage 10 table ownership' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(DISTINCT pol.oid)=14 FROM pg_policy pol JOIN pg_depend dep ON dep.classid='pg_policy'::regclass AND dep.objid=pol.oid JOIN pg_class rel ON rel.oid=pol.polrelid WHERE rel.relnamespace='public'::regnamespace AND rel.relname::text=ANY(ARRAY['business_staff_counters','employees','employee_compensation','attendance_entries','attendance_day_marks','payroll_runs','payroll_lines','payroll_line_segments','payroll_adjustments','salary_payments','salary_payment_reversals','staff_expenses','business_expense_refunds','reimbursement_payments','reimbursement_payment_reversals']) AND dep.refclassid='pg_proc'::regclass AND dep.refobjid='public.is_business_owner(uuid)'::regprocedure)) IS NOT TRUE THEN RAISE EXCEPTION 'Exact owner function dependency' USING ERRCODE = 'P0004'; END IF;
  IF (NOT has_table_privilege('authenticated','public.business_staff_counters','SELECT') AND NOT has_any_column_privilege('authenticated','public.business_staff_counters','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'authenticated SELECT business_staff_counters' USING ERRCODE = 'P0004'; END IF;
  IF (has_table_privilege('authenticated','public.employees','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'authenticated SELECT employees' USING ERRCODE = 'P0004'; END IF;
  IF (has_table_privilege('authenticated','public.employee_compensation','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'authenticated SELECT employee_compensation' USING ERRCODE = 'P0004'; END IF;
  IF (has_table_privilege('authenticated','public.attendance_entries','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'authenticated SELECT attendance_entries' USING ERRCODE = 'P0004'; END IF;
  IF (has_table_privilege('authenticated','public.attendance_day_marks','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'authenticated SELECT attendance_day_marks' USING ERRCODE = 'P0004'; END IF;
  IF (has_table_privilege('authenticated','public.payroll_runs','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'authenticated SELECT payroll_runs' USING ERRCODE = 'P0004'; END IF;
  IF (has_table_privilege('authenticated','public.payroll_lines','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'authenticated SELECT payroll_lines' USING ERRCODE = 'P0004'; END IF;
  IF (has_table_privilege('authenticated','public.payroll_line_segments','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'authenticated SELECT payroll_line_segments' USING ERRCODE = 'P0004'; END IF;
  IF (has_table_privilege('authenticated','public.payroll_adjustments','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'authenticated SELECT payroll_adjustments' USING ERRCODE = 'P0004'; END IF;
  IF (has_table_privilege('authenticated','public.salary_payments','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'authenticated SELECT salary_payments' USING ERRCODE = 'P0004'; END IF;
  IF (has_table_privilege('authenticated','public.salary_payment_reversals','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'authenticated SELECT salary_payment_reversals' USING ERRCODE = 'P0004'; END IF;
  IF (has_table_privilege('authenticated','public.staff_expenses','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'authenticated SELECT staff_expenses' USING ERRCODE = 'P0004'; END IF;
  IF (has_table_privilege('authenticated','public.business_expense_refunds','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'authenticated SELECT business_expense_refunds' USING ERRCODE = 'P0004'; END IF;
  IF (has_table_privilege('authenticated','public.reimbursement_payments','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'authenticated SELECT reimbursement_payments' USING ERRCODE = 'P0004'; END IF;
  IF (has_table_privilege('authenticated','public.reimbursement_payment_reversals','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'authenticated SELECT reimbursement_payment_reversals' USING ERRCODE = 'P0004'; END IF;
  IF (has_table_privilege('authenticated','public.v_employee_compensation_effective','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'authenticated SELECT v_employee_compensation_effective' USING ERRCODE = 'P0004'; END IF;
  IF (has_table_privilege('authenticated','public.v_payroll_employee_balances','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'authenticated SELECT v_payroll_employee_balances' USING ERRCODE = 'P0004'; END IF;
  IF (has_table_privilege('authenticated','public.v_staff_expense_balances','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'authenticated SELECT v_staff_expense_balances' USING ERRCODE = 'P0004'; END IF;
  IF (has_table_privilege('authenticated','public.v_attendance_day_conflicts','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'authenticated SELECT v_attendance_day_conflicts' USING ERRCODE = 'P0004'; END IF;
  IF (NOT has_table_privilege('anon','public.business_staff_counters','SELECT') AND NOT has_any_column_privilege('anon','public.business_staff_counters','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'anon SELECT business_staff_counters' USING ERRCODE = 'P0004'; END IF;
  IF (NOT has_table_privilege('anon','public.employees','SELECT') AND NOT has_any_column_privilege('anon','public.employees','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'anon SELECT employees' USING ERRCODE = 'P0004'; END IF;
  IF (NOT has_table_privilege('anon','public.employee_compensation','SELECT') AND NOT has_any_column_privilege('anon','public.employee_compensation','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'anon SELECT employee_compensation' USING ERRCODE = 'P0004'; END IF;
  IF (NOT has_table_privilege('anon','public.attendance_entries','SELECT') AND NOT has_any_column_privilege('anon','public.attendance_entries','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'anon SELECT attendance_entries' USING ERRCODE = 'P0004'; END IF;
  IF (NOT has_table_privilege('anon','public.attendance_day_marks','SELECT') AND NOT has_any_column_privilege('anon','public.attendance_day_marks','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'anon SELECT attendance_day_marks' USING ERRCODE = 'P0004'; END IF;
  IF (NOT has_table_privilege('anon','public.payroll_runs','SELECT') AND NOT has_any_column_privilege('anon','public.payroll_runs','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'anon SELECT payroll_runs' USING ERRCODE = 'P0004'; END IF;
  IF (NOT has_table_privilege('anon','public.payroll_lines','SELECT') AND NOT has_any_column_privilege('anon','public.payroll_lines','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'anon SELECT payroll_lines' USING ERRCODE = 'P0004'; END IF;
  IF (NOT has_table_privilege('anon','public.payroll_line_segments','SELECT') AND NOT has_any_column_privilege('anon','public.payroll_line_segments','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'anon SELECT payroll_line_segments' USING ERRCODE = 'P0004'; END IF;
  IF (NOT has_table_privilege('anon','public.payroll_adjustments','SELECT') AND NOT has_any_column_privilege('anon','public.payroll_adjustments','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'anon SELECT payroll_adjustments' USING ERRCODE = 'P0004'; END IF;
  IF (NOT has_table_privilege('anon','public.salary_payments','SELECT') AND NOT has_any_column_privilege('anon','public.salary_payments','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'anon SELECT salary_payments' USING ERRCODE = 'P0004'; END IF;
  IF (NOT has_table_privilege('anon','public.salary_payment_reversals','SELECT') AND NOT has_any_column_privilege('anon','public.salary_payment_reversals','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'anon SELECT salary_payment_reversals' USING ERRCODE = 'P0004'; END IF;
  IF (NOT has_table_privilege('anon','public.staff_expenses','SELECT') AND NOT has_any_column_privilege('anon','public.staff_expenses','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'anon SELECT staff_expenses' USING ERRCODE = 'P0004'; END IF;
  IF (NOT has_table_privilege('anon','public.business_expense_refunds','SELECT') AND NOT has_any_column_privilege('anon','public.business_expense_refunds','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'anon SELECT business_expense_refunds' USING ERRCODE = 'P0004'; END IF;
  IF (NOT has_table_privilege('anon','public.reimbursement_payments','SELECT') AND NOT has_any_column_privilege('anon','public.reimbursement_payments','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'anon SELECT reimbursement_payments' USING ERRCODE = 'P0004'; END IF;
  IF (NOT has_table_privilege('anon','public.reimbursement_payment_reversals','SELECT') AND NOT has_any_column_privilege('anon','public.reimbursement_payment_reversals','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'anon SELECT reimbursement_payment_reversals' USING ERRCODE = 'P0004'; END IF;
  IF (NOT has_table_privilege('anon','public.v_employee_compensation_effective','SELECT') AND NOT has_any_column_privilege('anon','public.v_employee_compensation_effective','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'anon SELECT v_employee_compensation_effective' USING ERRCODE = 'P0004'; END IF;
  IF (NOT has_table_privilege('anon','public.v_payroll_employee_balances','SELECT') AND NOT has_any_column_privilege('anon','public.v_payroll_employee_balances','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'anon SELECT v_payroll_employee_balances' USING ERRCODE = 'P0004'; END IF;
  IF (NOT has_table_privilege('anon','public.v_staff_expense_balances','SELECT') AND NOT has_any_column_privilege('anon','public.v_staff_expense_balances','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'anon SELECT v_staff_expense_balances' USING ERRCODE = 'P0004'; END IF;
  IF (NOT has_table_privilege('anon','public.v_attendance_day_conflicts','SELECT') AND NOT has_any_column_privilege('anon','public.v_attendance_day_conflicts','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'anon SELECT v_attendance_day_conflicts' USING ERRCODE = 'P0004'; END IF;
  IF (NOT has_table_privilege('service_role','public.business_staff_counters','SELECT') AND NOT has_any_column_privilege('service_role','public.business_staff_counters','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'service_role SELECT business_staff_counters' USING ERRCODE = 'P0004'; END IF;
  IF (has_table_privilege('service_role','public.employees','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'service_role SELECT employees' USING ERRCODE = 'P0004'; END IF;
  IF (has_table_privilege('service_role','public.employee_compensation','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'service_role SELECT employee_compensation' USING ERRCODE = 'P0004'; END IF;
  IF (has_table_privilege('service_role','public.attendance_entries','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'service_role SELECT attendance_entries' USING ERRCODE = 'P0004'; END IF;
  IF (has_table_privilege('service_role','public.attendance_day_marks','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'service_role SELECT attendance_day_marks' USING ERRCODE = 'P0004'; END IF;
  IF (has_table_privilege('service_role','public.payroll_runs','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'service_role SELECT payroll_runs' USING ERRCODE = 'P0004'; END IF;
  IF (has_table_privilege('service_role','public.payroll_lines','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'service_role SELECT payroll_lines' USING ERRCODE = 'P0004'; END IF;
  IF (has_table_privilege('service_role','public.payroll_line_segments','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'service_role SELECT payroll_line_segments' USING ERRCODE = 'P0004'; END IF;
  IF (has_table_privilege('service_role','public.payroll_adjustments','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'service_role SELECT payroll_adjustments' USING ERRCODE = 'P0004'; END IF;
  IF (has_table_privilege('service_role','public.salary_payments','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'service_role SELECT salary_payments' USING ERRCODE = 'P0004'; END IF;
  IF (has_table_privilege('service_role','public.salary_payment_reversals','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'service_role SELECT salary_payment_reversals' USING ERRCODE = 'P0004'; END IF;
  IF (has_table_privilege('service_role','public.staff_expenses','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'service_role SELECT staff_expenses' USING ERRCODE = 'P0004'; END IF;
  IF (has_table_privilege('service_role','public.business_expense_refunds','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'service_role SELECT business_expense_refunds' USING ERRCODE = 'P0004'; END IF;
  IF (has_table_privilege('service_role','public.reimbursement_payments','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'service_role SELECT reimbursement_payments' USING ERRCODE = 'P0004'; END IF;
  IF (has_table_privilege('service_role','public.reimbursement_payment_reversals','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'service_role SELECT reimbursement_payment_reversals' USING ERRCODE = 'P0004'; END IF;
  IF (NOT has_table_privilege('service_role','public.v_employee_compensation_effective','SELECT') AND NOT has_any_column_privilege('service_role','public.v_employee_compensation_effective','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'service_role SELECT v_employee_compensation_effective' USING ERRCODE = 'P0004'; END IF;
  IF (NOT has_table_privilege('service_role','public.v_payroll_employee_balances','SELECT') AND NOT has_any_column_privilege('service_role','public.v_payroll_employee_balances','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'service_role SELECT v_payroll_employee_balances' USING ERRCODE = 'P0004'; END IF;
  IF (NOT has_table_privilege('service_role','public.v_staff_expense_balances','SELECT') AND NOT has_any_column_privilege('service_role','public.v_staff_expense_balances','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'service_role SELECT v_staff_expense_balances' USING ERRCODE = 'P0004'; END IF;
  IF (NOT has_table_privilege('service_role','public.v_attendance_day_conflicts','SELECT') AND NOT has_any_column_privilege('service_role','public.v_attendance_day_conflicts','SELECT')) IS NOT TRUE THEN RAISE EXCEPTION 'service_role SELECT v_attendance_day_conflicts' USING ERRCODE = 'P0004'; END IF;
END;
$test$;

DO $test$
DECLARE
  biz uuid; emp uuid; comp uuid; run_id uuid; line_id uuid; pay uuid;
  claim_id uuid; paid_id uuid; reimb uuid; actor uuid := '9a1e5100-0000-4000-8000-000000000104';
  fp text := repeat('a',64); d date := '2026-01-01';
  stamp timestamptz := '2026-01-01 09:00+05:30';
BEGIN
  FOREACH biz IN ARRAY ARRAY['9a1e5100-0000-4000-8000-000000000201'::uuid,'9a1e5100-0000-4000-8000-000000000202'::uuid,'9a1e5100-0000-4000-8000-000000000203'::uuid] LOOP
    INSERT INTO public.business_staff_counters (business_id) VALUES (biz);
    INSERT INTO public.employees (business_id,employee_seq,employee_code,full_name,designation,joined_on,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES (biz,1,'EMP-000001','Sample','Clerk',d,actor,1,gen_random_uuid(),fp) RETURNING id INTO emp;
    INSERT INTO public.employee_compensation (business_id,employee_id,effective_from,revision,kind,monthly_salary,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES (biz,emp,d,1,'set',100,actor,2,gen_random_uuid(),fp) RETURNING id INTO comp;
    INSERT INTO public.attendance_entries (business_id,employee_id,started_at,work_date,source,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES (biz,emp,stamp,d,'clock',actor,3,gen_random_uuid(),fp);
    INSERT INTO public.attendance_day_marks (business_id,employee_id,work_date,revision,mark,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES (biz,emp,d,1,'absent_unpaid',actor,4,gen_random_uuid(),fp);
    INSERT INTO public.payroll_runs (business_id,period_month,calculation_version,fingerprint,employee_count,total_base,total_deductions,total_net_payable)
      VALUES (biz,d,1,fp,1,100,0,100) RETURNING id INTO run_id;
    INSERT INTO public.payroll_lines (business_id,payroll_run_id,employee_id,employee_code_snapshot,employee_name_snapshot,designation_snapshot,joined_on_snapshot,days_in_month,eligible_from,eligible_to,eligible_days,absent_unpaid_days,base_amount,attendance_deduction,net_payable)
      VALUES (biz,run_id,emp,'EMP-000001','Sample','Clerk',d,31,d,d+30,31,0,100,0,100) RETURNING id INTO line_id;
    INSERT INTO public.payroll_line_segments (business_id,payroll_line_id,employee_id,segment_no,compensation_id,compensation_revision,monthly_salary,deductions_enabled,segment_from,segment_to,days,absent_unpaid_days,base_numerator,deduction_numerator)
      VALUES (biz,line_id,emp,1,comp,1,100,false,d,d+30,31,0,3100,0);
    UPDATE public.payroll_runs SET status='finalized',finalized_at=stamp,finalized_seq=40,finalized_by=actor WHERE id=run_id;
    INSERT INTO public.payroll_adjustments (business_id,payroll_run_id,employee_id,amount,recognized_on,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES (biz,run_id,emp,5,d,actor,5,gen_random_uuid(),fp);
    INSERT INTO public.salary_payments (business_id,payment_seq,payment_number,payroll_run_id,employee_id,amount,paid_at,method,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES (biz,1,'PAY-000001',run_id,emp,10,stamp,'cash',actor,6,gen_random_uuid(),fp) RETURNING id INTO pay;
    INSERT INTO public.salary_payment_reversals (business_id,reversal_seq,reversal_number,salary_payment_id,amount,reversed_at,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES (biz,1,'REV-000001',pay,10,stamp,actor,7,gen_random_uuid(),fp);
    INSERT INTO public.staff_expenses (business_id,expense_seq,expense_number,employee_id,category,funding,amount,recognition_date,approval_status,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES (biz,1,'EXP-000001',emp,'travel','employee_paid_reimbursable',10,d,'pending',actor,8,gen_random_uuid(),fp) RETURNING id INTO claim_id;
    INSERT INTO public.staff_expenses (business_id,expense_seq,expense_number,category,funding,amount,recognition_date,approval_status,business_paid_at,business_payment_method,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES (biz,2,'EXP-000002','travel','business_paid',10,d,'not_required',stamp,'cash',actor,9,gen_random_uuid(),fp) RETURNING id INTO paid_id;
    INSERT INTO public.business_expense_refunds (business_id,refund_seq,refund_number,staff_expense_id,amount,refunded_at,method,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES (biz,1,'ERF-000001',paid_id,2,stamp,'cash',actor,10,gen_random_uuid(),fp);
    INSERT INTO public.reimbursement_payments (business_id,reimbursement_seq,reimbursement_number,staff_expense_id,amount,paid_at,method,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES (biz,1,'RMB-000001',claim_id,4,stamp,'cash',actor,11,gen_random_uuid(),fp) RETURNING id INTO reimb;
    INSERT INTO public.reimbursement_payment_reversals (business_id,reversal_seq,reversal_number,reimbursement_payment_id,amount,reversed_at,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES (biz,1,'RRV-000001',reimb,4,stamp,actor,12,gen_random_uuid(),fp);
  END LOOP;
END;
$test$;

SET LOCAL request.jwt.claims = '{"sub":"9a1e5100-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $test$
BEGIN
  IF (current_user='authenticated' AND auth.uid() ='9a1e5100-0000-4000-8000-000000000101' AND current_setting('request.jwt.claims')::jsonb='{"sub":"9a1e5100-0000-4000-8000-000000000101","role":"authenticated"}'::jsonb) IS NOT TRUE THEN RAISE EXCEPTION 'Identity authenticated' USING ERRCODE = 'P0004'; END IF;
  IF (public.is_business_owner('9a1e5100-0000-4000-8000-000000000202') IS FALSE) IS NOT TRUE THEN RAISE EXCEPTION 'Negative ownership 1/202' USING ERRCODE = 'P0004'; END IF;
  IF (public.is_business_owner('9a1e5100-0000-4000-8000-000000000203') IS FALSE) IS NOT TRUE THEN RAISE EXCEPTION 'Negative ownership 1/203' USING ERRCODE = 'P0004'; END IF;
  IF (public.is_business_owner('9a1e5100-0000-4000-8000-000000000299') IS FALSE) IS NOT TRUE THEN RAISE EXCEPTION 'Negative ownership 1/299' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    PERFORM 1 FROM public.business_staff_counters;
    RAISE EXCEPTION 'Unexpected success: PERFORM 1 FROM' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;
  IF ((SELECT count(*)=1 AND bool_and(business_id='9a1e5100-0000-4000-8000-000000000201') FROM public.employees)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 1 employees' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 AND bool_and(business_id='9a1e5100-0000-4000-8000-000000000201') FROM public.employee_compensation)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 1 employee_compensation' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 AND bool_and(business_id='9a1e5100-0000-4000-8000-000000000201') FROM public.attendance_entries)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 1 attendance_entries' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 AND bool_and(business_id='9a1e5100-0000-4000-8000-000000000201') FROM public.attendance_day_marks)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 1 attendance_day_marks' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 AND bool_and(business_id='9a1e5100-0000-4000-8000-000000000201') FROM public.payroll_runs)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 1 payroll_runs' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 AND bool_and(business_id='9a1e5100-0000-4000-8000-000000000201') FROM public.payroll_lines)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 1 payroll_lines' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 AND bool_and(business_id='9a1e5100-0000-4000-8000-000000000201') FROM public.payroll_line_segments)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 1 payroll_line_segments' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 AND bool_and(business_id='9a1e5100-0000-4000-8000-000000000201') FROM public.payroll_adjustments)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 1 payroll_adjustments' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 AND bool_and(business_id='9a1e5100-0000-4000-8000-000000000201') FROM public.salary_payments)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 1 salary_payments' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 AND bool_and(business_id='9a1e5100-0000-4000-8000-000000000201') FROM public.salary_payment_reversals)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 1 salary_payment_reversals' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=2 AND bool_and(business_id='9a1e5100-0000-4000-8000-000000000201') FROM public.staff_expenses)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 1 staff_expenses' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 AND bool_and(business_id='9a1e5100-0000-4000-8000-000000000201') FROM public.business_expense_refunds)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 1 business_expense_refunds' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 AND bool_and(business_id='9a1e5100-0000-4000-8000-000000000201') FROM public.reimbursement_payments)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 1 reimbursement_payments' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 AND bool_and(business_id='9a1e5100-0000-4000-8000-000000000201') FROM public.reimbursement_payment_reversals)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 1 reimbursement_payment_reversals' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 AND bool_and(business_id='9a1e5100-0000-4000-8000-000000000201') FROM public.v_employee_compensation_effective)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 1 v_employee_compensation_effective' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 AND bool_and(business_id='9a1e5100-0000-4000-8000-000000000201') FROM public.v_payroll_employee_balances)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 1 v_payroll_employee_balances' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=2 AND bool_and(business_id='9a1e5100-0000-4000-8000-000000000201') FROM public.v_staff_expense_balances)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 1 v_staff_expense_balances' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 AND bool_and(business_id='9a1e5100-0000-4000-8000-000000000201') FROM public.v_attendance_day_conflicts)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 1 v_attendance_day_conflicts' USING ERRCODE = 'P0004'; END IF;
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5100-0000-4000-8000-000000000102","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $test$
BEGIN
  IF (current_user='authenticated' AND auth.uid() ='9a1e5100-0000-4000-8000-000000000102' AND current_setting('request.jwt.claims')::jsonb='{"sub":"9a1e5100-0000-4000-8000-000000000102","role":"authenticated"}'::jsonb) IS NOT TRUE THEN RAISE EXCEPTION 'Identity authenticated' USING ERRCODE = 'P0004'; END IF;
  IF (public.is_business_owner('9a1e5100-0000-4000-8000-000000000201') IS FALSE) IS NOT TRUE THEN RAISE EXCEPTION 'Negative ownership 2/201' USING ERRCODE = 'P0004'; END IF;
  IF (public.is_business_owner('9a1e5100-0000-4000-8000-000000000203') IS FALSE) IS NOT TRUE THEN RAISE EXCEPTION 'Negative ownership 2/203' USING ERRCODE = 'P0004'; END IF;
  IF (public.is_business_owner('9a1e5100-0000-4000-8000-000000000299') IS FALSE) IS NOT TRUE THEN RAISE EXCEPTION 'Negative ownership 2/299' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    PERFORM 1 FROM public.business_staff_counters;
    RAISE EXCEPTION 'Unexpected success: PERFORM 1 FROM' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;
  IF ((SELECT count(*)=1 AND bool_and(business_id='9a1e5100-0000-4000-8000-000000000202') FROM public.employees)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 2 employees' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 AND bool_and(business_id='9a1e5100-0000-4000-8000-000000000202') FROM public.employee_compensation)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 2 employee_compensation' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 AND bool_and(business_id='9a1e5100-0000-4000-8000-000000000202') FROM public.attendance_entries)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 2 attendance_entries' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 AND bool_and(business_id='9a1e5100-0000-4000-8000-000000000202') FROM public.attendance_day_marks)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 2 attendance_day_marks' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 AND bool_and(business_id='9a1e5100-0000-4000-8000-000000000202') FROM public.payroll_runs)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 2 payroll_runs' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 AND bool_and(business_id='9a1e5100-0000-4000-8000-000000000202') FROM public.payroll_lines)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 2 payroll_lines' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 AND bool_and(business_id='9a1e5100-0000-4000-8000-000000000202') FROM public.payroll_line_segments)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 2 payroll_line_segments' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 AND bool_and(business_id='9a1e5100-0000-4000-8000-000000000202') FROM public.payroll_adjustments)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 2 payroll_adjustments' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 AND bool_and(business_id='9a1e5100-0000-4000-8000-000000000202') FROM public.salary_payments)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 2 salary_payments' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 AND bool_and(business_id='9a1e5100-0000-4000-8000-000000000202') FROM public.salary_payment_reversals)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 2 salary_payment_reversals' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=2 AND bool_and(business_id='9a1e5100-0000-4000-8000-000000000202') FROM public.staff_expenses)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 2 staff_expenses' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 AND bool_and(business_id='9a1e5100-0000-4000-8000-000000000202') FROM public.business_expense_refunds)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 2 business_expense_refunds' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 AND bool_and(business_id='9a1e5100-0000-4000-8000-000000000202') FROM public.reimbursement_payments)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 2 reimbursement_payments' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 AND bool_and(business_id='9a1e5100-0000-4000-8000-000000000202') FROM public.reimbursement_payment_reversals)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 2 reimbursement_payment_reversals' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 AND bool_and(business_id='9a1e5100-0000-4000-8000-000000000202') FROM public.v_employee_compensation_effective)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 2 v_employee_compensation_effective' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 AND bool_and(business_id='9a1e5100-0000-4000-8000-000000000202') FROM public.v_payroll_employee_balances)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 2 v_payroll_employee_balances' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=2 AND bool_and(business_id='9a1e5100-0000-4000-8000-000000000202') FROM public.v_staff_expense_balances)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 2 v_staff_expense_balances' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=1 AND bool_and(business_id='9a1e5100-0000-4000-8000-000000000202') FROM public.v_attendance_day_conflicts)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 2 v_attendance_day_conflicts' USING ERRCODE = 'P0004'; END IF;
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5100-0000-4000-8000-000000000103","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $test$
BEGIN
  IF (current_user='authenticated' AND auth.uid() ='9a1e5100-0000-4000-8000-000000000103' AND current_setting('request.jwt.claims')::jsonb='{"sub":"9a1e5100-0000-4000-8000-000000000103","role":"authenticated"}'::jsonb) IS NOT TRUE THEN RAISE EXCEPTION 'Identity authenticated' USING ERRCODE = 'P0004'; END IF;
  IF (public.is_business_owner('9a1e5100-0000-4000-8000-000000000201') IS FALSE) IS NOT TRUE THEN RAISE EXCEPTION 'Negative ownership 3/201' USING ERRCODE = 'P0004'; END IF;
  IF (public.is_business_owner('9a1e5100-0000-4000-8000-000000000202') IS FALSE) IS NOT TRUE THEN RAISE EXCEPTION 'Negative ownership 3/202' USING ERRCODE = 'P0004'; END IF;
  IF (public.is_business_owner('9a1e5100-0000-4000-8000-000000000203') IS FALSE) IS NOT TRUE THEN RAISE EXCEPTION 'Negative ownership 3/203' USING ERRCODE = 'P0004'; END IF;
  IF (public.is_business_owner('9a1e5100-0000-4000-8000-000000000299') IS FALSE) IS NOT TRUE THEN RAISE EXCEPTION 'Negative ownership 3/299' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    PERFORM 1 FROM public.business_staff_counters;
    RAISE EXCEPTION 'Unexpected success: PERFORM 1 FROM' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;
  IF ((SELECT count(*)=0 FROM public.employees)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 3 employees' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.employee_compensation)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 3 employee_compensation' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.attendance_entries)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 3 attendance_entries' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.attendance_day_marks)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 3 attendance_day_marks' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.payroll_runs)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 3 payroll_runs' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.payroll_lines)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 3 payroll_lines' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.payroll_line_segments)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 3 payroll_line_segments' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.payroll_adjustments)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 3 payroll_adjustments' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.salary_payments)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 3 salary_payments' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.salary_payment_reversals)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 3 salary_payment_reversals' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.staff_expenses)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 3 staff_expenses' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.business_expense_refunds)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 3 business_expense_refunds' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.reimbursement_payments)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 3 reimbursement_payments' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.reimbursement_payment_reversals)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 3 reimbursement_payment_reversals' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.v_employee_compensation_effective)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 3 v_employee_compensation_effective' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.v_payroll_employee_balances)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 3 v_payroll_employee_balances' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.v_staff_expense_balances)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 3 v_staff_expense_balances' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.v_attendance_day_conflicts)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 3 v_attendance_day_conflicts' USING ERRCODE = 'P0004'; END IF;
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5100-0000-4000-8000-000000000104","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $test$
BEGIN
  IF (current_user='authenticated' AND auth.uid() ='9a1e5100-0000-4000-8000-000000000104' AND current_setting('request.jwt.claims')::jsonb='{"sub":"9a1e5100-0000-4000-8000-000000000104","role":"authenticated"}'::jsonb) IS NOT TRUE THEN RAISE EXCEPTION 'Identity authenticated' USING ERRCODE = 'P0004'; END IF;
  IF (public.is_business_owner('9a1e5100-0000-4000-8000-000000000201') IS FALSE) IS NOT TRUE THEN RAISE EXCEPTION 'Negative ownership 4/201' USING ERRCODE = 'P0004'; END IF;
  IF (public.is_business_owner('9a1e5100-0000-4000-8000-000000000202') IS FALSE) IS NOT TRUE THEN RAISE EXCEPTION 'Negative ownership 4/202' USING ERRCODE = 'P0004'; END IF;
  IF (public.is_business_owner('9a1e5100-0000-4000-8000-000000000203') IS FALSE) IS NOT TRUE THEN RAISE EXCEPTION 'Negative ownership 4/203' USING ERRCODE = 'P0004'; END IF;
  IF (public.is_business_owner('9a1e5100-0000-4000-8000-000000000299') IS FALSE) IS NOT TRUE THEN RAISE EXCEPTION 'Negative ownership 4/299' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    PERFORM 1 FROM public.business_staff_counters;
    RAISE EXCEPTION 'Unexpected success: PERFORM 1 FROM' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;
  IF ((SELECT count(*)=0 FROM public.employees)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 4 employees' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.employee_compensation)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 4 employee_compensation' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.attendance_entries)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 4 attendance_entries' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.attendance_day_marks)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 4 attendance_day_marks' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.payroll_runs)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 4 payroll_runs' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.payroll_lines)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 4 payroll_lines' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.payroll_line_segments)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 4 payroll_line_segments' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.payroll_adjustments)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 4 payroll_adjustments' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.salary_payments)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 4 salary_payments' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.salary_payment_reversals)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 4 salary_payment_reversals' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.staff_expenses)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 4 staff_expenses' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.business_expense_refunds)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 4 business_expense_refunds' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.reimbursement_payments)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 4 reimbursement_payments' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.reimbursement_payment_reversals)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 4 reimbursement_payment_reversals' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.v_employee_compensation_effective)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 4 v_employee_compensation_effective' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.v_payroll_employee_balances)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 4 v_payroll_employee_balances' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.v_staff_expense_balances)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 4 v_staff_expense_balances' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.v_attendance_day_conflicts)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 4 v_attendance_day_conflicts' USING ERRCODE = 'P0004'; END IF;
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"role":"anon"}';
SET LOCAL ROLE anon;
DO $test$
BEGIN
  IF (current_user='anon' AND auth.uid() IS NULL AND current_setting('request.jwt.claims')::jsonb='{"role":"anon"}'::jsonb) IS NOT TRUE THEN RAISE EXCEPTION 'Identity anon' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    PERFORM 1 FROM public.business_staff_counters;
    RAISE EXCEPTION 'Unexpected success: PERFORM 1 FROM' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;
  BEGIN
    PERFORM 1 FROM public.employees;
    RAISE EXCEPTION 'Unexpected success: PERFORM 1 FROM' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;
  BEGIN
    PERFORM 1 FROM public.employee_compensation;
    RAISE EXCEPTION 'Unexpected success: PERFORM 1 FROM' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;
  BEGIN
    PERFORM 1 FROM public.attendance_entries;
    RAISE EXCEPTION 'Unexpected success: PERFORM 1 FROM' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;
  BEGIN
    PERFORM 1 FROM public.attendance_day_marks;
    RAISE EXCEPTION 'Unexpected success: PERFORM 1 FROM' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;
  BEGIN
    PERFORM 1 FROM public.payroll_runs;
    RAISE EXCEPTION 'Unexpected success: PERFORM 1 FROM' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;
  BEGIN
    PERFORM 1 FROM public.payroll_lines;
    RAISE EXCEPTION 'Unexpected success: PERFORM 1 FROM' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;
  BEGIN
    PERFORM 1 FROM public.payroll_line_segments;
    RAISE EXCEPTION 'Unexpected success: PERFORM 1 FROM' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;
  BEGIN
    PERFORM 1 FROM public.payroll_adjustments;
    RAISE EXCEPTION 'Unexpected success: PERFORM 1 FROM' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;
  BEGIN
    PERFORM 1 FROM public.salary_payments;
    RAISE EXCEPTION 'Unexpected success: PERFORM 1 FROM' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;
  BEGIN
    PERFORM 1 FROM public.salary_payment_reversals;
    RAISE EXCEPTION 'Unexpected success: PERFORM 1 FROM' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;
  BEGIN
    PERFORM 1 FROM public.staff_expenses;
    RAISE EXCEPTION 'Unexpected success: PERFORM 1 FROM' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;
  BEGIN
    PERFORM 1 FROM public.business_expense_refunds;
    RAISE EXCEPTION 'Unexpected success: PERFORM 1 FROM' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;
  BEGIN
    PERFORM 1 FROM public.reimbursement_payments;
    RAISE EXCEPTION 'Unexpected success: PERFORM 1 FROM' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;
  BEGIN
    PERFORM 1 FROM public.reimbursement_payment_reversals;
    RAISE EXCEPTION 'Unexpected success: PERFORM 1 FROM' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;
  BEGIN
    PERFORM 1 FROM public.v_employee_compensation_effective;
    RAISE EXCEPTION 'Unexpected success: PERFORM 1 FROM' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;
  BEGIN
    PERFORM 1 FROM public.v_payroll_employee_balances;
    RAISE EXCEPTION 'Unexpected success: PERFORM 1 FROM' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;
  BEGIN
    PERFORM 1 FROM public.v_staff_expense_balances;
    RAISE EXCEPTION 'Unexpected success: PERFORM 1 FROM' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;
  BEGIN
    PERFORM 1 FROM public.v_attendance_day_conflicts;
    RAISE EXCEPTION 'Unexpected success: PERFORM 1 FROM' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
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
    PERFORM 1 FROM public.business_staff_counters;
    RAISE EXCEPTION 'Unexpected success: PERFORM 1 FROM' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;
  IF ((SELECT count(*)=3 AND count(DISTINCT business_id)=3 FROM public.employees)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 5 employees' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=3 AND count(DISTINCT business_id)=3 FROM public.employee_compensation)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 5 employee_compensation' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=3 AND count(DISTINCT business_id)=3 FROM public.attendance_entries)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 5 attendance_entries' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=3 AND count(DISTINCT business_id)=3 FROM public.attendance_day_marks)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 5 attendance_day_marks' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=3 AND count(DISTINCT business_id)=3 FROM public.payroll_runs)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 5 payroll_runs' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=3 AND count(DISTINCT business_id)=3 FROM public.payroll_lines)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 5 payroll_lines' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=3 AND count(DISTINCT business_id)=3 FROM public.payroll_line_segments)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 5 payroll_line_segments' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=3 AND count(DISTINCT business_id)=3 FROM public.payroll_adjustments)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 5 payroll_adjustments' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=3 AND count(DISTINCT business_id)=3 FROM public.salary_payments)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 5 salary_payments' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=3 AND count(DISTINCT business_id)=3 FROM public.salary_payment_reversals)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 5 salary_payment_reversals' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=6 AND count(DISTINCT business_id)=3 FROM public.staff_expenses)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 5 staff_expenses' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=3 AND count(DISTINCT business_id)=3 FROM public.business_expense_refunds)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 5 business_expense_refunds' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=3 AND count(DISTINCT business_id)=3 FROM public.reimbursement_payments)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 5 reimbursement_payments' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=3 AND count(DISTINCT business_id)=3 FROM public.reimbursement_payment_reversals)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 5 reimbursement_payment_reversals' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    PERFORM 1 FROM public.v_employee_compensation_effective;
    RAISE EXCEPTION 'Unexpected success: PERFORM 1 FROM' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;
  BEGIN
    PERFORM 1 FROM public.v_payroll_employee_balances;
    RAISE EXCEPTION 'Unexpected success: PERFORM 1 FROM' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;
  BEGIN
    PERFORM 1 FROM public.v_staff_expense_balances;
    RAISE EXCEPTION 'Unexpected success: PERFORM 1 FROM' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;
  BEGIN
    PERFORM 1 FROM public.v_attendance_day_conflicts;
    RAISE EXCEPTION 'Unexpected success: PERFORM 1 FROM' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{}';
SET LOCAL ROLE authenticated;
DO $test$
BEGIN
  IF (current_user='authenticated' AND auth.uid() IS NULL AND current_setting('request.jwt.claims')::jsonb='{}'::jsonb) IS NOT TRUE THEN RAISE EXCEPTION 'Identity authenticated' USING ERRCODE = 'P0004'; END IF;
  IF (public.is_business_owner('9a1e5100-0000-4000-8000-000000000201') IS FALSE) IS NOT TRUE THEN RAISE EXCEPTION 'Negative ownership 6/201' USING ERRCODE = 'P0004'; END IF;
  IF (public.is_business_owner('9a1e5100-0000-4000-8000-000000000202') IS FALSE) IS NOT TRUE THEN RAISE EXCEPTION 'Negative ownership 6/202' USING ERRCODE = 'P0004'; END IF;
  IF (public.is_business_owner('9a1e5100-0000-4000-8000-000000000203') IS FALSE) IS NOT TRUE THEN RAISE EXCEPTION 'Negative ownership 6/203' USING ERRCODE = 'P0004'; END IF;
  IF (public.is_business_owner('9a1e5100-0000-4000-8000-000000000299') IS FALSE) IS NOT TRUE THEN RAISE EXCEPTION 'Negative ownership 6/299' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    PERFORM 1 FROM public.business_staff_counters;
    RAISE EXCEPTION 'Unexpected success: PERFORM 1 FROM' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;
  IF ((SELECT count(*)=0 FROM public.employees)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 6 employees' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.employee_compensation)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 6 employee_compensation' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.attendance_entries)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 6 attendance_entries' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.attendance_day_marks)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 6 attendance_day_marks' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.payroll_runs)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 6 payroll_runs' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.payroll_lines)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 6 payroll_lines' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.payroll_line_segments)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 6 payroll_line_segments' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.payroll_adjustments)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 6 payroll_adjustments' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.salary_payments)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 6 salary_payments' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.salary_payment_reversals)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 6 salary_payment_reversals' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.staff_expenses)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 6 staff_expenses' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.business_expense_refunds)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 6 business_expense_refunds' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.reimbursement_payments)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 6 reimbursement_payments' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.reimbursement_payment_reversals)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 6 reimbursement_payment_reversals' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.v_employee_compensation_effective)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 6 v_employee_compensation_effective' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.v_payroll_employee_balances)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 6 v_payroll_employee_balances' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.v_staff_expense_balances)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 6 v_staff_expense_balances' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=0 FROM public.v_attendance_day_conflicts)) IS NOT TRUE THEN RAISE EXCEPTION 'Visibility 6 v_attendance_day_conflicts' USING ERRCODE = 'P0004'; END IF;
END;
$test$;

RESET ROLE;
RESET ROLE;
SET LOCAL request.jwt.claims = '{}';
DO $test$
BEGIN
  RAISE NOTICE 'PASS FILE B02_visibility';
END;
$test$;

