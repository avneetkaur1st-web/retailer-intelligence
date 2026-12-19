-- =============================================================================
-- Migration: 010_stage10_staff_expenses.sql
-- Stage 10, P3-8: staff expenses, refunds, claims and reimbursements
--
-- STATUS: LOCAL DRAFT. Not installed anywhere and not yet run against
-- PostgreSQL. Needs its own database tests and an explicit approval first.
--
-- Prerequisites: 005 (tables, counters, balance view, guards, helpers) and
-- 007 (_stage10_lock_employee). Neither file is changed. The only table change
-- is one new optional column, staff_expenses.receipt_ref: 005 has no place for
-- a receipt or bill number. The 005 guard already makes it unchangeable.
--
-- Public functions (EXECUTE for authenticated only):
--   record_staff_expense            key    EXP- number
--   decide_reimbursement_claim      state  approve or reject, once
--   withdraw_reimbursement_claim    state  pending claims only
--   void_staff_expense              state  entry mistakes only
--   record_business_expense_refund  key    ERF- number
--   void_business_expense_refund    state  entry mistakes only
--   record_reimbursement_payment    key    RMB- number
--   reverse_reimbursement_payment   key    RRV- number
--
-- Rules (approved 1D B3 and B4, 1E):
--   * business_paid: the business paid. An expense and cash out, never owed.
--   * employee_paid_reimbursable: a claim. Nothing counts until it is approved.
--     The approved amount is then an expense of the month it was incurred and
--     is owed to the employee. Paying it is cash out, never a second expense.
--   * A refund is real money returned for a business-paid expense. It lowers
--     the expense in the month of the refund; the original stays as recorded.
--   * A reversed reimbursement is owed again.
--   * Nothing is deleted or rewritten. Balances and payment statuses come from
--     v_staff_expense_balances and are never stored. Salaries are not involved.
--
-- Locks: profile, business, counters (_stage10_begin), employee (claims), the
-- expense, then the refund or payment. Every Stage 10 writer takes the counters
-- lock first, so requests for one business run one after the other, and
-- balances are read only after that lock is held.
--
-- Times may be up to 5 minutes ahead, for clocks that differ slightly.
-- Categories are for the owner's own records, not a tax classification.
-- =============================================================================
BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Table addition
-- -----------------------------------------------------------------------------
ALTER TABLE public.staff_expenses
  ADD COLUMN receipt_ref text,
  ADD CONSTRAINT staff_expenses_receipt_ref_len_check
    CHECK (receipt_ref IS NULL OR pg_catalog.char_length(receipt_ref) BETWEEN 1 AND 64);

-- -----------------------------------------------------------------------------
-- 2. Internal helpers (EXECUTE for nobody)
--    _stage10_lock_staff_expense: call after _stage10_begin.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public._stage10_lock_staff_expense(
  p_business_id uuid,
  p_expense_id uuid
)
RETURNS public.staff_expenses
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
DECLARE
  v_expense public.staff_expenses%ROWTYPE;
BEGIN
  SELECT e.* INTO v_expense
  FROM public.staff_expenses AS e
  WHERE e.id = p_expense_id AND e.business_id = p_business_id
  FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM public._stage10_fail('42501', 'access_denied', 'Business not found or access denied.');
  END IF;
  RETURN v_expense;
END;
$fn$;

-- The expense with its current balance, as every function here returns it.
CREATE FUNCTION public._stage10_staff_expense_result(p_expense_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
  SELECT pg_catalog.jsonb_build_object(
    'expense_id', e.id, 'expense_number', e.expense_number, 'employee_id', e.employee_id,
    'category', e.category, 'description', e.description, 'receipt_ref', e.receipt_ref,
    'funding', e.funding, 'amount', e.amount, 'recognition_date', e.recognition_date,
    'business_paid_at', e.business_paid_at, 'business_payment_method', e.business_payment_method,
    'approval_status', e.approval_status, 'approved_amount', e.approved_amount,
    'decided_at', e.decided_at, 'decision_note', e.decision_note,
    'is_voided', b.is_voided, 'void_reason', e.void_reason,
    'refunded_total', b.refunded_total, 'net_business_paid', b.net_business_paid,
    'net_reimbursed', b.net_reimbursed, 'reimbursement_outstanding', b.reimbursement_outstanding,
    'payment_status', b.payment_status)
  FROM public.staff_expenses AS e
  JOIN public.v_staff_expense_balances AS b ON b.staff_expense_id = e.id AND b.business_id = e.business_id
  WHERE e.id = p_expense_id;
$fn$;

-- -----------------------------------------------------------------------------
-- 3. record_staff_expense
--    Business-paid: payment date and method required, employee optional.
--    Claim: employee required, no business payment; starts as pending.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.record_staff_expense(
  p_business_id uuid,
  p_idempotency_key uuid,
  p_employee_id uuid,
  p_category text,
  p_description text,
  p_amount numeric,
  p_recognition_date date,
  p_funding text,
  p_business_paid_at timestamptz DEFAULT NULL,
  p_business_payment_method text DEFAULT NULL,
  p_receipt_ref text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
DECLARE
  v_uid uuid;
  v_business_id uuid := p_business_id;
  v_description text := NULLIF(pg_catalog.btrim(COALESCE(p_description, '')), '');
  v_receipt text := NULLIF(pg_catalog.btrim(COALESCE(p_receipt_ref, '')), '');
  v_fingerprint text;
  v_stored public.staff_expenses%ROWTYPE;
  v_replayed boolean;
  v_seq bigint;
  v_number text;
  v_ledger bigint;
BEGIN
  IF p_business_id IS NULL OR p_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'p_business_id and p_idempotency_key are required.' USING ERRCODE = '22023';
  END IF;
  IF p_category IS NULL OR p_category NOT IN ('staff_welfare', 'uniform', 'travel', 'training', 'other') THEN
    RAISE EXCEPTION 'The category must be staff_welfare, uniform, travel, training or other.' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.char_length(v_description) > 300 OR pg_catalog.char_length(v_receipt) > 64 THEN
    RAISE EXCEPTION 'The description can have at most 300 characters and the receipt reference at most 64.'
      USING ERRCODE = '22023';
  END IF;
  -- NaN sorts above every number, so the range check refuses it too.
  IF p_amount IS NULL OR p_amount <= 0 OR p_amount > 999999999.99
     OR p_amount <> pg_catalog.round(p_amount, 2) THEN
    RAISE EXCEPTION 'The amount must be more than zero, with at most 2 decimals and at most 999999999.99.'
      USING ERRCODE = '22023';
  END IF;
  -- The range checks also refuse 'infinity'.
  IF p_recognition_date IS NULL OR p_recognition_date < DATE '1900-01-01'
     OR p_recognition_date > (pg_catalog.clock_timestamp() AT TIME ZONE 'Asia/Kolkata')::date THEN
    RAISE EXCEPTION 'The expense date must be a valid date, not after today.' USING ERRCODE = '22023';
  END IF;
  IF p_funding = 'business_paid' THEN
    IF p_business_paid_at IS NULL OR p_business_paid_at < TIMESTAMPTZ '1900-01-01 00:00:00+00'
       OR p_business_paid_at > pg_catalog.clock_timestamp() + interval '5 minutes' THEN
      RAISE EXCEPTION 'A business-paid expense needs the date it was paid, not in the future.' USING ERRCODE = '22023';
    END IF;
    IF p_business_payment_method IS NULL
       OR p_business_payment_method NOT IN ('cash', 'upi', 'bank_transfer', 'other') THEN
      RAISE EXCEPTION 'The method must be cash, upi, bank_transfer or other.' USING ERRCODE = '22023';
    END IF;
  ELSIF p_funding = 'employee_paid_reimbursable' THEN
    IF p_employee_id IS NULL OR p_business_paid_at IS NOT NULL OR p_business_payment_method IS NOT NULL THEN
      RAISE EXCEPTION 'A reimbursement claim needs an employee and no business payment.' USING ERRCODE = '22023';
    END IF;
  ELSE
    RAISE EXCEPTION 'The funding must be business_paid or employee_paid_reimbursable.' USING ERRCODE = '22023';
  END IF;

  -- Epoch numbers keep the fingerprint independent of the session time zone.
  v_fingerprint := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'operation', 'record_staff_expense',
      'business_id', p_business_id,
      'employee_id', p_employee_id,
      'category', p_category,
      'description', v_description,
      'receipt_ref', v_receipt,
      'amount', p_amount::numeric(12,2)::text,
      'recognition_date', p_recognition_date,
      'funding', p_funding,
      'business_paid_at', EXTRACT(EPOCH FROM p_business_paid_at)::text,
      'business_payment_method', p_business_payment_method
    )::text, 'UTF8')), 'hex');

  v_uid := public._stage10_begin(v_business_id);
  IF p_employee_id IS NOT NULL THEN
    PERFORM public._stage10_lock_employee(v_business_id, p_employee_id);
  END IF;

  SELECT e.* INTO v_stored
  FROM public.staff_expenses AS e
  WHERE e.business_id = v_business_id AND e.idempotency_key = p_idempotency_key;
  v_replayed := public._stage10_idempotency_check(v_stored.request_fingerprint, v_fingerprint);

  IF NOT v_replayed THEN
    SELECT n.o_seq, n.o_number INTO v_seq, v_number
    FROM public._stage10_next_number(v_business_id, 'EXP') AS n;
    v_ledger := public._stage10_next_ledger_seq(v_business_id);

    INSERT INTO public.staff_expenses (
      business_id, expense_seq, expense_number, employee_id, category, description, receipt_ref,
      funding, amount, recognition_date, business_paid_at, business_payment_method,
      approval_status,
      ledger_seq, idempotency_key, request_fingerprint, created_by
    ) VALUES (
      v_business_id, v_seq, v_number, p_employee_id, p_category, v_description, v_receipt,
      p_funding, p_amount, p_recognition_date, p_business_paid_at, p_business_payment_method,
      CASE WHEN p_funding = 'business_paid' THEN 'not_required' ELSE 'pending' END,
      v_ledger, p_idempotency_key, v_fingerprint, v_uid
    ) RETURNING * INTO v_stored;
  END IF;

  RETURN public._stage10_staff_expense_result(v_stored.id)
    || pg_catalog.jsonb_build_object('replayed', v_replayed);
END;
$fn$;

-- -----------------------------------------------------------------------------
-- 4. decide_reimbursement_claim
--    Approving needs the amount, so a lower amount is always a clear choice.
--    Repeating the same decision is a retry; a decision is never changed.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.decide_reimbursement_claim(
  p_expense_id uuid,
  p_decision text,
  p_approved_amount numeric DEFAULT NULL,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
DECLARE
  v_uid uuid;
  v_business_id uuid;
  v_employee_id uuid;
  v_note text := NULLIF(pg_catalog.btrim(COALESCE(p_note, '')), '');
  v_expense public.staff_expenses%ROWTYPE;
  v_ledger bigint;
BEGIN
  IF p_expense_id IS NULL THEN
    RAISE EXCEPTION 'p_expense_id is required.' USING ERRCODE = '22023';
  END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'The decision must be approved or rejected.' USING ERRCODE = '22023';
  END IF;
  IF p_decision = 'approved' AND (
       p_approved_amount IS NULL OR p_approved_amount <= 0 OR p_approved_amount > 999999999.99
       OR p_approved_amount <> pg_catalog.round(p_approved_amount, 2)) THEN
    RAISE EXCEPTION 'The approved amount must be more than zero, with at most 2 decimals.' USING ERRCODE = '22023';
  END IF;
  IF p_decision = 'rejected' AND p_approved_amount IS NOT NULL THEN
    RAISE EXCEPTION 'A rejected claim has no approved amount.' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.char_length(v_note) > 300 THEN
    RAISE EXCEPTION 'The note can have at most 300 characters.' USING ERRCODE = '22023';
  END IF;

  SELECT e.business_id, e.employee_id INTO v_business_id, v_employee_id
  FROM public.staff_expenses AS e WHERE e.id = p_expense_id;
  v_uid := public._stage10_begin(v_business_id);
  IF v_employee_id IS NOT NULL THEN
    PERFORM public._stage10_lock_employee(v_business_id, v_employee_id);
  END IF;
  SELECT * INTO v_expense FROM public._stage10_lock_staff_expense(v_business_id, p_expense_id);

  IF v_expense.funding <> 'employee_paid_reimbursable' OR v_expense.voided_at IS NOT NULL THEN
    PERFORM public._stage10_fail('22023', 'state_conflict',
      'Only an active reimbursement claim can be decided.');
  END IF;
  IF v_expense.approval_status = p_decision
     AND v_expense.approved_amount IS NOT DISTINCT FROM p_approved_amount
     AND v_expense.decision_note IS NOT DISTINCT FROM v_note THEN
    RETURN public._stage10_staff_expense_result(p_expense_id)
      || pg_catalog.jsonb_build_object('replayed', true);
  END IF;
  IF v_expense.approval_status <> 'pending' THEN
    PERFORM public._stage10_fail('22023', 'state_conflict',
      'This claim was already decided or withdrawn.');
  END IF;
  IF p_approved_amount > v_expense.amount THEN
    RAISE EXCEPTION 'The approved amount cannot be more than the claimed amount.' USING ERRCODE = '22023';
  END IF;

  v_ledger := public._stage10_next_ledger_seq(v_business_id);
  UPDATE public.staff_expenses AS e
  SET approval_status = p_decision, approved_amount = p_approved_amount, decision_note = v_note,
      decided_at = pg_catalog.clock_timestamp(), decided_by = v_uid, decided_seq = v_ledger,
      updated_at = pg_catalog.now()
  WHERE e.id = p_expense_id AND e.business_id = v_business_id;

  RETURN public._stage10_staff_expense_result(p_expense_id)
    || pg_catalog.jsonb_build_object('replayed', false);
END;
$fn$;

-- -----------------------------------------------------------------------------
-- 5. withdraw_reimbursement_claim
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.withdraw_reimbursement_claim(
  p_expense_id uuid,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
DECLARE
  v_uid uuid;
  v_business_id uuid;
  v_employee_id uuid;
  v_reason text := pg_catalog.btrim(COALESCE(p_reason, ''));
  v_expense public.staff_expenses%ROWTYPE;
  v_ledger bigint;
BEGIN
  IF p_expense_id IS NULL THEN
    RAISE EXCEPTION 'p_expense_id is required.' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.char_length(v_reason) NOT BETWEEN 1 AND 300 THEN
    RAISE EXCEPTION 'A reason of 1 to 300 characters is required.' USING ERRCODE = '22023';
  END IF;

  SELECT e.business_id, e.employee_id INTO v_business_id, v_employee_id
  FROM public.staff_expenses AS e WHERE e.id = p_expense_id;
  v_uid := public._stage10_begin(v_business_id);
  IF v_employee_id IS NOT NULL THEN
    PERFORM public._stage10_lock_employee(v_business_id, v_employee_id);
  END IF;
  SELECT * INTO v_expense FROM public._stage10_lock_staff_expense(v_business_id, p_expense_id);

  IF v_expense.funding <> 'employee_paid_reimbursable' OR v_expense.voided_at IS NOT NULL THEN
    PERFORM public._stage10_fail('22023', 'state_conflict',
      'Only an active reimbursement claim can be withdrawn.');
  END IF;
  IF v_expense.approval_status = 'withdrawn' AND v_expense.decision_note = v_reason THEN
    RETURN public._stage10_staff_expense_result(p_expense_id)
      || pg_catalog.jsonb_build_object('replayed', true);
  END IF;
  IF v_expense.approval_status <> 'pending' THEN
    PERFORM public._stage10_fail('22023', 'state_conflict',
      'This claim was already decided or withdrawn.');
  END IF;

  v_ledger := public._stage10_next_ledger_seq(v_business_id);
  UPDATE public.staff_expenses AS e
  SET approval_status = 'withdrawn', decision_note = v_reason,
      decided_at = pg_catalog.clock_timestamp(), decided_by = v_uid, decided_seq = v_ledger,
      updated_at = pg_catalog.now()
  WHERE e.id = p_expense_id AND e.business_id = v_business_id;

  RETURN public._stage10_staff_expense_result(p_expense_id)
    || pg_catalog.jsonb_build_object('replayed', false);
END;
$fn$;

-- -----------------------------------------------------------------------------
-- 6. void_staff_expense
--    For entry mistakes. Money that really came back is a refund or a reversal,
--    and must be recorded first.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.void_staff_expense(
  p_expense_id uuid,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
DECLARE
  v_uid uuid;
  v_business_id uuid;
  v_reason text := pg_catalog.btrim(COALESCE(p_reason, ''));
  v_expense public.staff_expenses%ROWTYPE;
  v_balance public.v_staff_expense_balances%ROWTYPE;
  v_ledger bigint;
BEGIN
  IF p_expense_id IS NULL THEN
    RAISE EXCEPTION 'p_expense_id is required.' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.char_length(v_reason) NOT BETWEEN 1 AND 300 THEN
    RAISE EXCEPTION 'A reason of 1 to 300 characters is required.' USING ERRCODE = '22023';
  END IF;

  SELECT e.business_id INTO v_business_id
  FROM public.staff_expenses AS e WHERE e.id = p_expense_id;
  v_uid := public._stage10_begin(v_business_id);
  SELECT * INTO v_expense FROM public._stage10_lock_staff_expense(v_business_id, p_expense_id);

  IF v_expense.voided_at IS NOT NULL THEN
    IF v_expense.void_reason = v_reason THEN
      RETURN public._stage10_staff_expense_result(p_expense_id)
        || pg_catalog.jsonb_build_object('replayed', true);
    END IF;
    PERFORM public._stage10_fail('22023', 'state_conflict',
      'This expense was already voided.');
  END IF;
  IF v_expense.approval_status IN ('rejected', 'withdrawn') THEN
    PERFORM public._stage10_fail('22023', 'state_conflict',
      'A rejected or withdrawn claim does not need to be voided.');
  END IF;
  SELECT b.* INTO v_balance
  FROM public.v_staff_expense_balances AS b
  WHERE b.staff_expense_id = p_expense_id AND b.business_id = v_business_id;
  IF v_balance.refunded_total <> 0 THEN
    PERFORM public._stage10_fail('22023', 'state_conflict',
      'An expense with a refund cannot be voided.');
  END IF;
  IF v_balance.net_reimbursed <> 0 THEN
    PERFORM public._stage10_fail('22023', 'has_unreversed_payments',
      'Reverse every reimbursement of this claim first.');
  END IF;

  v_ledger := public._stage10_next_ledger_seq(v_business_id);
  UPDATE public.staff_expenses AS e
  SET voided_at = pg_catalog.clock_timestamp(), voided_by = v_uid, voided_seq = v_ledger,
      void_reason = v_reason, updated_at = pg_catalog.now()
  WHERE e.id = p_expense_id AND e.business_id = v_business_id;

  RETURN public._stage10_staff_expense_result(p_expense_id)
    || pg_catalog.jsonb_build_object('replayed', false);
END;
$fn$;

-- -----------------------------------------------------------------------------
-- 7. record_business_expense_refund
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.record_business_expense_refund(
  p_expense_id uuid,
  p_idempotency_key uuid,
  p_amount numeric,
  p_refunded_at timestamptz,
  p_method text,
  p_reason text,
  p_transaction_ref text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
DECLARE
  v_uid uuid;
  v_business_id uuid;
  v_reason text := pg_catalog.btrim(COALESCE(p_reason, ''));
  v_ref text := NULLIF(pg_catalog.btrim(COALESCE(p_transaction_ref, '')), '');
  v_fingerprint text;
  v_expense public.staff_expenses%ROWTYPE;
  v_balance public.v_staff_expense_balances%ROWTYPE;
  v_stored public.business_expense_refunds%ROWTYPE;
  v_replayed boolean;
  v_seq bigint;
  v_number text;
  v_ledger bigint;
BEGIN
  IF p_expense_id IS NULL OR p_idempotency_key IS NULL OR p_refunded_at IS NULL THEN
    RAISE EXCEPTION 'p_expense_id, p_idempotency_key and p_refunded_at are required.' USING ERRCODE = '22023';
  END IF;
  -- NaN sorts above every number, so the range check refuses it too.
  IF p_amount IS NULL OR p_amount <= 0 OR p_amount > 999999999.99
     OR p_amount <> pg_catalog.round(p_amount, 2) THEN
    RAISE EXCEPTION 'The amount must be more than zero, with at most 2 decimals and at most 999999999.99.'
      USING ERRCODE = '22023';
  END IF;
  IF p_method IS NULL OR p_method NOT IN ('cash', 'upi', 'bank_transfer', 'other') THEN
    RAISE EXCEPTION 'The method must be cash, upi, bank_transfer or other.' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.char_length(v_ref) > 64 THEN
    RAISE EXCEPTION 'The transaction reference can have at most 64 characters.' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.char_length(v_reason) NOT BETWEEN 1 AND 300 THEN
    RAISE EXCEPTION 'A reason of 1 to 300 characters is required.' USING ERRCODE = '22023';
  END IF;

  v_fingerprint := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'operation', 'record_business_expense_refund',
      'expense_id', p_expense_id,
      'amount', p_amount::numeric(12,2)::text,
      'refunded_at', EXTRACT(EPOCH FROM p_refunded_at)::text,
      'method', p_method,
      'reason', v_reason,
      'transaction_ref', v_ref
    )::text, 'UTF8')), 'hex');

  SELECT e.business_id INTO v_business_id
  FROM public.staff_expenses AS e WHERE e.id = p_expense_id;
  v_uid := public._stage10_begin(v_business_id);
  SELECT * INTO v_expense FROM public._stage10_lock_staff_expense(v_business_id, p_expense_id);

  SELECT f.* INTO v_stored
  FROM public.business_expense_refunds AS f
  WHERE f.business_id = v_business_id AND f.idempotency_key = p_idempotency_key;
  v_replayed := public._stage10_idempotency_check(v_stored.request_fingerprint, v_fingerprint);

  IF NOT v_replayed THEN
    IF v_expense.funding <> 'business_paid' OR v_expense.voided_at IS NOT NULL THEN
      PERFORM public._stage10_fail('22023', 'state_conflict',
        'Only an active business-paid expense can be refunded.');
    END IF;
    IF p_refunded_at < v_expense.business_paid_at
       OR p_refunded_at > pg_catalog.clock_timestamp() + interval '5 minutes' THEN
      RAISE EXCEPTION 'The refund date must be between the payment date and now.' USING ERRCODE = '22023';
    END IF;
    SELECT b.* INTO v_balance
    FROM public.v_staff_expense_balances AS b
    WHERE b.staff_expense_id = p_expense_id AND b.business_id = v_business_id;
    IF p_amount > v_expense.amount - v_balance.refunded_total THEN
      PERFORM public._stage10_fail('22023', 'exceeds_outstanding',
        'The refund is more than the part of this expense that is not refunded yet.');
    END IF;

    SELECT n.o_seq, n.o_number INTO v_seq, v_number
    FROM public._stage10_next_number(v_business_id, 'ERF') AS n;
    v_ledger := public._stage10_next_ledger_seq(v_business_id);

    INSERT INTO public.business_expense_refunds (
      business_id, refund_seq, refund_number, staff_expense_id, amount, refunded_at,
      method, transaction_ref, reason, ledger_seq, idempotency_key, request_fingerprint, created_by
    ) VALUES (
      v_business_id, v_seq, v_number, p_expense_id, p_amount, p_refunded_at,
      p_method, v_ref, v_reason, v_ledger, p_idempotency_key, v_fingerprint, v_uid
    ) RETURNING * INTO v_stored;
  END IF;

  RETURN public._stage10_staff_expense_result(v_expense.id) || pg_catalog.jsonb_build_object(
    'refund_id', v_stored.id, 'refund_number', v_stored.refund_number, 'refund_amount', v_stored.amount,
    'refunded_at', v_stored.refunded_at, 'refund_method', v_stored.method,
    'refund_transaction_ref', v_stored.transaction_ref, 'refund_reason', v_stored.reason,
    'refund_voided', v_stored.voided_at IS NOT NULL, 'refund_void_reason', v_stored.void_reason,
    'replayed', v_replayed);
END;
$fn$;

-- -----------------------------------------------------------------------------
-- 8. void_business_expense_refund (a refund entered by mistake)
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.void_business_expense_refund(
  p_refund_id uuid,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
DECLARE
  v_uid uuid;
  v_business_id uuid;
  v_expense_id uuid;
  v_reason text := pg_catalog.btrim(COALESCE(p_reason, ''));
  v_expense public.staff_expenses%ROWTYPE;
  v_stored public.business_expense_refunds%ROWTYPE;
  v_replayed boolean := false;
  v_ledger bigint;
BEGIN
  IF p_refund_id IS NULL THEN
    RAISE EXCEPTION 'p_refund_id is required.' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.char_length(v_reason) NOT BETWEEN 1 AND 300 THEN
    RAISE EXCEPTION 'A reason of 1 to 300 characters is required.' USING ERRCODE = '22023';
  END IF;

  SELECT f.business_id, f.staff_expense_id INTO v_business_id, v_expense_id
  FROM public.business_expense_refunds AS f WHERE f.id = p_refund_id;
  v_uid := public._stage10_begin(v_business_id);
  SELECT * INTO v_expense FROM public._stage10_lock_staff_expense(v_business_id, v_expense_id);
  SELECT f.* INTO v_stored
  FROM public.business_expense_refunds AS f
  WHERE f.id = p_refund_id AND f.business_id = v_business_id
  FOR UPDATE;

  IF v_stored.voided_at IS NULL THEN
    v_ledger := public._stage10_next_ledger_seq(v_business_id);
    UPDATE public.business_expense_refunds AS f
    SET voided_at = pg_catalog.clock_timestamp(), voided_by = v_uid, voided_seq = v_ledger, void_reason = v_reason
    WHERE f.id = p_refund_id AND f.business_id = v_business_id
    RETURNING f.* INTO v_stored;
  ELSIF v_stored.void_reason = v_reason THEN
    v_replayed := true;
  ELSE
    PERFORM public._stage10_fail('22023', 'state_conflict',
      'This refund was already voided.');
  END IF;

  RETURN public._stage10_staff_expense_result(v_expense.id) || pg_catalog.jsonb_build_object(
    'refund_id', v_stored.id, 'refund_number', v_stored.refund_number, 'refund_amount', v_stored.amount,
    'refunded_at', v_stored.refunded_at, 'refund_method', v_stored.method,
    'refund_transaction_ref', v_stored.transaction_ref, 'refund_reason', v_stored.reason,
    'refund_voided', v_stored.voided_at IS NOT NULL, 'refund_void_reason', v_stored.void_reason,
    'replayed', v_replayed);
END;
$fn$;

-- -----------------------------------------------------------------------------
-- 9. record_reimbursement_payment
--    p_transaction_ref holds a bank or UPI transaction number, not a UPI ID.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.record_reimbursement_payment(
  p_expense_id uuid,
  p_idempotency_key uuid,
  p_amount numeric,
  p_paid_at timestamptz,
  p_method text,
  p_transaction_ref text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
DECLARE
  v_uid uuid;
  v_business_id uuid;
  v_employee_id uuid;
  v_ref text := NULLIF(pg_catalog.btrim(COALESCE(p_transaction_ref, '')), '');
  v_fingerprint text;
  v_expense public.staff_expenses%ROWTYPE;
  v_balance public.v_staff_expense_balances%ROWTYPE;
  v_stored public.reimbursement_payments%ROWTYPE;
  v_replayed boolean;
  v_seq bigint;
  v_number text;
  v_ledger bigint;
BEGIN
  IF p_expense_id IS NULL OR p_idempotency_key IS NULL OR p_paid_at IS NULL THEN
    RAISE EXCEPTION 'p_expense_id, p_idempotency_key and p_paid_at are required.' USING ERRCODE = '22023';
  END IF;
  -- NaN sorts above every number, so the range check refuses it too.
  IF p_amount IS NULL OR p_amount <= 0 OR p_amount > 999999999.99
     OR p_amount <> pg_catalog.round(p_amount, 2) THEN
    RAISE EXCEPTION 'The amount must be more than zero, with at most 2 decimals and at most 999999999.99.'
      USING ERRCODE = '22023';
  END IF;
  IF p_method IS NULL OR p_method NOT IN ('cash', 'upi', 'bank_transfer', 'other') THEN
    RAISE EXCEPTION 'The method must be cash, upi, bank_transfer or other.' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.char_length(v_ref) > 64 THEN
    RAISE EXCEPTION 'The transaction reference can have at most 64 characters.' USING ERRCODE = '22023';
  END IF;

  v_fingerprint := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'operation', 'record_reimbursement_payment',
      'expense_id', p_expense_id,
      'amount', p_amount::numeric(12,2)::text,
      'paid_at', EXTRACT(EPOCH FROM p_paid_at)::text,
      'method', p_method,
      'transaction_ref', v_ref
    )::text, 'UTF8')), 'hex');

  SELECT e.business_id, e.employee_id INTO v_business_id, v_employee_id
  FROM public.staff_expenses AS e WHERE e.id = p_expense_id;
  v_uid := public._stage10_begin(v_business_id);
  IF v_employee_id IS NOT NULL THEN
    PERFORM public._stage10_lock_employee(v_business_id, v_employee_id);
  END IF;
  SELECT * INTO v_expense FROM public._stage10_lock_staff_expense(v_business_id, p_expense_id);

  SELECT p.* INTO v_stored
  FROM public.reimbursement_payments AS p
  WHERE p.business_id = v_business_id AND p.idempotency_key = p_idempotency_key;
  v_replayed := public._stage10_idempotency_check(v_stored.request_fingerprint, v_fingerprint);

  IF NOT v_replayed THEN
    IF v_expense.approval_status <> 'approved' OR v_expense.voided_at IS NOT NULL THEN
      PERFORM public._stage10_fail('22023', 'state_conflict',
        'Only an approved reimbursement claim can be paid.');
    END IF;
    IF p_paid_at < (v_expense.recognition_date::timestamp AT TIME ZONE 'Asia/Kolkata')
       OR p_paid_at > pg_catalog.clock_timestamp() + interval '5 minutes' THEN
      RAISE EXCEPTION 'The payment date must be between the expense date and now.' USING ERRCODE = '22023';
    END IF;
    SELECT b.* INTO v_balance
    FROM public.v_staff_expense_balances AS b
    WHERE b.staff_expense_id = p_expense_id AND b.business_id = v_business_id;
    IF p_amount > v_balance.reimbursement_outstanding THEN
      PERFORM public._stage10_fail('22023', 'exceeds_outstanding',
        'The payment is more than what is still owed for this claim.');
    END IF;

    SELECT n.o_seq, n.o_number INTO v_seq, v_number
    FROM public._stage10_next_number(v_business_id, 'RMB') AS n;
    v_ledger := public._stage10_next_ledger_seq(v_business_id);

    INSERT INTO public.reimbursement_payments (
      business_id, reimbursement_seq, reimbursement_number, staff_expense_id, amount,
      paid_at, method, transaction_ref, ledger_seq, idempotency_key, request_fingerprint, created_by
    ) VALUES (
      v_business_id, v_seq, v_number, p_expense_id, p_amount,
      p_paid_at, p_method, v_ref, v_ledger, p_idempotency_key, v_fingerprint, v_uid
    ) RETURNING * INTO v_stored;
  END IF;

  RETURN public._stage10_staff_expense_result(p_expense_id) || pg_catalog.jsonb_build_object(
    'payment_id', v_stored.id, 'payment_number', v_stored.reimbursement_number,
    'payment_amount', v_stored.amount, 'paid_at', v_stored.paid_at, 'payment_method', v_stored.method,
    'payment_transaction_ref', v_stored.transaction_ref,
    'replayed', v_replayed);
END;
$fn$;

-- -----------------------------------------------------------------------------
-- 10. reverse_reimbursement_payment
--     Without p_reversed_at the reversal is dated now. The fingerprint keeps the
--     missing value, so a retry without a date is still the same request.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.reverse_reimbursement_payment(
  p_payment_id uuid,
  p_idempotency_key uuid,
  p_amount numeric,
  p_reason text,
  p_reversed_at timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
DECLARE
  v_uid uuid;
  v_business_id uuid;
  v_expense_id uuid;
  v_employee_id uuid;
  v_reason text := pg_catalog.btrim(COALESCE(p_reason, ''));
  v_fingerprint text;
  v_payment public.reimbursement_payments%ROWTYPE;
  v_stored public.reimbursement_payment_reversals%ROWTYPE;
  v_reversed numeric;
  v_reversed_at timestamptz;
  v_replayed boolean;
  v_seq bigint;
  v_number text;
  v_ledger bigint;
BEGIN
  IF p_payment_id IS NULL OR p_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'p_payment_id and p_idempotency_key are required.' USING ERRCODE = '22023';
  END IF;
  -- NaN sorts above every number, so the range check refuses it too.
  IF p_amount IS NULL OR p_amount <= 0 OR p_amount > 999999999.99
     OR p_amount <> pg_catalog.round(p_amount, 2) THEN
    RAISE EXCEPTION 'The amount must be more than zero, with at most 2 decimals and at most 999999999.99.'
      USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.char_length(v_reason) NOT BETWEEN 1 AND 300 THEN
    RAISE EXCEPTION 'A reason of 1 to 300 characters is required.' USING ERRCODE = '22023';
  END IF;

  v_fingerprint := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'operation', 'reverse_reimbursement_payment',
      'payment_id', p_payment_id,
      'amount', p_amount::numeric(12,2)::text,
      'reason', v_reason,
      'reversed_at', EXTRACT(EPOCH FROM p_reversed_at)::text
    )::text, 'UTF8')), 'hex');

  SELECT p.business_id, p.staff_expense_id, e.employee_id INTO v_business_id, v_expense_id, v_employee_id
  FROM public.reimbursement_payments AS p
  JOIN public.staff_expenses AS e ON e.id = p.staff_expense_id AND e.business_id = p.business_id
  WHERE p.id = p_payment_id;
  v_uid := public._stage10_begin(v_business_id);
  PERFORM public._stage10_lock_employee(v_business_id, v_employee_id);
  PERFORM public._stage10_lock_staff_expense(v_business_id, v_expense_id);
  SELECT p.* INTO v_payment
  FROM public.reimbursement_payments AS p
  WHERE p.id = p_payment_id AND p.business_id = v_business_id
  FOR UPDATE;

  SELECT v.* INTO v_stored
  FROM public.reimbursement_payment_reversals AS v
  WHERE v.business_id = v_business_id AND v.idempotency_key = p_idempotency_key;
  v_replayed := public._stage10_idempotency_check(v_stored.request_fingerprint, v_fingerprint);

  SELECT COALESCE(pg_catalog.sum(v.amount), 0) INTO v_reversed
  FROM public.reimbursement_payment_reversals AS v
  WHERE v.reimbursement_payment_id = p_payment_id AND v.business_id = v_business_id;

  IF NOT v_replayed THEN
    -- GREATEST: a payment may be dated a few minutes ahead of this clock.
    v_reversed_at := COALESCE(p_reversed_at, GREATEST(pg_catalog.clock_timestamp(), v_payment.paid_at));
    IF v_reversed_at < v_payment.paid_at
       OR v_reversed_at > pg_catalog.clock_timestamp() + interval '5 minutes' THEN
      RAISE EXCEPTION 'The reversal date must be between the payment date and now.' USING ERRCODE = '22023';
    END IF;
    IF p_amount > v_payment.amount - v_reversed THEN
      PERFORM public._stage10_fail('22023', 'exceeds_outstanding',
        'The reversal is more than the part of this payment that is not reversed yet.');
    END IF;

    SELECT n.o_seq, n.o_number INTO v_seq, v_number
    FROM public._stage10_next_number(v_business_id, 'RRV') AS n;
    v_ledger := public._stage10_next_ledger_seq(v_business_id);

    INSERT INTO public.reimbursement_payment_reversals (
      business_id, reversal_seq, reversal_number, reimbursement_payment_id, amount,
      reversed_at, reason, ledger_seq, idempotency_key, request_fingerprint, created_by
    ) VALUES (
      v_business_id, v_seq, v_number, p_payment_id, p_amount,
      v_reversed_at, v_reason, v_ledger, p_idempotency_key, v_fingerprint, v_uid
    ) RETURNING * INTO v_stored;
    v_reversed := v_reversed + v_stored.amount;
  END IF;

  RETURN public._stage10_staff_expense_result(v_expense_id) || pg_catalog.jsonb_build_object(
    'reversal_id', v_stored.id, 'reversal_number', v_stored.reversal_number,
    'reversal_amount', v_stored.amount, 'reversed_at', v_stored.reversed_at, 'reversal_reason', v_stored.reason,
    'payment_id', v_payment.id, 'payment_number', v_payment.reimbursement_number,
    'payment_amount', v_payment.amount, 'payment_reversed', v_reversed,
    'payment_remaining', v_payment.amount - v_reversed,
    'replayed', v_replayed);
END;
$fn$;

-- -----------------------------------------------------------------------------
-- 11. Ownership and privileges
-- -----------------------------------------------------------------------------
ALTER FUNCTION public._stage10_lock_staff_expense(uuid, uuid) OWNER TO postgres;
ALTER FUNCTION public._stage10_staff_expense_result(uuid) OWNER TO postgres;
ALTER FUNCTION public.record_staff_expense(uuid, uuid, uuid, text, text, numeric, date, text, timestamptz, text, text) OWNER TO postgres;
ALTER FUNCTION public.decide_reimbursement_claim(uuid, text, numeric, text) OWNER TO postgres;
ALTER FUNCTION public.withdraw_reimbursement_claim(uuid, text) OWNER TO postgres;
ALTER FUNCTION public.void_staff_expense(uuid, text) OWNER TO postgres;
ALTER FUNCTION public.record_business_expense_refund(uuid, uuid, numeric, timestamptz, text, text, text) OWNER TO postgres;
ALTER FUNCTION public.void_business_expense_refund(uuid, text) OWNER TO postgres;
ALTER FUNCTION public.record_reimbursement_payment(uuid, uuid, numeric, timestamptz, text, text) OWNER TO postgres;
ALTER FUNCTION public.reverse_reimbursement_payment(uuid, uuid, numeric, text, timestamptz) OWNER TO postgres;

REVOKE ALL ON FUNCTION public._stage10_lock_staff_expense(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._stage10_staff_expense_result(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.record_staff_expense(uuid, uuid, uuid, text, text, numeric, date, text, timestamptz, text, text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.decide_reimbursement_claim(uuid, text, numeric, text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.withdraw_reimbursement_claim(uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.void_staff_expense(uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.record_business_expense_refund(uuid, uuid, numeric, timestamptz, text, text, text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.void_business_expense_refund(uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.record_reimbursement_payment(uuid, uuid, numeric, timestamptz, text, text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.reverse_reimbursement_payment(uuid, uuid, numeric, text, timestamptz)
  FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.record_staff_expense(uuid, uuid, uuid, text, text, numeric, date, text, timestamptz, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.decide_reimbursement_claim(uuid, text, numeric, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.withdraw_reimbursement_claim(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.void_staff_expense(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_business_expense_refund(uuid, uuid, numeric, timestamptz, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.void_business_expense_refund(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_reimbursement_payment(uuid, uuid, numeric, timestamptz, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reverse_reimbursement_payment(uuid, uuid, numeric, text, timestamptz) TO authenticated;

COMMIT;
