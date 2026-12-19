-- B05_allowed_changes | Stage 10 draft only. Runner supplies fixtures and rolls back.
DO $test$
BEGIN
  IF (current_setting('rtest.stage10_mode',true) = 'draft' AND current_setting('rtest.harness_txid',true)=txid_current()::text AND now() < statement_timestamp() AND current_user='postgres') IS NOT TRUE THEN RAISE EXCEPTION 'Requires draft harness' USING ERRCODE = 'P0004'; END IF;
END;
$test$;

DO $test$
DECLARE
  biz uuid; emp uuid; comp uuid; run_id uuid; line_id uuid; pay uuid;
  claim_id uuid; paid_id uuid; reimb uuid; actor uuid := '9a1e5100-0000-4000-8000-000000000104';
  fp text := repeat('a',64); d date := '2026-01-01';
  stamp timestamptz := '2026-01-01 09:00+05:30';
BEGIN
  FOREACH biz IN ARRAY ARRAY['9a1e5100-0000-4000-8000-000000000201'::uuid] LOOP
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
      BEGIN
      DELETE FROM public.payroll_line_segments;
      IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: DELETE FROM' USING ERRCODE = 'P0004'; END IF;
      IF (NOT EXISTS (SELECT FROM public.payroll_line_segments)) IS NOT TRUE THEN RAISE EXCEPTION 'Draft removal payroll_line_segments' USING ERRCODE = 'P0004'; END IF;
      DELETE FROM public.payroll_lines;
      IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: DELETE FROM' USING ERRCODE = 'P0004'; END IF;
      IF (NOT EXISTS (SELECT FROM public.payroll_lines)) IS NOT TRUE THEN RAISE EXCEPTION 'Draft removal payroll_lines' USING ERRCODE = 'P0004'; END IF;
      DELETE FROM public.payroll_runs;
      IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: DELETE FROM' USING ERRCODE = 'P0004'; END IF;
      IF (NOT EXISTS (SELECT FROM public.payroll_runs)) IS NOT TRUE THEN RAISE EXCEPTION 'Draft removal payroll_runs' USING ERRCODE = 'P0004'; END IF;
      RAISE EXCEPTION USING ERRCODE='Z0001';
    EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
    END;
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

DO $test$
DECLARE
  why text; before_row jsonb; prior_mask jsonb;
BEGIN
  
  -- business_staff_counters / last_employee_seq
  before_row := (SELECT to_jsonb(row_value) FROM public.business_staff_counters row_value);
  BEGIN
    UPDATE public.business_staff_counters SET last_employee_seq=1,updated_at=now()+interval '1 second',business_id='9a1e5100-0000-4000-8000-000000000202';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.business_staff_counters SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  UPDATE public.business_staff_counters SET last_employee_seq=1,updated_at=now()+interval '1 second';
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.business_staff_counters' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT to_jsonb(row_value) FROM public.business_staff_counters row_value) = (before_row || jsonb_build_object('last_employee_seq',1, 'updated_at',now()+interval '1 second'))) IS NOT TRUE THEN RAISE EXCEPTION 'Unexpected result business_staff_counters last_employee_seq' USING ERRCODE = 'P0004'; END IF;
  
  -- business_staff_counters / last_salary_payment_seq
  before_row := (SELECT to_jsonb(row_value) FROM public.business_staff_counters row_value);
  BEGIN
    UPDATE public.business_staff_counters SET last_salary_payment_seq=1,updated_at=now()+interval '1 second',business_id='9a1e5100-0000-4000-8000-000000000202';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.business_staff_counters SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  UPDATE public.business_staff_counters SET last_salary_payment_seq=1,updated_at=now()+interval '1 second';
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.business_staff_counters' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT to_jsonb(row_value) FROM public.business_staff_counters row_value) = (before_row || jsonb_build_object('last_salary_payment_seq',1, 'updated_at',now()+interval '1 second'))) IS NOT TRUE THEN RAISE EXCEPTION 'Unexpected result business_staff_counters last_salary_payment_seq' USING ERRCODE = 'P0004'; END IF;
  
  -- business_staff_counters / last_salary_reversal_seq
  before_row := (SELECT to_jsonb(row_value) FROM public.business_staff_counters row_value);
  BEGIN
    UPDATE public.business_staff_counters SET last_salary_reversal_seq=1,updated_at=now()+interval '1 second',business_id='9a1e5100-0000-4000-8000-000000000202';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.business_staff_counters SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  UPDATE public.business_staff_counters SET last_salary_reversal_seq=1,updated_at=now()+interval '1 second';
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.business_staff_counters' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT to_jsonb(row_value) FROM public.business_staff_counters row_value) = (before_row || jsonb_build_object('last_salary_reversal_seq',1, 'updated_at',now()+interval '1 second'))) IS NOT TRUE THEN RAISE EXCEPTION 'Unexpected result business_staff_counters last_salary_reversal_seq' USING ERRCODE = 'P0004'; END IF;
  
  -- business_staff_counters / last_expense_seq
  before_row := (SELECT to_jsonb(row_value) FROM public.business_staff_counters row_value);
  BEGIN
    UPDATE public.business_staff_counters SET last_expense_seq=1,updated_at=now()+interval '1 second',business_id='9a1e5100-0000-4000-8000-000000000202';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.business_staff_counters SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  UPDATE public.business_staff_counters SET last_expense_seq=1,updated_at=now()+interval '1 second';
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.business_staff_counters' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT to_jsonb(row_value) FROM public.business_staff_counters row_value) = (before_row || jsonb_build_object('last_expense_seq',1, 'updated_at',now()+interval '1 second'))) IS NOT TRUE THEN RAISE EXCEPTION 'Unexpected result business_staff_counters last_expense_seq' USING ERRCODE = 'P0004'; END IF;
  
  -- business_staff_counters / last_expense_refund_seq
  before_row := (SELECT to_jsonb(row_value) FROM public.business_staff_counters row_value);
  BEGIN
    UPDATE public.business_staff_counters SET last_expense_refund_seq=1,updated_at=now()+interval '1 second',business_id='9a1e5100-0000-4000-8000-000000000202';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.business_staff_counters SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  UPDATE public.business_staff_counters SET last_expense_refund_seq=1,updated_at=now()+interval '1 second';
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.business_staff_counters' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT to_jsonb(row_value) FROM public.business_staff_counters row_value) = (before_row || jsonb_build_object('last_expense_refund_seq',1, 'updated_at',now()+interval '1 second'))) IS NOT TRUE THEN RAISE EXCEPTION 'Unexpected result business_staff_counters last_expense_refund_seq' USING ERRCODE = 'P0004'; END IF;
  
  -- business_staff_counters / last_reimbursement_seq
  before_row := (SELECT to_jsonb(row_value) FROM public.business_staff_counters row_value);
  BEGIN
    UPDATE public.business_staff_counters SET last_reimbursement_seq=1,updated_at=now()+interval '1 second',business_id='9a1e5100-0000-4000-8000-000000000202';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.business_staff_counters SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  UPDATE public.business_staff_counters SET last_reimbursement_seq=1,updated_at=now()+interval '1 second';
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.business_staff_counters' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT to_jsonb(row_value) FROM public.business_staff_counters row_value) = (before_row || jsonb_build_object('last_reimbursement_seq',1, 'updated_at',now()+interval '1 second'))) IS NOT TRUE THEN RAISE EXCEPTION 'Unexpected result business_staff_counters last_reimbursement_seq' USING ERRCODE = 'P0004'; END IF;
  
  -- business_staff_counters / last_reimbursement_reversal_seq
  before_row := (SELECT to_jsonb(row_value) FROM public.business_staff_counters row_value);
  BEGIN
    UPDATE public.business_staff_counters SET last_reimbursement_reversal_seq=1,updated_at=now()+interval '1 second',business_id='9a1e5100-0000-4000-8000-000000000202';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.business_staff_counters SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  UPDATE public.business_staff_counters SET last_reimbursement_reversal_seq=1,updated_at=now()+interval '1 second';
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.business_staff_counters' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT to_jsonb(row_value) FROM public.business_staff_counters row_value) = (before_row || jsonb_build_object('last_reimbursement_reversal_seq',1, 'updated_at',now()+interval '1 second'))) IS NOT TRUE THEN RAISE EXCEPTION 'Unexpected result business_staff_counters last_reimbursement_reversal_seq' USING ERRCODE = 'P0004'; END IF;
  
  -- business_staff_counters / last_ledger_seq
  before_row := (SELECT to_jsonb(row_value) FROM public.business_staff_counters row_value);
  BEGIN
    UPDATE public.business_staff_counters SET last_ledger_seq=1,updated_at=now()+interval '1 second',business_id='9a1e5100-0000-4000-8000-000000000202';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.business_staff_counters SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  UPDATE public.business_staff_counters SET last_ledger_seq=1,updated_at=now()+interval '1 second';
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.business_staff_counters' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT to_jsonb(row_value) FROM public.business_staff_counters row_value) = (before_row || jsonb_build_object('last_ledger_seq',1, 'updated_at',now()+interval '1 second'))) IS NOT TRUE THEN RAISE EXCEPTION 'Unexpected result business_staff_counters last_ledger_seq' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    
    -- staff_expenses / approval_status
    before_row := (SELECT to_jsonb(row_value) FROM public.staff_expenses row_value WHERE expense_seq=1);
    BEGIN
      UPDATE public.staff_expenses SET approval_status='rejected',decided_at=now(),decided_by='9a1e5100-0000-4000-8000-000000000104',decided_seq=24,id=gen_random_uuid() WHERE expense_seq=1;
      RAISE EXCEPTION 'Unexpected success: UPDATE public.staff_expenses SET' USING ERRCODE = 'P0004';
    EXCEPTION WHEN SQLSTATE '42501' THEN
      GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
      IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
    END;
    BEGIN
      UPDATE public.staff_expenses SET approval_status='rejected',decided_at=now(),decided_by='9a1e5100-0000-4000-8000-000000000104',decided_seq=24,amount=99 WHERE expense_seq=1;
      RAISE EXCEPTION 'Unexpected success: UPDATE public.staff_expenses SET' USING ERRCODE = 'P0004';
    EXCEPTION WHEN SQLSTATE '42501' THEN
      GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
      IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
    END;
    BEGIN
      UPDATE public.staff_expenses SET approval_status='rejected',decided_at=now(),decided_by='9a1e5100-0000-4000-8000-000000000104',decided_seq=24,request_fingerprint=repeat('b',64) WHERE expense_seq=1;
      RAISE EXCEPTION 'Unexpected success: UPDATE public.staff_expenses SET' USING ERRCODE = 'P0004';
    EXCEPTION WHEN SQLSTATE '42501' THEN
      GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
      IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
    END;
    UPDATE public.staff_expenses SET approval_status='rejected',decided_at=now(),decided_by='9a1e5100-0000-4000-8000-000000000104',decided_seq=24 WHERE expense_seq=1;
    IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.staff_expenses' USING ERRCODE = 'P0004'; END IF;
    IF ((SELECT to_jsonb(row_value) FROM public.staff_expenses row_value WHERE expense_seq=1) = (before_row || jsonb_build_object('approval_status','rejected', 'decided_at',now(), 'decided_by','9a1e5100-0000-4000-8000-000000000104', 'decided_seq',24))) IS NOT TRUE THEN RAISE EXCEPTION 'Unexpected result staff_expenses approval_status' USING ERRCODE = 'P0004'; END IF;
    RAISE EXCEPTION USING ERRCODE='Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  BEGIN
    
    -- staff_expenses / approval_status
    before_row := (SELECT to_jsonb(row_value) FROM public.staff_expenses row_value WHERE expense_seq=1);
    BEGIN
      UPDATE public.staff_expenses SET approval_status='withdrawn',decided_at=now(),decided_by='9a1e5100-0000-4000-8000-000000000104',decided_seq=24,id=gen_random_uuid() WHERE expense_seq=1;
      RAISE EXCEPTION 'Unexpected success: UPDATE public.staff_expenses SET' USING ERRCODE = 'P0004';
    EXCEPTION WHEN SQLSTATE '42501' THEN
      GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
      IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
    END;
    BEGIN
      UPDATE public.staff_expenses SET approval_status='withdrawn',decided_at=now(),decided_by='9a1e5100-0000-4000-8000-000000000104',decided_seq=24,amount=99 WHERE expense_seq=1;
      RAISE EXCEPTION 'Unexpected success: UPDATE public.staff_expenses SET' USING ERRCODE = 'P0004';
    EXCEPTION WHEN SQLSTATE '42501' THEN
      GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
      IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
    END;
    BEGIN
      UPDATE public.staff_expenses SET approval_status='withdrawn',decided_at=now(),decided_by='9a1e5100-0000-4000-8000-000000000104',decided_seq=24,request_fingerprint=repeat('b',64) WHERE expense_seq=1;
      RAISE EXCEPTION 'Unexpected success: UPDATE public.staff_expenses SET' USING ERRCODE = 'P0004';
    EXCEPTION WHEN SQLSTATE '42501' THEN
      GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
      IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
    END;
    UPDATE public.staff_expenses SET approval_status='withdrawn',decided_at=now(),decided_by='9a1e5100-0000-4000-8000-000000000104',decided_seq=24 WHERE expense_seq=1;
    IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.staff_expenses' USING ERRCODE = 'P0004'; END IF;
    IF ((SELECT to_jsonb(row_value) FROM public.staff_expenses row_value WHERE expense_seq=1) = (before_row || jsonb_build_object('approval_status','withdrawn', 'decided_at',now(), 'decided_by','9a1e5100-0000-4000-8000-000000000104', 'decided_seq',24))) IS NOT TRUE THEN RAISE EXCEPTION 'Unexpected result staff_expenses approval_status' USING ERRCODE = 'P0004'; END IF;
    RAISE EXCEPTION USING ERRCODE='Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  BEGIN
    
    -- payroll_lines / employee_name_snapshot
    before_row := (SELECT to_jsonb(row_value) FROM public.payroll_lines row_value);
    BEGIN
      UPDATE public.payroll_lines SET employee_name_snapshot='Former employee',name_anonymized=true,id=gen_random_uuid();
      RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_lines SET' USING ERRCODE = 'P0004';
    EXCEPTION WHEN SQLSTATE '42501' THEN
      GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
      IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
    END;
    BEGIN
      UPDATE public.payroll_lines SET employee_name_snapshot='Former employee',name_anonymized=true,base_amount=20,net_payable=20;
      RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_lines SET' USING ERRCODE = 'P0004';
    EXCEPTION WHEN SQLSTATE '42501' THEN
      GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
      IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
    END;
    UPDATE public.payroll_lines SET employee_name_snapshot='Former employee',name_anonymized=true;
    IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.payroll_lines' USING ERRCODE = 'P0004'; END IF;
    IF ((SELECT to_jsonb(row_value) FROM public.payroll_lines row_value) = (before_row || jsonb_build_object('employee_name_snapshot','Former employee', 'name_anonymized',true))) IS NOT TRUE THEN RAISE EXCEPTION 'Unexpected result payroll_lines employee_name_snapshot' USING ERRCODE = 'P0004'; END IF;
    RAISE EXCEPTION USING ERRCODE='Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  
  -- employees / full_name
  before_row := (SELECT to_jsonb(row_value) FROM public.employees row_value);
  BEGIN
    UPDATE public.employees SET full_name='Edited',phone='12345678',designation='Manager',updated_at=now(),id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.employees SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.employees SET full_name='Edited',phone='12345678',designation='Manager',updated_at=now(),employee_code='EMP-000002',employee_seq=2;
    RAISE EXCEPTION 'Unexpected success: UPDATE public.employees SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.employees SET full_name='Edited',phone='12345678',designation='Manager',updated_at=now(),request_fingerprint=repeat('b',64);
    RAISE EXCEPTION 'Unexpected success: UPDATE public.employees SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  UPDATE public.employees SET full_name='Edited',phone='12345678',designation='Manager',updated_at=now();
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.employees' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT to_jsonb(row_value) FROM public.employees row_value) = (before_row || jsonb_build_object('full_name','Edited', 'phone','12345678', 'designation','Manager', 'updated_at',now()))) IS NOT TRUE THEN RAISE EXCEPTION 'Unexpected result employees full_name' USING ERRCODE = 'P0004'; END IF;
  
  -- employees / status
  before_row := (SELECT to_jsonb(row_value) FROM public.employees row_value);
  BEGIN
    UPDATE public.employees SET status='inactive',deactivated_on='2026-02-01',deactivated_seq=20,deactivation_reason='Moved',updated_at=now(),id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.employees SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.employees SET status='inactive',deactivated_on='2026-02-01',deactivated_seq=20,deactivation_reason='Moved',updated_at=now(),full_name='Hidden';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.employees SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.employees SET status='inactive',deactivated_on='2026-02-01',deactivated_seq=20,deactivation_reason='Moved',updated_at=now(),created_at=now()-interval '1 day';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.employees SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  UPDATE public.employees SET status='inactive',deactivated_on='2026-02-01',deactivated_seq=20,deactivation_reason='Moved',updated_at=now();
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.employees' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT to_jsonb(row_value) FROM public.employees row_value) = (before_row || jsonb_build_object('status','inactive', 'deactivated_on','2026-02-01', 'deactivated_seq',20, 'deactivation_reason','Moved', 'updated_at',now()))) IS NOT TRUE THEN RAISE EXCEPTION 'Unexpected result employees status' USING ERRCODE = 'P0004'; END IF;
  
  -- attendance_entries / ended_at
  before_row := (SELECT to_jsonb(row_value) - 'period' FROM public.attendance_entries row_value);
  BEGIN
    UPDATE public.attendance_entries SET ended_at=started_at+interval '1 hour',closed_at=now(),closed_by='9a1e5100-0000-4000-8000-000000000104',closed_seq=21,id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.attendance_entries SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.attendance_entries SET ended_at=started_at+interval '1 hour',closed_at=now(),closed_by='9a1e5100-0000-4000-8000-000000000104',closed_seq=21,employee_id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.attendance_entries SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.attendance_entries SET ended_at=started_at+interval '1 hour',closed_at=now(),closed_by='9a1e5100-0000-4000-8000-000000000104',closed_seq=21,started_at=started_at-interval '1 minute';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.attendance_entries SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  UPDATE public.attendance_entries SET ended_at=started_at+interval '1 hour',closed_at=now(),closed_by='9a1e5100-0000-4000-8000-000000000104',closed_seq=21;
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.attendance_entries' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT to_jsonb(row_value) - 'period' FROM public.attendance_entries row_value) = (before_row || jsonb_build_object('ended_at',(before_row->>'started_at')::timestamptz+interval '1 hour', 'closed_at',now(), 'closed_by','9a1e5100-0000-4000-8000-000000000104', 'closed_seq',21))) IS NOT TRUE THEN RAISE EXCEPTION 'Unexpected result attendance_entries ended_at' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT period=tstzrange(started_at,ended_at,'[)') FROM public.attendance_entries)) IS NOT TRUE THEN RAISE EXCEPTION 'Generated period' USING ERRCODE = 'P0004'; END IF;
  
  -- attendance_entries / status
  before_row := (SELECT to_jsonb(row_value) - 'period' FROM public.attendance_entries row_value);
  BEGIN
    UPDATE public.attendance_entries SET status='voided',voided_at=now(),voided_by='9a1e5100-0000-4000-8000-000000000104',voided_seq=22,void_reason='Duplicate',id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.attendance_entries SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.attendance_entries SET status='voided',voided_at=now(),voided_by='9a1e5100-0000-4000-8000-000000000104',voided_seq=22,void_reason='Duplicate',ended_at=ended_at+interval '1 hour';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.attendance_entries SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.attendance_entries SET status='voided',voided_at=now(),voided_by='9a1e5100-0000-4000-8000-000000000104',voided_seq=22,void_reason='Duplicate',request_fingerprint=repeat('b',64);
    RAISE EXCEPTION 'Unexpected success: UPDATE public.attendance_entries SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  UPDATE public.attendance_entries SET status='voided',voided_at=now(),voided_by='9a1e5100-0000-4000-8000-000000000104',voided_seq=22,void_reason='Duplicate';
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.attendance_entries' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT to_jsonb(row_value) - 'period' FROM public.attendance_entries row_value) = (before_row || jsonb_build_object('status','voided', 'voided_at',now(), 'voided_by','9a1e5100-0000-4000-8000-000000000104', 'voided_seq',22, 'void_reason','Duplicate'))) IS NOT TRUE THEN RAISE EXCEPTION 'Unexpected result attendance_entries status' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT period=tstzrange(started_at,ended_at,'[)') FROM public.attendance_entries)) IS NOT TRUE THEN RAISE EXCEPTION 'Generated period' USING ERRCODE = 'P0004'; END IF;
  
  -- payroll_runs / calculation_version
  before_row := (SELECT to_jsonb(row_value) FROM public.payroll_runs row_value);
  BEGIN
    UPDATE public.payroll_runs SET calculation_version=2,fingerprint=repeat('b',64),computed_at=now(),total_base=110,total_net_payable=110,id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_runs SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.payroll_runs SET calculation_version=2,fingerprint=repeat('b',64),computed_at=now(),total_base=110,total_net_payable=110,period_month='2026-02-01';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_runs SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.payroll_runs SET calculation_version=2,fingerprint=repeat('b',64),computed_at=now(),total_base=110,total_net_payable=110,business_id='9a1e5100-0000-4000-8000-000000000202';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_runs SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  UPDATE public.payroll_runs SET calculation_version=2,fingerprint=repeat('b',64),computed_at=now(),total_base=110,total_net_payable=110;
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.payroll_runs' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT to_jsonb(row_value) FROM public.payroll_runs row_value) = (before_row || jsonb_build_object('calculation_version',2, 'fingerprint',repeat('b',64), 'computed_at',now(), 'total_base',110, 'total_net_payable',110))) IS NOT TRUE THEN RAISE EXCEPTION 'Unexpected result payroll_runs calculation_version' USING ERRCODE = 'P0004'; END IF;
  
  -- payroll_lines / designation_snapshot
  before_row := (SELECT to_jsonb(row_value) FROM public.payroll_lines row_value);
  BEGIN
    UPDATE public.payroll_lines SET designation_snapshot='Manager',id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_lines SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.payroll_lines SET designation_snapshot='Manager',employee_id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_lines SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.payroll_lines SET designation_snapshot='Manager',payroll_run_id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_lines SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  UPDATE public.payroll_lines SET designation_snapshot='Manager';
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.payroll_lines' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT to_jsonb(row_value) FROM public.payroll_lines row_value) = (before_row || jsonb_build_object('designation_snapshot','Manager'))) IS NOT TRUE THEN RAISE EXCEPTION 'Unexpected result payroll_lines designation_snapshot' USING ERRCODE = 'P0004'; END IF;
  
  -- payroll_line_segments / deductions_enabled
  before_row := (SELECT to_jsonb(row_value) FROM public.payroll_line_segments row_value);
  BEGIN
    UPDATE public.payroll_line_segments SET deductions_enabled=true,id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_line_segments SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.payroll_line_segments SET deductions_enabled=true,employee_id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_line_segments SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.payroll_line_segments SET deductions_enabled=true,payroll_line_id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_line_segments SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  UPDATE public.payroll_line_segments SET deductions_enabled=true;
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.payroll_line_segments' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT to_jsonb(row_value) FROM public.payroll_line_segments row_value) = (before_row || jsonb_build_object('deductions_enabled',true))) IS NOT TRUE THEN RAISE EXCEPTION 'Unexpected result payroll_line_segments deductions_enabled' USING ERRCODE = 'P0004'; END IF;
  
  -- payroll_runs / status
  before_row := (SELECT to_jsonb(row_value) FROM public.payroll_runs row_value);
  BEGIN
    UPDATE public.payroll_runs SET status='finalized',finalized_at=now(),finalized_by='9a1e5100-0000-4000-8000-000000000104',finalized_seq=23,id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_runs SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.payroll_runs SET status='finalized',finalized_at=now(),finalized_by='9a1e5100-0000-4000-8000-000000000104',finalized_seq=23,total_base=120,total_net_payable=120;
    RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_runs SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.payroll_runs SET status='finalized',finalized_at=now(),finalized_by='9a1e5100-0000-4000-8000-000000000104',finalized_seq=23,fingerprint=repeat('c',64);
    RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_runs SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  UPDATE public.payroll_runs SET status='finalized',finalized_at=now(),finalized_by='9a1e5100-0000-4000-8000-000000000104',finalized_seq=23;
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.payroll_runs' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT to_jsonb(row_value) FROM public.payroll_runs row_value) = (before_row || jsonb_build_object('status','finalized', 'finalized_at',now(), 'finalized_by','9a1e5100-0000-4000-8000-000000000104', 'finalized_seq',23))) IS NOT TRUE THEN RAISE EXCEPTION 'Unexpected result payroll_runs status' USING ERRCODE = 'P0004'; END IF;
  
  -- payroll_lines / employee_name_snapshot
  before_row := (SELECT to_jsonb(row_value) FROM public.payroll_lines row_value);
  BEGIN
    UPDATE public.payroll_lines SET employee_name_snapshot='Former employee',name_anonymized=true,id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_lines SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.payroll_lines SET employee_name_snapshot='Former employee',name_anonymized=true,base_amount=70,net_payable=70;
    RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_lines SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.payroll_lines SET employee_name_snapshot='Former employee',name_anonymized=true,employee_code_snapshot='EMP-000002';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_lines SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  UPDATE public.payroll_lines SET employee_name_snapshot='Former employee',name_anonymized=true;
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.payroll_lines' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT to_jsonb(row_value) FROM public.payroll_lines row_value) = (before_row || jsonb_build_object('employee_name_snapshot','Former employee', 'name_anonymized',true))) IS NOT TRUE THEN RAISE EXCEPTION 'Unexpected result payroll_lines employee_name_snapshot' USING ERRCODE = 'P0004'; END IF;
  
  -- The explicit finalized-line transition above is also legal before
  -- employee masking. The automatic scrub must leave that line untouched.
  SELECT to_jsonb(pl) INTO prior_mask FROM public.payroll_lines pl;
  -- employees / is_anonymized
  before_row := (SELECT to_jsonb(row_value) FROM public.employees row_value);
  BEGIN
    UPDATE public.employees SET is_anonymized=true,anonymized_at=now(),anonymized_by='9a1e5100-0000-4000-8000-000000000104',full_name='Former employee',phone=NULL,deactivation_reason=NULL,id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.employees SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.employees SET is_anonymized=true,anonymized_at=now(),anonymized_by='9a1e5100-0000-4000-8000-000000000104',full_name='Former employee',phone=NULL,deactivation_reason=NULL,joined_on='2025-01-01';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.employees SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.employees SET is_anonymized=true,anonymized_at=now(),anonymized_by='9a1e5100-0000-4000-8000-000000000104',full_name='Former employee',phone=NULL,deactivation_reason=NULL,business_id='9a1e5100-0000-4000-8000-000000000202';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.employees SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  UPDATE public.employees SET is_anonymized=true,anonymized_at=now(),anonymized_by='9a1e5100-0000-4000-8000-000000000104',full_name='Former employee',phone=NULL,deactivation_reason=NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.employees' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT to_jsonb(row_value) FROM public.employees row_value) = (before_row || jsonb_build_object('is_anonymized',true, 'anonymized_at',now(), 'anonymized_by','9a1e5100-0000-4000-8000-000000000104', 'full_name','Former employee', 'phone',NULL, 'deactivation_reason',NULL))) IS NOT TRUE THEN RAISE EXCEPTION 'Unexpected result employees is_anonymized' USING ERRCODE = 'P0004'; END IF;
  
  IF (SELECT to_jsonb(pl) FROM public.payroll_lines pl) IS DISTINCT FROM prior_mask THEN
    RAISE EXCEPTION 'Already masked finalized line changed' USING ERRCODE='P0004';
  END IF;
  -- staff_expenses / approval_status
  before_row := (SELECT to_jsonb(row_value) FROM public.staff_expenses row_value WHERE expense_seq=1);
  BEGIN
    UPDATE public.staff_expenses SET approval_status='approved',approved_amount=9,decided_at=now(),decided_by='9a1e5100-0000-4000-8000-000000000104',decided_seq=24,decision_note='Checked',id=gen_random_uuid() WHERE expense_seq=1;
    RAISE EXCEPTION 'Unexpected success: UPDATE public.staff_expenses SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.staff_expenses SET approval_status='approved',approved_amount=9,decided_at=now(),decided_by='9a1e5100-0000-4000-8000-000000000104',decided_seq=24,decision_note='Checked',amount=80 WHERE expense_seq=1;
    RAISE EXCEPTION 'Unexpected success: UPDATE public.staff_expenses SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.staff_expenses SET approval_status='approved',approved_amount=9,decided_at=now(),decided_by='9a1e5100-0000-4000-8000-000000000104',decided_seq=24,decision_note='Checked',recognition_date='2026-02-01' WHERE expense_seq=1;
    RAISE EXCEPTION 'Unexpected success: UPDATE public.staff_expenses SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  UPDATE public.staff_expenses SET approval_status='approved',approved_amount=9,decided_at=now(),decided_by='9a1e5100-0000-4000-8000-000000000104',decided_seq=24,decision_note='Checked' WHERE expense_seq=1;
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.staff_expenses' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT to_jsonb(row_value) FROM public.staff_expenses row_value WHERE expense_seq=1) = (before_row || jsonb_build_object('approval_status','approved', 'approved_amount',9, 'decided_at',now(), 'decided_by','9a1e5100-0000-4000-8000-000000000104', 'decided_seq',24, 'decision_note','Checked'))) IS NOT TRUE THEN RAISE EXCEPTION 'Unexpected result staff_expenses approval_status' USING ERRCODE = 'P0004'; END IF;
  
  -- staff_expenses / voided_at
  before_row := (SELECT to_jsonb(row_value) FROM public.staff_expenses row_value WHERE expense_seq=1);
  BEGIN
    UPDATE public.staff_expenses SET voided_at=now(),voided_by='9a1e5100-0000-4000-8000-000000000104',void_reason='Duplicate',voided_seq=25,id=gen_random_uuid() WHERE expense_seq=1;
    RAISE EXCEPTION 'Unexpected success: UPDATE public.staff_expenses SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.staff_expenses SET voided_at=now(),voided_by='9a1e5100-0000-4000-8000-000000000104',void_reason='Duplicate',voided_seq=25,approved_amount=8 WHERE expense_seq=1;
    RAISE EXCEPTION 'Unexpected success: UPDATE public.staff_expenses SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.staff_expenses SET voided_at=now(),voided_by='9a1e5100-0000-4000-8000-000000000104',void_reason='Duplicate',voided_seq=25,decided_at=now()-interval '1 day' WHERE expense_seq=1;
    RAISE EXCEPTION 'Unexpected success: UPDATE public.staff_expenses SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  UPDATE public.staff_expenses SET voided_at=now(),voided_by='9a1e5100-0000-4000-8000-000000000104',void_reason='Duplicate',voided_seq=25 WHERE expense_seq=1;
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.staff_expenses' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT to_jsonb(row_value) FROM public.staff_expenses row_value WHERE expense_seq=1) = (before_row || jsonb_build_object('voided_at',now(), 'voided_by','9a1e5100-0000-4000-8000-000000000104', 'void_reason','Duplicate', 'voided_seq',25))) IS NOT TRUE THEN RAISE EXCEPTION 'Unexpected result staff_expenses voided_at' USING ERRCODE = 'P0004'; END IF;
  
  -- business_expense_refunds / voided_at
  before_row := (SELECT to_jsonb(row_value) FROM public.business_expense_refunds row_value);
  BEGIN
    UPDATE public.business_expense_refunds SET voided_at=now(),voided_by='9a1e5100-0000-4000-8000-000000000104',void_reason='Duplicate',voided_seq=26,id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.business_expense_refunds SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.business_expense_refunds SET voided_at=now(),voided_by='9a1e5100-0000-4000-8000-000000000104',void_reason='Duplicate',voided_seq=26,amount=3;
    RAISE EXCEPTION 'Unexpected success: UPDATE public.business_expense_refunds SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.business_expense_refunds SET voided_at=now(),voided_by='9a1e5100-0000-4000-8000-000000000104',void_reason='Duplicate',voided_seq=26,refunded_at=now();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.business_expense_refunds SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  UPDATE public.business_expense_refunds SET voided_at=now(),voided_by='9a1e5100-0000-4000-8000-000000000104',void_reason='Duplicate',voided_seq=26;
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.business_expense_refunds' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT to_jsonb(row_value) FROM public.business_expense_refunds row_value) = (before_row || jsonb_build_object('voided_at',now(), 'voided_by','9a1e5100-0000-4000-8000-000000000104', 'void_reason','Duplicate', 'voided_seq',26))) IS NOT TRUE THEN RAISE EXCEPTION 'Unexpected result business_expense_refunds voided_at' USING ERRCODE = 'P0004'; END IF;
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{}';
DO $test$
BEGIN
  RAISE NOTICE 'PASS FILE B05_allowed_changes';
END;
$test$;

