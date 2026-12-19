-- B04_forbidden_changes | Stage 10 draft only. Runner supplies fixtures and rolls back.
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

-- Existing historical and draft names must disappear together. Use nested
-- exception blocks so both the privacy operation and its undo are observable.
DO $privacy$
DECLARE
  target_id uuid;
  biz_id uuid;
  other_id uuid;
  bb constant uuid := '9a1e5100-0000-4000-8000-000000000202';
  bb_before jsonb;
  old_run uuid;
  item public.payroll_lines%ROWTYPE;
  employee_before jsonb;
  lines_before jsonb;
  expected_lines jsonb;
  history_before jsonb;
  why text;
BEGIN
  BEGIN
    SELECT * INTO STRICT item FROM public.payroll_lines;
    target_id := item.employee_id;
    biz_id := item.business_id;
    old_run := item.payroll_run_id;
    UPDATE public.payroll_runs
      SET status='finalized', finalized_at=now(), finalized_seq=80
      WHERE id=old_run;
    INSERT INTO public.payroll_runs
      (business_id,period_month,calculation_version,fingerprint,employee_count,
       total_base,total_deductions,total_net_payable)
      VALUES (biz_id,'2026-02-01',1,repeat('b',64),2,200,0,200)
      RETURNING id INTO item.payroll_run_id;
    item.id := gen_random_uuid();
    item.employee_name_snapshot := 'Newer sample name';
    item.days_in_month := 28;
    item.eligible_from := '2026-02-01';
    item.eligible_to := '2026-02-28';
    item.eligible_days := 28;
    INSERT INTO public.payroll_lines SELECT (item).*;

    INSERT INTO public.employees
      (business_id,employee_seq,employee_code,full_name,designation,joined_on,
       ledger_seq,idempotency_key,request_fingerprint)
      VALUES (biz_id,2,'EMP-000002','Other employee','Clerk','2026-01-01',
              81,gen_random_uuid(),repeat('c',64)) RETURNING id INTO other_id;
    item.id := gen_random_uuid();
    item.employee_id := other_id;
    item.employee_name_snapshot := 'Other employee';
    item.employee_code_snapshot := 'EMP-000002';
    INSERT INTO public.payroll_lines SELECT (item).*;

    -- The shared fixtures supply Business B. Reuse A's employee code and
    -- name to catch accidental matching by either instead of tenant and ID.
    INSERT INTO public.employees
      (business_id,employee_seq,employee_code,full_name,designation,joined_on,
       ledger_seq,idempotency_key,request_fingerprint)
      VALUES (bb,1,'EMP-000001','Sample','Clerk','2026-01-01',
              1,gen_random_uuid(),repeat('d',64)) RETURNING id INTO item.employee_id;
    INSERT INTO public.payroll_runs
      (business_id,period_month,calculation_version,fingerprint,employee_count,
       total_base,total_deductions,total_net_payable)
      VALUES (bb,'2026-02-01',1,repeat('e',64),1,100,0,100)
      RETURNING id INTO item.payroll_run_id;
    item.id := gen_random_uuid();
    item.business_id := bb;
    item.employee_name_snapshot := 'Sample';
    item.employee_code_snapshot := 'EMP-000001';
    INSERT INTO public.payroll_lines SELECT (item).*;
    SELECT jsonb_build_array(to_jsonb(e),to_jsonb(l)) INTO STRICT bb_before
      FROM public.employees e JOIN public.payroll_lines l
        ON l.employee_id=e.id AND l.business_id=e.business_id
      WHERE e.business_id=bb AND NOT e.is_anonymized AND NOT l.name_anonymized;

    SELECT to_jsonb(e) INTO STRICT employee_before FROM public.employees e WHERE id=target_id;
    SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id),
           jsonb_agg(CASE WHEN l.employee_id=target_id THEN
             to_jsonb(l) || jsonb_build_object('employee_name_snapshot','Former employee',
                                                'name_anonymized',true)
             ELSE to_jsonb(l) END ORDER BY l.id)
      INTO lines_before,expected_lines FROM public.payroll_lines l;
    IF jsonb_array_length(lines_before) <> 4 OR
       (SELECT count(*) FROM public.payroll_lines WHERE employee_id=target_id AND NOT name_anonymized) <> 2 THEN
      RAISE EXCEPTION 'Privacy fixture incomplete' USING ERRCODE='P0004';
    END IF;
    history_before := jsonb_build_array(
      (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.payroll_runs t),
      (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.payroll_line_segments t),
      (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.payroll_adjustments t),
      (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.salary_payments t),
      (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.salary_payment_reversals t),
      (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.staff_expenses t),
      (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.business_expense_refunds t),
      (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.reimbursement_payments t),
      (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.reimbursement_payment_reversals t));
    BEGIN
      UPDATE public.employees SET full_name='Former employee', phone=NULL,
        deactivation_reason=NULL, is_anonymized=true, anonymized_at=now(),
        anonymized_by='9a1e5100-0000-4000-8000-000000000104' WHERE id=target_id;
      IF (SELECT jsonb_build_array(to_jsonb(e),to_jsonb(l))
          FROM public.employees e JOIN public.payroll_lines l
            ON l.employee_id=e.id AND l.business_id=e.business_id
          WHERE e.business_id=bb) IS DISTINCT FROM bb_before THEN
        RAISE EXCEPTION 'Business A masking changed Business B' USING ERRCODE='P0004';
      END IF;
      IF (SELECT is_anonymized FROM public.employees WHERE id=target_id) IS NOT TRUE
         OR (SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM public.payroll_lines l)
            IS DISTINCT FROM expected_lines THEN
        RAISE EXCEPTION 'Wrong employee, draft or finalized snapshot after scrub' USING ERRCODE='P0004';
      END IF;
      IF jsonb_build_array(
      (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.payroll_runs t),
      (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.payroll_line_segments t),
      (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.payroll_adjustments t),
      (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.salary_payments t),
      (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.salary_payment_reversals t),
      (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.staff_expenses t),
      (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.business_expense_refunds t),
      (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.reimbursement_payments t),
      (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.reimbursement_payment_reversals t)) IS DISTINCT FROM history_before THEN
        RAISE EXCEPTION 'Payroll, payments or audit history changed' USING ERRCODE='P0004';
      END IF;
      BEGIN
        UPDATE public.employees SET is_anonymized=true, anonymized_at=now()+interval '1 day'
          WHERE id=target_id;
        RAISE EXCEPTION 'Repeated anonymization allowed' USING ERRCODE='P0004';
      EXCEPTION WHEN SQLSTATE '42501' THEN
        GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
        IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong guard hint' USING ERRCODE='P0004'; END IF;
      END;
      BEGIN
        UPDATE public.payroll_lines SET name_anonymized=false,employee_name_snapshot='Restored'
          WHERE employee_id=target_id AND payroll_run_id=old_run;
        RAISE EXCEPTION 'Restored finalized name' USING ERRCODE='P0004';
      EXCEPTION WHEN SQLSTATE '42501' THEN
        GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
        IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong guard hint' USING ERRCODE='P0004'; END IF;
      END;
      RAISE EXCEPTION USING ERRCODE='Z0002';
    EXCEPTION WHEN SQLSTATE 'Z0002' THEN NULL;
    END;

    IF (SELECT jsonb_build_array(to_jsonb(e),to_jsonb(l))
          FROM public.employees e JOIN public.payroll_lines l
            ON l.employee_id=e.id AND l.business_id=e.business_id
          WHERE e.business_id=bb) IS DISTINCT FROM bb_before
       OR (SELECT to_jsonb(e) FROM public.employees e WHERE id=target_id) IS DISTINCT FROM employee_before
       OR (SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM public.payroll_lines l) IS DISTINCT FROM lines_before
       OR jsonb_build_array(
      (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.payroll_runs t),
      (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.payroll_line_segments t),
      (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.payroll_adjustments t),
      (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.salary_payments t),
      (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.salary_payment_reversals t),
      (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.staff_expenses t),
      (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.business_expense_refunds t),
      (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.reimbursement_payments t),
      (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.reimbursement_payment_reversals t)) IS DISTINCT FROM history_before THEN
      RAISE EXCEPTION 'Employee and snapshot undo was incomplete' USING ERRCODE='P0004';
    END IF;
    RAISE EXCEPTION USING ERRCODE='Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
END;
$privacy$;

DO $test$
DECLARE
  why text; saved public.payroll_lines%ROWTYPE;
BEGIN
  BEGIN
    -- Masked line cannot lose its only marker while the employee is still named.
    UPDATE public.payroll_lines SET name_anonymized=true,employee_name_snapshot='Former employee';
    DELETE FROM public.payroll_line_segments;
    BEGIN
      DELETE FROM public.payroll_lines;
      RAISE EXCEPTION 'Unexpected success: DELETE FROM public.payroll_lines' USING ERRCODE = 'P0004';
    EXCEPTION WHEN SQLSTATE '42501' THEN
      GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
      IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
    END;
    RAISE EXCEPTION USING ERRCODE='Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  BEGIN
    UPDATE public.employees SET is_anonymized=true,anonymized_at=now(),anonymized_by='9a1e5100-0000-4000-8000-000000000104',full_name='Former employee',phone=NULL,deactivation_reason=NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.employees' USING ERRCODE = 'P0004'; END IF;
    BEGIN
      UPDATE public.payroll_lines SET employee_name_snapshot='Restored';
      RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_lines SET' USING ERRCODE = 'P0004';
    EXCEPTION WHEN SQLSTATE '42501' THEN
      GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
      IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
    END;
    BEGIN
      UPDATE public.payroll_lines SET name_anonymized=false,employee_name_snapshot='Restored',base_amount=20,net_payable=20;
      RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_lines SET' USING ERRCODE = 'P0004';
    EXCEPTION WHEN SQLSTATE '42501' THEN
      GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
      IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
    END;
    IF (SELECT name_anonymized AND employee_name_snapshot='Former employee' FROM public.payroll_lines) IS NOT TRUE THEN
      RAISE EXCEPTION 'Employee transition did not scrub payroll' USING ERRCODE='P0004';
    END IF;
    BEGIN
      UPDATE public.payroll_lines SET employee_name_snapshot='Restored',name_anonymized=false,designation_snapshot='New';
      RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_lines SET' USING ERRCODE = 'P0004';
    EXCEPTION WHEN SQLSTATE '42501' THEN
      GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
      IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
    END;
    SELECT * INTO saved FROM public.payroll_lines;
    DELETE FROM public.payroll_line_segments;
    DELETE FROM public.payroll_lines;
    IF (NOT EXISTS (SELECT FROM public.payroll_lines)) IS NOT TRUE THEN RAISE EXCEPTION 'Draft cleared' USING ERRCODE = 'P0004'; END IF;
    saved.id := gen_random_uuid();
    saved.name_anonymized := false;
    saved.employee_name_snapshot := 'Restored';
    BEGIN
      INSERT INTO public.payroll_lines SELECT (saved).*;
      RAISE EXCEPTION 'Unexpected success: INSERT INTO public.payroll_lines' USING ERRCODE = 'P0004';
    EXCEPTION WHEN SQLSTATE '42501' THEN
      GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
      IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
    END;
    saved.name_anonymized := true;
    BEGIN
      INSERT INTO public.payroll_lines SELECT (saved).*;
      RAISE EXCEPTION 'Unexpected success: INSERT INTO public.payroll_lines' USING ERRCODE = 'P0004';
    EXCEPTION WHEN SQLSTATE '42501' THEN
      GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
      IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
    END;
    saved.employee_name_snapshot := 'Former employee';
    INSERT INTO public.payroll_lines SELECT (saved).*;
    IF ((SELECT to_jsonb(pl)=to_jsonb(saved) FROM public.payroll_lines pl)) IS NOT TRUE THEN RAISE EXCEPTION 'Masked reconstruction' USING ERRCODE = 'P0004'; END IF;
    UPDATE public.payroll_lines SET base_amount=75,net_payable=75;
    IF ((SELECT name_anonymized AND employee_name_snapshot='Former employee' AND base_amount=75 AND net_payable=75 FROM public.payroll_lines)) IS NOT TRUE THEN RAISE EXCEPTION 'Masked recalculation' USING ERRCODE = 'P0004'; END IF;
    RAISE EXCEPTION USING ERRCODE='Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  UPDATE public.business_staff_counters SET last_employee_seq=2;
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.business_staff_counters' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    UPDATE public.business_staff_counters SET last_employee_seq=1;
    RAISE EXCEPTION 'Unexpected success: UPDATE public.business_staff_counters SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  UPDATE public.business_staff_counters SET last_salary_payment_seq=2;
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.business_staff_counters' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    UPDATE public.business_staff_counters SET last_salary_payment_seq=1;
    RAISE EXCEPTION 'Unexpected success: UPDATE public.business_staff_counters SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  UPDATE public.business_staff_counters SET last_salary_reversal_seq=2;
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.business_staff_counters' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    UPDATE public.business_staff_counters SET last_salary_reversal_seq=1;
    RAISE EXCEPTION 'Unexpected success: UPDATE public.business_staff_counters SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  UPDATE public.business_staff_counters SET last_expense_seq=2;
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.business_staff_counters' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    UPDATE public.business_staff_counters SET last_expense_seq=1;
    RAISE EXCEPTION 'Unexpected success: UPDATE public.business_staff_counters SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  UPDATE public.business_staff_counters SET last_expense_refund_seq=2;
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.business_staff_counters' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    UPDATE public.business_staff_counters SET last_expense_refund_seq=1;
    RAISE EXCEPTION 'Unexpected success: UPDATE public.business_staff_counters SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  UPDATE public.business_staff_counters SET last_reimbursement_seq=2;
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.business_staff_counters' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    UPDATE public.business_staff_counters SET last_reimbursement_seq=1;
    RAISE EXCEPTION 'Unexpected success: UPDATE public.business_staff_counters SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  UPDATE public.business_staff_counters SET last_reimbursement_reversal_seq=2;
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.business_staff_counters' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    UPDATE public.business_staff_counters SET last_reimbursement_reversal_seq=1;
    RAISE EXCEPTION 'Unexpected success: UPDATE public.business_staff_counters SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  UPDATE public.business_staff_counters SET last_ledger_seq=2;
  IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.business_staff_counters' USING ERRCODE = 'P0004'; END IF;
  BEGIN
    UPDATE public.business_staff_counters SET last_ledger_seq=1;
    RAISE EXCEPTION 'Unexpected success: UPDATE public.business_staff_counters SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.payroll_lines SET employee_name_snapshot='Former employee',name_anonymized=true;
    IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.payroll_lines' USING ERRCODE = 'P0004'; END IF;
    BEGIN
      UPDATE public.payroll_lines SET employee_name_snapshot='Restored',name_anonymized=false;
      RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_lines SET' USING ERRCODE = 'P0004';
    EXCEPTION WHEN SQLSTATE '42501' THEN
      GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
      IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
    END;
    RAISE EXCEPTION USING ERRCODE='Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  BEGIN
    UPDATE public.payroll_lines SET designation_snapshot='New';
    IF NOT FOUND THEN RAISE EXCEPTION 'No row changed: UPDATE public.payroll_lines' USING ERRCODE = 'P0004'; END IF;
    RAISE EXCEPTION USING ERRCODE='Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  BEGIN
    UPDATE public.employees SET status='inactive';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.employees SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.attendance_entries SET status='voided';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.attendance_entries SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.payroll_runs SET status='finalized';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_runs SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.staff_expenses SET approval_status='approved' WHERE expense_seq=1;
    RAISE EXCEPTION 'Unexpected success: UPDATE public.staff_expenses SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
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
  BEGIN
    DELETE FROM public.business_staff_counters;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.business_staff_counters' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.business_staff_counters SET business_id='9a1e5100-0000-4000-8000-000000000202';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.business_staff_counters SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.employees;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.employees' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.employees SET id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.employees SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.employee_compensation;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.employee_compensation' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.employee_compensation SET id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.employee_compensation SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.attendance_entries;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.attendance_entries' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.attendance_entries SET id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.attendance_entries SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.attendance_day_marks;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.attendance_day_marks' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.attendance_day_marks SET id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.attendance_day_marks SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.payroll_runs;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.payroll_runs' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.payroll_runs SET id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_runs SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.payroll_lines;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.payroll_lines' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.payroll_lines SET id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_lines SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.payroll_line_segments;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.payroll_line_segments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.payroll_line_segments SET id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_line_segments SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.payroll_adjustments;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.payroll_adjustments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.payroll_adjustments SET id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_adjustments SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.salary_payments;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.salary_payments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.salary_payments SET id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.salary_payments SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.salary_payment_reversals;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.salary_payment_reversals' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.salary_payment_reversals SET id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.salary_payment_reversals SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.staff_expenses;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.staff_expenses' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.staff_expenses SET id=gen_random_uuid() WHERE expense_seq=1;
    RAISE EXCEPTION 'Unexpected success: UPDATE public.staff_expenses SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.business_expense_refunds;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.business_expense_refunds' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.business_expense_refunds SET id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.business_expense_refunds SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.reimbursement_payments;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.reimbursement_payments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.reimbursement_payments SET id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.reimbursement_payments SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    DELETE FROM public.reimbursement_payment_reversals;
    RAISE EXCEPTION 'Unexpected success: DELETE FROM public.reimbursement_payment_reversals' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.reimbursement_payment_reversals SET id=gen_random_uuid();
    RAISE EXCEPTION 'Unexpected success: UPDATE public.reimbursement_payment_reversals SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.payroll_lines SELECT * FROM public.payroll_lines;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.payroll_lines' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    INSERT INTO public.payroll_line_segments SELECT * FROM public.payroll_line_segments;
    RAISE EXCEPTION 'Unexpected success: INSERT INTO public.payroll_line_segments' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.employees SET full_name='Restored';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.employees SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.employees SET status='active',deactivated_seq=NULL,deactivated_on=NULL;
    RAISE EXCEPTION 'Unexpected success: UPDATE public.employees SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.attendance_entries SET ended_at=ended_at+interval '1 hour';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.attendance_entries SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.attendance_entries SET void_reason='Again';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.attendance_entries SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.payroll_runs SET status='draft',finalized_at=NULL,finalized_seq=NULL;
    RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_runs SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.payroll_lines SET employee_name_snapshot='Restored',name_anonymized=false;
    RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_lines SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.payroll_line_segments SET segment_no=2;
    RAISE EXCEPTION 'Unexpected success: UPDATE public.payroll_line_segments SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.staff_expenses SET approval_status='withdrawn',approved_amount=NULL WHERE expense_seq=1;
    RAISE EXCEPTION 'Unexpected success: UPDATE public.staff_expenses SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.staff_expenses SET void_reason='Again' WHERE expense_seq=1;
    RAISE EXCEPTION 'Unexpected success: UPDATE public.staff_expenses SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
  BEGIN
    UPDATE public.business_expense_refunds SET void_reason='Again';
    RAISE EXCEPTION 'Unexpected success: UPDATE public.business_expense_refunds SET' USING ERRCODE = 'P0004';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS why = PG_EXCEPTION_HINT;
    IF why IS DISTINCT FROM 'immutable_change' THEN RAISE EXCEPTION 'Wrong failure hint: %', why USING ERRCODE = 'P0004'; END IF;
  END;
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '{}';
DO $test$
BEGIN
  RAISE NOTICE 'PASS FILE B04_forbidden_changes';
END;
$test$;

