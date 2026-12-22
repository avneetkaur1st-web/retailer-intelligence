-- J04_account_deletion | account deletion: cascade, archive, anonymization and cleared user references
-- Stage 10 draft only (migrations 005 to 011). The runner supplies fixtures and rolls back.
-- PREREQUISITE: Stage 3A migration 013 must already be INSTALLED in the test project,
-- because this test deletes an owner with stock history. The Stage 10 runner does
-- not load 013. Without it this test fails at the first check and nothing else runs.
DO $test$
BEGIN
  IF current_setting('plpgsql.check_asserts') IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'plpgsql.check_asserts is off, so ASSERT would check nothing' USING ERRCODE = 'P0004';
  END IF;
  ASSERT current_setting('rtest.stage10_mode', true) = 'draft'
    AND current_setting('rtest.harness_txid', true) = txid_current()::text
    AND now() < statement_timestamp()
    AND current_user = 'postgres', 'requires the draft harness transaction';
  ASSERT to_regprocedure('public.anonymize_former_employee(uuid)') IS NOT NULL,
    'migration 011 is not loaded in this transaction';
  ASSERT to_regprocedure('public.guard_inventory_movement_insert()') IS NOT NULL,
    'PREREQUISITE MISSING: J04 needs Stage 3A migration 013 to be installed; this runner does not load it';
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
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000401', 'Asha Patil', '9876543210', 'Cashier', '2020-01-01', 10000, false);
  PERFORM set_config('rtest.a1', r->>'employee_id', true);
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000402', 'Ravi Kumar', '9876543210', 'Cashier', '2020-01-01', 10000, false);
  PERFORM set_config('rtest.a2', r->>'employee_id', true);
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000403', 'Meena Shah', '9876543210', 'Cashier', '2020-01-01', 10000, false);
  PERFORM set_config('rtest.a3', r->>'employee_id', true);
  r := public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000404', '2020-03-02 09:00+05:30', '2020-03-02 17:00+05:30', NULL, NULL);
  PERFORM set_config('rtest.n1', r->>'entry_id', true);
  r := public.correct_attendance_entry(current_setting('rtest.n1')::uuid, '9a1e5100-0000-4000-8000-000000000405', '2020-03-02 10:00+05:30', '2020-03-02 17:00+05:30', 'Wrong time', NULL, NULL);
  r := public.record_attendance_interval(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000406', '2020-03-04 09:00+05:30', '2020-03-04 17:00+05:30', NULL, NULL);
  PERFORM set_config('rtest.n2', r->>'entry_id', true);
  r := public.void_attendance_entry(current_setting('rtest.n2')::uuid, 'Entered twice');
  r := public.set_attendance_day_mark(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000407', '2020-03-03', 'paid_leave', NULL);
  r := public.clock_in(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000408', '2020-03-05 09:00+05:30', NULL);
  PERFORM set_config('rtest.n3', r->>'entry_id', true);
  r := public.clock_out(current_setting('rtest.n3')::uuid, '2020-03-05 17:00+05:30');
  r := public.deactivate_employee(current_setting('rtest.a2')::uuid, '2020-03-31', NULL);
  r := public.deactivate_employee(current_setting('rtest.a3')::uuid, '2020-03-31', 'Moved to Pune');
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-03-01');
  PERFORM set_config('rtest.run', r->>'run_id', true);
  PERFORM set_config('rtest.fp_run', r->>'fingerprint', true);
  r := public.finalize_payroll_run(current_setting('rtest.run')::uuid, current_setting('rtest.fp_run'));
  ASSERT r->>'status' = 'finalized' AND (r->>'replayed')::boolean IS FALSE, 'finalized';
  r := public.record_salary_payment(current_setting('rtest.run')::uuid, current_setting('rtest.a2')::uuid, '9a1e5100-0000-4000-8000-000000000410', 10000, '2020-03-31 18:00+05:30', 'cash');
  r := public.anonymize_former_employee(current_setting('rtest.a2')::uuid);
  r := public.record_salary_payment(current_setting('rtest.run')::uuid, current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000411', 4000, '2020-03-31 18:00+05:30', 'cash');
  PERFORM set_config('rtest.s1', r->>'payment_id', true);
  r := public.reverse_salary_payment(current_setting('rtest.s1')::uuid, '9a1e5100-0000-4000-8000-000000000412', 1000, 'Sent twice');
  r := public.add_payroll_adjustment(current_setting('rtest.run')::uuid, current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000413', 250, 'Festival bonus');
  r := public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000420', current_setting('rtest.a1')::uuid, 'travel', NULL, 400, '2020-03-10', 'employee_paid_reimbursable', NULL, NULL);
  PERFORM set_config('rtest.c1', r->>'expense_id', true);
  r := public.decide_reimbursement_claim(current_setting('rtest.c1')::uuid, 'approved', 300);
  r := public.record_reimbursement_payment(current_setting('rtest.c1')::uuid, '9a1e5100-0000-4000-8000-000000000421', 200, '2020-04-02 12:00+05:30', 'upi');
  PERFORM set_config('rtest.m1', r->>'payment_id', true);
  r := public.reverse_reimbursement_payment(current_setting('rtest.m1')::uuid, '9a1e5100-0000-4000-8000-000000000422', 50, 'Wrong account');
  r := public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000423', current_setting('rtest.a1')::uuid, 'travel', NULL, 90, '2020-03-10', 'employee_paid_reimbursable', NULL, NULL);
  PERFORM set_config('rtest.c2', r->>'expense_id', true);
  r := public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000424', current_setting('rtest.a3')::uuid, 'travel', NULL, 500, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash');
  PERFORM set_config('rtest.x1', r->>'expense_id', true);
  r := public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000425', 20, '2020-04-05 12:00+05:30', 'cash', 'Returned goods');
  r := public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000426', 30, '2020-04-05 12:00+05:30', 'cash', 'Returned goods');
  PERFORM set_config('rtest.f1', r->>'refund_id', true);
  r := public.void_business_expense_refund(current_setting('rtest.f1')::uuid, 'Wrong entry');
  r := public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000427', NULL, 'travel', NULL, 75, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash');
  PERFORM set_config('rtest.x2', r->>'expense_id', true);
  r := public.void_staff_expense(current_setting('rtest.x2')::uuid, 'Entered twice');
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-04-01');
  PERFORM set_config('rtest.apr', r->>'run_id', true);
  PERFORM set_config('rtest.fp_apr', r->>'fingerprint', true);
  r := public.clock_in(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000430', NULL, NULL);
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
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000202', '9a1e5100-0000-4000-8000-000000000401', 'Bina Rao', '9876543210', 'Cashier', '2020-01-01', 10000, false);
  PERFORM set_config('rtest.b1', r->>'employee_id', true);
  r := public.deactivate_employee(current_setting('rtest.b1')::uuid, '2020-03-31', 'Left');
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000202', '2020-03-01');
  PERFORM set_config('rtest.brun', r->>'run_id', true);
  PERFORM set_config('rtest.fp_brun', r->>'fingerprint', true);
  r := public.finalize_payroll_run(current_setting('rtest.brun')::uuid, current_setting('rtest.fp_brun'));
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
  ASSERT (SELECT count(*) FROM public.employees AS t WHERE t.created_by = '9a1e5100-0000-4000-8000-000000000101') > 0, 'employees.created_by refers to the owner';
  ASSERT (SELECT count(*) FROM public.employees AS t WHERE t.anonymized_by = '9a1e5100-0000-4000-8000-000000000101') > 0, 'employees.anonymized_by refers to the owner';
  ASSERT (SELECT count(*) FROM public.employee_compensation AS t WHERE t.created_by = '9a1e5100-0000-4000-8000-000000000101') > 0, 'employee_compensation.created_by refers to the owner';
  ASSERT (SELECT count(*) FROM public.attendance_entries AS t WHERE t.created_by = '9a1e5100-0000-4000-8000-000000000101') > 0, 'attendance_entries.created_by refers to the owner';
  ASSERT (SELECT count(*) FROM public.attendance_entries AS t WHERE t.closed_by = '9a1e5100-0000-4000-8000-000000000101') > 0, 'attendance_entries.closed_by refers to the owner';
  ASSERT (SELECT count(*) FROM public.attendance_entries AS t WHERE t.voided_by = '9a1e5100-0000-4000-8000-000000000101') > 0, 'attendance_entries.voided_by refers to the owner';
  ASSERT (SELECT count(*) FROM public.attendance_day_marks AS t WHERE t.created_by = '9a1e5100-0000-4000-8000-000000000101') > 0, 'attendance_day_marks.created_by refers to the owner';
  ASSERT (SELECT count(*) FROM public.payroll_runs AS t WHERE t.finalized_by = '9a1e5100-0000-4000-8000-000000000101') > 0, 'payroll_runs.finalized_by refers to the owner';
  ASSERT (SELECT count(*) FROM public.payroll_adjustments AS t WHERE t.created_by = '9a1e5100-0000-4000-8000-000000000101') > 0, 'payroll_adjustments.created_by refers to the owner';
  ASSERT (SELECT count(*) FROM public.salary_payments AS t WHERE t.created_by = '9a1e5100-0000-4000-8000-000000000101') > 0, 'salary_payments.created_by refers to the owner';
  ASSERT (SELECT count(*) FROM public.salary_payment_reversals AS t WHERE t.created_by = '9a1e5100-0000-4000-8000-000000000101') > 0, 'salary_payment_reversals.created_by refers to the owner';
  ASSERT (SELECT count(*) FROM public.staff_expenses AS t WHERE t.created_by = '9a1e5100-0000-4000-8000-000000000101') > 0, 'staff_expenses.created_by refers to the owner';
  ASSERT (SELECT count(*) FROM public.staff_expenses AS t WHERE t.decided_by = '9a1e5100-0000-4000-8000-000000000101') > 0, 'staff_expenses.decided_by refers to the owner';
  ASSERT (SELECT count(*) FROM public.staff_expenses AS t WHERE t.voided_by = '9a1e5100-0000-4000-8000-000000000101') > 0, 'staff_expenses.voided_by refers to the owner';
  ASSERT (SELECT count(*) FROM public.business_expense_refunds AS t WHERE t.created_by = '9a1e5100-0000-4000-8000-000000000101') > 0, 'business_expense_refunds.created_by refers to the owner';
  ASSERT (SELECT count(*) FROM public.business_expense_refunds AS t WHERE t.voided_by = '9a1e5100-0000-4000-8000-000000000101') > 0, 'business_expense_refunds.voided_by refers to the owner';
  ASSERT (SELECT count(*) FROM public.reimbursement_payments AS t WHERE t.created_by = '9a1e5100-0000-4000-8000-000000000101') > 0, 'reimbursement_payments.created_by refers to the owner';
  ASSERT (SELECT count(*) FROM public.reimbursement_payment_reversals AS t WHERE t.created_by = '9a1e5100-0000-4000-8000-000000000101') > 0, 'reimbursement_payment_reversals.created_by refers to the owner';
  INSERT INTO public.products (id, business_id, sku, product_name, category, unit_cost, selling_price, current_stock)
  VALUES ('9a1e5100-0000-4000-8000-000000000671', '9a1e5100-0000-4000-8000-000000000202', 'S10-1', 'Test product', 'Test', 1, 2, 5);
  INSERT INTO public.inventory_movements (business_id, product_id, movement_type, quantity_delta, stock_before, stock_after, unit_cost_snapshot, created_by)
  VALUES ('9a1e5100-0000-4000-8000-000000000202', '9a1e5100-0000-4000-8000-000000000671', 'initial_import', 5, 0, 5, 1, '9a1e5100-0000-4000-8000-000000000102');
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
        'payments', (SELECT jsonb_agg(to_jsonb(sp) ORDER BY sp.id) FROM public.salary_payments AS sp),
        'reversals', (SELECT jsonb_agg(to_jsonb(sv) ORDER BY sv.id) FROM public.salary_payment_reversals AS sv),
        'staff_expenses', (SELECT jsonb_agg(to_jsonb(x1) ORDER BY x1.id) FROM public.staff_expenses AS x1),
        'business_expense_refunds', (SELECT jsonb_agg(to_jsonb(x2) ORDER BY x2.id) FROM public.business_expense_refunds AS x2),
        'reimbursement_payments', (SELECT jsonb_agg(to_jsonb(x3) ORDER BY x3.id) FROM public.reimbursement_payments AS x3),
        'reimbursement_payment_reversals', (SELECT jsonb_agg(to_jsonb(x4) ORDER BY x4.id) FROM public.reimbursement_payment_reversals AS x4),
        'counters', (SELECT jsonb_agg(to_jsonb(n) ORDER BY n.business_id) FROM public.business_staff_counters AS n)
      )::text), true);
  PERFORM set_config('rtest.noref', (SELECT jsonb_build_object(
        'employees', (SELECT jsonb_agg(to_jsonb(e) - ARRAY['full_name', 'phone', 'deactivation_reason', 'is_anonymized', 'anonymized_at', 'anonymized_by'] - ARRAY['created_by', 'closed_by', 'voided_by', 'finalized_by', 'decided_by', 'anonymized_by'] ORDER BY e.id) FROM public.employees AS e),
        'compensation', (SELECT jsonb_agg(to_jsonb(c) - ARRAY['created_by', 'closed_by', 'voided_by', 'finalized_by', 'decided_by', 'anonymized_by'] ORDER BY c.id) FROM public.employee_compensation AS c),
        'attendance', (SELECT jsonb_agg(to_jsonb(a) - ARRAY['created_by', 'closed_by', 'voided_by', 'finalized_by', 'decided_by', 'anonymized_by'] ORDER BY a.id) FROM public.attendance_entries AS a),
        'marks', (SELECT jsonb_agg(to_jsonb(m) - ARRAY['created_by', 'closed_by', 'voided_by', 'finalized_by', 'decided_by', 'anonymized_by'] ORDER BY m.id) FROM public.attendance_day_marks AS m),
        'runs', (SELECT jsonb_agg(to_jsonb(p) - ARRAY['created_by', 'closed_by', 'voided_by', 'finalized_by', 'decided_by', 'anonymized_by'] ORDER BY p.id) FROM public.payroll_runs AS p),
        'lines', (SELECT jsonb_agg(to_jsonb(l) - ARRAY['employee_name_snapshot', 'name_anonymized'] - ARRAY['created_by', 'closed_by', 'voided_by', 'finalized_by', 'decided_by', 'anonymized_by'] ORDER BY l.id) FROM public.payroll_lines AS l),
        'segments', (SELECT jsonb_agg(to_jsonb(g) - ARRAY['created_by', 'closed_by', 'voided_by', 'finalized_by', 'decided_by', 'anonymized_by'] ORDER BY g.id) FROM public.payroll_line_segments AS g),
        'adjustments', (SELECT jsonb_agg(to_jsonb(j) - ARRAY['created_by', 'closed_by', 'voided_by', 'finalized_by', 'decided_by', 'anonymized_by'] ORDER BY j.id) FROM public.payroll_adjustments AS j),
        'payments', (SELECT jsonb_agg(to_jsonb(sp) - ARRAY['created_by', 'closed_by', 'voided_by', 'finalized_by', 'decided_by', 'anonymized_by'] ORDER BY sp.id) FROM public.salary_payments AS sp),
        'reversals', (SELECT jsonb_agg(to_jsonb(sv) - ARRAY['created_by', 'closed_by', 'voided_by', 'finalized_by', 'decided_by', 'anonymized_by'] ORDER BY sv.id) FROM public.salary_payment_reversals AS sv),
        'staff_expenses', (SELECT jsonb_agg(to_jsonb(x1) - ARRAY['created_by', 'closed_by', 'voided_by', 'finalized_by', 'decided_by', 'anonymized_by'] ORDER BY x1.id) FROM public.staff_expenses AS x1),
        'business_expense_refunds', (SELECT jsonb_agg(to_jsonb(x2) - ARRAY['created_by', 'closed_by', 'voided_by', 'finalized_by', 'decided_by', 'anonymized_by'] ORDER BY x2.id) FROM public.business_expense_refunds AS x2),
        'reimbursement_payments', (SELECT jsonb_agg(to_jsonb(x3) - ARRAY['created_by', 'closed_by', 'voided_by', 'finalized_by', 'decided_by', 'anonymized_by'] ORDER BY x3.id) FROM public.reimbursement_payments AS x3),
        'reimbursement_payment_reversals', (SELECT jsonb_agg(to_jsonb(x4) - ARRAY['created_by', 'closed_by', 'voided_by', 'finalized_by', 'decided_by', 'anonymized_by'] ORDER BY x4.id) FROM public.reimbursement_payment_reversals AS x4),
        'counters', (SELECT jsonb_agg(to_jsonb(n) - ARRAY['created_by', 'closed_by', 'voided_by', 'finalized_by', 'decided_by', 'anonymized_by'] ORDER BY n.business_id) FROM public.business_staff_counters AS n)
      )::text), true);
  PERFORM set_config('rtest.sal', (SELECT jsonb_agg(to_jsonb(b) ORDER BY b.payroll_run_id, b.employee_id)::text FROM public.v_payroll_employee_balances AS b), true);
  PERFORM set_config('rtest.bb', concat((SELECT to_jsonb(e)::text FROM public.employees AS e WHERE e.id = current_setting('rtest.b1')::uuid), (SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id)::text FROM public.payroll_lines AS l WHERE l.business_id = '9a1e5100-0000-4000-8000-000000000202'), (SELECT to_jsonb(b)::text FROM public.businesses AS b WHERE b.id = '9a1e5100-0000-4000-8000-000000000202')), true);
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
  BEGIN
    DELETE FROM auth.users WHERE id = '9a1e5100-0000-4000-8000-000000000102';
    ASSERT (SELECT e.is_anonymized FROM public.employees AS e WHERE e.id = current_setting('rtest.b1')::uuid),
      'the deletion must have started its work';
    RAISE EXCEPTION 'forced failure after the deletion' USING ERRCODE = 'RTFRC';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
    ASSERT v_state = 'RTFRC',
      'deleting an owner with inventory movements: got ' || v_state || ' [' || COALESCE(v_hint, '') || '] ' || v_message;
  END;
  ASSERT current_setting('rtest.snap') = (SELECT jsonb_build_object(
        'employees', (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.id) FROM public.employees AS e),
        'compensation', (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM public.employee_compensation AS c),
        'attendance', (SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM public.attendance_entries AS a),
        'marks', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.attendance_day_marks AS m),
        'runs', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.payroll_runs AS p),
        'lines', (SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM public.payroll_lines AS l),
        'segments', (SELECT jsonb_agg(to_jsonb(g) ORDER BY g.id) FROM public.payroll_line_segments AS g),
        'adjustments', (SELECT jsonb_agg(to_jsonb(j) ORDER BY j.id) FROM public.payroll_adjustments AS j),
        'payments', (SELECT jsonb_agg(to_jsonb(sp) ORDER BY sp.id) FROM public.salary_payments AS sp),
        'reversals', (SELECT jsonb_agg(to_jsonb(sv) ORDER BY sv.id) FROM public.salary_payment_reversals AS sv),
        'staff_expenses', (SELECT jsonb_agg(to_jsonb(x1) ORDER BY x1.id) FROM public.staff_expenses AS x1),
        'business_expense_refunds', (SELECT jsonb_agg(to_jsonb(x2) ORDER BY x2.id) FROM public.business_expense_refunds AS x2),
        'reimbursement_payments', (SELECT jsonb_agg(to_jsonb(x3) ORDER BY x3.id) FROM public.reimbursement_payments AS x3),
        'reimbursement_payment_reversals', (SELECT jsonb_agg(to_jsonb(x4) ORDER BY x4.id) FROM public.reimbursement_payment_reversals AS x4),
        'counters', (SELECT jsonb_agg(to_jsonb(n) ORDER BY n.business_id) FROM public.business_staff_counters AS n)
      )::text), 'a failed deletion anonymizes nobody';
  ASSERT current_setting('rtest.bb') = concat((SELECT to_jsonb(e)::text FROM public.employees AS e WHERE e.id = current_setting('rtest.b1')::uuid), (SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id)::text FROM public.payroll_lines AS l WHERE l.business_id = '9a1e5100-0000-4000-8000-000000000202'), (SELECT to_jsonb(b)::text FROM public.businesses AS b WHERE b.id = '9a1e5100-0000-4000-8000-000000000202')), 'and leaves the business active';
  ASSERT EXISTS (SELECT 1 FROM public.profiles AS p WHERE p.id = '9a1e5100-0000-4000-8000-000000000102'), 'and the profile';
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
  DELETE FROM auth.users WHERE id = '9a1e5100-0000-4000-8000-000000000101';
  ASSERT FOUND, 'user not deleted';
  ASSERT NOT EXISTS (SELECT 1 FROM public.profiles AS p WHERE p.id = '9a1e5100-0000-4000-8000-000000000101'), 'the profile is deleted with the user';
  ASSERT (SELECT b.owner_user_id IS NULL AND NOT b.is_active AND b.archived_at IS NOT NULL FROM public.businesses AS b WHERE b.id = '9a1e5100-0000-4000-8000-000000000201'), 'the business is archived';
  ASSERT (SELECT e.full_name = 'Former employee' AND e.phone IS NULL AND e.deactivation_reason IS NULL AND e.is_anonymized AND e.anonymized_at IS NOT NULL AND e.anonymized_by IS NULL AND e.status = 'active' FROM public.employees AS e WHERE e.id = current_setting('rtest.a1')::uuid), 'current staff: masked, still active';
  ASSERT (SELECT e.full_name = 'Former employee' AND e.phone IS NULL AND e.deactivation_reason IS NULL AND e.is_anonymized AND e.anonymized_at IS NOT NULL AND e.anonymized_by IS NULL AND e.status = 'inactive' FROM public.employees AS e WHERE e.id = current_setting('rtest.a3')::uuid), 'former staff with salary owed';
  ASSERT (SELECT count(*) = 2 AND bool_and(l.name_anonymized AND l.employee_name_snapshot = 'Former employee') FROM public.payroll_lines AS l WHERE l.employee_id = current_setting('rtest.a1')::uuid), 'finalized and draft names';
  ASSERT (SELECT count(*) = 1 AND bool_and(l.name_anonymized AND l.employee_name_snapshot = 'Former employee') FROM public.payroll_lines AS l WHERE l.employee_id = current_setting('rtest.a2')::uuid), 'already masked names';
  ASSERT (SELECT count(*) = 1 AND bool_and(l.name_anonymized AND l.employee_name_snapshot = 'Former employee') FROM public.payroll_lines AS l WHERE l.employee_id = current_setting('rtest.a3')::uuid), 'names of former staff';
  ASSERT (SELECT e.full_name = 'Former employee' AND e.phone IS NULL AND e.deactivation_reason IS NULL AND e.is_anonymized AND e.anonymized_at IS NOT NULL AND e.anonymized_by IS NULL FROM public.employees AS e WHERE e.id = current_setting('rtest.a2')::uuid), 'the earlier actor is cleared, the rest stays';
  ASSERT current_setting('rtest.noref') = (SELECT jsonb_build_object(
        'employees', (SELECT jsonb_agg(to_jsonb(e) - ARRAY['full_name', 'phone', 'deactivation_reason', 'is_anonymized', 'anonymized_at', 'anonymized_by'] - ARRAY['created_by', 'closed_by', 'voided_by', 'finalized_by', 'decided_by', 'anonymized_by'] ORDER BY e.id) FROM public.employees AS e),
        'compensation', (SELECT jsonb_agg(to_jsonb(c) - ARRAY['created_by', 'closed_by', 'voided_by', 'finalized_by', 'decided_by', 'anonymized_by'] ORDER BY c.id) FROM public.employee_compensation AS c),
        'attendance', (SELECT jsonb_agg(to_jsonb(a) - ARRAY['created_by', 'closed_by', 'voided_by', 'finalized_by', 'decided_by', 'anonymized_by'] ORDER BY a.id) FROM public.attendance_entries AS a),
        'marks', (SELECT jsonb_agg(to_jsonb(m) - ARRAY['created_by', 'closed_by', 'voided_by', 'finalized_by', 'decided_by', 'anonymized_by'] ORDER BY m.id) FROM public.attendance_day_marks AS m),
        'runs', (SELECT jsonb_agg(to_jsonb(p) - ARRAY['created_by', 'closed_by', 'voided_by', 'finalized_by', 'decided_by', 'anonymized_by'] ORDER BY p.id) FROM public.payroll_runs AS p),
        'lines', (SELECT jsonb_agg(to_jsonb(l) - ARRAY['employee_name_snapshot', 'name_anonymized'] - ARRAY['created_by', 'closed_by', 'voided_by', 'finalized_by', 'decided_by', 'anonymized_by'] ORDER BY l.id) FROM public.payroll_lines AS l),
        'segments', (SELECT jsonb_agg(to_jsonb(g) - ARRAY['created_by', 'closed_by', 'voided_by', 'finalized_by', 'decided_by', 'anonymized_by'] ORDER BY g.id) FROM public.payroll_line_segments AS g),
        'adjustments', (SELECT jsonb_agg(to_jsonb(j) - ARRAY['created_by', 'closed_by', 'voided_by', 'finalized_by', 'decided_by', 'anonymized_by'] ORDER BY j.id) FROM public.payroll_adjustments AS j),
        'payments', (SELECT jsonb_agg(to_jsonb(sp) - ARRAY['created_by', 'closed_by', 'voided_by', 'finalized_by', 'decided_by', 'anonymized_by'] ORDER BY sp.id) FROM public.salary_payments AS sp),
        'reversals', (SELECT jsonb_agg(to_jsonb(sv) - ARRAY['created_by', 'closed_by', 'voided_by', 'finalized_by', 'decided_by', 'anonymized_by'] ORDER BY sv.id) FROM public.salary_payment_reversals AS sv),
        'staff_expenses', (SELECT jsonb_agg(to_jsonb(x1) - ARRAY['created_by', 'closed_by', 'voided_by', 'finalized_by', 'decided_by', 'anonymized_by'] ORDER BY x1.id) FROM public.staff_expenses AS x1),
        'business_expense_refunds', (SELECT jsonb_agg(to_jsonb(x2) - ARRAY['created_by', 'closed_by', 'voided_by', 'finalized_by', 'decided_by', 'anonymized_by'] ORDER BY x2.id) FROM public.business_expense_refunds AS x2),
        'reimbursement_payments', (SELECT jsonb_agg(to_jsonb(x3) - ARRAY['created_by', 'closed_by', 'voided_by', 'finalized_by', 'decided_by', 'anonymized_by'] ORDER BY x3.id) FROM public.reimbursement_payments AS x3),
        'reimbursement_payment_reversals', (SELECT jsonb_agg(to_jsonb(x4) - ARRAY['created_by', 'closed_by', 'voided_by', 'finalized_by', 'decided_by', 'anonymized_by'] ORDER BY x4.id) FROM public.reimbursement_payment_reversals AS x4),
        'counters', (SELECT jsonb_agg(to_jsonb(n) - ARRAY['created_by', 'closed_by', 'voided_by', 'finalized_by', 'decided_by', 'anonymized_by'] ORDER BY n.business_id) FROM public.business_staff_counters AS n)
      )::text), 'only approved fields and user references changed, in any table';
  ASSERT current_setting('rtest.sal') = (SELECT jsonb_agg(to_jsonb(b) ORDER BY b.payroll_run_id, b.employee_id)::text FROM public.v_payroll_employee_balances AS b), 'salary balances';
  ASSERT current_setting('rtest.bb') = concat((SELECT to_jsonb(e)::text FROM public.employees AS e WHERE e.id = current_setting('rtest.b1')::uuid), (SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id)::text FROM public.payroll_lines AS l WHERE l.business_id = '9a1e5100-0000-4000-8000-000000000202'), (SELECT to_jsonb(b)::text FROM public.businesses AS b WHERE b.id = '9a1e5100-0000-4000-8000-000000000202')), 'another business is untouched';
  ASSERT (SELECT count(*) FROM public.employees AS t WHERE t.created_by = '9a1e5100-0000-4000-8000-000000000101') = 0, 'employees.created_by is cleared';
  ASSERT (SELECT count(*) FROM public.employees AS t WHERE t.anonymized_by = '9a1e5100-0000-4000-8000-000000000101') = 0, 'employees.anonymized_by is cleared';
  ASSERT (SELECT count(*) FROM public.employee_compensation AS t WHERE t.created_by = '9a1e5100-0000-4000-8000-000000000101') = 0, 'employee_compensation.created_by is cleared';
  ASSERT (SELECT count(*) FROM public.attendance_entries AS t WHERE t.created_by = '9a1e5100-0000-4000-8000-000000000101') = 0, 'attendance_entries.created_by is cleared';
  ASSERT (SELECT count(*) FROM public.attendance_entries AS t WHERE t.closed_by = '9a1e5100-0000-4000-8000-000000000101') = 0, 'attendance_entries.closed_by is cleared';
  ASSERT (SELECT count(*) FROM public.attendance_entries AS t WHERE t.voided_by = '9a1e5100-0000-4000-8000-000000000101') = 0, 'attendance_entries.voided_by is cleared';
  ASSERT (SELECT count(*) FROM public.attendance_day_marks AS t WHERE t.created_by = '9a1e5100-0000-4000-8000-000000000101') = 0, 'attendance_day_marks.created_by is cleared';
  ASSERT (SELECT count(*) FROM public.payroll_runs AS t WHERE t.finalized_by = '9a1e5100-0000-4000-8000-000000000101') = 0, 'payroll_runs.finalized_by is cleared';
  ASSERT (SELECT count(*) FROM public.payroll_adjustments AS t WHERE t.created_by = '9a1e5100-0000-4000-8000-000000000101') = 0, 'payroll_adjustments.created_by is cleared';
  ASSERT (SELECT count(*) FROM public.salary_payments AS t WHERE t.created_by = '9a1e5100-0000-4000-8000-000000000101') = 0, 'salary_payments.created_by is cleared';
  ASSERT (SELECT count(*) FROM public.salary_payment_reversals AS t WHERE t.created_by = '9a1e5100-0000-4000-8000-000000000101') = 0, 'salary_payment_reversals.created_by is cleared';
  ASSERT (SELECT count(*) FROM public.staff_expenses AS t WHERE t.created_by = '9a1e5100-0000-4000-8000-000000000101') = 0, 'staff_expenses.created_by is cleared';
  ASSERT (SELECT count(*) FROM public.staff_expenses AS t WHERE t.decided_by = '9a1e5100-0000-4000-8000-000000000101') = 0, 'staff_expenses.decided_by is cleared';
  ASSERT (SELECT count(*) FROM public.staff_expenses AS t WHERE t.voided_by = '9a1e5100-0000-4000-8000-000000000101') = 0, 'staff_expenses.voided_by is cleared';
  ASSERT (SELECT count(*) FROM public.business_expense_refunds AS t WHERE t.created_by = '9a1e5100-0000-4000-8000-000000000101') = 0, 'business_expense_refunds.created_by is cleared';
  ASSERT (SELECT count(*) FROM public.business_expense_refunds AS t WHERE t.voided_by = '9a1e5100-0000-4000-8000-000000000101') = 0, 'business_expense_refunds.voided_by is cleared';
  ASSERT (SELECT count(*) FROM public.reimbursement_payments AS t WHERE t.created_by = '9a1e5100-0000-4000-8000-000000000101') = 0, 'reimbursement_payments.created_by is cleared';
  ASSERT (SELECT count(*) FROM public.reimbursement_payment_reversals AS t WHERE t.created_by = '9a1e5100-0000-4000-8000-000000000101') = 0, 'reimbursement_payment_reversals.created_by is cleared';
  ASSERT (SELECT count(*) > 0 AND bool_and(t.created_by = '9a1e5100-0000-4000-8000-000000000102') FROM public.employees AS t WHERE t.business_id = '9a1e5100-0000-4000-8000-000000000202'), 'employees of the other owner keeps its reference';
  ASSERT (SELECT count(*) > 0 AND bool_and(t.created_by = '9a1e5100-0000-4000-8000-000000000102') FROM public.employee_compensation AS t WHERE t.business_id = '9a1e5100-0000-4000-8000-000000000202'), 'employee_compensation of the other owner keeps its reference';
END;
$test$;

RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $test$
DECLARE
  v_movement jsonb;
  v_state text;
  v_message text;
BEGIN
  -- Since migration 013, an owner with inventory movements can be deleted too.
  SELECT to_jsonb(m) INTO STRICT v_movement FROM public.inventory_movements AS m WHERE m.product_id = '9a1e5100-0000-4000-8000-000000000671';
  ASSERT v_movement->>'created_by' = '9a1e5100-0000-4000-8000-000000000102', 'the movement refers to the owner';
  DELETE FROM auth.users WHERE id = '9a1e5100-0000-4000-8000-000000000102';
  ASSERT FOUND, 'user not deleted';
  ASSERT NOT EXISTS (SELECT 1 FROM public.profiles AS p WHERE p.id = '9a1e5100-0000-4000-8000-000000000102'), 'the profile is deleted with the user';
  ASSERT (SELECT b.owner_user_id IS NULL AND NOT b.is_active AND b.archived_at IS NOT NULL FROM public.businesses AS b WHERE b.id = '9a1e5100-0000-4000-8000-000000000202'), 'the business is archived';
  ASSERT (SELECT e.full_name = 'Former employee' AND e.is_anonymized AND e.created_by IS NULL FROM public.employees AS e WHERE e.id = current_setting('rtest.b1')::uuid), 'staff are masked';
  ASSERT (SELECT to_jsonb(m) = v_movement || '{"created_by":null}'::jsonb FROM public.inventory_movements AS m WHERE m.product_id = '9a1e5100-0000-4000-8000-000000000671'),
    'the movement is kept and only its user reference is cleared';
  BEGIN
    UPDATE public.inventory_movements SET note = 'tampered' WHERE product_id = '9a1e5100-0000-4000-8000-000000000671';
    ASSERT false, 'changing the movement: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_message = 'inventory_movements is strictly append-only; updates, deletes and truncation are forbidden.', 'changing the movement: got ' || v_state || ' ' || v_message;
  END;
  BEGIN
    DELETE FROM public.inventory_movements WHERE product_id = '9a1e5100-0000-4000-8000-000000000671';
    ASSERT false, 'deleting the movement: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_message = 'inventory_movements is strictly append-only; updates, deletes and truncation are forbidden.', 'deleting the movement: got ' || v_state || ' ' || v_message;
  END;
  BEGIN
    UPDATE public.inventory_movements SET created_by = '9a1e5100-0000-4000-8000-000000000103' WHERE product_id = '9a1e5100-0000-4000-8000-000000000671';
    ASSERT false, 'setting a user again: unexpected success';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    ASSERT v_state = '42501' AND v_message = 'inventory_movements is strictly append-only; updates, deletes and truncation are forbidden.', 'setting a user again: got ' || v_state || ' ' || v_message;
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
  RAISE NOTICE 'PASS FILE J04_account_deletion';
END;
$test$;
