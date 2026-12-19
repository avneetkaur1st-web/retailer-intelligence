-- K02_report_cutoff | figures at a watermark: formulas, later changes left out, other businesses unseen
-- Stage 10 draft only (migrations 005 to 012). The runner supplies fixtures and rolls back.
DO $test$
BEGIN
  IF current_setting('plpgsql.check_asserts') IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'plpgsql.check_asserts is off, so ASSERT would check nothing' USING ERRCODE = 'P0004';
  END IF;
  ASSERT current_setting('rtest.stage10_mode', true) = 'draft'
    AND current_setting('rtest.harness_txid', true) = txid_current()::text
    AND now() < statement_timestamp()
    AND current_user = 'postgres', 'requires the draft harness transaction';
  ASSERT to_regprocedure('public.get_report_watermark(uuid)') IS NOT NULL,
    'migration 012 is not loaded in this transaction';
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
  INSERT INTO public.products (id, business_id, sku, product_name, category, unit_cost, selling_price, current_stock)
  VALUES ('9a1e5100-0000-4000-8000-000000000671', '9a1e5100-0000-4000-8000-000000000201', 'S10-1', 'Test product', 'Test', 40, 55, 100);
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
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000401', 'Asha Patil', NULL, 'Cashier', '2020-01-01', 10000, false);
  PERFORM set_config('rtest.a1', r->>'employee_id', true);
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000402', 'Ravi Kumar', NULL, 'Cashier', '2020-01-01', 10000, false);
  PERFORM set_config('rtest.a2', r->>'employee_id', true);
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-03-01');
  PERFORM set_config('rtest.run', r->>'run_id', true);
  PERFORM set_config('rtest.fp', r->>'fingerprint', true);
  r := public.finalize_payroll_run(current_setting('rtest.run')::uuid, current_setting('rtest.fp'));
  r := public.record_salary_payment(current_setting('rtest.run')::uuid, current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000410', 4000, '2020-04-01 10:00+05:30', 'cash');
  PERFORM set_config('rtest.s1', r->>'payment_id', true);
  r := public.record_salary_payment(current_setting('rtest.run')::uuid, current_setting('rtest.a2')::uuid, '9a1e5100-0000-4000-8000-000000000411', 10000, '2020-04-01 10:00+05:30', 'cash');
  PERFORM set_config('rtest.s2', r->>'payment_id', true);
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
  r := public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000424', NULL, 'travel', NULL, 500, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash');
  PERFORM set_config('rtest.x1', r->>'expense_id', true);
  r := public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000425', NULL, 'travel', NULL, 75, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash');
  PERFORM set_config('rtest.x2', r->>'expense_id', true);
  r := public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000426', 20, '2020-04-05 12:00+05:30', 'cash', 'Returned goods');
  PERFORM set_config('rtest.f1', r->>'refund_id', true);
  r := public.clock_in(current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000427', '2020-04-06 09:00+05:30', NULL);
  PERFORM set_config('rtest.n1', r->>'entry_id', true);
  r := public.record_sale('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000430', 'cash', jsonb_build_array(jsonb_build_object('product_id', '9a1e5100-0000-4000-8000-000000000671', 'quantity', '2')));
  r := public.get_report_watermark('9a1e5100-0000-4000-8000-000000000201');
  PERFORM set_config('rtest.ws', r->>'sales_seq', true);
  PERFORM set_config('rtest.wt', r->>'staff_seq', true);
  PERFORM set_config('rtest.before', concat_ws('|',
      (SELECT COALESCE(sum(s.total_amount - s.total_cost), 0)::numeric(14,2) FROM public.sales AS s WHERE s.business_id = '9a1e5100-0000-4000-8000-000000000201' AND s.invoice_seq <= current_setting('rtest.ws')::bigint),
      (SELECT COALESCE(sum(l.net_payable), 0)::numeric(14,2) FROM public.payroll_lines AS l WHERE l.business_id = '9a1e5100-0000-4000-8000-000000000201' AND EXISTS (SELECT 1 FROM public.payroll_runs AS p WHERE p.id = l.payroll_run_id AND p.status = 'finalized' AND p.finalized_seq <= current_setting('rtest.wt')::bigint)),
      (SELECT COALESCE(sum(a.amount), 0)::numeric(14,2) FROM public.payroll_adjustments AS a WHERE a.business_id = '9a1e5100-0000-4000-8000-000000000201' AND a.ledger_seq <= current_setting('rtest.wt')::bigint),
      (SELECT COALESCE(sum(e.amount), 0)::numeric(14,2) FROM public.staff_expenses AS e WHERE e.business_id = '9a1e5100-0000-4000-8000-000000000201' AND e.ledger_seq <= current_setting('rtest.wt')::bigint AND e.funding = 'business_paid' AND (e.voided_seq IS NULL OR e.voided_seq > current_setting('rtest.wt')::bigint)),
      (SELECT COALESCE(sum(f.amount), 0)::numeric(14,2) FROM public.business_expense_refunds AS f WHERE f.business_id = '9a1e5100-0000-4000-8000-000000000201' AND f.ledger_seq <= current_setting('rtest.wt')::bigint AND (f.voided_seq IS NULL OR f.voided_seq > current_setting('rtest.wt')::bigint)),
      (SELECT COALESCE(sum(e.approved_amount), 0)::numeric(14,2) FROM public.staff_expenses AS e WHERE e.business_id = '9a1e5100-0000-4000-8000-000000000201' AND e.ledger_seq <= current_setting('rtest.wt')::bigint AND e.approval_status = 'approved' AND e.decided_seq <= current_setting('rtest.wt')::bigint AND (e.voided_seq IS NULL OR e.voided_seq > current_setting('rtest.wt')::bigint)),
      (SELECT COALESCE(sum(e.amount), 0)::numeric(14,2) FROM public.staff_expenses AS e WHERE e.business_id = '9a1e5100-0000-4000-8000-000000000201' AND e.ledger_seq <= current_setting('rtest.wt')::bigint AND e.funding = 'employee_paid_reimbursable' AND (e.decided_seq IS NULL OR e.decided_seq > current_setting('rtest.wt')::bigint) AND (e.voided_seq IS NULL OR e.voided_seq > current_setting('rtest.wt')::bigint)),
      (SELECT COALESCE(sum(p.amount), 0)::numeric(14,2) FROM public.salary_payments AS p WHERE p.business_id = '9a1e5100-0000-4000-8000-000000000201' AND p.ledger_seq <= current_setting('rtest.wt')::bigint),
      (SELECT COALESCE(sum(v.amount), 0)::numeric(14,2) FROM public.salary_payment_reversals AS v WHERE v.business_id = '9a1e5100-0000-4000-8000-000000000201' AND v.ledger_seq <= current_setting('rtest.wt')::bigint),
      (SELECT COALESCE(sum(m.amount), 0)::numeric(14,2) FROM public.reimbursement_payments AS m WHERE m.business_id = '9a1e5100-0000-4000-8000-000000000201' AND m.ledger_seq <= current_setting('rtest.wt')::bigint),
      (SELECT COALESCE(sum(w.amount), 0)::numeric(14,2) FROM public.reimbursement_payment_reversals AS w WHERE w.business_id = '9a1e5100-0000-4000-8000-000000000201' AND w.ledger_seq <= current_setting('rtest.wt')::bigint),
      (SELECT count(*) FROM public.attendance_entries AS n WHERE n.business_id = '9a1e5100-0000-4000-8000-000000000201' AND n.ledger_seq <= current_setting('rtest.wt')::bigint AND (n.voided_seq IS NULL OR n.voided_seq > current_setting('rtest.wt')::bigint) AND (n.ended_at IS NULL OR n.closed_seq > current_setting('rtest.wt')::bigint)),
      (SELECT count(*) FROM public.employees AS e WHERE e.business_id = '9a1e5100-0000-4000-8000-000000000201' AND e.ledger_seq <= current_setting('rtest.wt')::bigint AND (e.deactivated_seq IS NULL OR e.deactivated_seq > current_setting('rtest.wt')::bigint))), true);
  ASSERT current_setting('rtest.before') = '30.00|20000.00|250.00|575.00|20.00|300.00|90.00|14000.00|1000.00|200.00|50.00|1|2', 'figures at the watermark';
  ASSERT (SELECT sum(b.outstanding) = 20000 + 250 - (14000 - 1000) FROM public.v_payroll_employee_balances AS b), 'salary owed agrees with the balance view';
  ASSERT (SELECT sum(b.reimbursement_outstanding) = 300 - (200 - 50) FROM public.v_staff_expense_balances AS b), 'reimbursements owed agree with the balance view';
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
  r := public.clock_out(current_setting('rtest.n1')::uuid, '2020-04-06 17:00+05:30');
  r := public.decide_reimbursement_claim(current_setting('rtest.c2')::uuid, 'approved', 80);
  r := public.void_business_expense_refund(current_setting('rtest.f1')::uuid, 'Wrong entry');
  r := public.void_staff_expense(current_setting('rtest.x2')::uuid, 'Entered twice');
  r := public.record_salary_payment(current_setting('rtest.run')::uuid, current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000440', 1000, '2020-04-01 10:00+05:30', 'cash');
  r := public.reverse_salary_payment(current_setting('rtest.s2')::uuid, '9a1e5100-0000-4000-8000-000000000441', 500, 'Part returned');
  r := public.add_payroll_adjustment(current_setting('rtest.run')::uuid, current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000442', -50, 'Correction');
  r := public.deactivate_employee(current_setting('rtest.a2')::uuid, '2020-04-30', NULL);
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-04-01');
  PERFORM set_config('rtest.apr', r->>'run_id', true);
  PERFORM set_config('rtest.fp', r->>'fingerprint', true);
  r := public.finalize_payroll_run(current_setting('rtest.apr')::uuid, current_setting('rtest.fp'));
  r := public.record_sale('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000443', 'cash', jsonb_build_array(jsonb_build_object('product_id', '9a1e5100-0000-4000-8000-000000000671', 'quantity', '1')));
  ASSERT concat_ws('|',
      (SELECT COALESCE(sum(s.total_amount - s.total_cost), 0)::numeric(14,2) FROM public.sales AS s WHERE s.business_id = '9a1e5100-0000-4000-8000-000000000201' AND s.invoice_seq <= current_setting('rtest.ws')::bigint),
      (SELECT COALESCE(sum(l.net_payable), 0)::numeric(14,2) FROM public.payroll_lines AS l WHERE l.business_id = '9a1e5100-0000-4000-8000-000000000201' AND EXISTS (SELECT 1 FROM public.payroll_runs AS p WHERE p.id = l.payroll_run_id AND p.status = 'finalized' AND p.finalized_seq <= current_setting('rtest.wt')::bigint)),
      (SELECT COALESCE(sum(a.amount), 0)::numeric(14,2) FROM public.payroll_adjustments AS a WHERE a.business_id = '9a1e5100-0000-4000-8000-000000000201' AND a.ledger_seq <= current_setting('rtest.wt')::bigint),
      (SELECT COALESCE(sum(e.amount), 0)::numeric(14,2) FROM public.staff_expenses AS e WHERE e.business_id = '9a1e5100-0000-4000-8000-000000000201' AND e.ledger_seq <= current_setting('rtest.wt')::bigint AND e.funding = 'business_paid' AND (e.voided_seq IS NULL OR e.voided_seq > current_setting('rtest.wt')::bigint)),
      (SELECT COALESCE(sum(f.amount), 0)::numeric(14,2) FROM public.business_expense_refunds AS f WHERE f.business_id = '9a1e5100-0000-4000-8000-000000000201' AND f.ledger_seq <= current_setting('rtest.wt')::bigint AND (f.voided_seq IS NULL OR f.voided_seq > current_setting('rtest.wt')::bigint)),
      (SELECT COALESCE(sum(e.approved_amount), 0)::numeric(14,2) FROM public.staff_expenses AS e WHERE e.business_id = '9a1e5100-0000-4000-8000-000000000201' AND e.ledger_seq <= current_setting('rtest.wt')::bigint AND e.approval_status = 'approved' AND e.decided_seq <= current_setting('rtest.wt')::bigint AND (e.voided_seq IS NULL OR e.voided_seq > current_setting('rtest.wt')::bigint)),
      (SELECT COALESCE(sum(e.amount), 0)::numeric(14,2) FROM public.staff_expenses AS e WHERE e.business_id = '9a1e5100-0000-4000-8000-000000000201' AND e.ledger_seq <= current_setting('rtest.wt')::bigint AND e.funding = 'employee_paid_reimbursable' AND (e.decided_seq IS NULL OR e.decided_seq > current_setting('rtest.wt')::bigint) AND (e.voided_seq IS NULL OR e.voided_seq > current_setting('rtest.wt')::bigint)),
      (SELECT COALESCE(sum(p.amount), 0)::numeric(14,2) FROM public.salary_payments AS p WHERE p.business_id = '9a1e5100-0000-4000-8000-000000000201' AND p.ledger_seq <= current_setting('rtest.wt')::bigint),
      (SELECT COALESCE(sum(v.amount), 0)::numeric(14,2) FROM public.salary_payment_reversals AS v WHERE v.business_id = '9a1e5100-0000-4000-8000-000000000201' AND v.ledger_seq <= current_setting('rtest.wt')::bigint),
      (SELECT COALESCE(sum(m.amount), 0)::numeric(14,2) FROM public.reimbursement_payments AS m WHERE m.business_id = '9a1e5100-0000-4000-8000-000000000201' AND m.ledger_seq <= current_setting('rtest.wt')::bigint),
      (SELECT COALESCE(sum(w.amount), 0)::numeric(14,2) FROM public.reimbursement_payment_reversals AS w WHERE w.business_id = '9a1e5100-0000-4000-8000-000000000201' AND w.ledger_seq <= current_setting('rtest.wt')::bigint),
      (SELECT count(*) FROM public.attendance_entries AS n WHERE n.business_id = '9a1e5100-0000-4000-8000-000000000201' AND n.ledger_seq <= current_setting('rtest.wt')::bigint AND (n.voided_seq IS NULL OR n.voided_seq > current_setting('rtest.wt')::bigint) AND (n.ended_at IS NULL OR n.closed_seq > current_setting('rtest.wt')::bigint)),
      (SELECT count(*) FROM public.employees AS e WHERE e.business_id = '9a1e5100-0000-4000-8000-000000000201' AND e.ledger_seq <= current_setting('rtest.wt')::bigint AND (e.deactivated_seq IS NULL OR e.deactivated_seq > current_setting('rtest.wt')::bigint))) = current_setting('rtest.before'), 'nothing recorded later changes the figures at the watermark';
  r := public.get_report_watermark('9a1e5100-0000-4000-8000-000000000201');
  ASSERT (r->>'sales_seq')::bigint = 2 AND (r->>'staff_seq')::bigint > current_setting('rtest.wt')::bigint, 'a newer watermark';
  ASSERT concat_ws('|',
      (SELECT COALESCE(sum(s.total_amount - s.total_cost), 0)::numeric(14,2) FROM public.sales AS s WHERE s.business_id = '9a1e5100-0000-4000-8000-000000000201' AND s.invoice_seq <= (r->>'sales_seq')::bigint),
      (SELECT COALESCE(sum(l.net_payable), 0)::numeric(14,2) FROM public.payroll_lines AS l WHERE l.business_id = '9a1e5100-0000-4000-8000-000000000201' AND EXISTS (SELECT 1 FROM public.payroll_runs AS p WHERE p.id = l.payroll_run_id AND p.status = 'finalized' AND p.finalized_seq <= (r->>'staff_seq')::bigint)),
      (SELECT COALESCE(sum(a.amount), 0)::numeric(14,2) FROM public.payroll_adjustments AS a WHERE a.business_id = '9a1e5100-0000-4000-8000-000000000201' AND a.ledger_seq <= (r->>'staff_seq')::bigint),
      (SELECT COALESCE(sum(e.amount), 0)::numeric(14,2) FROM public.staff_expenses AS e WHERE e.business_id = '9a1e5100-0000-4000-8000-000000000201' AND e.ledger_seq <= (r->>'staff_seq')::bigint AND e.funding = 'business_paid' AND (e.voided_seq IS NULL OR e.voided_seq > (r->>'staff_seq')::bigint)),
      (SELECT COALESCE(sum(f.amount), 0)::numeric(14,2) FROM public.business_expense_refunds AS f WHERE f.business_id = '9a1e5100-0000-4000-8000-000000000201' AND f.ledger_seq <= (r->>'staff_seq')::bigint AND (f.voided_seq IS NULL OR f.voided_seq > (r->>'staff_seq')::bigint)),
      (SELECT COALESCE(sum(e.approved_amount), 0)::numeric(14,2) FROM public.staff_expenses AS e WHERE e.business_id = '9a1e5100-0000-4000-8000-000000000201' AND e.ledger_seq <= (r->>'staff_seq')::bigint AND e.approval_status = 'approved' AND e.decided_seq <= (r->>'staff_seq')::bigint AND (e.voided_seq IS NULL OR e.voided_seq > (r->>'staff_seq')::bigint)),
      (SELECT COALESCE(sum(e.amount), 0)::numeric(14,2) FROM public.staff_expenses AS e WHERE e.business_id = '9a1e5100-0000-4000-8000-000000000201' AND e.ledger_seq <= (r->>'staff_seq')::bigint AND e.funding = 'employee_paid_reimbursable' AND (e.decided_seq IS NULL OR e.decided_seq > (r->>'staff_seq')::bigint) AND (e.voided_seq IS NULL OR e.voided_seq > (r->>'staff_seq')::bigint)),
      (SELECT COALESCE(sum(p.amount), 0)::numeric(14,2) FROM public.salary_payments AS p WHERE p.business_id = '9a1e5100-0000-4000-8000-000000000201' AND p.ledger_seq <= (r->>'staff_seq')::bigint),
      (SELECT COALESCE(sum(v.amount), 0)::numeric(14,2) FROM public.salary_payment_reversals AS v WHERE v.business_id = '9a1e5100-0000-4000-8000-000000000201' AND v.ledger_seq <= (r->>'staff_seq')::bigint),
      (SELECT COALESCE(sum(m.amount), 0)::numeric(14,2) FROM public.reimbursement_payments AS m WHERE m.business_id = '9a1e5100-0000-4000-8000-000000000201' AND m.ledger_seq <= (r->>'staff_seq')::bigint),
      (SELECT COALESCE(sum(w.amount), 0)::numeric(14,2) FROM public.reimbursement_payment_reversals AS w WHERE w.business_id = '9a1e5100-0000-4000-8000-000000000201' AND w.ledger_seq <= (r->>'staff_seq')::bigint),
      (SELECT count(*) FROM public.attendance_entries AS n WHERE n.business_id = '9a1e5100-0000-4000-8000-000000000201' AND n.ledger_seq <= (r->>'staff_seq')::bigint AND (n.voided_seq IS NULL OR n.voided_seq > (r->>'staff_seq')::bigint) AND (n.ended_at IS NULL OR n.closed_seq > (r->>'staff_seq')::bigint)),
      (SELECT count(*) FROM public.employees AS e WHERE e.business_id = '9a1e5100-0000-4000-8000-000000000201' AND e.ledger_seq <= (r->>'staff_seq')::bigint AND (e.deactivated_seq IS NULL OR e.deactivated_seq > (r->>'staff_seq')::bigint))) = '45.00|40000.00|200.00|500.00|0.00|380.00|0.00|15000.00|1500.00|200.00|50.00|0|1', 'figures at the newer watermark';
  ASSERT (SELECT sum(b.outstanding) = 40000 + 200 - (15000 - 1500) FROM public.v_payroll_employee_balances AS b), 'salary owed after the changes';
  ASSERT (SELECT sum(b.reimbursement_outstanding) = 380 - (200 - 50) FROM public.v_staff_expense_balances AS b), 'reimbursements owed after the changes';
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
  ASSERT concat_ws('|',
      (SELECT COALESCE(sum(s.total_amount - s.total_cost), 0)::numeric(14,2) FROM public.sales AS s WHERE s.business_id = '9a1e5100-0000-4000-8000-000000000201' AND s.invoice_seq <= 1000),
      (SELECT COALESCE(sum(l.net_payable), 0)::numeric(14,2) FROM public.payroll_lines AS l WHERE l.business_id = '9a1e5100-0000-4000-8000-000000000201' AND EXISTS (SELECT 1 FROM public.payroll_runs AS p WHERE p.id = l.payroll_run_id AND p.status = 'finalized' AND p.finalized_seq <= 1000)),
      (SELECT COALESCE(sum(a.amount), 0)::numeric(14,2) FROM public.payroll_adjustments AS a WHERE a.business_id = '9a1e5100-0000-4000-8000-000000000201' AND a.ledger_seq <= 1000),
      (SELECT COALESCE(sum(e.amount), 0)::numeric(14,2) FROM public.staff_expenses AS e WHERE e.business_id = '9a1e5100-0000-4000-8000-000000000201' AND e.ledger_seq <= 1000 AND e.funding = 'business_paid' AND (e.voided_seq IS NULL OR e.voided_seq > 1000)),
      (SELECT COALESCE(sum(f.amount), 0)::numeric(14,2) FROM public.business_expense_refunds AS f WHERE f.business_id = '9a1e5100-0000-4000-8000-000000000201' AND f.ledger_seq <= 1000 AND (f.voided_seq IS NULL OR f.voided_seq > 1000)),
      (SELECT COALESCE(sum(e.approved_amount), 0)::numeric(14,2) FROM public.staff_expenses AS e WHERE e.business_id = '9a1e5100-0000-4000-8000-000000000201' AND e.ledger_seq <= 1000 AND e.approval_status = 'approved' AND e.decided_seq <= 1000 AND (e.voided_seq IS NULL OR e.voided_seq > 1000)),
      (SELECT COALESCE(sum(e.amount), 0)::numeric(14,2) FROM public.staff_expenses AS e WHERE e.business_id = '9a1e5100-0000-4000-8000-000000000201' AND e.ledger_seq <= 1000 AND e.funding = 'employee_paid_reimbursable' AND (e.decided_seq IS NULL OR e.decided_seq > 1000) AND (e.voided_seq IS NULL OR e.voided_seq > 1000)),
      (SELECT COALESCE(sum(p.amount), 0)::numeric(14,2) FROM public.salary_payments AS p WHERE p.business_id = '9a1e5100-0000-4000-8000-000000000201' AND p.ledger_seq <= 1000),
      (SELECT COALESCE(sum(v.amount), 0)::numeric(14,2) FROM public.salary_payment_reversals AS v WHERE v.business_id = '9a1e5100-0000-4000-8000-000000000201' AND v.ledger_seq <= 1000),
      (SELECT COALESCE(sum(m.amount), 0)::numeric(14,2) FROM public.reimbursement_payments AS m WHERE m.business_id = '9a1e5100-0000-4000-8000-000000000201' AND m.ledger_seq <= 1000),
      (SELECT COALESCE(sum(w.amount), 0)::numeric(14,2) FROM public.reimbursement_payment_reversals AS w WHERE w.business_id = '9a1e5100-0000-4000-8000-000000000201' AND w.ledger_seq <= 1000),
      (SELECT count(*) FROM public.attendance_entries AS n WHERE n.business_id = '9a1e5100-0000-4000-8000-000000000201' AND n.ledger_seq <= 1000 AND (n.voided_seq IS NULL OR n.voided_seq > 1000) AND (n.ended_at IS NULL OR n.closed_seq > 1000)),
      (SELECT count(*) FROM public.employees AS e WHERE e.business_id = '9a1e5100-0000-4000-8000-000000000201' AND e.ledger_seq <= 1000 AND (e.deactivated_seq IS NULL OR e.deactivated_seq > 1000))) = '0.00|0.00|0.00|0.00|0.00|0.00|0.00|0.00|0.00|0.00|0.00|0|0', 'the owner of B sees nothing of A';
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
  ASSERT concat_ws('|',
      (SELECT COALESCE(sum(s.total_amount - s.total_cost), 0)::numeric(14,2) FROM public.sales AS s WHERE s.business_id = '9a1e5100-0000-4000-8000-000000000201' AND s.invoice_seq <= 1000),
      (SELECT COALESCE(sum(l.net_payable), 0)::numeric(14,2) FROM public.payroll_lines AS l WHERE l.business_id = '9a1e5100-0000-4000-8000-000000000201' AND EXISTS (SELECT 1 FROM public.payroll_runs AS p WHERE p.id = l.payroll_run_id AND p.status = 'finalized' AND p.finalized_seq <= 1000)),
      (SELECT COALESCE(sum(a.amount), 0)::numeric(14,2) FROM public.payroll_adjustments AS a WHERE a.business_id = '9a1e5100-0000-4000-8000-000000000201' AND a.ledger_seq <= 1000),
      (SELECT COALESCE(sum(e.amount), 0)::numeric(14,2) FROM public.staff_expenses AS e WHERE e.business_id = '9a1e5100-0000-4000-8000-000000000201' AND e.ledger_seq <= 1000 AND e.funding = 'business_paid' AND (e.voided_seq IS NULL OR e.voided_seq > 1000)),
      (SELECT COALESCE(sum(f.amount), 0)::numeric(14,2) FROM public.business_expense_refunds AS f WHERE f.business_id = '9a1e5100-0000-4000-8000-000000000201' AND f.ledger_seq <= 1000 AND (f.voided_seq IS NULL OR f.voided_seq > 1000)),
      (SELECT COALESCE(sum(e.approved_amount), 0)::numeric(14,2) FROM public.staff_expenses AS e WHERE e.business_id = '9a1e5100-0000-4000-8000-000000000201' AND e.ledger_seq <= 1000 AND e.approval_status = 'approved' AND e.decided_seq <= 1000 AND (e.voided_seq IS NULL OR e.voided_seq > 1000)),
      (SELECT COALESCE(sum(e.amount), 0)::numeric(14,2) FROM public.staff_expenses AS e WHERE e.business_id = '9a1e5100-0000-4000-8000-000000000201' AND e.ledger_seq <= 1000 AND e.funding = 'employee_paid_reimbursable' AND (e.decided_seq IS NULL OR e.decided_seq > 1000) AND (e.voided_seq IS NULL OR e.voided_seq > 1000)),
      (SELECT COALESCE(sum(p.amount), 0)::numeric(14,2) FROM public.salary_payments AS p WHERE p.business_id = '9a1e5100-0000-4000-8000-000000000201' AND p.ledger_seq <= 1000),
      (SELECT COALESCE(sum(v.amount), 0)::numeric(14,2) FROM public.salary_payment_reversals AS v WHERE v.business_id = '9a1e5100-0000-4000-8000-000000000201' AND v.ledger_seq <= 1000),
      (SELECT COALESCE(sum(m.amount), 0)::numeric(14,2) FROM public.reimbursement_payments AS m WHERE m.business_id = '9a1e5100-0000-4000-8000-000000000201' AND m.ledger_seq <= 1000),
      (SELECT COALESCE(sum(w.amount), 0)::numeric(14,2) FROM public.reimbursement_payment_reversals AS w WHERE w.business_id = '9a1e5100-0000-4000-8000-000000000201' AND w.ledger_seq <= 1000),
      (SELECT count(*) FROM public.attendance_entries AS n WHERE n.business_id = '9a1e5100-0000-4000-8000-000000000201' AND n.ledger_seq <= 1000 AND (n.voided_seq IS NULL OR n.voided_seq > 1000) AND (n.ended_at IS NULL OR n.closed_seq > 1000)),
      (SELECT count(*) FROM public.employees AS e WHERE e.business_id = '9a1e5100-0000-4000-8000-000000000201' AND e.ledger_seq <= 1000 AND (e.deactivated_seq IS NULL OR e.deactivated_seq > 1000))) = '0.00|0.00|0.00|0.00|0.00|0.00|0.00|0.00|0.00|0.00|0.00|0|0', 'an investor sees nothing of A';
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
  RAISE NOTICE 'PASS FILE K02_report_cutoff';
END;
$test$;
