-- =============================================================================
-- Migration: 009_stage10_salary_payments.sql
-- Stage 10, P3-7: salary payments and their reversals
--
-- STATUS: LOCAL DRAFT. Not installed anywhere and not yet run against
-- PostgreSQL. Needs its own database tests and an explicit approval first.
--
-- Prerequisites: 005 (tables, counters, balance view, guards, helpers),
-- 007 (_stage10_lock_employee) and 008 (_stage10_lock_payroll_run). None is
-- changed, and no table, column, policy, trigger or view is added here.
--
-- Public functions (EXECUTE for authenticated only):
--   record_salary_payment    key     PAY- number, from last_salary_payment_seq
--   reverse_salary_payment   key     REV- number, from last_salary_reversal_seq
--
-- Rules (approved 1E):
--   * only a finalized payroll month can be paid, in full or in part;
--   * a payment is at most what v_payroll_employee_balances says is owed;
--   * paid_at is between the start of the payroll month (India time) and now;
--   * a reversal needs a reason, refers to one payment and is at most the part
--     of that payment not reversed yet. The payment itself is never changed;
--   * what was reversed is owed again and can be paid again.
--
-- Locks: profile, business, counters (_stage10_begin), payroll run, employee,
-- then the payment being reversed. Every Stage 10 writer takes the counters
-- lock first, so two payments or reversals of one business run one after the
-- other, and the balance is read only after that lock is held.
-- =============================================================================
BEGIN;

-- -----------------------------------------------------------------------------
-- 1. record_salary_payment
--    Times may be up to 5 minutes ahead, for clocks that differ slightly.
--    p_transaction_ref holds a bank or UPI transaction number, not a UPI ID.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.record_salary_payment(
  p_run_id uuid,
  p_employee_id uuid,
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
  v_ref text := NULLIF(pg_catalog.btrim(COALESCE(p_transaction_ref, '')), '');
  v_fingerprint text;
  v_run public.payroll_runs%ROWTYPE;
  v_employee public.employees%ROWTYPE;
  v_stored public.salary_payments%ROWTYPE;
  v_balance public.v_payroll_employee_balances%ROWTYPE;
  v_replayed boolean;
  v_ledger bigint;
  v_seq bigint;
BEGIN
  IF p_run_id IS NULL OR p_employee_id IS NULL OR p_idempotency_key IS NULL OR p_paid_at IS NULL THEN
    RAISE EXCEPTION 'p_run_id, p_employee_id, p_idempotency_key and p_paid_at are required.' USING ERRCODE = '22023';
  END IF;
  -- NaN sorts above every number, so the range check refuses it too.
  IF p_amount IS NULL OR p_amount <= 0 OR p_amount > 999999999.99
     OR p_amount <> pg_catalog.round(p_amount, 2) THEN
    RAISE EXCEPTION 'The amount must be more than zero, with at most 2 decimals and at most 999999999.99.'
      USING ERRCODE = '22023';
  END IF;
  IF p_method IS NULL OR p_method NOT IN ('cash', 'upi', 'bank_transfer') THEN
    RAISE EXCEPTION 'The payment method must be cash, upi or bank_transfer.' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.char_length(v_ref) > 64 THEN
    RAISE EXCEPTION 'The transaction reference can have at most 64 characters.' USING ERRCODE = '22023';
  END IF;

  -- Epoch numbers keep the fingerprint independent of the session time zone.
  v_fingerprint := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'operation', 'record_salary_payment',
      'run_id', p_run_id,
      'employee_id', p_employee_id,
      'amount', p_amount::numeric(12,2)::text,
      'paid_at', EXTRACT(EPOCH FROM p_paid_at)::text,
      'method', p_method,
      'transaction_ref', v_ref
    )::text, 'UTF8')), 'hex');

  SELECT r.business_id INTO v_business_id FROM public.payroll_runs AS r WHERE r.id = p_run_id;
  v_uid := public._stage10_begin(v_business_id);
  SELECT * INTO v_run FROM public._stage10_lock_payroll_run(v_business_id, p_run_id);
  SELECT * INTO v_employee FROM public._stage10_lock_employee(v_business_id, p_employee_id);

  SELECT p.* INTO v_stored
  FROM public.salary_payments AS p
  WHERE p.business_id = v_business_id AND p.idempotency_key = p_idempotency_key;
  v_replayed := public._stage10_idempotency_check(v_stored.request_fingerprint, v_fingerprint);

  IF NOT v_replayed THEN
    IF v_run.status <> 'finalized' THEN
      PERFORM public._stage10_fail('22023', 'state_conflict',
        'Only a finalized payroll can be paid.');
    END IF;
    IF p_paid_at < (v_run.period_month::timestamp AT TIME ZONE 'Asia/Kolkata')
       OR p_paid_at > pg_catalog.clock_timestamp() + interval '5 minutes' THEN
      RAISE EXCEPTION 'The payment date must be between the start of the payroll month and now.'
        USING ERRCODE = '22023';
    END IF;

    SELECT b.* INTO v_balance
    FROM public.v_payroll_employee_balances AS b
    WHERE b.payroll_run_id = p_run_id AND b.employee_id = p_employee_id AND b.business_id = v_business_id;
    IF v_balance.payment_status = 'invalid_balance' THEN
      PERFORM public._stage10_fail('22023', 'state_conflict',
        'This salary balance is invalid and must be corrected before anything is paid.');
    END IF;
    -- No row means nothing is owed to this employee for this month.
    IF p_amount > COALESCE(v_balance.outstanding, 0) THEN
      PERFORM public._stage10_fail('22023', 'exceeds_outstanding',
        'The payment is more than the salary still owed for this month.');
    END IF;

    v_ledger := public._stage10_next_ledger_seq(v_business_id);
    UPDATE public.business_staff_counters AS c
    SET last_salary_payment_seq = c.last_salary_payment_seq + 1, updated_at = pg_catalog.now()
    WHERE c.business_id = v_business_id
    RETURNING c.last_salary_payment_seq INTO v_seq;

    INSERT INTO public.salary_payments (
      business_id, payment_seq, payment_number, payroll_run_id, employee_id, amount,
      paid_at, method, transaction_ref, ledger_seq, idempotency_key, request_fingerprint, created_by
    ) VALUES (
      v_business_id, v_seq,
      'PAY-' || CASE WHEN v_seq < 1000000 THEN pg_catalog.lpad(v_seq::text, 6, '0') ELSE v_seq::text END,
      p_run_id, p_employee_id, p_amount,
      p_paid_at, p_method, v_ref, v_ledger, p_idempotency_key, v_fingerprint, v_uid
    ) RETURNING * INTO v_stored;
  END IF;

  SELECT b.* INTO v_balance
  FROM public.v_payroll_employee_balances AS b
  WHERE b.payroll_run_id = p_run_id AND b.employee_id = p_employee_id AND b.business_id = v_business_id;

  RETURN pg_catalog.jsonb_build_object(
    'payment_id', v_stored.id, 'payment_number', v_stored.payment_number,
    'run_id', v_stored.payroll_run_id, 'employee_id', v_stored.employee_id,
    'amount', v_stored.amount, 'paid_at', v_stored.paid_at, 'method', v_stored.method,
    'transaction_ref', v_stored.transaction_ref,
    'entitlement', v_balance.entitlement, 'net_paid', v_balance.net_paid,
    'outstanding', v_balance.outstanding, 'payment_status', v_balance.payment_status,
    'replayed', v_replayed);
END;
$fn$;

-- -----------------------------------------------------------------------------
-- 2. reverse_salary_payment
--    Without p_reversed_at the reversal is dated now. The fingerprint keeps the
--    missing value, so a retry without a date is still the same request.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.reverse_salary_payment(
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
  v_run_id uuid;
  v_employee_id uuid;
  v_reason text := pg_catalog.btrim(COALESCE(p_reason, ''));
  v_fingerprint text;
  v_payment public.salary_payments%ROWTYPE;
  v_stored public.salary_payment_reversals%ROWTYPE;
  v_balance public.v_payroll_employee_balances%ROWTYPE;
  v_reversed numeric;
  v_reversed_at timestamptz;
  v_replayed boolean;
  v_ledger bigint;
  v_seq bigint;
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
      'operation', 'reverse_salary_payment',
      'payment_id', p_payment_id,
      'amount', p_amount::numeric(12,2)::text,
      'reason', v_reason,
      'reversed_at', EXTRACT(EPOCH FROM p_reversed_at)::text
    )::text, 'UTF8')), 'hex');

  SELECT p.business_id, p.payroll_run_id, p.employee_id INTO v_business_id, v_run_id, v_employee_id
  FROM public.salary_payments AS p WHERE p.id = p_payment_id;
  v_uid := public._stage10_begin(v_business_id);
  PERFORM public._stage10_lock_payroll_run(v_business_id, v_run_id);
  PERFORM public._stage10_lock_employee(v_business_id, v_employee_id);
  SELECT p.* INTO v_payment
  FROM public.salary_payments AS p
  WHERE p.id = p_payment_id AND p.business_id = v_business_id
  FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM public._stage10_fail('42501', 'access_denied', 'Business not found or access denied.');
  END IF;

  SELECT v.* INTO v_stored
  FROM public.salary_payment_reversals AS v
  WHERE v.business_id = v_business_id AND v.idempotency_key = p_idempotency_key;
  v_replayed := public._stage10_idempotency_check(v_stored.request_fingerprint, v_fingerprint);

  SELECT COALESCE(pg_catalog.sum(v.amount), 0) INTO v_reversed
  FROM public.salary_payment_reversals AS v
  WHERE v.salary_payment_id = p_payment_id AND v.business_id = v_business_id;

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

    v_ledger := public._stage10_next_ledger_seq(v_business_id);
    UPDATE public.business_staff_counters AS c
    SET last_salary_reversal_seq = c.last_salary_reversal_seq + 1, updated_at = pg_catalog.now()
    WHERE c.business_id = v_business_id
    RETURNING c.last_salary_reversal_seq INTO v_seq;

    INSERT INTO public.salary_payment_reversals (
      business_id, reversal_seq, reversal_number, salary_payment_id, amount,
      reversed_at, reason, ledger_seq, idempotency_key, request_fingerprint, created_by
    ) VALUES (
      v_business_id, v_seq,
      'REV-' || CASE WHEN v_seq < 1000000 THEN pg_catalog.lpad(v_seq::text, 6, '0') ELSE v_seq::text END,
      p_payment_id, p_amount,
      v_reversed_at, v_reason, v_ledger, p_idempotency_key, v_fingerprint, v_uid
    ) RETURNING * INTO v_stored;
    v_reversed := v_reversed + v_stored.amount;
  END IF;

  SELECT b.* INTO v_balance
  FROM public.v_payroll_employee_balances AS b
  WHERE b.payroll_run_id = v_run_id AND b.employee_id = v_employee_id AND b.business_id = v_business_id;

  RETURN pg_catalog.jsonb_build_object(
    'reversal_id', v_stored.id, 'reversal_number', v_stored.reversal_number,
    'payment_id', v_payment.id, 'payment_number', v_payment.payment_number,
    'run_id', v_run_id, 'employee_id', v_employee_id,
    'amount', v_stored.amount, 'reversed_at', v_stored.reversed_at, 'reason', v_stored.reason,
    'payment_amount', v_payment.amount, 'payment_reversed', v_reversed,
    'payment_remaining', v_payment.amount - v_reversed,
    'entitlement', v_balance.entitlement, 'net_paid', v_balance.net_paid,
    'outstanding', v_balance.outstanding, 'payment_status', v_balance.payment_status,
    'replayed', v_replayed);
END;
$fn$;

-- -----------------------------------------------------------------------------
-- 3. Ownership and privileges
-- -----------------------------------------------------------------------------
ALTER FUNCTION public.record_salary_payment(uuid, uuid, uuid, numeric, timestamptz, text, text) OWNER TO postgres;
ALTER FUNCTION public.reverse_salary_payment(uuid, uuid, numeric, text, timestamptz) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.record_salary_payment(uuid, uuid, uuid, numeric, timestamptz, text, text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.reverse_salary_payment(uuid, uuid, numeric, text, timestamptz)
  FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.record_salary_payment(uuid, uuid, uuid, numeric, timestamptz, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reverse_salary_payment(uuid, uuid, numeric, text, timestamptz) TO authenticated;

COMMIT;
