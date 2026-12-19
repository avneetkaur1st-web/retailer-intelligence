-- I05_monthly_figures | approved monthly expense, profit and cash figures; salaries unaffected
-- Stage 10 draft only (migrations 005 to 010). The runner supplies fixtures and rolls back.
DO $test$
BEGIN
  IF current_setting('plpgsql.check_asserts') IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'plpgsql.check_asserts is off, so ASSERT would check nothing' USING ERRCODE = 'P0004';
  END IF;
  ASSERT current_setting('rtest.stage10_mode', true) = 'draft'
    AND current_setting('rtest.harness_txid', true) = txid_current()::text
    AND now() < statement_timestamp()
    AND current_user = 'postgres', 'requires the draft harness transaction';
  ASSERT to_regprocedure('public.reverse_reimbursement_payment(uuid,uuid,numeric,text,timestamptz)') IS NOT NULL,
    'migration 010 is not loaded in this transaction';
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
  r := public.create_employee('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000401', 'Staff a1', NULL, 'Cashier', '2020-01-01', 10000, false);
  PERFORM set_config('rtest.a1', r->>'employee_id', true);
  r := public.compute_payroll_draft('9a1e5100-0000-4000-8000-000000000201', '2020-03-01');
  PERFORM set_config('rtest.run', r->>'run_id', true);
  PERFORM set_config('rtest.fp_run', r->>'fingerprint', true);
  r := public.finalize_payroll_run(current_setting('rtest.run')::uuid, current_setting('rtest.fp_run'));
  ASSERT r->>'status' = 'finalized' AND (r->>'replayed')::boolean IS FALSE, 'finalized';
  r := public.record_salary_payment(current_setting('rtest.run')::uuid, current_setting('rtest.a1')::uuid, '9a1e5100-0000-4000-8000-000000000402', 4000, '2020-04-01 12:00+05:30', 'cash');
  PERFORM set_config('rtest.sal', (SELECT jsonb_agg(to_jsonb(b) ORDER BY b.employee_id)::text FROM public.v_payroll_employee_balances AS b), true);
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
  PERFORM set_config('rtest.frozen', (SELECT jsonb_build_object(
        'runs', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.payroll_runs AS p),
        'lines', (SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM public.payroll_lines AS l),
        'segments', (SELECT jsonb_agg(to_jsonb(g) ORDER BY g.id) FROM public.payroll_line_segments AS g))::text), true), set_config('rtest.paid', (SELECT jsonb_build_object(
        'payments', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.salary_payments AS p),
        'reversals', (SELECT jsonb_agg(to_jsonb(v) ORDER BY v.id) FROM public.salary_payment_reversals AS v))::text), true);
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
  r := public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000410', NULL, 'travel', NULL, 1000, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash');
  PERFORM set_config('rtest.x1', r->>'expense_id', true);
  r := public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000411', NULL, 'travel', NULL, 900, '2020-03-10', 'business_paid', '2020-03-10 12:00+05:30', 'cash');
  PERFORM set_config('rtest.x2', r->>'expense_id', true);
  r := public.void_staff_expense(current_setting('rtest.x2')::uuid, 'Entered twice');
  r := public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000412', current_setting('rtest.a1')::uuid, 'travel', NULL, 600, '2020-03-20', 'employee_paid_reimbursable', NULL, NULL);
  PERFORM set_config('rtest.c1', r->>'expense_id', true);
  ASSERT (COALESCE((SELECT sum(e.amount) FROM public.staff_expenses AS e WHERE e.funding = 'business_paid' AND e.voided_at IS NULL AND e.recognition_date >= DATE '2020-03-01' AND e.recognition_date < DATE '2020-04-01'), 0)
    + COALESCE((SELECT sum(e.approved_amount) FROM public.staff_expenses AS e WHERE e.approval_status = 'approved' AND e.voided_at IS NULL AND e.recognition_date >= DATE '2020-03-01' AND e.recognition_date < DATE '2020-04-01'), 0)
    - COALESCE((SELECT sum(f.amount) FROM public.business_expense_refunds AS f WHERE f.voided_at IS NULL AND (f.refunded_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-03-01' AND (f.refunded_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-04-01'), 0)) = 1000 AND (COALESCE((SELECT sum(e.amount) FROM public.staff_expenses AS e WHERE e.funding = 'business_paid' AND e.voided_at IS NULL AND (e.business_paid_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-03-01' AND (e.business_paid_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-04-01'), 0)
    - COALESCE((SELECT sum(t.amount) FROM public.business_expense_refunds AS t WHERE t.voided_at IS NULL AND (t.refunded_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-03-01' AND (t.refunded_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-04-01'), 0)
    + COALESCE((SELECT sum(t.amount) FROM public.reimbursement_payments AS t WHERE (t.paid_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-03-01' AND (t.paid_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-04-01'), 0)
    - COALESCE((SELECT sum(t.amount) FROM public.reimbursement_payment_reversals AS t WHERE (t.reversed_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-03-01' AND (t.reversed_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-04-01'), 0)
    + COALESCE((SELECT sum(t.amount) FROM public.salary_payments AS t WHERE (t.paid_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-03-01' AND (t.paid_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-04-01'), 0)
    - COALESCE((SELECT sum(t.amount) FROM public.salary_payment_reversals AS t WHERE (t.reversed_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-03-01' AND (t.reversed_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-04-01'), 0)) = 1000, 'a pending claim is neither an expense nor cash; a voided entry is neither';
  r := public.decide_reimbursement_claim(current_setting('rtest.c1')::uuid, 'approved', 500);
  ASSERT (COALESCE((SELECT sum(e.amount) FROM public.staff_expenses AS e WHERE e.funding = 'business_paid' AND e.voided_at IS NULL AND e.recognition_date >= DATE '2020-03-01' AND e.recognition_date < DATE '2020-04-01'), 0)
    + COALESCE((SELECT sum(e.approved_amount) FROM public.staff_expenses AS e WHERE e.approval_status = 'approved' AND e.voided_at IS NULL AND e.recognition_date >= DATE '2020-03-01' AND e.recognition_date < DATE '2020-04-01'), 0)
    - COALESCE((SELECT sum(f.amount) FROM public.business_expense_refunds AS f WHERE f.voided_at IS NULL AND (f.refunded_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-03-01' AND (f.refunded_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-04-01'), 0)) = 1500 AND (COALESCE((SELECT sum(e.amount) FROM public.staff_expenses AS e WHERE e.funding = 'business_paid' AND e.voided_at IS NULL AND (e.business_paid_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-03-01' AND (e.business_paid_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-04-01'), 0)
    - COALESCE((SELECT sum(t.amount) FROM public.business_expense_refunds AS t WHERE t.voided_at IS NULL AND (t.refunded_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-03-01' AND (t.refunded_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-04-01'), 0)
    + COALESCE((SELECT sum(t.amount) FROM public.reimbursement_payments AS t WHERE (t.paid_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-03-01' AND (t.paid_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-04-01'), 0)
    - COALESCE((SELECT sum(t.amount) FROM public.reimbursement_payment_reversals AS t WHERE (t.reversed_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-03-01' AND (t.reversed_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-04-01'), 0)
    + COALESCE((SELECT sum(t.amount) FROM public.salary_payments AS t WHERE (t.paid_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-03-01' AND (t.paid_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-04-01'), 0)
    - COALESCE((SELECT sum(t.amount) FROM public.salary_payment_reversals AS t WHERE (t.reversed_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-03-01' AND (t.reversed_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-04-01'), 0)) = 1000 AND (COALESCE((SELECT sum(e.amount) FROM public.staff_expenses AS e WHERE e.funding = 'business_paid' AND e.voided_at IS NULL AND (e.business_paid_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-04-01' AND (e.business_paid_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-05-01'), 0)
    - COALESCE((SELECT sum(t.amount) FROM public.business_expense_refunds AS t WHERE t.voided_at IS NULL AND (t.refunded_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-04-01' AND (t.refunded_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-05-01'), 0)
    + COALESCE((SELECT sum(t.amount) FROM public.reimbursement_payments AS t WHERE (t.paid_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-04-01' AND (t.paid_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-05-01'), 0)
    - COALESCE((SELECT sum(t.amount) FROM public.reimbursement_payment_reversals AS t WHERE (t.reversed_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-04-01' AND (t.reversed_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-05-01'), 0)
    + COALESCE((SELECT sum(t.amount) FROM public.salary_payments AS t WHERE (t.paid_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-04-01' AND (t.paid_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-05-01'), 0)
    - COALESCE((SELECT sum(t.amount) FROM public.salary_payment_reversals AS t WHERE (t.reversed_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-04-01' AND (t.reversed_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-05-01'), 0)) = 4000, 'approved: an expense of its own month, still no cash';
  r := public.record_reimbursement_payment(current_setting('rtest.c1')::uuid, '9a1e5100-0000-4000-8000-000000000420', 300, '2020-04-02 12:00+05:30', 'upi');
  PERFORM set_config('rtest.p1', r->>'payment_id', true);
  ASSERT (COALESCE((SELECT sum(e.amount) FROM public.staff_expenses AS e WHERE e.funding = 'business_paid' AND e.voided_at IS NULL AND e.recognition_date >= DATE '2020-03-01' AND e.recognition_date < DATE '2020-04-01'), 0)
    + COALESCE((SELECT sum(e.approved_amount) FROM public.staff_expenses AS e WHERE e.approval_status = 'approved' AND e.voided_at IS NULL AND e.recognition_date >= DATE '2020-03-01' AND e.recognition_date < DATE '2020-04-01'), 0)
    - COALESCE((SELECT sum(f.amount) FROM public.business_expense_refunds AS f WHERE f.voided_at IS NULL AND (f.refunded_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-03-01' AND (f.refunded_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-04-01'), 0)) = 1500 AND (COALESCE((SELECT sum(e.amount) FROM public.staff_expenses AS e WHERE e.funding = 'business_paid' AND e.voided_at IS NULL AND e.recognition_date >= DATE '2020-04-01' AND e.recognition_date < DATE '2020-05-01'), 0)
    + COALESCE((SELECT sum(e.approved_amount) FROM public.staff_expenses AS e WHERE e.approval_status = 'approved' AND e.voided_at IS NULL AND e.recognition_date >= DATE '2020-04-01' AND e.recognition_date < DATE '2020-05-01'), 0)
    - COALESCE((SELECT sum(f.amount) FROM public.business_expense_refunds AS f WHERE f.voided_at IS NULL AND (f.refunded_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-04-01' AND (f.refunded_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-05-01'), 0)) = 0 AND (COALESCE((SELECT sum(e.amount) FROM public.staff_expenses AS e WHERE e.funding = 'business_paid' AND e.voided_at IS NULL AND (e.business_paid_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-04-01' AND (e.business_paid_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-05-01'), 0)
    - COALESCE((SELECT sum(t.amount) FROM public.business_expense_refunds AS t WHERE t.voided_at IS NULL AND (t.refunded_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-04-01' AND (t.refunded_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-05-01'), 0)
    + COALESCE((SELECT sum(t.amount) FROM public.reimbursement_payments AS t WHERE (t.paid_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-04-01' AND (t.paid_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-05-01'), 0)
    - COALESCE((SELECT sum(t.amount) FROM public.reimbursement_payment_reversals AS t WHERE (t.reversed_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-04-01' AND (t.reversed_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-05-01'), 0)
    + COALESCE((SELECT sum(t.amount) FROM public.salary_payments AS t WHERE (t.paid_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-04-01' AND (t.paid_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-05-01'), 0)
    - COALESCE((SELECT sum(t.amount) FROM public.salary_payment_reversals AS t WHERE (t.reversed_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-04-01' AND (t.reversed_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-05-01'), 0)) = 4300, 'reimbursing is cash, not a second expense';
  r := public.reverse_reimbursement_payment(current_setting('rtest.p1')::uuid, '9a1e5100-0000-4000-8000-000000000421', 100, 'Wrong account', '2020-04-03 12:00+05:30');
  ASSERT (COALESCE((SELECT sum(e.amount) FROM public.staff_expenses AS e WHERE e.funding = 'business_paid' AND e.voided_at IS NULL AND e.recognition_date >= DATE '2020-03-01' AND e.recognition_date < DATE '2020-04-01'), 0)
    + COALESCE((SELECT sum(e.approved_amount) FROM public.staff_expenses AS e WHERE e.approval_status = 'approved' AND e.voided_at IS NULL AND e.recognition_date >= DATE '2020-03-01' AND e.recognition_date < DATE '2020-04-01'), 0)
    - COALESCE((SELECT sum(f.amount) FROM public.business_expense_refunds AS f WHERE f.voided_at IS NULL AND (f.refunded_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-03-01' AND (f.refunded_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-04-01'), 0)) = 1500 AND (COALESCE((SELECT sum(e.amount) FROM public.staff_expenses AS e WHERE e.funding = 'business_paid' AND e.voided_at IS NULL AND e.recognition_date >= DATE '2020-04-01' AND e.recognition_date < DATE '2020-05-01'), 0)
    + COALESCE((SELECT sum(e.approved_amount) FROM public.staff_expenses AS e WHERE e.approval_status = 'approved' AND e.voided_at IS NULL AND e.recognition_date >= DATE '2020-04-01' AND e.recognition_date < DATE '2020-05-01'), 0)
    - COALESCE((SELECT sum(f.amount) FROM public.business_expense_refunds AS f WHERE f.voided_at IS NULL AND (f.refunded_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-04-01' AND (f.refunded_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-05-01'), 0)) = 0 AND (COALESCE((SELECT sum(e.amount) FROM public.staff_expenses AS e WHERE e.funding = 'business_paid' AND e.voided_at IS NULL AND (e.business_paid_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-04-01' AND (e.business_paid_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-05-01'), 0)
    - COALESCE((SELECT sum(t.amount) FROM public.business_expense_refunds AS t WHERE t.voided_at IS NULL AND (t.refunded_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-04-01' AND (t.refunded_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-05-01'), 0)
    + COALESCE((SELECT sum(t.amount) FROM public.reimbursement_payments AS t WHERE (t.paid_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-04-01' AND (t.paid_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-05-01'), 0)
    - COALESCE((SELECT sum(t.amount) FROM public.reimbursement_payment_reversals AS t WHERE (t.reversed_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-04-01' AND (t.reversed_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-05-01'), 0)
    + COALESCE((SELECT sum(t.amount) FROM public.salary_payments AS t WHERE (t.paid_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-04-01' AND (t.paid_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-05-01'), 0)
    - COALESCE((SELECT sum(t.amount) FROM public.salary_payment_reversals AS t WHERE (t.reversed_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-04-01' AND (t.reversed_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-05-01'), 0)) = 4200, 'a reversal brings cash back, not expense';
  r := public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000422', 200, '2020-04-05 12:00+05:30', 'cash', 'Returned goods');
  r := public.record_business_expense_refund(current_setting('rtest.x1')::uuid, '9a1e5100-0000-4000-8000-000000000423', 50, '2020-04-05 12:00+05:30', 'cash', 'Returned goods');
  PERFORM set_config('rtest.f2', r->>'refund_id', true);
  r := public.void_business_expense_refund(current_setting('rtest.f2')::uuid, 'Wrong entry');
  ASSERT (COALESCE((SELECT sum(e.amount) FROM public.staff_expenses AS e WHERE e.funding = 'business_paid' AND e.voided_at IS NULL AND e.recognition_date >= DATE '2020-03-01' AND e.recognition_date < DATE '2020-04-01'), 0)
    + COALESCE((SELECT sum(e.approved_amount) FROM public.staff_expenses AS e WHERE e.approval_status = 'approved' AND e.voided_at IS NULL AND e.recognition_date >= DATE '2020-03-01' AND e.recognition_date < DATE '2020-04-01'), 0)
    - COALESCE((SELECT sum(f.amount) FROM public.business_expense_refunds AS f WHERE f.voided_at IS NULL AND (f.refunded_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-03-01' AND (f.refunded_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-04-01'), 0)) = 1500 AND (COALESCE((SELECT sum(e.amount) FROM public.staff_expenses AS e WHERE e.funding = 'business_paid' AND e.voided_at IS NULL AND e.recognition_date >= DATE '2020-04-01' AND e.recognition_date < DATE '2020-05-01'), 0)
    + COALESCE((SELECT sum(e.approved_amount) FROM public.staff_expenses AS e WHERE e.approval_status = 'approved' AND e.voided_at IS NULL AND e.recognition_date >= DATE '2020-04-01' AND e.recognition_date < DATE '2020-05-01'), 0)
    - COALESCE((SELECT sum(f.amount) FROM public.business_expense_refunds AS f WHERE f.voided_at IS NULL AND (f.refunded_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-04-01' AND (f.refunded_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-05-01'), 0)) = -200 AND (COALESCE((SELECT sum(e.amount) FROM public.staff_expenses AS e WHERE e.funding = 'business_paid' AND e.voided_at IS NULL AND (e.business_paid_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-03-01' AND (e.business_paid_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-04-01'), 0)
    - COALESCE((SELECT sum(t.amount) FROM public.business_expense_refunds AS t WHERE t.voided_at IS NULL AND (t.refunded_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-03-01' AND (t.refunded_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-04-01'), 0)
    + COALESCE((SELECT sum(t.amount) FROM public.reimbursement_payments AS t WHERE (t.paid_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-03-01' AND (t.paid_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-04-01'), 0)
    - COALESCE((SELECT sum(t.amount) FROM public.reimbursement_payment_reversals AS t WHERE (t.reversed_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-03-01' AND (t.reversed_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-04-01'), 0)
    + COALESCE((SELECT sum(t.amount) FROM public.salary_payments AS t WHERE (t.paid_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-03-01' AND (t.paid_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-04-01'), 0)
    - COALESCE((SELECT sum(t.amount) FROM public.salary_payment_reversals AS t WHERE (t.reversed_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-03-01' AND (t.reversed_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-04-01'), 0)) = 1000 AND (COALESCE((SELECT sum(e.amount) FROM public.staff_expenses AS e WHERE e.funding = 'business_paid' AND e.voided_at IS NULL AND (e.business_paid_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-04-01' AND (e.business_paid_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-05-01'), 0)
    - COALESCE((SELECT sum(t.amount) FROM public.business_expense_refunds AS t WHERE t.voided_at IS NULL AND (t.refunded_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-04-01' AND (t.refunded_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-05-01'), 0)
    + COALESCE((SELECT sum(t.amount) FROM public.reimbursement_payments AS t WHERE (t.paid_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-04-01' AND (t.paid_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-05-01'), 0)
    - COALESCE((SELECT sum(t.amount) FROM public.reimbursement_payment_reversals AS t WHERE (t.reversed_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-04-01' AND (t.reversed_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-05-01'), 0)
    + COALESCE((SELECT sum(t.amount) FROM public.salary_payments AS t WHERE (t.paid_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-04-01' AND (t.paid_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-05-01'), 0)
    - COALESCE((SELECT sum(t.amount) FROM public.salary_payment_reversals AS t WHERE (t.reversed_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-04-01' AND (t.reversed_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-05-01'), 0)) = 4000, 'a refund counts in its own month; a voided one nowhere';
  r := public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000413', current_setting('rtest.a1')::uuid, 'travel', NULL, 700, '2020-03-25', 'employee_paid_reimbursable', NULL, NULL);
  r := public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000414', current_setting('rtest.a1')::uuid, 'travel', NULL, 50, '2020-03-10', 'employee_paid_reimbursable', NULL, NULL);
  PERFORM set_config('rtest.c3', r->>'expense_id', true);
  r := public.decide_reimbursement_claim(current_setting('rtest.c3')::uuid, 'rejected', NULL);
  r := public.record_staff_expense('9a1e5100-0000-4000-8000-000000000201', '9a1e5100-0000-4000-8000-000000000415', current_setting('rtest.a1')::uuid, 'travel', NULL, 60, '2020-03-10', 'employee_paid_reimbursable', NULL, NULL);
  PERFORM set_config('rtest.c4', r->>'expense_id', true);
  r := public.withdraw_reimbursement_claim(current_setting('rtest.c4')::uuid, 'Not needed');
  ASSERT COALESCE((SELECT sum(p.total_net_payable) FROM public.payroll_runs AS p WHERE p.status = 'finalized' AND p.period_month >= DATE '2020-03-01' AND p.period_month < DATE '2020-04-01'), 0) = 10000 AND (COALESCE((SELECT sum(e.amount) FROM public.staff_expenses AS e WHERE e.funding = 'business_paid' AND e.voided_at IS NULL AND e.recognition_date >= DATE '2020-03-01' AND e.recognition_date < DATE '2020-04-01'), 0)
    + COALESCE((SELECT sum(e.approved_amount) FROM public.staff_expenses AS e WHERE e.approval_status = 'approved' AND e.voided_at IS NULL AND e.recognition_date >= DATE '2020-03-01' AND e.recognition_date < DATE '2020-04-01'), 0)
    - COALESCE((SELECT sum(f.amount) FROM public.business_expense_refunds AS f WHERE f.voided_at IS NULL AND (f.refunded_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-03-01' AND (f.refunded_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-04-01'), 0)) = 1500 AND 20000 - COALESCE((SELECT sum(p.total_net_payable) FROM public.payroll_runs AS p WHERE p.status = 'finalized' AND p.period_month >= DATE '2020-03-01' AND p.period_month < DATE '2020-04-01'), 0) - (COALESCE((SELECT sum(e.amount) FROM public.staff_expenses AS e WHERE e.funding = 'business_paid' AND e.voided_at IS NULL AND e.recognition_date >= DATE '2020-03-01' AND e.recognition_date < DATE '2020-04-01'), 0)
    + COALESCE((SELECT sum(e.approved_amount) FROM public.staff_expenses AS e WHERE e.approval_status = 'approved' AND e.voided_at IS NULL AND e.recognition_date >= DATE '2020-03-01' AND e.recognition_date < DATE '2020-04-01'), 0)
    - COALESCE((SELECT sum(f.amount) FROM public.business_expense_refunds AS f WHERE f.voided_at IS NULL AND (f.refunded_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '2020-03-01' AND (f.refunded_at AT TIME ZONE 'Asia/Kolkata')::date < DATE '2020-04-01'), 0)) = 8500, 'net operating profit for a gross profit of 20000: salary and verified expenses only';
  ASSERT (SELECT sum(b.reimbursement_outstanding) = 300 AND sum(b.amount) FILTER (WHERE b.approval_status = 'pending' AND NOT b.is_voided) = 700 FROM public.v_staff_expense_balances AS b), 'owed to staff for claims, and pending claims shown apart';
  ASSERT (SELECT sum(b.outstanding) = 6000 FROM public.v_payroll_employee_balances AS b), 'owed as salary stays separate';
  ASSERT current_setting('rtest.sal') = (SELECT jsonb_agg(to_jsonb(b) ORDER BY b.employee_id)::text FROM public.v_payroll_employee_balances AS b), 'salary balances never change';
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
  ASSERT current_setting('rtest.frozen') = (SELECT jsonb_build_object(
        'runs', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.payroll_runs AS p),
        'lines', (SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM public.payroll_lines AS l),
        'segments', (SELECT jsonb_agg(to_jsonb(g) ORDER BY g.id) FROM public.payroll_line_segments AS g))::text) AND current_setting('rtest.paid') = (SELECT jsonb_build_object(
        'payments', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.salary_payments AS p),
        'reversals', (SELECT jsonb_agg(to_jsonb(v) ORDER BY v.id) FROM public.salary_payment_reversals AS v))::text), 'payroll and salary payments never change';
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
  RAISE NOTICE 'PASS FILE I05_monthly_figures';
END;
$test$;
