-- O01_operating_expenses | Migration 020 business operating expenses:
-- Accrual reporting, recurring_series_id, monthly/quarterly/yearly boundaries,
-- append-only operating_expense_voids, RLS, direct-write refusal, idempotency,
-- partial/full payments, reversals, and account deletion.
-- Rollback-only test; compatible with Stage 9 check_sql_safety.py.
DO $test$
BEGIN
  IF current_setting('plpgsql.check_asserts') IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'plpgsql.check_asserts is off' USING ERRCODE = 'P0004';
  END IF;
  ASSERT to_regclass('public.business_operating_expenses') IS NOT NULL, 'migration 020 not loaded';
  ASSERT to_regclass('public.operating_expense_voids') IS NOT NULL, 'operating_expense_voids missing';
  ASSERT to_regprocedure('public.record_operating_expense(uuid,uuid,date,text,numeric,text,text,text,text,text,boolean,text,date,uuid,numeric,timestamptz,text,text)') IS NOT NULL, 'record_operating_expense missing';
END;
$test$;

-- 1. Direct write refusal, private helper protection, accrual, payments, reversals, voids, and recurring series
SET LOCAL request.jwt.claims = '{"sub":"9a1e5100-0000-4000-8000-000000000101","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $test$
DECLARE
  v_pay_id text;
  r jsonb;
  r_pay jsonb;
  r_prep jsonb;
BEGIN
  ASSERT current_user = 'authenticated' AND auth.uid() = '9a1e5100-0000-4000-8000-000000000101', 'wrong identity';

  BEGIN
    INSERT INTO public.business_operating_expenses (
      business_id, expense_seq, expense_number, expense_date, category, expense_nature,
      amount, ledger_seq, idempotency_key, request_fingerprint
    ) VALUES (
      '9a1e5100-0000-4000-8000-000000000201', 1, 'OPX-000001', '2026-04-01',
      'rent_internet', 'operating', 15000, 1, gen_random_uuid(), repeat('a', 64)
    );
    ASSERT false, 'direct insert should fail';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;

  BEGIN
    PERFORM public._opx_begin('9a1e5100-0000-4000-8000-000000000201');
    ASSERT false, 'private helper should fail';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;

  -- 2. Unpaid recurring expense: accrual_amount = full amount even while pending
  r := public.record_operating_expense(
    '9a1e5100-0000-4000-8000-000000000201',
    '9a1e5100-0000-4000-8000-000000000701',
    '2026-12-10', 'rent_internet', 15000.00, 'operating', 'Shop rent Dec',
    'Sharma Properties', 'RENT-DEC-2026', NULL, true, 'monthly', '2026-12-01'
  );
  ASSERT (r->>'replayed')::boolean IS FALSE
    AND r->>'expense_number' = 'OPX-000001'
    AND r->>'payment_status' = 'pending'
    AND (r->>'original_accrual_amount')::numeric = 15000.00
    AND (r->>'void_adjustment_amount')::numeric = 0.00
    AND (r->>'outstanding')::numeric = 15000.00, 'unpaid expense counted once in incurred month';
  PERFORM set_config('rtest.opx1', r->>'expense_id', true);
  PERFORM set_config('rtest.series1', r->>'recurring_series_id', true);

  -- Exact replay
  r := public.record_operating_expense(
    '9a1e5100-0000-4000-8000-000000000201',
    '9a1e5100-0000-4000-8000-000000000701',
    '2026-12-10', 'rent_internet', 15000.00, 'operating', 'Shop rent Dec',
    'Sharma Properties', 'RENT-DEC-2026', NULL, true, 'monthly', '2026-12-01'
  );
  ASSERT (r->>'replayed')::boolean IS TRUE, 'exact replay';

  -- Conflicting fingerprint with same key
  BEGIN
    PERFORM public.record_operating_expense(
      '9a1e5100-0000-4000-8000-000000000201',
      '9a1e5100-0000-4000-8000-000000000701',
      '2026-12-10', 'rent_internet', 16000.00, 'operating', 'Shop rent Dec',
      'Sharma Properties', 'RENT-DEC-2026', NULL, true, 'monthly', '2026-12-01'
    );
    ASSERT false, 'idempotency conflict should fail';
  EXCEPTION WHEN SQLSTATE '23505' THEN NULL;
  END;

  -- Duplicate recurring-series bill in same billing_period rejected
  BEGIN
    PERFORM public.record_operating_expense(
      '9a1e5100-0000-4000-8000-000000000201',
      '9a1e5100-0000-4000-8000-000000000702',
      '2026-12-15', 'rent_internet', 15000.00, 'operating', 'Duplicate rent',
      'Sharma Properties', 'RENT-DEC-DUP', NULL, true, 'monthly', '2026-12-01',
      current_setting('rtest.series1')::uuid
    );
    ASSERT false, 'duplicate recurring series bill should fail';
  EXCEPTION WHEN SQLSTATE '23505' THEN NULL;
  END;

  -- 3. Monthly Dec -> Jan boundary: prepare_next_recurring_operating_expense does not auto-insert
  r_prep := public.prepare_next_recurring_operating_expense(current_setting('rtest.opx1')::uuid);
  ASSERT r_prep->>'next_billing_period' = '2027-01-01'
    AND r_prep->>'recurring_series_id' = current_setting('rtest.series1')
    AND (r_prep->>'already_recorded')::boolean IS FALSE, 'Dec -> Jan monthly boundary prepared';

  -- Explicit next-cycle creation links to same series and marks already_recorded = true
  r := public.record_operating_expense(
    '9a1e5100-0000-4000-8000-000000000201',
    '9a1e5100-0000-4000-8000-000000000703',
    '2027-01-05', 'rent_internet', 15000.00, 'operating', 'Shop rent Jan',
    'Sharma Properties', 'RENT-JAN-2027', NULL, true, 'monthly', '2027-01-01',
    current_setting('rtest.series1')::uuid
  );
  ASSERT r->>'recurring_series_id' = current_setting('rtest.series1')
    AND (r->>'original_accrual_amount')::numeric = 15000.00, 'explicit Jan cycle recorded';
  -- Idempotent replay of recurring next-cycle creation does not duplicate
  r := public.record_operating_expense(
    '9a1e5100-0000-4000-8000-000000000201',
    '9a1e5100-0000-4000-8000-000000000703',
    '2027-01-05', 'rent_internet', 15000.00, 'operating', 'Shop rent Jan',
    'Sharma Properties', 'RENT-JAN-2027', NULL, true, 'monthly', '2027-01-01',
    current_setting('rtest.series1')::uuid
  );
  ASSERT (r->>'replayed')::boolean IS TRUE, 'idempotent recurring cycle replay';
  r_prep := public.prepare_next_recurring_operating_expense(current_setting('rtest.opx1')::uuid);
  ASSERT (r_prep->>'already_recorded')::boolean IS TRUE, 'Dec -> Jan now marked already_recorded';

  -- 4. Quarterly (Q4 -> Q1 year boundary) and Yearly (leap-year 2024-02-01 -> 2025-02-01) boundaries
  r := public.record_operating_expense(
    '9a1e5100-0000-4000-8000-000000000201',
    '9a1e5100-0000-4000-8000-000000000704',
    '2026-10-05', 'water_maintenance', 3000.00, 'operating', 'Q4 maintenance',
    'Society', 'Q4-2026', NULL, true, 'quarterly', '2026-10-01'
  );
  r_prep := public.prepare_next_recurring_operating_expense((r->>'expense_id')::uuid);
  ASSERT r_prep->>'next_billing_period' = '2027-01-01', 'quarterly year-boundary 2026-10 -> 2027-01';

  r := public.record_operating_expense(
    '9a1e5100-0000-4000-8000-000000000201',
    '9a1e5100-0000-4000-8000-000000000705',
    '2024-02-29', 'other', 6000.00, 'operating', 'Annual domain/software',
    'Registrar', 'ANN-2024', NULL, true, 'yearly', '2024-02-01'
  );
  r_prep := public.prepare_next_recurring_operating_expense((r->>'expense_id')::uuid);
  ASSERT r_prep->>'next_billing_period' = '2025-02-01', 'yearly leap-year boundary 2024-02 -> 2025-02';

  -- 5. Two legitimate same-vendor, same-category bills in one period (separate series IDs)
  r := public.record_operating_expense(
    '9a1e5100-0000-4000-8000-000000000201',
    '9a1e5100-0000-4000-8000-000000000706',
    '2026-04-05', 'electricity_utilities', 2200.00, 'operating', 'Meter 1 - Shop',
    'MSEDCL', 'MTR1-APR', NULL, true, 'monthly', '2026-04-01'
  );
  r := public.record_operating_expense(
    '9a1e5100-0000-4000-8000-000000000201',
    '9a1e5100-0000-4000-8000-000000000707',
    '2026-04-06', 'electricity_utilities', 1800.00, 'operating', 'Meter 2 - Godown',
    'MSEDCL', 'MTR2-APR', NULL, true, 'monthly', '2026-04-01'
  );
  ASSERT (SELECT count(*) = 2 FROM public.business_operating_expenses
          WHERE business_id = '9a1e5100-0000-4000-8000-000000000201'
            AND vendor_name = 'MSEDCL' AND billing_period = '2026-04-01'),
    'two legitimate same-vendor bills in one period coexist';

  -- 6. Partial & full payments do NOT change accrual_amount
  r_pay := public.record_operating_expense_payment(
    current_setting('rtest.opx1')::uuid,
    '9a1e5100-0000-4000-8000-000000000711',
    5000.00, '2026-12-11 10:00+05:30', 'upi', 'UPI-1001'
  );
  ASSERT r_pay->>'payment_status' = 'partially_paid'
    AND (r_pay->>'original_accrual_amount')::numeric = 15000.00
    AND (r_pay->>'net_paid')::numeric = 5000.00
    AND (r_pay->>'outstanding')::numeric = 10000.00, 'partial payment keeps original_accrual_amount = 15000';

  -- Overpayment refused
  BEGIN
    PERFORM public.record_operating_expense_payment(
      current_setting('rtest.opx1')::uuid,
      '9a1e5100-0000-4000-8000-000000000712',
      10000.01, '2026-12-12 10:00+05:30', 'bank_transfer', 'NEFT-2'
    );
    ASSERT false, 'overpayment should fail';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;

  r_pay := public.record_operating_expense_payment(
    current_setting('rtest.opx1')::uuid,
    '9a1e5100-0000-4000-8000-000000000713',
    10000.00, '2026-12-12 10:00+05:30', 'bank_transfer', 'NEFT-2'
  );
  ASSERT r_pay->>'payment_status' = 'paid'
    AND (r_pay->>'original_accrual_amount')::numeric = 15000.00
    AND (r_pay->>'outstanding')::numeric = 0.00, 'full payment keeps original_accrual_amount = 15000';

  -- Voiding with non-zero net_paid refused
  BEGIN
    PERFORM public.void_operating_expense(current_setting('rtest.opx1')::uuid, 'Mistake');
    ASSERT false, 'voiding paid expense should fail';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;

  -- 7. Capital purchase classification check (appliance_equipment -> capital)
  r := public.record_operating_expense(
    '9a1e5100-0000-4000-8000-000000000201',
    '9a1e5100-0000-4000-8000-000000000720',
    '2026-04-04', 'appliance_equipment', 28000.00, NULL, 'Display refrigerator',
    'CoolMart', 'INV-FRIDGE-1', NULL, false, NULL, NULL, NULL,
    28000.00, '2026-04-04 11:00+05:30', 'upi', 'UPI-FRIDGE'
  );
  ASSERT r->>'expense_nature' = 'capital' AND r->>'payment_status' = 'paid', 'capital purchase recorded';

  -- Cannot classify appliance_equipment as operating
  BEGIN
    PERFORM public.record_operating_expense(
      '9a1e5100-0000-4000-8000-000000000201',
      '9a1e5100-0000-4000-8000-000000000721',
      '2026-04-04', 'appliance_equipment', 5000.00, 'operating'
    );
    ASSERT false, 'appliance_equipment as operating should fail';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;

  -- 8. Reversal does not change accrual_amount; void creates append-only OVD- row and sets accrual_amount = 0
  r := public.record_operating_expense(
    '9a1e5100-0000-4000-8000-000000000201',
    '9a1e5100-0000-4000-8000-000000000730',
    '2026-04-05', 'electricity_utilities', 2400.00, 'operating', 'Electricity bill',
    'MSEDCL', 'ELEC-04', NULL, false, NULL, NULL, NULL,
    2400.00, '2026-04-05 12:00+05:30', 'cash', NULL
  );
  PERFORM set_config('rtest.opx3', r->>'expense_id', true);
  PERFORM set_config('rtest.opx3_seq', r->>'ledger_seq', true);
  SELECT p.id::text INTO STRICT v_pay_id
  FROM public.operating_expense_payments AS p
  WHERE p.operating_expense_id = current_setting('rtest.opx3')::uuid;

  r := public.reverse_operating_expense_payment(
    v_pay_id::uuid, '9a1e5100-0000-4000-8000-000000000731',
    2400.00, 'Wrong bill entered', '2026-04-05 12:30+05:30'
  );
  ASSERT r->>'payment_status' = 'pending'
    AND (r->>'original_accrual_amount')::numeric = 2400.00
    AND (r->>'reversed_total')::numeric = 2400.00, 'reversal does not change original_accrual_amount';

  r := public.void_operating_expense(current_setting('rtest.opx3')::uuid, 'Duplicate entry');
  ASSERT (r->>'is_voided')::boolean IS TRUE
    AND r->>'void_number' = 'OVD-000001'
    AND r->>'payment_status' = 'voided'
    AND (r->>'original_accrual_amount')::numeric = 2400.00
    AND (r->>'void_adjustment_amount')::numeric = -2400.00
    AND (r->>'net_accrual_amount')::numeric = 0.00
    AND (r->>'void_ledger_seq')::bigint > current_setting('rtest.opx3_seq')::bigint,
    'void preserves original_accrual_amount and adds negative adjustment at higher ledger_seq';

  -- Watermark cutoff reproducibility:
  -- Cutoff before void (rtest.opx3_seq): original accrual = 2400, void adj = 0.
  -- Cutoff after void (void_ledger_seq): original accrual in 2026-04 STILL = 2400, void adj = -2400.
  ASSERT (
    SELECT COALESCE(sum(e.amount), 0)
    FROM public.business_operating_expenses AS e
    WHERE e.id = current_setting('rtest.opx3')::uuid
      AND e.ledger_seq <= current_setting('rtest.opx3_seq')::bigint
      AND e.expense_date >= '2026-04-01' AND e.expense_date < '2026-05-01'
  ) = 2400.00, 'pre-void cutoff sees original April accrual';
  ASSERT (
    SELECT COALESCE(sum(e.amount), 0)
    FROM public.business_operating_expenses AS e
    WHERE e.id = current_setting('rtest.opx3')::uuid
      AND e.ledger_seq <= (r->>'void_ledger_seq')::bigint
      AND e.expense_date >= '2026-04-01' AND e.expense_date < '2026-05-01'
  ) = 2400.00, 'post-void cutoff preserves original April accrual';
  ASSERT (
    SELECT COALESCE(sum(-e.amount), 0)
    FROM public.operating_expense_voids AS v
    JOIN public.business_operating_expenses AS e ON e.id = v.operating_expense_id
    WHERE e.id = current_setting('rtest.opx3')::uuid
      AND v.ledger_seq <= current_setting('rtest.opx3_seq')::bigint
  ) = 0.00, 'pre-void cutoff sees zero void adjustment';
  ASSERT (
    SELECT COALESCE(sum(-e.amount), 0)
    FROM public.operating_expense_voids AS v
    JOIN public.business_operating_expenses AS e ON e.id = v.operating_expense_id
    WHERE e.id = current_setting('rtest.opx3')::uuid
      AND v.ledger_seq <= (r->>'void_ledger_seq')::bigint
      AND v.void_date = (r->>'void_date')::date
  ) = -2400.00, 'post-void cutoff sees -2400 void adjustment in void_date period';

  -- Void history cannot be modified or deleted by authenticated
  BEGIN
    DELETE FROM public.operating_expense_voids WHERE operating_expense_id = current_setting('rtest.opx3')::uuid;
    ASSERT false, 'authenticated cannot delete void';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;
END;
$test$;

-- 9. Cross-owner isolation (U2 sees 0 rows of BA and cannot pay BA's expense)
RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"9a1e5100-0000-4000-8000-000000000102","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $test$
BEGIN
  ASSERT (SELECT count(*) FROM public.business_operating_expenses) = 0, 'U2 cannot see U1 operating expenses';
  ASSERT (SELECT count(*) FROM public.operating_expense_voids) = 0, 'U2 cannot see U1 voids';
  BEGIN
    PERFORM public.record_operating_expense_payment(
      current_setting('rtest.opx1')::uuid,
      '9a1e5100-0000-4000-8000-000000000740',
      100.00, '2026-12-12 13:00+05:30', 'cash'
    );
    ASSERT false, 'U2 cannot pay U1 expense';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;
END;
$test$;

-- 10. Append-only immutability (even as postgres) + account deletion clears actor refs
RESET ROLE;
SET LOCAL request.jwt.claims = '';
DO $test$
BEGIN
  BEGIN
    UPDATE public.business_operating_expenses SET amount = 1 WHERE id = current_setting('rtest.opx3')::uuid;
    ASSERT false, 'expenses are immutable';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;
  BEGIN
    UPDATE public.operating_expense_voids SET reason = 'tampered' WHERE operating_expense_id = current_setting('rtest.opx3')::uuid;
    ASSERT false, 'voids are immutable';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;

  DELETE FROM auth.users WHERE id = '9a1e5100-0000-4000-8000-000000000101';
  ASSERT FOUND, 'U1 deleted';
  ASSERT (SELECT count(*) FROM public.business_operating_expenses WHERE business_id = '9a1e5100-0000-4000-8000-000000000201') = 8, 'expenses preserved';
  ASSERT (SELECT bool_and(created_by IS NULL) FROM public.business_operating_expenses WHERE business_id = '9a1e5100-0000-4000-8000-000000000201'), 'expense actor refs cleared';
  ASSERT (SELECT bool_and(created_by IS NULL) FROM public.operating_expense_payments WHERE business_id = '9a1e5100-0000-4000-8000-000000000201'), 'payment actor refs cleared';
  ASSERT (SELECT bool_and(created_by IS NULL) FROM public.operating_expense_payment_reversals WHERE business_id = '9a1e5100-0000-4000-8000-000000000201'), 'reversal actor refs cleared';
  ASSERT (SELECT bool_and(created_by IS NULL) FROM public.operating_expense_voids WHERE business_id = '9a1e5100-0000-4000-8000-000000000201'), 'void actor refs cleared';
END;
$test$;

DO $test$
BEGIN
  RAISE NOTICE 'PASS FILE O01_operating_expenses';
END;
$test$;
