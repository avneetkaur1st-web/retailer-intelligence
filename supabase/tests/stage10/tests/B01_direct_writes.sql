-- B01_direct_writes | Stage 10 draft only. Runner supplies fixtures and rolls back.
DO $test$
BEGIN
  IF (current_setting('rtest.stage10_mode',true) = 'draft' AND current_setting('rtest.harness_txid',true)=txid_current()::text AND now() < statement_timestamp() AND current_user='postgres') IS NOT TRUE THEN RAISE EXCEPTION 'Requires draft harness' USING ERRCODE = 'P0004'; END IF;
END;
$test$;

-- Probe valid inserts in dependency order. The same payload then seeds the target as postgres.
-- service_role uses empty claims because the shared checker only accepts anon/authenticated JWT roles.
SET LOCAL request.jwt.claims = '{"sub":"9a1e5100-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $test$
BEGIN
  IF (current_user='authenticated' AND auth.uid() ='9a1e5100-0000-4000-8000-000000000101' AND current_setting('request.jwt.claims')::jsonb='{"sub":"9a1e5100-0000-4000-8000-000000000101","role":"authenticated"}'::jsonb) IS NOT TRUE THEN RAISE EXCEPTION 'Identity authenticated' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    INSERT INTO public.business_staff_counters (business_id)
      VALUES ('9a1e5100-0000-4000-8000-000000000201');
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.business_staff_counters' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.employees (id,business_id,employee_seq,employee_code,full_name,designation,joined_on,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000301','9a1e5100-0000-4000-8000-000000000201',1,'EMP-000001','Sample','Clerk','2026-01-01','9a1e5100-0000-4000-8000-000000000104',1,gen_random_uuid(),repeat('a',64));
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.employees' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.payroll_runs (id,business_id,period_month,calculation_version,fingerprint,employee_count,total_base,total_deductions,total_net_payable)
      VALUES ('9a1e5100-0000-4000-8000-000000000303','9a1e5100-0000-4000-8000-000000000201','2026-01-01',1,repeat('a',64),1,100,0,100);
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.payroll_runs' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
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
    INSERT INTO public.business_staff_counters (business_id)
      VALUES ('9a1e5100-0000-4000-8000-000000000201');
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.business_staff_counters' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.employees (id,business_id,employee_seq,employee_code,full_name,designation,joined_on,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000301','9a1e5100-0000-4000-8000-000000000201',1,'EMP-000001','Sample','Clerk','2026-01-01','9a1e5100-0000-4000-8000-000000000104',1,gen_random_uuid(),repeat('a',64));
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.employees' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.payroll_runs (id,business_id,period_month,calculation_version,fingerprint,employee_count,total_base,total_deductions,total_net_payable)
      VALUES ('9a1e5100-0000-4000-8000-000000000303','9a1e5100-0000-4000-8000-000000000201','2026-01-01',1,repeat('a',64),1,100,0,100);
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.payroll_runs' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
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
    INSERT INTO public.business_staff_counters (business_id)
      VALUES ('9a1e5100-0000-4000-8000-000000000201');
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.business_staff_counters' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.employees (id,business_id,employee_seq,employee_code,full_name,designation,joined_on,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000301','9a1e5100-0000-4000-8000-000000000201',1,'EMP-000001','Sample','Clerk','2026-01-01','9a1e5100-0000-4000-8000-000000000104',1,gen_random_uuid(),repeat('a',64));
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.employees' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.payroll_runs (id,business_id,period_month,calculation_version,fingerprint,employee_count,total_base,total_deductions,total_net_payable)
      VALUES ('9a1e5100-0000-4000-8000-000000000303','9a1e5100-0000-4000-8000-000000000201','2026-01-01',1,repeat('a',64),1,100,0,100);
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.payroll_runs' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{}';
DO $test$
BEGIN
  INSERT INTO public.business_staff_counters (business_id)
      VALUES ('9a1e5100-0000-4000-8000-000000000201');
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: INSERT INTO' USING ERRCODE = 'P0004'; END IF;
  INSERT INTO public.employees (id,business_id,employee_seq,employee_code,full_name,designation,joined_on,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000301','9a1e5100-0000-4000-8000-000000000201',1,'EMP-000001','Sample','Clerk','2026-01-01','9a1e5100-0000-4000-8000-000000000104',1,gen_random_uuid(),repeat('a',64));
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: INSERT INTO' USING ERRCODE = 'P0004'; END IF;
  INSERT INTO public.payroll_runs (id,business_id,period_month,calculation_version,fingerprint,employee_count,total_base,total_deductions,total_net_payable)
      VALUES ('9a1e5100-0000-4000-8000-000000000303','9a1e5100-0000-4000-8000-000000000201','2026-01-01',1,repeat('a',64),1,100,0,100);
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: INSERT INTO' USING ERRCODE = 'P0004'; END IF;
END;
$test$;

SET LOCAL request.jwt.claims = '{"sub":"9a1e5100-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $test$
BEGIN
  IF (current_user='authenticated' AND auth.uid() ='9a1e5100-0000-4000-8000-000000000101' AND current_setting('request.jwt.claims')::jsonb='{"sub":"9a1e5100-0000-4000-8000-000000000101","role":"authenticated"}'::jsonb) IS NOT TRUE THEN RAISE EXCEPTION 'Identity authenticated' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    INSERT INTO public.employee_compensation (id,business_id,employee_id,effective_from,revision,kind,monthly_salary,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000302','9a1e5100-0000-4000-8000-000000000201','9a1e5100-0000-4000-8000-000000000301','2026-01-01',1,'set',100,'9a1e5100-0000-4000-8000-000000000104',2,gen_random_uuid(),repeat('a',64));
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.employee_compensation' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.attendance_entries (business_id,employee_id,started_at,work_date,source,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000201','9a1e5100-0000-4000-8000-000000000301','2026-01-01 09:00+05:30','2026-01-01','clock','9a1e5100-0000-4000-8000-000000000104',3,gen_random_uuid(),repeat('a',64));
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.attendance_entries' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.attendance_day_marks (business_id,employee_id,work_date,revision,mark,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000201','9a1e5100-0000-4000-8000-000000000301','2026-01-01',1,'absent_unpaid','9a1e5100-0000-4000-8000-000000000104',4,gen_random_uuid(),repeat('a',64));
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.attendance_day_marks' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.payroll_lines (id,business_id,payroll_run_id,employee_id,employee_code_snapshot,employee_name_snapshot,designation_snapshot,joined_on_snapshot,days_in_month,eligible_from,eligible_to,eligible_days,absent_unpaid_days,base_amount,attendance_deduction,net_payable)
      VALUES ('9a1e5100-0000-4000-8000-000000000304','9a1e5100-0000-4000-8000-000000000201','9a1e5100-0000-4000-8000-000000000303','9a1e5100-0000-4000-8000-000000000301','EMP-000001','Sample','Clerk','2026-01-01',31,'2026-01-01','2026-01-31',31,0,100,0,100);
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.payroll_lines' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.payroll_adjustments (business_id,payroll_run_id,employee_id,amount,recognized_on,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000201','9a1e5100-0000-4000-8000-000000000303','9a1e5100-0000-4000-8000-000000000301',5,'2026-01-01','9a1e5100-0000-4000-8000-000000000104',5,gen_random_uuid(),repeat('a',64));
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.payroll_adjustments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.salary_payments (id,business_id,payment_seq,payment_number,payroll_run_id,employee_id,amount,paid_at,method,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000305','9a1e5100-0000-4000-8000-000000000201',1,'PAY-000001','9a1e5100-0000-4000-8000-000000000303','9a1e5100-0000-4000-8000-000000000301',10,'2026-01-01 09:00+05:30','cash','9a1e5100-0000-4000-8000-000000000104',6,gen_random_uuid(),repeat('a',64));
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.salary_payments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.staff_expenses (id,business_id,expense_seq,expense_number,employee_id,category,funding,amount,recognition_date,approval_status,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000306','9a1e5100-0000-4000-8000-000000000201',1,'EXP-000001','9a1e5100-0000-4000-8000-000000000301','travel','employee_paid_reimbursable',10,'2026-01-01','pending','9a1e5100-0000-4000-8000-000000000104',8,gen_random_uuid(),repeat('a',64));
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.staff_expenses' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.staff_expenses (id,business_id,expense_seq,expense_number,category,funding,amount,recognition_date,approval_status,business_paid_at,business_payment_method,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000307','9a1e5100-0000-4000-8000-000000000201',2,'EXP-000002','travel','business_paid',10,'2026-01-01','not_required','2026-01-01 09:00+05:30','cash','9a1e5100-0000-4000-8000-000000000104',9,gen_random_uuid(),repeat('a',64));
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.staff_expenses' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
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
    INSERT INTO public.employee_compensation (id,business_id,employee_id,effective_from,revision,kind,monthly_salary,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000302','9a1e5100-0000-4000-8000-000000000201','9a1e5100-0000-4000-8000-000000000301','2026-01-01',1,'set',100,'9a1e5100-0000-4000-8000-000000000104',2,gen_random_uuid(),repeat('a',64));
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.employee_compensation' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.attendance_entries (business_id,employee_id,started_at,work_date,source,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000201','9a1e5100-0000-4000-8000-000000000301','2026-01-01 09:00+05:30','2026-01-01','clock','9a1e5100-0000-4000-8000-000000000104',3,gen_random_uuid(),repeat('a',64));
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.attendance_entries' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.attendance_day_marks (business_id,employee_id,work_date,revision,mark,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000201','9a1e5100-0000-4000-8000-000000000301','2026-01-01',1,'absent_unpaid','9a1e5100-0000-4000-8000-000000000104',4,gen_random_uuid(),repeat('a',64));
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.attendance_day_marks' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.payroll_lines (id,business_id,payroll_run_id,employee_id,employee_code_snapshot,employee_name_snapshot,designation_snapshot,joined_on_snapshot,days_in_month,eligible_from,eligible_to,eligible_days,absent_unpaid_days,base_amount,attendance_deduction,net_payable)
      VALUES ('9a1e5100-0000-4000-8000-000000000304','9a1e5100-0000-4000-8000-000000000201','9a1e5100-0000-4000-8000-000000000303','9a1e5100-0000-4000-8000-000000000301','EMP-000001','Sample','Clerk','2026-01-01',31,'2026-01-01','2026-01-31',31,0,100,0,100);
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.payroll_lines' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.payroll_adjustments (business_id,payroll_run_id,employee_id,amount,recognized_on,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000201','9a1e5100-0000-4000-8000-000000000303','9a1e5100-0000-4000-8000-000000000301',5,'2026-01-01','9a1e5100-0000-4000-8000-000000000104',5,gen_random_uuid(),repeat('a',64));
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.payroll_adjustments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.salary_payments (id,business_id,payment_seq,payment_number,payroll_run_id,employee_id,amount,paid_at,method,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000305','9a1e5100-0000-4000-8000-000000000201',1,'PAY-000001','9a1e5100-0000-4000-8000-000000000303','9a1e5100-0000-4000-8000-000000000301',10,'2026-01-01 09:00+05:30','cash','9a1e5100-0000-4000-8000-000000000104',6,gen_random_uuid(),repeat('a',64));
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.salary_payments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.staff_expenses (id,business_id,expense_seq,expense_number,employee_id,category,funding,amount,recognition_date,approval_status,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000306','9a1e5100-0000-4000-8000-000000000201',1,'EXP-000001','9a1e5100-0000-4000-8000-000000000301','travel','employee_paid_reimbursable',10,'2026-01-01','pending','9a1e5100-0000-4000-8000-000000000104',8,gen_random_uuid(),repeat('a',64));
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.staff_expenses' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.staff_expenses (id,business_id,expense_seq,expense_number,category,funding,amount,recognition_date,approval_status,business_paid_at,business_payment_method,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000307','9a1e5100-0000-4000-8000-000000000201',2,'EXP-000002','travel','business_paid',10,'2026-01-01','not_required','2026-01-01 09:00+05:30','cash','9a1e5100-0000-4000-8000-000000000104',9,gen_random_uuid(),repeat('a',64));
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.staff_expenses' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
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
    INSERT INTO public.employee_compensation (id,business_id,employee_id,effective_from,revision,kind,monthly_salary,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000302','9a1e5100-0000-4000-8000-000000000201','9a1e5100-0000-4000-8000-000000000301','2026-01-01',1,'set',100,'9a1e5100-0000-4000-8000-000000000104',2,gen_random_uuid(),repeat('a',64));
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.employee_compensation' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.attendance_entries (business_id,employee_id,started_at,work_date,source,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000201','9a1e5100-0000-4000-8000-000000000301','2026-01-01 09:00+05:30','2026-01-01','clock','9a1e5100-0000-4000-8000-000000000104',3,gen_random_uuid(),repeat('a',64));
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.attendance_entries' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.attendance_day_marks (business_id,employee_id,work_date,revision,mark,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000201','9a1e5100-0000-4000-8000-000000000301','2026-01-01',1,'absent_unpaid','9a1e5100-0000-4000-8000-000000000104',4,gen_random_uuid(),repeat('a',64));
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.attendance_day_marks' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.payroll_lines (id,business_id,payroll_run_id,employee_id,employee_code_snapshot,employee_name_snapshot,designation_snapshot,joined_on_snapshot,days_in_month,eligible_from,eligible_to,eligible_days,absent_unpaid_days,base_amount,attendance_deduction,net_payable)
      VALUES ('9a1e5100-0000-4000-8000-000000000304','9a1e5100-0000-4000-8000-000000000201','9a1e5100-0000-4000-8000-000000000303','9a1e5100-0000-4000-8000-000000000301','EMP-000001','Sample','Clerk','2026-01-01',31,'2026-01-01','2026-01-31',31,0,100,0,100);
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.payroll_lines' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.payroll_adjustments (business_id,payroll_run_id,employee_id,amount,recognized_on,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000201','9a1e5100-0000-4000-8000-000000000303','9a1e5100-0000-4000-8000-000000000301',5,'2026-01-01','9a1e5100-0000-4000-8000-000000000104',5,gen_random_uuid(),repeat('a',64));
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.payroll_adjustments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.salary_payments (id,business_id,payment_seq,payment_number,payroll_run_id,employee_id,amount,paid_at,method,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000305','9a1e5100-0000-4000-8000-000000000201',1,'PAY-000001','9a1e5100-0000-4000-8000-000000000303','9a1e5100-0000-4000-8000-000000000301',10,'2026-01-01 09:00+05:30','cash','9a1e5100-0000-4000-8000-000000000104',6,gen_random_uuid(),repeat('a',64));
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.salary_payments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.staff_expenses (id,business_id,expense_seq,expense_number,employee_id,category,funding,amount,recognition_date,approval_status,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000306','9a1e5100-0000-4000-8000-000000000201',1,'EXP-000001','9a1e5100-0000-4000-8000-000000000301','travel','employee_paid_reimbursable',10,'2026-01-01','pending','9a1e5100-0000-4000-8000-000000000104',8,gen_random_uuid(),repeat('a',64));
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.staff_expenses' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.staff_expenses (id,business_id,expense_seq,expense_number,category,funding,amount,recognition_date,approval_status,business_paid_at,business_payment_method,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000307','9a1e5100-0000-4000-8000-000000000201',2,'EXP-000002','travel','business_paid',10,'2026-01-01','not_required','2026-01-01 09:00+05:30','cash','9a1e5100-0000-4000-8000-000000000104',9,gen_random_uuid(),repeat('a',64));
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.staff_expenses' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{}';
DO $test$
BEGIN
  INSERT INTO public.employee_compensation (id,business_id,employee_id,effective_from,revision,kind,monthly_salary,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000302','9a1e5100-0000-4000-8000-000000000201','9a1e5100-0000-4000-8000-000000000301','2026-01-01',1,'set',100,'9a1e5100-0000-4000-8000-000000000104',2,gen_random_uuid(),repeat('a',64));
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: INSERT INTO' USING ERRCODE = 'P0004'; END IF;
  INSERT INTO public.attendance_entries (business_id,employee_id,started_at,work_date,source,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000201','9a1e5100-0000-4000-8000-000000000301','2026-01-01 09:00+05:30','2026-01-01','clock','9a1e5100-0000-4000-8000-000000000104',3,gen_random_uuid(),repeat('a',64));
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: INSERT INTO' USING ERRCODE = 'P0004'; END IF;
  INSERT INTO public.attendance_day_marks (business_id,employee_id,work_date,revision,mark,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000201','9a1e5100-0000-4000-8000-000000000301','2026-01-01',1,'absent_unpaid','9a1e5100-0000-4000-8000-000000000104',4,gen_random_uuid(),repeat('a',64));
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: INSERT INTO' USING ERRCODE = 'P0004'; END IF;
  INSERT INTO public.payroll_lines (id,business_id,payroll_run_id,employee_id,employee_code_snapshot,employee_name_snapshot,designation_snapshot,joined_on_snapshot,days_in_month,eligible_from,eligible_to,eligible_days,absent_unpaid_days,base_amount,attendance_deduction,net_payable)
      VALUES ('9a1e5100-0000-4000-8000-000000000304','9a1e5100-0000-4000-8000-000000000201','9a1e5100-0000-4000-8000-000000000303','9a1e5100-0000-4000-8000-000000000301','EMP-000001','Sample','Clerk','2026-01-01',31,'2026-01-01','2026-01-31',31,0,100,0,100);
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: INSERT INTO' USING ERRCODE = 'P0004'; END IF;
  INSERT INTO public.payroll_adjustments (business_id,payroll_run_id,employee_id,amount,recognized_on,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000201','9a1e5100-0000-4000-8000-000000000303','9a1e5100-0000-4000-8000-000000000301',5,'2026-01-01','9a1e5100-0000-4000-8000-000000000104',5,gen_random_uuid(),repeat('a',64));
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: INSERT INTO' USING ERRCODE = 'P0004'; END IF;
  INSERT INTO public.salary_payments (id,business_id,payment_seq,payment_number,payroll_run_id,employee_id,amount,paid_at,method,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000305','9a1e5100-0000-4000-8000-000000000201',1,'PAY-000001','9a1e5100-0000-4000-8000-000000000303','9a1e5100-0000-4000-8000-000000000301',10,'2026-01-01 09:00+05:30','cash','9a1e5100-0000-4000-8000-000000000104',6,gen_random_uuid(),repeat('a',64));
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: INSERT INTO' USING ERRCODE = 'P0004'; END IF;
  INSERT INTO public.staff_expenses (id,business_id,expense_seq,expense_number,employee_id,category,funding,amount,recognition_date,approval_status,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000306','9a1e5100-0000-4000-8000-000000000201',1,'EXP-000001','9a1e5100-0000-4000-8000-000000000301','travel','employee_paid_reimbursable',10,'2026-01-01','pending','9a1e5100-0000-4000-8000-000000000104',8,gen_random_uuid(),repeat('a',64));
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: INSERT INTO' USING ERRCODE = 'P0004'; END IF;
  INSERT INTO public.staff_expenses (id,business_id,expense_seq,expense_number,category,funding,amount,recognition_date,approval_status,business_paid_at,business_payment_method,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000307','9a1e5100-0000-4000-8000-000000000201',2,'EXP-000002','travel','business_paid',10,'2026-01-01','not_required','2026-01-01 09:00+05:30','cash','9a1e5100-0000-4000-8000-000000000104',9,gen_random_uuid(),repeat('a',64));
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: INSERT INTO' USING ERRCODE = 'P0004'; END IF;
END;
$test$;

SET LOCAL request.jwt.claims = '{"sub":"9a1e5100-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $test$
BEGIN
  IF (current_user='authenticated' AND auth.uid() ='9a1e5100-0000-4000-8000-000000000101' AND current_setting('request.jwt.claims')::jsonb='{"sub":"9a1e5100-0000-4000-8000-000000000101","role":"authenticated"}'::jsonb) IS NOT TRUE THEN RAISE EXCEPTION 'Identity authenticated' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    INSERT INTO public.payroll_line_segments (business_id,payroll_line_id,employee_id,segment_no,compensation_id,compensation_revision,monthly_salary,deductions_enabled,segment_from,segment_to,days,absent_unpaid_days,base_numerator,deduction_numerator)
      VALUES ('9a1e5100-0000-4000-8000-000000000201','9a1e5100-0000-4000-8000-000000000304','9a1e5100-0000-4000-8000-000000000301',1,'9a1e5100-0000-4000-8000-000000000302',1,100,false,'2026-01-01','2026-01-31',31,0,3100,0);
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.payroll_line_segments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.salary_payment_reversals (business_id,reversal_seq,reversal_number,salary_payment_id,amount,reversed_at,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000201',1,'REV-000001','9a1e5100-0000-4000-8000-000000000305',10,'2026-01-01 09:00+05:30','9a1e5100-0000-4000-8000-000000000104',7,gen_random_uuid(),repeat('a',64));
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.salary_payment_reversals' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.business_expense_refunds (business_id,refund_seq,refund_number,staff_expense_id,amount,refunded_at,method,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000201',1,'ERF-000001','9a1e5100-0000-4000-8000-000000000307',2,'2026-01-01 09:00+05:30','cash','9a1e5100-0000-4000-8000-000000000104',10,gen_random_uuid(),repeat('a',64));
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.business_expense_refunds' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.reimbursement_payments (id,business_id,reimbursement_seq,reimbursement_number,staff_expense_id,amount,paid_at,method,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000308','9a1e5100-0000-4000-8000-000000000201',1,'RMB-000001','9a1e5100-0000-4000-8000-000000000306',4,'2026-01-01 09:00+05:30','cash','9a1e5100-0000-4000-8000-000000000104',11,gen_random_uuid(),repeat('a',64));
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.reimbursement_payments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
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
    INSERT INTO public.payroll_line_segments (business_id,payroll_line_id,employee_id,segment_no,compensation_id,compensation_revision,monthly_salary,deductions_enabled,segment_from,segment_to,days,absent_unpaid_days,base_numerator,deduction_numerator)
      VALUES ('9a1e5100-0000-4000-8000-000000000201','9a1e5100-0000-4000-8000-000000000304','9a1e5100-0000-4000-8000-000000000301',1,'9a1e5100-0000-4000-8000-000000000302',1,100,false,'2026-01-01','2026-01-31',31,0,3100,0);
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.payroll_line_segments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.salary_payment_reversals (business_id,reversal_seq,reversal_number,salary_payment_id,amount,reversed_at,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000201',1,'REV-000001','9a1e5100-0000-4000-8000-000000000305',10,'2026-01-01 09:00+05:30','9a1e5100-0000-4000-8000-000000000104',7,gen_random_uuid(),repeat('a',64));
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.salary_payment_reversals' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.business_expense_refunds (business_id,refund_seq,refund_number,staff_expense_id,amount,refunded_at,method,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000201',1,'ERF-000001','9a1e5100-0000-4000-8000-000000000307',2,'2026-01-01 09:00+05:30','cash','9a1e5100-0000-4000-8000-000000000104',10,gen_random_uuid(),repeat('a',64));
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.business_expense_refunds' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.reimbursement_payments (id,business_id,reimbursement_seq,reimbursement_number,staff_expense_id,amount,paid_at,method,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000308','9a1e5100-0000-4000-8000-000000000201',1,'RMB-000001','9a1e5100-0000-4000-8000-000000000306',4,'2026-01-01 09:00+05:30','cash','9a1e5100-0000-4000-8000-000000000104',11,gen_random_uuid(),repeat('a',64));
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.reimbursement_payments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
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
    INSERT INTO public.payroll_line_segments (business_id,payroll_line_id,employee_id,segment_no,compensation_id,compensation_revision,monthly_salary,deductions_enabled,segment_from,segment_to,days,absent_unpaid_days,base_numerator,deduction_numerator)
      VALUES ('9a1e5100-0000-4000-8000-000000000201','9a1e5100-0000-4000-8000-000000000304','9a1e5100-0000-4000-8000-000000000301',1,'9a1e5100-0000-4000-8000-000000000302',1,100,false,'2026-01-01','2026-01-31',31,0,3100,0);
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.payroll_line_segments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.salary_payment_reversals (business_id,reversal_seq,reversal_number,salary_payment_id,amount,reversed_at,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000201',1,'REV-000001','9a1e5100-0000-4000-8000-000000000305',10,'2026-01-01 09:00+05:30','9a1e5100-0000-4000-8000-000000000104',7,gen_random_uuid(),repeat('a',64));
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.salary_payment_reversals' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.business_expense_refunds (business_id,refund_seq,refund_number,staff_expense_id,amount,refunded_at,method,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000201',1,'ERF-000001','9a1e5100-0000-4000-8000-000000000307',2,'2026-01-01 09:00+05:30','cash','9a1e5100-0000-4000-8000-000000000104',10,gen_random_uuid(),repeat('a',64));
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.business_expense_refunds' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.reimbursement_payments (id,business_id,reimbursement_seq,reimbursement_number,staff_expense_id,amount,paid_at,method,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000308','9a1e5100-0000-4000-8000-000000000201',1,'RMB-000001','9a1e5100-0000-4000-8000-000000000306',4,'2026-01-01 09:00+05:30','cash','9a1e5100-0000-4000-8000-000000000104',11,gen_random_uuid(),repeat('a',64));
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.reimbursement_payments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{}';
DO $test$
BEGIN
  INSERT INTO public.payroll_line_segments (business_id,payroll_line_id,employee_id,segment_no,compensation_id,compensation_revision,monthly_salary,deductions_enabled,segment_from,segment_to,days,absent_unpaid_days,base_numerator,deduction_numerator)
      VALUES ('9a1e5100-0000-4000-8000-000000000201','9a1e5100-0000-4000-8000-000000000304','9a1e5100-0000-4000-8000-000000000301',1,'9a1e5100-0000-4000-8000-000000000302',1,100,false,'2026-01-01','2026-01-31',31,0,3100,0);
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: INSERT INTO' USING ERRCODE = 'P0004'; END IF;
  INSERT INTO public.salary_payment_reversals (business_id,reversal_seq,reversal_number,salary_payment_id,amount,reversed_at,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000201',1,'REV-000001','9a1e5100-0000-4000-8000-000000000305',10,'2026-01-01 09:00+05:30','9a1e5100-0000-4000-8000-000000000104',7,gen_random_uuid(),repeat('a',64));
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: INSERT INTO' USING ERRCODE = 'P0004'; END IF;
  INSERT INTO public.business_expense_refunds (business_id,refund_seq,refund_number,staff_expense_id,amount,refunded_at,method,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000201',1,'ERF-000001','9a1e5100-0000-4000-8000-000000000307',2,'2026-01-01 09:00+05:30','cash','9a1e5100-0000-4000-8000-000000000104',10,gen_random_uuid(),repeat('a',64));
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: INSERT INTO' USING ERRCODE = 'P0004'; END IF;
  INSERT INTO public.reimbursement_payments (id,business_id,reimbursement_seq,reimbursement_number,staff_expense_id,amount,paid_at,method,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000308','9a1e5100-0000-4000-8000-000000000201',1,'RMB-000001','9a1e5100-0000-4000-8000-000000000306',4,'2026-01-01 09:00+05:30','cash','9a1e5100-0000-4000-8000-000000000104',11,gen_random_uuid(),repeat('a',64));
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: INSERT INTO' USING ERRCODE = 'P0004'; END IF;
END;
$test$;

SET LOCAL request.jwt.claims = '{"sub":"9a1e5100-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $test$
BEGIN
  IF (current_user='authenticated' AND auth.uid() ='9a1e5100-0000-4000-8000-000000000101' AND current_setting('request.jwt.claims')::jsonb='{"sub":"9a1e5100-0000-4000-8000-000000000101","role":"authenticated"}'::jsonb) IS NOT TRUE THEN RAISE EXCEPTION 'Identity authenticated' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    INSERT INTO public.reimbursement_payment_reversals (business_id,reversal_seq,reversal_number,reimbursement_payment_id,amount,reversed_at,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000201',1,'RRV-000001','9a1e5100-0000-4000-8000-000000000308',4,'2026-01-01 09:00+05:30','9a1e5100-0000-4000-8000-000000000104',12,gen_random_uuid(),repeat('a',64));
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.reimbursement_payment_reversals' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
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
    INSERT INTO public.reimbursement_payment_reversals (business_id,reversal_seq,reversal_number,reimbursement_payment_id,amount,reversed_at,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000201',1,'RRV-000001','9a1e5100-0000-4000-8000-000000000308',4,'2026-01-01 09:00+05:30','9a1e5100-0000-4000-8000-000000000104',12,gen_random_uuid(),repeat('a',64));
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.reimbursement_payment_reversals' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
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
    INSERT INTO public.reimbursement_payment_reversals (business_id,reversal_seq,reversal_number,reimbursement_payment_id,amount,reversed_at,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000201',1,'RRV-000001','9a1e5100-0000-4000-8000-000000000308',4,'2026-01-01 09:00+05:30','9a1e5100-0000-4000-8000-000000000104',12,gen_random_uuid(),repeat('a',64));
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.reimbursement_payment_reversals' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{}';
DO $test$
BEGIN
  INSERT INTO public.reimbursement_payment_reversals (business_id,reversal_seq,reversal_number,reimbursement_payment_id,amount,reversed_at,created_by,ledger_seq,idempotency_key,request_fingerprint)
      VALUES ('9a1e5100-0000-4000-8000-000000000201',1,'RRV-000001','9a1e5100-0000-4000-8000-000000000308',4,'2026-01-01 09:00+05:30','9a1e5100-0000-4000-8000-000000000104',12,gen_random_uuid(),repeat('a',64));
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: INSERT INTO' USING ERRCODE = 'P0004'; END IF;
END;
$test$;

DO $test$
BEGIN
  IF (EXISTS (SELECT FROM public.business_staff_counters)) IS NOT TRUE THEN RAISE EXCEPTION 'Unseeded business_staff_counters' USING ERRCODE = 'P0004'; END IF;
  IF (EXISTS (SELECT FROM public.employees)) IS NOT TRUE THEN RAISE EXCEPTION 'Unseeded employees' USING ERRCODE = 'P0004'; END IF;
  IF (EXISTS (SELECT FROM public.employee_compensation)) IS NOT TRUE THEN RAISE EXCEPTION 'Unseeded employee_compensation' USING ERRCODE = 'P0004'; END IF;
  IF (EXISTS (SELECT FROM public.attendance_entries)) IS NOT TRUE THEN RAISE EXCEPTION 'Unseeded attendance_entries' USING ERRCODE = 'P0004'; END IF;
  IF (EXISTS (SELECT FROM public.attendance_day_marks)) IS NOT TRUE THEN RAISE EXCEPTION 'Unseeded attendance_day_marks' USING ERRCODE = 'P0004'; END IF;
  IF (EXISTS (SELECT FROM public.payroll_runs)) IS NOT TRUE THEN RAISE EXCEPTION 'Unseeded payroll_runs' USING ERRCODE = 'P0004'; END IF;
  IF (EXISTS (SELECT FROM public.payroll_lines)) IS NOT TRUE THEN RAISE EXCEPTION 'Unseeded payroll_lines' USING ERRCODE = 'P0004'; END IF;
  IF (EXISTS (SELECT FROM public.payroll_line_segments)) IS NOT TRUE THEN RAISE EXCEPTION 'Unseeded payroll_line_segments' USING ERRCODE = 'P0004'; END IF;
  IF (EXISTS (SELECT FROM public.payroll_adjustments)) IS NOT TRUE THEN RAISE EXCEPTION 'Unseeded payroll_adjustments' USING ERRCODE = 'P0004'; END IF;
  IF (EXISTS (SELECT FROM public.salary_payments)) IS NOT TRUE THEN RAISE EXCEPTION 'Unseeded salary_payments' USING ERRCODE = 'P0004'; END IF;
  IF (EXISTS (SELECT FROM public.salary_payment_reversals)) IS NOT TRUE THEN RAISE EXCEPTION 'Unseeded salary_payment_reversals' USING ERRCODE = 'P0004'; END IF;
  IF (EXISTS (SELECT FROM public.staff_expenses)) IS NOT TRUE THEN RAISE EXCEPTION 'Unseeded staff_expenses' USING ERRCODE = 'P0004'; END IF;
  IF (EXISTS (SELECT FROM public.business_expense_refunds)) IS NOT TRUE THEN RAISE EXCEPTION 'Unseeded business_expense_refunds' USING ERRCODE = 'P0004'; END IF;
  IF (EXISTS (SELECT FROM public.reimbursement_payments)) IS NOT TRUE THEN RAISE EXCEPTION 'Unseeded reimbursement_payments' USING ERRCODE = 'P0004'; END IF;
  IF (EXISTS (SELECT FROM public.reimbursement_payment_reversals)) IS NOT TRUE THEN RAISE EXCEPTION 'Unseeded reimbursement_payment_reversals' USING ERRCODE = 'P0004'; END IF;
END;
$test$;

SET LOCAL request.jwt.claims = '{"sub":"9a1e5100-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $test$
DECLARE
  t text;
BEGIN
  IF (current_user='authenticated' AND auth.uid() ='9a1e5100-0000-4000-8000-000000000101' AND current_setting('request.jwt.claims')::jsonb='{"sub":"9a1e5100-0000-4000-8000-000000000101","role":"authenticated"}'::jsonb) IS NOT TRUE THEN RAISE EXCEPTION 'Identity authenticated' USING ERRCODE = 'P0004'; END IF;
  FOREACH t IN ARRAY ARRAY['business_staff_counters','employees','employee_compensation','attendance_entries','attendance_day_marks','payroll_runs','payroll_lines','payroll_line_segments','payroll_adjustments','salary_payments','salary_payment_reversals','staff_expenses','business_expense_refunds','reimbursement_payments','reimbursement_payment_reversals'] LOOP
    IF (NOT has_table_privilege(current_user,'public.'||t,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AND NOT has_any_column_privilege(current_user,'public.'||t,'INSERT,UPDATE,REFERENCES')) IS NOT TRUE THEN RAISE EXCEPTION 'Client write grant found' USING ERRCODE = 'P0004'; END IF;
  END LOOP;
  BEGIN
    INSERT INTO public.business_staff_counters DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.business_staff_counters' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.business_staff_counters SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.business_staff_counters SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.business_staff_counters;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.business_staff_counters' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.employees DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.employees' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.employees SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.employees SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.employees;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.employees' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.employee_compensation DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.employee_compensation' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.employee_compensation SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.employee_compensation SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.employee_compensation;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.employee_compensation' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.attendance_entries DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.attendance_entries' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.attendance_entries SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.attendance_entries SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.attendance_entries;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.attendance_entries' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.attendance_day_marks DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.attendance_day_marks' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.attendance_day_marks SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.attendance_day_marks SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.attendance_day_marks;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.attendance_day_marks' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.payroll_runs DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.payroll_runs' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.payroll_runs SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_runs SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.payroll_runs;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.payroll_runs' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.payroll_lines DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.payroll_lines' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.payroll_lines SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_lines SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.payroll_lines;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.payroll_lines' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.payroll_line_segments DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.payroll_line_segments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.payroll_line_segments SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_line_segments SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.payroll_line_segments;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.payroll_line_segments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.payroll_adjustments DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.payroll_adjustments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.payroll_adjustments SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_adjustments SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.payroll_adjustments;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.payroll_adjustments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.salary_payments DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.salary_payments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.salary_payments SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.salary_payments SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.salary_payments;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.salary_payments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.salary_payment_reversals DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.salary_payment_reversals' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.salary_payment_reversals SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.salary_payment_reversals SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.salary_payment_reversals;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.salary_payment_reversals' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.staff_expenses DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.staff_expenses' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.staff_expenses SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.staff_expenses SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.staff_expenses;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.staff_expenses' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.business_expense_refunds DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.business_expense_refunds' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.business_expense_refunds SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.business_expense_refunds SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.business_expense_refunds;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.business_expense_refunds' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.reimbursement_payments DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.reimbursement_payments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.reimbursement_payments SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.reimbursement_payments SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.reimbursement_payments;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.reimbursement_payments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.reimbursement_payment_reversals DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.reimbursement_payment_reversals' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.reimbursement_payment_reversals SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.reimbursement_payment_reversals SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.reimbursement_payment_reversals;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.reimbursement_payment_reversals' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{"role":"anon"}';
SET LOCAL ROLE anon;
DO $test$
DECLARE
  t text;
BEGIN
  IF (current_user='anon' AND auth.uid() IS NULL AND current_setting('request.jwt.claims')::jsonb='{"role":"anon"}'::jsonb) IS NOT TRUE THEN RAISE EXCEPTION 'Identity anon' USING ERRCODE = 'P0004'; END IF;
  FOREACH t IN ARRAY ARRAY['business_staff_counters','employees','employee_compensation','attendance_entries','attendance_day_marks','payroll_runs','payroll_lines','payroll_line_segments','payroll_adjustments','salary_payments','salary_payment_reversals','staff_expenses','business_expense_refunds','reimbursement_payments','reimbursement_payment_reversals'] LOOP
    IF (NOT has_table_privilege(current_user,'public.'||t,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AND NOT has_any_column_privilege(current_user,'public.'||t,'INSERT,UPDATE,REFERENCES')) IS NOT TRUE THEN RAISE EXCEPTION 'Client write grant found' USING ERRCODE = 'P0004'; END IF;
  END LOOP;
  BEGIN
    INSERT INTO public.business_staff_counters DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.business_staff_counters' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.business_staff_counters SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.business_staff_counters SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.business_staff_counters;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.business_staff_counters' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.employees DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.employees' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.employees SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.employees SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.employees;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.employees' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.employee_compensation DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.employee_compensation' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.employee_compensation SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.employee_compensation SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.employee_compensation;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.employee_compensation' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.attendance_entries DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.attendance_entries' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.attendance_entries SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.attendance_entries SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.attendance_entries;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.attendance_entries' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.attendance_day_marks DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.attendance_day_marks' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.attendance_day_marks SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.attendance_day_marks SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.attendance_day_marks;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.attendance_day_marks' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.payroll_runs DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.payroll_runs' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.payroll_runs SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_runs SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.payroll_runs;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.payroll_runs' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.payroll_lines DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.payroll_lines' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.payroll_lines SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_lines SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.payroll_lines;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.payroll_lines' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.payroll_line_segments DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.payroll_line_segments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.payroll_line_segments SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_line_segments SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.payroll_line_segments;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.payroll_line_segments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.payroll_adjustments DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.payroll_adjustments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.payroll_adjustments SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_adjustments SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.payroll_adjustments;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.payroll_adjustments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.salary_payments DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.salary_payments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.salary_payments SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.salary_payments SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.salary_payments;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.salary_payments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.salary_payment_reversals DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.salary_payment_reversals' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.salary_payment_reversals SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.salary_payment_reversals SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.salary_payment_reversals;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.salary_payment_reversals' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.staff_expenses DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.staff_expenses' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.staff_expenses SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.staff_expenses SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.staff_expenses;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.staff_expenses' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.business_expense_refunds DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.business_expense_refunds' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.business_expense_refunds SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.business_expense_refunds SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.business_expense_refunds;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.business_expense_refunds' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.reimbursement_payments DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.reimbursement_payments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.reimbursement_payments SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.reimbursement_payments SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.reimbursement_payments;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.reimbursement_payments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.reimbursement_payment_reversals DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.reimbursement_payment_reversals' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.reimbursement_payment_reversals SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.reimbursement_payment_reversals SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.reimbursement_payment_reversals;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.reimbursement_payment_reversals' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{}';
SET LOCAL ROLE service_role;
DO $test$
DECLARE
  t text;
BEGIN
  IF (current_user='service_role' AND auth.uid() IS NULL AND current_setting('request.jwt.claims')::jsonb='{}'::jsonb) IS NOT TRUE THEN RAISE EXCEPTION 'Identity service_role' USING ERRCODE = 'P0004'; END IF;
  FOREACH t IN ARRAY ARRAY['business_staff_counters','employees','employee_compensation','attendance_entries','attendance_day_marks','payroll_runs','payroll_lines','payroll_line_segments','payroll_adjustments','salary_payments','salary_payment_reversals','staff_expenses','business_expense_refunds','reimbursement_payments','reimbursement_payment_reversals'] LOOP
    IF (NOT has_table_privilege(current_user,'public.'||t,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AND NOT has_any_column_privilege(current_user,'public.'||t,'INSERT,UPDATE,REFERENCES')) IS NOT TRUE THEN RAISE EXCEPTION 'Client write grant found' USING ERRCODE = 'P0004'; END IF;
  END LOOP;
  BEGIN
    INSERT INTO public.business_staff_counters DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.business_staff_counters' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.business_staff_counters SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.business_staff_counters SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.business_staff_counters;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.business_staff_counters' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.employees DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.employees' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.employees SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.employees SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.employees;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.employees' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.employee_compensation DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.employee_compensation' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.employee_compensation SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.employee_compensation SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.employee_compensation;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.employee_compensation' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.attendance_entries DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.attendance_entries' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.attendance_entries SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.attendance_entries SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.attendance_entries;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.attendance_entries' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.attendance_day_marks DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.attendance_day_marks' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.attendance_day_marks SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.attendance_day_marks SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.attendance_day_marks;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.attendance_day_marks' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.payroll_runs DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.payroll_runs' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.payroll_runs SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_runs SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.payroll_runs;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.payroll_runs' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.payroll_lines DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.payroll_lines' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.payroll_lines SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_lines SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.payroll_lines;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.payroll_lines' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.payroll_line_segments DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.payroll_line_segments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.payroll_line_segments SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_line_segments SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.payroll_line_segments;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.payroll_line_segments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.payroll_adjustments DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.payroll_adjustments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.payroll_adjustments SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_adjustments SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.payroll_adjustments;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.payroll_adjustments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.salary_payments DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.salary_payments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.salary_payments SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.salary_payments SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.salary_payments;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.salary_payments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.salary_payment_reversals DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.salary_payment_reversals' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.salary_payment_reversals SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.salary_payment_reversals SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.salary_payment_reversals;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.salary_payment_reversals' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.staff_expenses DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.staff_expenses' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.staff_expenses SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.staff_expenses SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.staff_expenses;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.staff_expenses' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.business_expense_refunds DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.business_expense_refunds' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.business_expense_refunds SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.business_expense_refunds SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.business_expense_refunds;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.business_expense_refunds' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.reimbursement_payments DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.reimbursement_payments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.reimbursement_payments SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.reimbursement_payments SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.reimbursement_payments;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.reimbursement_payments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.reimbursement_payment_reversals DEFAULT VALUES;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.reimbursement_payment_reversals' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.reimbursement_payment_reversals SET business_id = '9a1e5100-0000-4000-8000-000000000201';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.reimbursement_payment_reversals SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.reimbursement_payment_reversals;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.reimbursement_payment_reversals' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM NOT LIKE 'permission denied for table %' THEN RAISE EXCEPTION 'Unexpected denial: %', SQLERRM USING ERRCODE = 'P0004'; END IF;
  END;
END;
$test$;

RESET ROLE;
RESET ROLE;
SET LOCAL request.jwt.claims = '{}';
DO $test$
BEGIN
  RAISE NOTICE 'PASS FILE B01_direct_writes';
END;
$test$;

