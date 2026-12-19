-- B06_reference_clearing | Stage 10 draft only. Runner supplies fixtures and rolls back.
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
  payroll_before jsonb; runs_before jsonb;
  why text; second_expected jsonb; before_row jsonb; expected_rows jsonb := '{}'::jsonb;
BEGIN
  IF ((SELECT count(*)=18 AND bool_and(k.confdeltype='n' AND NOT att.attnotnull AND cardinality(k.conkey)=1 AND k.convalidated AND k.confkey=ARRAY[dest.attnum])
      AND array_agg((rel.relname||'.'||att.attname) ORDER BY (rel.relname||'.'||att.attname) COLLATE "C")=ARRAY['attendance_day_marks.created_by','attendance_entries.closed_by','attendance_entries.created_by','attendance_entries.voided_by','business_expense_refunds.created_by','business_expense_refunds.voided_by','employee_compensation.created_by','employees.anonymized_by','employees.created_by','payroll_adjustments.created_by','payroll_runs.finalized_by','reimbursement_payment_reversals.created_by','reimbursement_payments.created_by','salary_payment_reversals.created_by','salary_payments.created_by','staff_expenses.created_by','staff_expenses.decided_by','staff_expenses.voided_by']
    FROM pg_constraint k
    JOIN pg_class rel ON rel.oid=k.conrelid
    JOIN pg_attribute att ON att.attrelid=rel.oid AND att.attnum=k.conkey[1]
    JOIN pg_attribute dest ON dest.attrelid=k.confrelid AND dest.attname='id'
    WHERE k.contype='f' AND k.confrelid='public.profiles'::regclass
      AND rel.relnamespace='public'::regnamespace AND rel.relname::text=ANY(ARRAY['business_staff_counters','employees','employee_compensation','attendance_entries','attendance_day_marks','payroll_runs','payroll_lines','payroll_line_segments','payroll_adjustments','salary_payments','salary_payment_reversals','staff_expenses','business_expense_refunds','reimbursement_payments','reimbursement_payment_reversals']))) IS NOT TRUE THEN RAISE EXCEPTION 'Expected 18 nullable profile references with SET NULL' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT count(*)=15 AND bool_and(relowner='postgres'::regrole) FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='r' AND relname::text=ANY(ARRAY['business_staff_counters','employees','employee_compensation','attendance_entries','attendance_day_marks','payroll_runs','payroll_lines','payroll_line_segments','payroll_adjustments','salary_payments','salary_payment_reversals','staff_expenses','business_expense_refunds','reimbursement_payments','reimbursement_payment_reversals']))) IS NOT TRUE THEN RAISE EXCEPTION 'Stage 10 table ownership' USING ERRCODE = 'P0004'; END IF;
  UPDATE public.employees SET full_name='Edited',phone='12345678',designation='Manager',updated_at=now();
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.employees' USING ERRCODE = 'P0004'; END IF;
  UPDATE public.employees SET status='inactive',deactivated_on='2026-02-01',deactivated_seq=20,deactivation_reason='Moved',updated_at=now();
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.employees' USING ERRCODE = 'P0004'; END IF;
  UPDATE public.attendance_entries SET ended_at=started_at+interval '1 hour',closed_at=now(),closed_by='9a1e5100-0000-4000-8000-000000000104',closed_seq=21;
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.attendance_entries' USING ERRCODE = 'P0004'; END IF;
  UPDATE public.attendance_entries SET status='voided',voided_at=now(),voided_by='9a1e5100-0000-4000-8000-000000000104',voided_seq=22,void_reason='Duplicate';
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.attendance_entries' USING ERRCODE = 'P0004'; END IF;
  UPDATE public.payroll_runs SET calculation_version=2,fingerprint=repeat('b',64),computed_at=now();
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.payroll_runs' USING ERRCODE = 'P0004'; END IF;
  UPDATE public.payroll_lines SET designation_snapshot='Manager';
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.payroll_lines' USING ERRCODE = 'P0004'; END IF;
  UPDATE public.payroll_line_segments SET deductions_enabled=true;
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.payroll_line_segments' USING ERRCODE = 'P0004'; END IF;
  UPDATE public.employees SET is_anonymized=true,anonymized_at=now(),anonymized_by='9a1e5100-0000-4000-8000-000000000104',full_name='Former employee',phone=NULL,deactivation_reason=NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.employees' USING ERRCODE = 'P0004'; END IF;
  UPDATE public.payroll_runs SET status='finalized',finalized_at=now(),finalized_by='9a1e5100-0000-4000-8000-000000000104',finalized_seq=23;
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.payroll_runs' USING ERRCODE = 'P0004'; END IF;
  IF (SELECT name_anonymized AND employee_name_snapshot='Former employee' FROM public.payroll_lines) IS NOT TRUE THEN
    RAISE EXCEPTION 'Employee transition did not scrub payroll' USING ERRCODE='P0004';
  END IF;
  UPDATE public.staff_expenses SET approval_status='approved',approved_amount=9,decided_at=now(),decided_by='9a1e5100-0000-4000-8000-000000000104',decided_seq=24,decision_note='Checked' WHERE expense_seq=1;
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.staff_expenses' USING ERRCODE = 'P0004'; END IF;
  UPDATE public.staff_expenses SET voided_at=now(),voided_by='9a1e5100-0000-4000-8000-000000000104',void_reason='Duplicate',voided_seq=25 WHERE expense_seq=1;
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.staff_expenses' USING ERRCODE = 'P0004'; END IF;
  UPDATE public.business_expense_refunds SET voided_at=now(),voided_by='9a1e5100-0000-4000-8000-000000000104',void_reason='Duplicate',voided_seq=26;
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.business_expense_refunds' USING ERRCODE = 'P0004'; END IF;
  UPDATE public.staff_expenses SET voided_at=now(),voided_by='9a1e5100-0000-4000-8000-000000000101',void_reason='Corrected',voided_seq=27 WHERE expense_seq=2;
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.staff_expenses' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT created_by='9a1e5100-0000-4000-8000-000000000104' AND voided_by='9a1e5100-0000-4000-8000-000000000101' FROM public.staff_expenses WHERE expense_seq=2)) IS NOT TRUE THEN RAISE EXCEPTION 'Mixed owners before deletion' USING ERRCODE = 'P0004'; END IF;
  SELECT to_jsonb(src) || jsonb_build_object('created_by',NULL) INTO second_expected FROM public.staff_expenses src WHERE expense_seq=2;
  BEGIN
    UPDATE public.salary_payments SET created_by=NULL,amount=11;
    RAISE EXCEPTION 'Unexpected success: UPDATE public.salary_payments SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.staff_expenses SET created_by=NULL,approved_amount=7 WHERE expense_seq=1;
    RAISE EXCEPTION 'Unexpected success: UPDATE public.staff_expenses SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.business_expense_refunds SET created_by=NULL,refunded_at=now();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.business_expense_refunds SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.attendance_entries SET created_by=NULL,closed_at=now()+interval '1 hour';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.attendance_entries SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.payroll_runs SET finalized_by=NULL,finalized_at=now()+interval '1 day';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_runs SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  
  -- employees | isolate each change in a subtransaction.
  before_row := (SELECT to_jsonb(src) FROM public.employees src);
  IF ((SELECT created_by='9a1e5100-0000-4000-8000-000000000104' FROM public.employees)) IS NOT TRUE THEN RAISE EXCEPTION 'Seed employees.created_by' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    UPDATE public.employees SET created_by='9a1e5100-0000-4000-8000-000000000101';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.employees SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.employees SET created_by=NULL,id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.employees SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.employees SET created_by=NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.employees' USING ERRCODE = 'P0004'; END IF;
    IF ((SELECT to_jsonb(src) FROM public.employees src)=before_row || jsonb_build_object('created_by',NULL)) IS NOT TRUE THEN RAISE EXCEPTION 'Isolated employees.created_by' USING ERRCODE = 'P0004'; END IF;
    BEGIN
      UPDATE public.employees SET created_by='9a1e5100-0000-4000-8000-000000000104';
      RAISE EXCEPTION 'Unexpected success: UPDATE public.employees SET' USING ERRCODE = 'P0004';
    EXCEPTION WHEN SQLSTATE '42501' THEN
      GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
      IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
    END;
    RAISE EXCEPTION USING ERRCODE='Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  IF ((SELECT anonymized_by='9a1e5100-0000-4000-8000-000000000104' FROM public.employees)) IS NOT TRUE THEN RAISE EXCEPTION 'Seed employees.anonymized_by' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    UPDATE public.employees SET anonymized_by='9a1e5100-0000-4000-8000-000000000101';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.employees SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.employees SET anonymized_by=NULL,id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.employees SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.employees SET anonymized_by=NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.employees' USING ERRCODE = 'P0004'; END IF;
    IF ((SELECT to_jsonb(src) FROM public.employees src)=before_row || jsonb_build_object('anonymized_by',NULL)) IS NOT TRUE THEN RAISE EXCEPTION 'Isolated employees.anonymized_by' USING ERRCODE = 'P0004'; END IF;
    BEGIN
      UPDATE public.employees SET anonymized_by='9a1e5100-0000-4000-8000-000000000104';
      RAISE EXCEPTION 'Unexpected success: UPDATE public.employees SET' USING ERRCODE = 'P0004';
    EXCEPTION WHEN SQLSTATE '42501' THEN
      GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
      IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
    END;
    RAISE EXCEPTION USING ERRCODE='Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  BEGIN
    UPDATE public.employees SET created_by=NULL,anonymized_by=NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.employees' USING ERRCODE = 'P0004'; END IF;
    IF ((SELECT to_jsonb(src) FROM public.employees src)=before_row || jsonb_build_object('created_by',NULL,'anonymized_by',NULL)) IS NOT TRUE THEN RAISE EXCEPTION 'Combined employees' USING ERRCODE = 'P0004'; END IF;
    RAISE EXCEPTION USING ERRCODE='Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  expected_rows := expected_rows || jsonb_build_object('employees',before_row || jsonb_build_object('created_by',NULL,'anonymized_by',NULL));
  
  -- employee_compensation | isolate each change in a subtransaction.
  before_row := (SELECT to_jsonb(src) FROM public.employee_compensation src);
  IF ((SELECT created_by='9a1e5100-0000-4000-8000-000000000104' FROM public.employee_compensation)) IS NOT TRUE THEN RAISE EXCEPTION 'Seed employee_compensation.created_by' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    UPDATE public.employee_compensation SET created_by='9a1e5100-0000-4000-8000-000000000101';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.employee_compensation SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.employee_compensation SET created_by=NULL,id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.employee_compensation SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.employee_compensation SET created_by=NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.employee_compensation' USING ERRCODE = 'P0004'; END IF;
    IF ((SELECT to_jsonb(src) FROM public.employee_compensation src)=before_row || jsonb_build_object('created_by',NULL)) IS NOT TRUE THEN RAISE EXCEPTION 'Isolated employee_compensation.created_by' USING ERRCODE = 'P0004'; END IF;
    BEGIN
      UPDATE public.employee_compensation SET created_by='9a1e5100-0000-4000-8000-000000000104';
      RAISE EXCEPTION 'Unexpected success: UPDATE public.employee_compensation SET' USING ERRCODE = 'P0004';
    EXCEPTION WHEN SQLSTATE '42501' THEN
      GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
      IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
    END;
    RAISE EXCEPTION USING ERRCODE='Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  expected_rows := expected_rows || jsonb_build_object('employee_compensation',before_row || jsonb_build_object('created_by',NULL));
  
  -- attendance_entries | isolate each change in a subtransaction.
  before_row := (SELECT to_jsonb(src) FROM public.attendance_entries src);
  IF ((SELECT created_by='9a1e5100-0000-4000-8000-000000000104' FROM public.attendance_entries)) IS NOT TRUE THEN RAISE EXCEPTION 'Seed attendance_entries.created_by' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    UPDATE public.attendance_entries SET created_by='9a1e5100-0000-4000-8000-000000000101';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.attendance_entries SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.attendance_entries SET created_by=NULL,id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.attendance_entries SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.attendance_entries SET created_by=NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.attendance_entries' USING ERRCODE = 'P0004'; END IF;
    IF ((SELECT to_jsonb(src) FROM public.attendance_entries src)=before_row || jsonb_build_object('created_by',NULL)) IS NOT TRUE THEN RAISE EXCEPTION 'Isolated attendance_entries.created_by' USING ERRCODE = 'P0004'; END IF;
    BEGIN
      UPDATE public.attendance_entries SET created_by='9a1e5100-0000-4000-8000-000000000104';
      RAISE EXCEPTION 'Unexpected success: UPDATE public.attendance_entries SET' USING ERRCODE = 'P0004';
    EXCEPTION WHEN SQLSTATE '42501' THEN
      GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
      IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
    END;
    RAISE EXCEPTION USING ERRCODE='Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  IF ((SELECT closed_by='9a1e5100-0000-4000-8000-000000000104' FROM public.attendance_entries)) IS NOT TRUE THEN RAISE EXCEPTION 'Seed attendance_entries.closed_by' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    UPDATE public.attendance_entries SET closed_by='9a1e5100-0000-4000-8000-000000000101';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.attendance_entries SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.attendance_entries SET closed_by=NULL,id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.attendance_entries SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.attendance_entries SET closed_by=NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.attendance_entries' USING ERRCODE = 'P0004'; END IF;
    IF ((SELECT to_jsonb(src) FROM public.attendance_entries src)=before_row || jsonb_build_object('closed_by',NULL)) IS NOT TRUE THEN RAISE EXCEPTION 'Isolated attendance_entries.closed_by' USING ERRCODE = 'P0004'; END IF;
    BEGIN
      UPDATE public.attendance_entries SET closed_by='9a1e5100-0000-4000-8000-000000000104';
      RAISE EXCEPTION 'Unexpected success: UPDATE public.attendance_entries SET' USING ERRCODE = 'P0004';
    EXCEPTION WHEN SQLSTATE '42501' THEN
      GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
      IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
    END;
    RAISE EXCEPTION USING ERRCODE='Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  IF ((SELECT voided_by='9a1e5100-0000-4000-8000-000000000104' FROM public.attendance_entries)) IS NOT TRUE THEN RAISE EXCEPTION 'Seed attendance_entries.voided_by' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    UPDATE public.attendance_entries SET voided_by='9a1e5100-0000-4000-8000-000000000101';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.attendance_entries SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.attendance_entries SET voided_by=NULL,id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.attendance_entries SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.attendance_entries SET voided_by=NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.attendance_entries' USING ERRCODE = 'P0004'; END IF;
    IF ((SELECT to_jsonb(src) FROM public.attendance_entries src)=before_row || jsonb_build_object('voided_by',NULL)) IS NOT TRUE THEN RAISE EXCEPTION 'Isolated attendance_entries.voided_by' USING ERRCODE = 'P0004'; END IF;
    BEGIN
      UPDATE public.attendance_entries SET voided_by='9a1e5100-0000-4000-8000-000000000104';
      RAISE EXCEPTION 'Unexpected success: UPDATE public.attendance_entries SET' USING ERRCODE = 'P0004';
    EXCEPTION WHEN SQLSTATE '42501' THEN
      GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
      IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
    END;
    RAISE EXCEPTION USING ERRCODE='Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  BEGIN
    UPDATE public.attendance_entries SET created_by=NULL,closed_by=NULL,voided_by=NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.attendance_entries' USING ERRCODE = 'P0004'; END IF;
    IF ((SELECT to_jsonb(src) FROM public.attendance_entries src)=before_row || jsonb_build_object('created_by',NULL,'closed_by',NULL,'voided_by',NULL)) IS NOT TRUE THEN RAISE EXCEPTION 'Combined attendance_entries' USING ERRCODE = 'P0004'; END IF;
    RAISE EXCEPTION USING ERRCODE='Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  expected_rows := expected_rows || jsonb_build_object('attendance_entries',before_row || jsonb_build_object('created_by',NULL,'closed_by',NULL,'voided_by',NULL));
  
  -- attendance_day_marks | isolate each change in a subtransaction.
  before_row := (SELECT to_jsonb(src) FROM public.attendance_day_marks src);
  IF ((SELECT created_by='9a1e5100-0000-4000-8000-000000000104' FROM public.attendance_day_marks)) IS NOT TRUE THEN RAISE EXCEPTION 'Seed attendance_day_marks.created_by' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    UPDATE public.attendance_day_marks SET created_by='9a1e5100-0000-4000-8000-000000000101';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.attendance_day_marks SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.attendance_day_marks SET created_by=NULL,id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.attendance_day_marks SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.attendance_day_marks SET created_by=NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.attendance_day_marks' USING ERRCODE = 'P0004'; END IF;
    IF ((SELECT to_jsonb(src) FROM public.attendance_day_marks src)=before_row || jsonb_build_object('created_by',NULL)) IS NOT TRUE THEN RAISE EXCEPTION 'Isolated attendance_day_marks.created_by' USING ERRCODE = 'P0004'; END IF;
    BEGIN
      UPDATE public.attendance_day_marks SET created_by='9a1e5100-0000-4000-8000-000000000104';
      RAISE EXCEPTION 'Unexpected success: UPDATE public.attendance_day_marks SET' USING ERRCODE = 'P0004';
    EXCEPTION WHEN SQLSTATE '42501' THEN
      GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
      IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
    END;
    RAISE EXCEPTION USING ERRCODE='Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  expected_rows := expected_rows || jsonb_build_object('attendance_day_marks',before_row || jsonb_build_object('created_by',NULL));
  
  -- payroll_runs | isolate each change in a subtransaction.
  before_row := (SELECT to_jsonb(src) FROM public.payroll_runs src);
  IF ((SELECT finalized_by='9a1e5100-0000-4000-8000-000000000104' FROM public.payroll_runs)) IS NOT TRUE THEN RAISE EXCEPTION 'Seed payroll_runs.finalized_by' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    UPDATE public.payroll_runs SET finalized_by='9a1e5100-0000-4000-8000-000000000101';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_runs SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.payroll_runs SET finalized_by=NULL,id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_runs SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.payroll_runs SET finalized_by=NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.payroll_runs' USING ERRCODE = 'P0004'; END IF;
    IF ((SELECT to_jsonb(src) FROM public.payroll_runs src)=before_row || jsonb_build_object('finalized_by',NULL)) IS NOT TRUE THEN RAISE EXCEPTION 'Isolated payroll_runs.finalized_by' USING ERRCODE = 'P0004'; END IF;
    BEGIN
      UPDATE public.payroll_runs SET finalized_by='9a1e5100-0000-4000-8000-000000000104';
      RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_runs SET' USING ERRCODE = 'P0004';
    EXCEPTION WHEN SQLSTATE '42501' THEN
      GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
      IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
    END;
    RAISE EXCEPTION USING ERRCODE='Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  expected_rows := expected_rows || jsonb_build_object('payroll_runs',before_row || jsonb_build_object('finalized_by',NULL));
  
  -- payroll_adjustments | isolate each change in a subtransaction.
  before_row := (SELECT to_jsonb(src) FROM public.payroll_adjustments src);
  IF ((SELECT created_by='9a1e5100-0000-4000-8000-000000000104' FROM public.payroll_adjustments)) IS NOT TRUE THEN RAISE EXCEPTION 'Seed payroll_adjustments.created_by' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    UPDATE public.payroll_adjustments SET created_by='9a1e5100-0000-4000-8000-000000000101';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_adjustments SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.payroll_adjustments SET created_by=NULL,id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_adjustments SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.payroll_adjustments SET created_by=NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.payroll_adjustments' USING ERRCODE = 'P0004'; END IF;
    IF ((SELECT to_jsonb(src) FROM public.payroll_adjustments src)=before_row || jsonb_build_object('created_by',NULL)) IS NOT TRUE THEN RAISE EXCEPTION 'Isolated payroll_adjustments.created_by' USING ERRCODE = 'P0004'; END IF;
    BEGIN
      UPDATE public.payroll_adjustments SET created_by='9a1e5100-0000-4000-8000-000000000104';
      RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_adjustments SET' USING ERRCODE = 'P0004';
    EXCEPTION WHEN SQLSTATE '42501' THEN
      GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
      IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
    END;
    RAISE EXCEPTION USING ERRCODE='Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  expected_rows := expected_rows || jsonb_build_object('payroll_adjustments',before_row || jsonb_build_object('created_by',NULL));
  
  -- salary_payments | isolate each change in a subtransaction.
  before_row := (SELECT to_jsonb(src) FROM public.salary_payments src);
  IF ((SELECT created_by='9a1e5100-0000-4000-8000-000000000104' FROM public.salary_payments)) IS NOT TRUE THEN RAISE EXCEPTION 'Seed salary_payments.created_by' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    UPDATE public.salary_payments SET created_by='9a1e5100-0000-4000-8000-000000000101';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.salary_payments SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.salary_payments SET created_by=NULL,id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.salary_payments SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.salary_payments SET created_by=NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.salary_payments' USING ERRCODE = 'P0004'; END IF;
    IF ((SELECT to_jsonb(src) FROM public.salary_payments src)=before_row || jsonb_build_object('created_by',NULL)) IS NOT TRUE THEN RAISE EXCEPTION 'Isolated salary_payments.created_by' USING ERRCODE = 'P0004'; END IF;
    BEGIN
      UPDATE public.salary_payments SET created_by='9a1e5100-0000-4000-8000-000000000104';
      RAISE EXCEPTION 'Unexpected success: UPDATE public.salary_payments SET' USING ERRCODE = 'P0004';
    EXCEPTION WHEN SQLSTATE '42501' THEN
      GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
      IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
    END;
    RAISE EXCEPTION USING ERRCODE='Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  expected_rows := expected_rows || jsonb_build_object('salary_payments',before_row || jsonb_build_object('created_by',NULL));
  
  -- salary_payment_reversals | isolate each change in a subtransaction.
  before_row := (SELECT to_jsonb(src) FROM public.salary_payment_reversals src);
  IF ((SELECT created_by='9a1e5100-0000-4000-8000-000000000104' FROM public.salary_payment_reversals)) IS NOT TRUE THEN RAISE EXCEPTION 'Seed salary_payment_reversals.created_by' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    UPDATE public.salary_payment_reversals SET created_by='9a1e5100-0000-4000-8000-000000000101';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.salary_payment_reversals SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.salary_payment_reversals SET created_by=NULL,id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.salary_payment_reversals SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.salary_payment_reversals SET created_by=NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.salary_payment_reversals' USING ERRCODE = 'P0004'; END IF;
    IF ((SELECT to_jsonb(src) FROM public.salary_payment_reversals src)=before_row || jsonb_build_object('created_by',NULL)) IS NOT TRUE THEN RAISE EXCEPTION 'Isolated salary_payment_reversals.created_by' USING ERRCODE = 'P0004'; END IF;
    BEGIN
      UPDATE public.salary_payment_reversals SET created_by='9a1e5100-0000-4000-8000-000000000104';
      RAISE EXCEPTION 'Unexpected success: UPDATE public.salary_payment_reversals SET' USING ERRCODE = 'P0004';
    EXCEPTION WHEN SQLSTATE '42501' THEN
      GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
      IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
    END;
    RAISE EXCEPTION USING ERRCODE='Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  expected_rows := expected_rows || jsonb_build_object('salary_payment_reversals',before_row || jsonb_build_object('created_by',NULL));
  
  -- staff_expenses | isolate each change in a subtransaction.
  before_row := (SELECT to_jsonb(src) FROM public.staff_expenses src WHERE expense_seq=1);
  IF ((SELECT created_by='9a1e5100-0000-4000-8000-000000000104' FROM public.staff_expenses WHERE expense_seq=1)) IS NOT TRUE THEN RAISE EXCEPTION 'Seed staff_expenses.created_by' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    UPDATE public.staff_expenses SET created_by='9a1e5100-0000-4000-8000-000000000101' WHERE expense_seq=1;
    RAISE EXCEPTION 'Unexpected success: UPDATE public.staff_expenses SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.staff_expenses SET created_by=NULL,id=gen_random_uuid() WHERE expense_seq=1;
    RAISE EXCEPTION 'Unexpected success: UPDATE public.staff_expenses SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.staff_expenses SET created_by=NULL WHERE expense_seq=1;
    IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.staff_expenses' USING ERRCODE = 'P0004'; END IF;
    IF ((SELECT to_jsonb(src) FROM public.staff_expenses src WHERE expense_seq=1)=before_row || jsonb_build_object('created_by',NULL)) IS NOT TRUE THEN RAISE EXCEPTION 'Isolated staff_expenses.created_by' USING ERRCODE = 'P0004'; END IF;
    BEGIN
      UPDATE public.staff_expenses SET created_by='9a1e5100-0000-4000-8000-000000000104' WHERE expense_seq=1;
      RAISE EXCEPTION 'Unexpected success: UPDATE public.staff_expenses SET' USING ERRCODE = 'P0004';
    EXCEPTION WHEN SQLSTATE '42501' THEN
      GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
      IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
    END;
    RAISE EXCEPTION USING ERRCODE='Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  IF ((SELECT decided_by='9a1e5100-0000-4000-8000-000000000104' FROM public.staff_expenses WHERE expense_seq=1)) IS NOT TRUE THEN RAISE EXCEPTION 'Seed staff_expenses.decided_by' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    UPDATE public.staff_expenses SET decided_by='9a1e5100-0000-4000-8000-000000000101' WHERE expense_seq=1;
    RAISE EXCEPTION 'Unexpected success: UPDATE public.staff_expenses SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.staff_expenses SET decided_by=NULL,id=gen_random_uuid() WHERE expense_seq=1;
    RAISE EXCEPTION 'Unexpected success: UPDATE public.staff_expenses SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.staff_expenses SET decided_by=NULL WHERE expense_seq=1;
    IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.staff_expenses' USING ERRCODE = 'P0004'; END IF;
    IF ((SELECT to_jsonb(src) FROM public.staff_expenses src WHERE expense_seq=1)=before_row || jsonb_build_object('decided_by',NULL)) IS NOT TRUE THEN RAISE EXCEPTION 'Isolated staff_expenses.decided_by' USING ERRCODE = 'P0004'; END IF;
    BEGIN
      UPDATE public.staff_expenses SET decided_by='9a1e5100-0000-4000-8000-000000000104' WHERE expense_seq=1;
      RAISE EXCEPTION 'Unexpected success: UPDATE public.staff_expenses SET' USING ERRCODE = 'P0004';
    EXCEPTION WHEN SQLSTATE '42501' THEN
      GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
      IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
    END;
    RAISE EXCEPTION USING ERRCODE='Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  IF ((SELECT voided_by='9a1e5100-0000-4000-8000-000000000104' FROM public.staff_expenses WHERE expense_seq=1)) IS NOT TRUE THEN RAISE EXCEPTION 'Seed staff_expenses.voided_by' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    UPDATE public.staff_expenses SET voided_by='9a1e5100-0000-4000-8000-000000000101' WHERE expense_seq=1;
    RAISE EXCEPTION 'Unexpected success: UPDATE public.staff_expenses SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.staff_expenses SET voided_by=NULL,id=gen_random_uuid() WHERE expense_seq=1;
    RAISE EXCEPTION 'Unexpected success: UPDATE public.staff_expenses SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.staff_expenses SET voided_by=NULL WHERE expense_seq=1;
    IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.staff_expenses' USING ERRCODE = 'P0004'; END IF;
    IF ((SELECT to_jsonb(src) FROM public.staff_expenses src WHERE expense_seq=1)=before_row || jsonb_build_object('voided_by',NULL)) IS NOT TRUE THEN RAISE EXCEPTION 'Isolated staff_expenses.voided_by' USING ERRCODE = 'P0004'; END IF;
    BEGIN
      UPDATE public.staff_expenses SET voided_by='9a1e5100-0000-4000-8000-000000000104' WHERE expense_seq=1;
      RAISE EXCEPTION 'Unexpected success: UPDATE public.staff_expenses SET' USING ERRCODE = 'P0004';
    EXCEPTION WHEN SQLSTATE '42501' THEN
      GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
      IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
    END;
    RAISE EXCEPTION USING ERRCODE='Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  BEGIN
    UPDATE public.staff_expenses SET created_by=NULL,decided_by=NULL,voided_by=NULL WHERE expense_seq=1;
    IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.staff_expenses' USING ERRCODE = 'P0004'; END IF;
    IF ((SELECT to_jsonb(src) FROM public.staff_expenses src WHERE expense_seq=1)=before_row || jsonb_build_object('created_by',NULL,'decided_by',NULL,'voided_by',NULL)) IS NOT TRUE THEN RAISE EXCEPTION 'Combined staff_expenses' USING ERRCODE = 'P0004'; END IF;
    RAISE EXCEPTION USING ERRCODE='Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  expected_rows := expected_rows || jsonb_build_object('staff_expenses',before_row || jsonb_build_object('created_by',NULL,'decided_by',NULL,'voided_by',NULL));
  
  -- business_expense_refunds | isolate each change in a subtransaction.
  before_row := (SELECT to_jsonb(src) FROM public.business_expense_refunds src);
  IF ((SELECT created_by='9a1e5100-0000-4000-8000-000000000104' FROM public.business_expense_refunds)) IS NOT TRUE THEN RAISE EXCEPTION 'Seed business_expense_refunds.created_by' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    UPDATE public.business_expense_refunds SET created_by='9a1e5100-0000-4000-8000-000000000101';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.business_expense_refunds SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.business_expense_refunds SET created_by=NULL,id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.business_expense_refunds SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.business_expense_refunds SET created_by=NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.business_expense_refunds' USING ERRCODE = 'P0004'; END IF;
    IF ((SELECT to_jsonb(src) FROM public.business_expense_refunds src)=before_row || jsonb_build_object('created_by',NULL)) IS NOT TRUE THEN RAISE EXCEPTION 'Isolated business_expense_refunds.created_by' USING ERRCODE = 'P0004'; END IF;
    BEGIN
      UPDATE public.business_expense_refunds SET created_by='9a1e5100-0000-4000-8000-000000000104';
      RAISE EXCEPTION 'Unexpected success: UPDATE public.business_expense_refunds SET' USING ERRCODE = 'P0004';
    EXCEPTION WHEN SQLSTATE '42501' THEN
      GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
      IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
    END;
    RAISE EXCEPTION USING ERRCODE='Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  IF ((SELECT voided_by='9a1e5100-0000-4000-8000-000000000104' FROM public.business_expense_refunds)) IS NOT TRUE THEN RAISE EXCEPTION 'Seed business_expense_refunds.voided_by' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    UPDATE public.business_expense_refunds SET voided_by='9a1e5100-0000-4000-8000-000000000101';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.business_expense_refunds SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.business_expense_refunds SET voided_by=NULL,id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.business_expense_refunds SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.business_expense_refunds SET voided_by=NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.business_expense_refunds' USING ERRCODE = 'P0004'; END IF;
    IF ((SELECT to_jsonb(src) FROM public.business_expense_refunds src)=before_row || jsonb_build_object('voided_by',NULL)) IS NOT TRUE THEN RAISE EXCEPTION 'Isolated business_expense_refunds.voided_by' USING ERRCODE = 'P0004'; END IF;
    BEGIN
      UPDATE public.business_expense_refunds SET voided_by='9a1e5100-0000-4000-8000-000000000104';
      RAISE EXCEPTION 'Unexpected success: UPDATE public.business_expense_refunds SET' USING ERRCODE = 'P0004';
    EXCEPTION WHEN SQLSTATE '42501' THEN
      GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
      IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
    END;
    RAISE EXCEPTION USING ERRCODE='Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  BEGIN
    UPDATE public.business_expense_refunds SET created_by=NULL,voided_by=NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.business_expense_refunds' USING ERRCODE = 'P0004'; END IF;
    IF ((SELECT to_jsonb(src) FROM public.business_expense_refunds src)=before_row || jsonb_build_object('created_by',NULL,'voided_by',NULL)) IS NOT TRUE THEN RAISE EXCEPTION 'Combined business_expense_refunds' USING ERRCODE = 'P0004'; END IF;
    RAISE EXCEPTION USING ERRCODE='Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  expected_rows := expected_rows || jsonb_build_object('business_expense_refunds',before_row || jsonb_build_object('created_by',NULL,'voided_by',NULL));
  
  -- reimbursement_payments | isolate each change in a subtransaction.
  before_row := (SELECT to_jsonb(src) FROM public.reimbursement_payments src);
  IF ((SELECT created_by='9a1e5100-0000-4000-8000-000000000104' FROM public.reimbursement_payments)) IS NOT TRUE THEN RAISE EXCEPTION 'Seed reimbursement_payments.created_by' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    UPDATE public.reimbursement_payments SET created_by='9a1e5100-0000-4000-8000-000000000101';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.reimbursement_payments SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.reimbursement_payments SET created_by=NULL,id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.reimbursement_payments SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.reimbursement_payments SET created_by=NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.reimbursement_payments' USING ERRCODE = 'P0004'; END IF;
    IF ((SELECT to_jsonb(src) FROM public.reimbursement_payments src)=before_row || jsonb_build_object('created_by',NULL)) IS NOT TRUE THEN RAISE EXCEPTION 'Isolated reimbursement_payments.created_by' USING ERRCODE = 'P0004'; END IF;
    BEGIN
      UPDATE public.reimbursement_payments SET created_by='9a1e5100-0000-4000-8000-000000000104';
      RAISE EXCEPTION 'Unexpected success: UPDATE public.reimbursement_payments SET' USING ERRCODE = 'P0004';
    EXCEPTION WHEN SQLSTATE '42501' THEN
      GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
      IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
    END;
    RAISE EXCEPTION USING ERRCODE='Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  expected_rows := expected_rows || jsonb_build_object('reimbursement_payments',before_row || jsonb_build_object('created_by',NULL));
  
  -- reimbursement_payment_reversals | isolate each change in a subtransaction.
  before_row := (SELECT to_jsonb(src) FROM public.reimbursement_payment_reversals src);
  IF ((SELECT created_by='9a1e5100-0000-4000-8000-000000000104' FROM public.reimbursement_payment_reversals)) IS NOT TRUE THEN RAISE EXCEPTION 'Seed reimbursement_payment_reversals.created_by' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    UPDATE public.reimbursement_payment_reversals SET created_by='9a1e5100-0000-4000-8000-000000000101';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.reimbursement_payment_reversals SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.reimbursement_payment_reversals SET created_by=NULL,id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.reimbursement_payment_reversals SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.reimbursement_payment_reversals SET created_by=NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.reimbursement_payment_reversals' USING ERRCODE = 'P0004'; END IF;
    IF ((SELECT to_jsonb(src) FROM public.reimbursement_payment_reversals src)=before_row || jsonb_build_object('created_by',NULL)) IS NOT TRUE THEN RAISE EXCEPTION 'Isolated reimbursement_payment_reversals.created_by' USING ERRCODE = 'P0004'; END IF;
    BEGIN
      UPDATE public.reimbursement_payment_reversals SET created_by='9a1e5100-0000-4000-8000-000000000104';
      RAISE EXCEPTION 'Unexpected success: UPDATE public.reimbursement_payment_reversals SET' USING ERRCODE = 'P0004';
    EXCEPTION WHEN SQLSTATE '42501' THEN
      GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
      IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
    END;
    RAISE EXCEPTION USING ERRCODE='Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  expected_rows := expected_rows || jsonb_build_object('reimbursement_payment_reversals',before_row || jsonb_build_object('created_by',NULL));
  
  -- U4 is a synthetic profile with no business. Exercise actual FK actions.
  -- Lines contain financial values and employment dates. Runs hold the
  -- calculation and finalization timestamps. Only the U4 actor may clear.
  SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) INTO payroll_before
    FROM public.payroll_lines l;
  IF payroll_before IS NULL OR EXISTS (
      SELECT FROM public.payroll_lines
      WHERE NOT name_anonymized OR employee_name_snapshot <> 'Former employee') THEN
    RAISE EXCEPTION 'Missing masked lines before profile deletion' USING ERRCODE='P0004';
  END IF;
  SELECT jsonb_agg(to_jsonb(r) - 'finalized_by' ORDER BY r.id) INTO runs_before
    FROM public.payroll_runs r;
  DELETE FROM public.profiles WHERE id='9a1e5100-0000-4000-8000-000000000104';
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: DELETE FROM' USING ERRCODE = 'P0004'; END IF;
  IF (SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM public.payroll_lines l)
       IS DISTINCT FROM payroll_before OR EXISTS (
         SELECT FROM public.payroll_lines
         WHERE NOT name_anonymized OR employee_name_snapshot <> 'Former employee') THEN
    RAISE EXCEPTION 'Profile deletion changed masked payroll snapshots' USING ERRCODE='P0004';
  END IF;
  IF (SELECT jsonb_agg(to_jsonb(r) - 'finalized_by' ORDER BY r.id) FROM public.payroll_runs r)
       IS DISTINCT FROM runs_before THEN
    RAISE EXCEPTION 'Profile deletion changed payroll timestamps or totals' USING ERRCODE='P0004';
  END IF;
  IF ((SELECT to_jsonb(src) FROM public.employees src)=(expected_rows->'employees')) IS NOT TRUE THEN RAISE EXCEPTION 'Profile delete employees' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT to_jsonb(src) FROM public.employee_compensation src)=(expected_rows->'employee_compensation')) IS NOT TRUE THEN RAISE EXCEPTION 'Profile delete employee_compensation' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT to_jsonb(src) FROM public.attendance_entries src)=(expected_rows->'attendance_entries')) IS NOT TRUE THEN RAISE EXCEPTION 'Profile delete attendance_entries' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT to_jsonb(src) FROM public.attendance_day_marks src)=(expected_rows->'attendance_day_marks')) IS NOT TRUE THEN RAISE EXCEPTION 'Profile delete attendance_day_marks' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT to_jsonb(src) FROM public.payroll_runs src)=(expected_rows->'payroll_runs')) IS NOT TRUE THEN RAISE EXCEPTION 'Profile delete payroll_runs' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT to_jsonb(src) FROM public.payroll_adjustments src)=(expected_rows->'payroll_adjustments')) IS NOT TRUE THEN RAISE EXCEPTION 'Profile delete payroll_adjustments' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT to_jsonb(src) FROM public.salary_payments src)=(expected_rows->'salary_payments')) IS NOT TRUE THEN RAISE EXCEPTION 'Profile delete salary_payments' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT to_jsonb(src) FROM public.salary_payment_reversals src)=(expected_rows->'salary_payment_reversals')) IS NOT TRUE THEN RAISE EXCEPTION 'Profile delete salary_payment_reversals' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT to_jsonb(src) FROM public.staff_expenses src WHERE expense_seq=1)=(expected_rows->'staff_expenses')) IS NOT TRUE THEN RAISE EXCEPTION 'Profile delete staff_expenses' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT to_jsonb(src) FROM public.business_expense_refunds src)=(expected_rows->'business_expense_refunds')) IS NOT TRUE THEN RAISE EXCEPTION 'Profile delete business_expense_refunds' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT to_jsonb(src) FROM public.reimbursement_payments src)=(expected_rows->'reimbursement_payments')) IS NOT TRUE THEN RAISE EXCEPTION 'Profile delete reimbursement_payments' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT to_jsonb(src) FROM public.reimbursement_payment_reversals src)=(expected_rows->'reimbursement_payment_reversals')) IS NOT TRUE THEN RAISE EXCEPTION 'Profile delete reimbursement_payment_reversals' USING ERRCODE = 'P0004'; END IF;
  IF ((SELECT to_jsonb(src)=second_expected AND voided_by='9a1e5100-0000-4000-8000-000000000101' FROM public.staff_expenses src WHERE expense_seq=2)) IS NOT TRUE THEN RAISE EXCEPTION 'Mixed owner, amounts and timestamps' USING ERRCODE = 'P0004'; END IF;
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{}';
DO $test$
BEGIN
  RAISE NOTICE 'PASS FILE B06_reference_clearing';
END;
$test$;

