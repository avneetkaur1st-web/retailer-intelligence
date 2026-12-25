-- =============================================================================
-- Migration: 020_business_operating_expenses.sql
-- Business Operating Expenses foundation (separate from Stage 10 Staff Expenses)
--
-- Prerequisites: 002 (businesses, profiles, is_business_owner, is_retailer).
-- Does not modify 001 to 019, Staff Expenses, payroll, inventory or production.
--
-- Operational Reporting Convention (not a claim of formal tax/GAAP compliance):
--   * Accrual basis: an operating expense affects operating profit in the
--     period of `expense_date` (date incurred) for its full `amount`, whether
--     `pending`, `partially_paid`, or `paid`.
--   * Payments (OPY-######) and reversals (ORV-######) affect cash-paid and
--     outstanding balances only; they never double-count as additional expenses.
--   * Capital purchases (`expense_nature = 'capital'`) are disclosed separately
--     and excluded from operating profit (no depreciation engine).
--   * Voided expenses (recorded via append-only `operating_expense_voids`,
--     OVD-######) NEVER erase the original `expense_date` accrual. Instead,
--     the void records a negative adjustment (`-amount`) in the period of
--     `void_date` (India time), preserving both before-void and after-void
--     reproducibility via `ledger_seq` watermark cutoffs.
--
-- Tables:
--   public.business_operating_counters
--   public.business_operating_expenses          (OPX-######, immutable)
--   public.operating_expense_payments           (OPY-######, immutable)
--   public.operating_expense_payment_reversals  (ORV-######, immutable)
--   public.operating_expense_voids              (OVD-######, immutable)
-- View:
--   public.v_operating_expense_balances         (security_invoker = true)
-- Public RPCs (EXECUTE for authenticated only):
--   record_operating_expense
--   record_operating_expense_payment
--   reverse_operating_expense_payment
--   void_operating_expense
--   prepare_next_recurring_operating_expense
-- =============================================================================
BEGIN;

DO $pre$
BEGIN
  IF pg_catalog.to_regclass('public.businesses') IS NULL
     OR pg_catalog.to_regclass('public.profiles') IS NULL
     OR pg_catalog.to_regprocedure('public.is_business_owner(uuid)') IS NULL
     OR pg_catalog.to_regprocedure('public.is_retailer()') IS NULL THEN
    RAISE EXCEPTION 'Migration 020 requires migration 002 objects.' USING ERRCODE = 'P0001';
  END IF;
  IF pg_catalog.to_regclass('public.business_operating_expenses') IS NOT NULL
     OR pg_catalog.to_regclass('public.business_operating_counters') IS NOT NULL THEN
    RAISE EXCEPTION 'Migration 020 objects already exist.' USING ERRCODE = 'P0001';
  END IF;
END
$pre$;

-- -----------------------------------------------------------------------------
-- 1. Tables
-- -----------------------------------------------------------------------------
CREATE TABLE public.business_operating_counters (
  business_id uuid PRIMARY KEY REFERENCES public.businesses(id) ON DELETE RESTRICT,
  last_expense_seq bigint NOT NULL DEFAULT 0 CHECK (last_expense_seq >= 0),
  last_payment_seq bigint NOT NULL DEFAULT 0 CHECK (last_payment_seq >= 0),
  last_reversal_seq bigint NOT NULL DEFAULT 0 CHECK (last_reversal_seq >= 0),
  last_void_seq bigint NOT NULL DEFAULT 0 CHECK (last_void_seq >= 0),
  last_ledger_seq bigint NOT NULL DEFAULT 0 CHECK (last_ledger_seq >= 0),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

ALTER TABLE public.business_operating_counters OWNER TO postgres;

CREATE TABLE public.business_operating_expenses (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  expense_seq bigint NOT NULL CHECK (expense_seq > 0),
  expense_number text NOT NULL,
  expense_date date NOT NULL,
  category text NOT NULL,
  expense_nature text NOT NULL,
  description text,
  vendor_name text,
  amount numeric(12,2) NOT NULL CHECK (amount > 0 AND amount <= 999999999.99),
  receipt_ref text,
  notes text,
  is_recurring boolean NOT NULL DEFAULT false,
  recurring_series_id uuid,
  billing_frequency text,
  billing_period date,
  ledger_seq bigint NOT NULL CHECK (ledger_seq > 0),
  idempotency_key uuid NOT NULL,
  request_fingerprint text NOT NULL CHECK (request_fingerprint ~ '^[0-9a-f]{64}$'),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT opx_id_business_unique UNIQUE (id, business_id),
  CONSTRAINT opx_business_seq_unique UNIQUE (business_id, expense_seq),
  CONSTRAINT opx_business_number_unique UNIQUE (business_id, expense_number),
  CONSTRAINT opx_business_idempotency_unique UNIQUE (business_id, idempotency_key),
  CONSTRAINT opx_number_format_check CHECK (
    expense_number = 'OPX-' || CASE WHEN expense_seq < 1000000
      THEN pg_catalog.lpad(expense_seq::text, 6, '0') ELSE expense_seq::text END
  ),
  CONSTRAINT opx_category_check CHECK (category IN (
    'electricity_utilities', 'rent_internet', 'water_maintenance',
    'appliance_equipment', 'equipment_repair', 'furniture_fixtures', 'other'
  )),
  CONSTRAINT opx_nature_check CHECK (expense_nature IN ('operating', 'capital')),
  CONSTRAINT opx_category_nature_check CHECK (
    (category IN ('appliance_equipment', 'furniture_fixtures') AND expense_nature = 'capital')
    OR (category IN ('electricity_utilities', 'rent_internet', 'water_maintenance', 'equipment_repair') AND expense_nature = 'operating')
    OR (category = 'other')
  ),
  CONSTRAINT opx_description_len_check CHECK (
    description IS NULL OR pg_catalog.char_length(pg_catalog.btrim(description)) BETWEEN 1 AND 250
  ),
  CONSTRAINT opx_vendor_len_check CHECK (
    vendor_name IS NULL OR pg_catalog.char_length(pg_catalog.btrim(vendor_name)) BETWEEN 1 AND 120
  ),
  CONSTRAINT opx_receipt_len_check CHECK (
    receipt_ref IS NULL OR pg_catalog.char_length(pg_catalog.btrim(receipt_ref)) BETWEEN 1 AND 64
  ),
  CONSTRAINT opx_notes_len_check CHECK (
    notes IS NULL OR pg_catalog.char_length(pg_catalog.btrim(notes)) BETWEEN 1 AND 500
  ),
  CONSTRAINT opx_recurring_check CHECK (
    (NOT is_recurring AND recurring_series_id IS NULL AND billing_frequency IS NULL AND billing_period IS NULL)
    OR (is_recurring
        AND recurring_series_id IS NOT NULL
        AND billing_frequency IN ('monthly', 'quarterly', 'yearly')
        AND billing_period IS NOT NULL
        AND billing_period = pg_catalog.date_trunc('month', billing_period)::date)
  )
);

ALTER TABLE public.business_operating_expenses OWNER TO postgres;

CREATE INDEX idx_opx_expenses_business_date
  ON public.business_operating_expenses (business_id, expense_date DESC, expense_seq DESC);

CREATE INDEX idx_opx_expenses_recurring_series
  ON public.business_operating_expenses (business_id, recurring_series_id, billing_period)
  WHERE is_recurring;

CREATE TABLE public.operating_expense_payments (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  operating_expense_id uuid NOT NULL,
  payment_seq bigint NOT NULL CHECK (payment_seq > 0),
  payment_number text NOT NULL,
  amount numeric(12,2) NOT NULL CHECK (amount > 0 AND amount <= 999999999.99),
  paid_at timestamptz NOT NULL,
  method text NOT NULL CHECK (method IN ('cash', 'upi', 'bank_transfer', 'card', 'other')),
  transaction_ref text CHECK (transaction_ref IS NULL OR pg_catalog.char_length(pg_catalog.btrim(transaction_ref)) BETWEEN 1 AND 64),
  ledger_seq bigint NOT NULL CHECK (ledger_seq > 0),
  idempotency_key uuid NOT NULL,
  request_fingerprint text NOT NULL CHECK (request_fingerprint ~ '^[0-9a-f]{64}$'),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT opy_expense_fk FOREIGN KEY (operating_expense_id, business_id)
    REFERENCES public.business_operating_expenses(id, business_id) ON DELETE RESTRICT,
  CONSTRAINT opy_id_business_unique UNIQUE (id, business_id),
  CONSTRAINT opy_business_seq_unique UNIQUE (business_id, payment_seq),
  CONSTRAINT opy_business_number_unique UNIQUE (business_id, payment_number),
  CONSTRAINT opy_business_idempotency_unique UNIQUE (business_id, idempotency_key),
  CONSTRAINT opy_number_format_check CHECK (
    payment_number = 'OPY-' || CASE WHEN payment_seq < 1000000
      THEN pg_catalog.lpad(payment_seq::text, 6, '0') ELSE payment_seq::text END
  )
);

ALTER TABLE public.operating_expense_payments OWNER TO postgres;

CREATE INDEX idx_opy_payments_expense
  ON public.operating_expense_payments (business_id, operating_expense_id, payment_seq);

CREATE TABLE public.operating_expense_payment_reversals (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  operating_expense_payment_id uuid NOT NULL,
  reversal_seq bigint NOT NULL CHECK (reversal_seq > 0),
  reversal_number text NOT NULL,
  amount numeric(12,2) NOT NULL CHECK (amount > 0 AND amount <= 999999999.99),
  reversed_at timestamptz NOT NULL,
  reason text NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(reason)) BETWEEN 1 AND 250),
  ledger_seq bigint NOT NULL CHECK (ledger_seq > 0),
  idempotency_key uuid NOT NULL,
  request_fingerprint text NOT NULL CHECK (request_fingerprint ~ '^[0-9a-f]{64}$'),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT orv_payment_fk FOREIGN KEY (operating_expense_payment_id, business_id)
    REFERENCES public.operating_expense_payments(id, business_id) ON DELETE RESTRICT,
  CONSTRAINT orv_business_seq_unique UNIQUE (business_id, reversal_seq),
  CONSTRAINT orv_business_number_unique UNIQUE (business_id, reversal_number),
  CONSTRAINT orv_business_idempotency_unique UNIQUE (business_id, idempotency_key),
  CONSTRAINT orv_number_format_check CHECK (
    reversal_number = 'ORV-' || CASE WHEN reversal_seq < 1000000
      THEN pg_catalog.lpad(reversal_seq::text, 6, '0') ELSE reversal_seq::text END
  )
);

ALTER TABLE public.operating_expense_payment_reversals OWNER TO postgres;

CREATE INDEX idx_orv_reversals_payment
  ON public.operating_expense_payment_reversals (business_id, operating_expense_payment_id, reversal_seq);

CREATE TABLE public.operating_expense_voids (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  operating_expense_id uuid NOT NULL,
  void_seq bigint NOT NULL CHECK (void_seq > 0),
  void_number text NOT NULL,
  voided_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  void_date date NOT NULL DEFAULT (pg_catalog.now() AT TIME ZONE 'Asia/Kolkata')::date,
  reason text NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(reason)) BETWEEN 1 AND 250),
  ledger_seq bigint NOT NULL CHECK (ledger_seq > 0),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT ovd_expense_fk FOREIGN KEY (operating_expense_id, business_id)
    REFERENCES public.business_operating_expenses(id, business_id) ON DELETE RESTRICT,
  CONSTRAINT ovd_business_expense_unique UNIQUE (business_id, operating_expense_id),
  CONSTRAINT ovd_business_seq_unique UNIQUE (business_id, void_seq),
  CONSTRAINT ovd_business_number_unique UNIQUE (business_id, void_number),
  CONSTRAINT ovd_number_format_check CHECK (
    void_number = 'OVD-' || CASE WHEN void_seq < 1000000
      THEN pg_catalog.lpad(void_seq::text, 6, '0') ELSE void_seq::text END
  )
);

ALTER TABLE public.operating_expense_voids OWNER TO postgres;

-- -----------------------------------------------------------------------------
-- 2. Balance & accrual view (computed from append-only events, never stored)
-- -----------------------------------------------------------------------------
CREATE VIEW public.v_operating_expense_balances
WITH (security_invoker = true) AS
WITH pay AS (
  SELECT
    p.operating_expense_id,
    p.business_id,
    pg_catalog.sum(p.amount)::numeric(12,2) AS paid_total
  FROM public.operating_expense_payments AS p
  GROUP BY p.operating_expense_id, p.business_id
),
rev AS (
  SELECT
    p.operating_expense_id,
    p.business_id,
    pg_catalog.sum(r.amount)::numeric(12,2) AS reversed_total
  FROM public.operating_expense_payment_reversals AS r
  JOIN public.operating_expense_payments AS p
    ON p.id = r.operating_expense_payment_id AND p.business_id = r.business_id
  GROUP BY p.operating_expense_id, p.business_id
)
SELECT
  e.id AS operating_expense_id,
  e.business_id,
  (v.id IS NOT NULL) AS is_voided,
  v.void_number,
  v.voided_at,
  v.void_date,
  v.ledger_seq AS void_ledger_seq,
  v.reason AS void_reason,
  e.amount AS original_accrual_amount,
  CASE
    WHEN v.id IS NOT NULL THEN (-e.amount)::numeric(12,2)
    ELSE 0.00::numeric(12,2)
  END AS void_adjustment_amount,
  CASE
    WHEN v.id IS NOT NULL THEN 0.00::numeric(12,2)
    ELSE e.amount
  END AS net_accrual_amount,
  COALESCE(pay.paid_total, 0.00::numeric(12,2)) AS paid_total,
  COALESCE(rev.reversed_total, 0.00::numeric(12,2)) AS reversed_total,
  (COALESCE(pay.paid_total, 0.00::numeric(12,2)) - COALESCE(rev.reversed_total, 0.00::numeric(12,2)))::numeric(12,2) AS net_paid,
  CASE
    WHEN v.id IS NOT NULL THEN 0.00::numeric(12,2)
    ELSE (e.amount - (COALESCE(pay.paid_total, 0.00::numeric(12,2)) - COALESCE(rev.reversed_total, 0.00::numeric(12,2))))::numeric(12,2)
  END AS outstanding,
  CASE
    WHEN v.id IS NOT NULL THEN 'voided'
    WHEN (COALESCE(pay.paid_total, 0.00::numeric(12,2)) - COALESCE(rev.reversed_total, 0.00::numeric(12,2))) < 0
      OR (COALESCE(pay.paid_total, 0.00::numeric(12,2)) - COALESCE(rev.reversed_total, 0.00::numeric(12,2))) > e.amount
      THEN 'invalid_balance'
    WHEN (COALESCE(pay.paid_total, 0.00::numeric(12,2)) - COALESCE(rev.reversed_total, 0.00::numeric(12,2))) = e.amount THEN 'paid'
    WHEN (COALESCE(pay.paid_total, 0.00::numeric(12,2)) - COALESCE(rev.reversed_total, 0.00::numeric(12,2))) > 0 THEN 'partially_paid'
    ELSE 'pending'
  END AS payment_status
FROM public.business_operating_expenses AS e
LEFT JOIN public.operating_expense_voids AS v
  ON v.operating_expense_id = e.id AND v.business_id = e.business_id
LEFT JOIN pay ON pay.operating_expense_id = e.id AND pay.business_id = e.business_id
LEFT JOIN rev ON rev.operating_expense_id = e.id AND rev.business_id = e.business_id;

ALTER VIEW public.v_operating_expense_balances OWNER TO postgres;

-- -----------------------------------------------------------------------------
-- 3. RLS & Table Privileges
-- -----------------------------------------------------------------------------
ALTER TABLE public.business_operating_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.business_operating_expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operating_expense_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operating_expense_payment_reversals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operating_expense_voids ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
  public.business_operating_counters,
  public.business_operating_expenses,
  public.operating_expense_payments,
  public.operating_expense_payment_reversals,
  public.operating_expense_voids,
  public.v_operating_expense_balances
  FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT ON TABLE
  public.business_operating_expenses,
  public.operating_expense_payments,
  public.operating_expense_payment_reversals,
  public.operating_expense_voids,
  public.v_operating_expense_balances
  TO authenticated, service_role;

CREATE POLICY opx_expenses_select_own ON public.business_operating_expenses
  FOR SELECT TO authenticated
  USING (public.is_business_owner(business_id));

CREATE POLICY opy_payments_select_own ON public.operating_expense_payments
  FOR SELECT TO authenticated
  USING (public.is_business_owner(business_id));

CREATE POLICY orv_reversals_select_own ON public.operating_expense_payment_reversals
  FOR SELECT TO authenticated
  USING (public.is_business_owner(business_id));

CREATE POLICY ovd_voids_select_own ON public.operating_expense_voids
  FOR SELECT TO authenticated
  USING (public.is_business_owner(business_id));

-- -----------------------------------------------------------------------------
-- 4. Immutability Guard Triggers (EXECUTE for nobody)
-- -----------------------------------------------------------------------------
CREATE FUNCTION public._opx_guard_counters()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $trg$
BEGIN
  IF CURRENT_USER <> 'postgres' THEN
    RAISE EXCEPTION 'Operating expense counters can only be changed by trusted functions.'
      USING ERRCODE = '42501', HINT = 'direct_write_forbidden';
  END IF;
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
    RAISE EXCEPTION 'Operating expense counters cannot be deleted or truncated.'
      USING ERRCODE = '42501', HINT = 'immutable_change';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$trg$;

CREATE FUNCTION public._opx_guard_expenses()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $trg$
BEGIN
  IF CURRENT_USER <> 'postgres' THEN
    RAISE EXCEPTION 'Operating expenses can only be changed by trusted functions.'
      USING ERRCODE = '42501', HINT = 'direct_write_forbidden';
  END IF;
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
    RAISE EXCEPTION 'Operating expenses are append-only; deletes and truncation are forbidden.'
      USING ERRCODE = '42501', HINT = 'immutable_change';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (pg_catalog.to_jsonb(OLD) - 'created_by') = (pg_catalog.to_jsonb(NEW) - 'created_by')
       AND NEW.created_by IS NULL THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Operating expenses are strictly immutable after creation.'
      USING ERRCODE = '42501', HINT = 'immutable_change';
  END IF;
  RETURN NEW;
END;
$trg$;

CREATE FUNCTION public._opx_guard_payments()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $trg$
BEGIN
  IF CURRENT_USER <> 'postgres' THEN
    RAISE EXCEPTION 'Operating expense payments can only be changed by trusted functions.'
      USING ERRCODE = '42501', HINT = 'direct_write_forbidden';
  END IF;
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
    RAISE EXCEPTION 'Operating expense payments are append-only; deletes and truncation are forbidden.'
      USING ERRCODE = '42501', HINT = 'immutable_change';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (pg_catalog.to_jsonb(OLD) - 'created_by') = (pg_catalog.to_jsonb(NEW) - 'created_by')
       AND NEW.created_by IS NULL THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Operating expense payments cannot be modified.'
      USING ERRCODE = '42501', HINT = 'immutable_change';
  END IF;
  RETURN NEW;
END;
$trg$;

CREATE FUNCTION public._opx_guard_reversals()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $trg$
BEGIN
  IF CURRENT_USER <> 'postgres' THEN
    RAISE EXCEPTION 'Operating expense reversals can only be changed by trusted functions.'
      USING ERRCODE = '42501', HINT = 'direct_write_forbidden';
  END IF;
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
    RAISE EXCEPTION 'Operating expense reversals are append-only; deletes and truncation are forbidden.'
      USING ERRCODE = '42501', HINT = 'immutable_change';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (pg_catalog.to_jsonb(OLD) - 'created_by') = (pg_catalog.to_jsonb(NEW) - 'created_by')
       AND NEW.created_by IS NULL THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Operating expense reversals cannot be modified.'
      USING ERRCODE = '42501', HINT = 'immutable_change';
  END IF;
  RETURN NEW;
END;
$trg$;

CREATE FUNCTION public._opx_guard_voids()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $trg$
BEGIN
  IF CURRENT_USER <> 'postgres' THEN
    RAISE EXCEPTION 'Operating expense voids can only be changed by trusted functions.'
      USING ERRCODE = '42501', HINT = 'direct_write_forbidden';
  END IF;
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
    RAISE EXCEPTION 'Operating expense voids are append-only; deletes and truncation are forbidden.'
      USING ERRCODE = '42501', HINT = 'immutable_change';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (pg_catalog.to_jsonb(OLD) - 'created_by') = (pg_catalog.to_jsonb(NEW) - 'created_by')
       AND NEW.created_by IS NULL THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Operating expense voids cannot be modified.'
      USING ERRCODE = '42501', HINT = 'immutable_change';
  END IF;
  RETURN NEW;
END;
$trg$;

ALTER FUNCTION public._opx_guard_counters() OWNER TO postgres;
ALTER FUNCTION public._opx_guard_expenses() OWNER TO postgres;
ALTER FUNCTION public._opx_guard_payments() OWNER TO postgres;
ALTER FUNCTION public._opx_guard_reversals() OWNER TO postgres;
ALTER FUNCTION public._opx_guard_voids() OWNER TO postgres;

REVOKE ALL ON FUNCTION
  public._opx_guard_counters(),
  public._opx_guard_expenses(),
  public._opx_guard_payments(),
  public._opx_guard_reversals(),
  public._opx_guard_voids()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_opx_guard_counters
  BEFORE INSERT OR UPDATE OR DELETE ON public.business_operating_counters
  FOR EACH ROW EXECUTE FUNCTION public._opx_guard_counters();

CREATE TRIGGER trg_opx_guard_counters_truncate
  BEFORE TRUNCATE ON public.business_operating_counters
  FOR EACH STATEMENT EXECUTE FUNCTION public._opx_guard_counters();

CREATE TRIGGER trg_opx_guard_expenses
  BEFORE INSERT OR UPDATE OR DELETE ON public.business_operating_expenses
  FOR EACH ROW EXECUTE FUNCTION public._opx_guard_expenses();

CREATE TRIGGER trg_opx_guard_expenses_truncate
  BEFORE TRUNCATE ON public.business_operating_expenses
  FOR EACH STATEMENT EXECUTE FUNCTION public._opx_guard_expenses();

CREATE TRIGGER trg_opx_guard_payments
  BEFORE INSERT OR UPDATE OR DELETE ON public.operating_expense_payments
  FOR EACH ROW EXECUTE FUNCTION public._opx_guard_payments();

CREATE TRIGGER trg_opx_guard_payments_truncate
  BEFORE TRUNCATE ON public.operating_expense_payments
  FOR EACH STATEMENT EXECUTE FUNCTION public._opx_guard_payments();

CREATE TRIGGER trg_opx_guard_reversals
  BEFORE INSERT OR UPDATE OR DELETE ON public.operating_expense_payment_reversals
  FOR EACH ROW EXECUTE FUNCTION public._opx_guard_reversals();

CREATE TRIGGER trg_opx_guard_reversals_truncate
  BEFORE TRUNCATE ON public.operating_expense_payment_reversals
  FOR EACH STATEMENT EXECUTE FUNCTION public._opx_guard_reversals();

CREATE TRIGGER trg_opx_guard_voids
  BEFORE INSERT OR UPDATE OR DELETE ON public.operating_expense_voids
  FOR EACH ROW EXECUTE FUNCTION public._opx_guard_voids();

CREATE TRIGGER trg_opx_guard_voids_truncate
  BEFORE TRUNCATE ON public.operating_expense_voids
  FOR EACH STATEMENT EXECUTE FUNCTION public._opx_guard_voids();

-- -----------------------------------------------------------------------------
-- 5. Internal Helpers (EXECUTE for nobody)
-- -----------------------------------------------------------------------------
CREATE FUNCTION public._opx_begin(p_business_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_ok boolean := false;
BEGIN
  IF v_uid IS NULL OR NOT public.is_retailer() THEN
    RAISE EXCEPTION 'Business not found or access denied.' USING ERRCODE = '42501', HINT = 'access_denied';
  END IF;
  SELECT true INTO v_ok
  FROM public.businesses AS b
  WHERE b.id = p_business_id
    AND b.owner_user_id = v_uid
    AND b.is_active
    AND b.archived_at IS NULL
  FOR SHARE;
  IF NOT COALESCE(v_ok, false) THEN
    RAISE EXCEPTION 'Business not found or access denied.' USING ERRCODE = '42501', HINT = 'access_denied';
  END IF;

  INSERT INTO public.business_operating_counters (business_id)
  VALUES (p_business_id)
  ON CONFLICT (business_id) DO NOTHING;

  PERFORM 1 FROM public.business_operating_counters AS c
  WHERE c.business_id = p_business_id FOR UPDATE;

  RETURN v_uid;
END;
$fn$;

CREATE FUNCTION public._opx_idempotency_check(p_stored text, p_fingerprint text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
BEGIN
  IF p_stored IS NULL THEN
    RETURN false;
  END IF;
  IF p_stored <> p_fingerprint THEN
    RAISE EXCEPTION 'This request key was already used with different details.'
      USING ERRCODE = '23505', HINT = 'idempotency_conflict';
  END IF;
  RETURN true;
END;
$fn$;

CREATE FUNCTION public._opx_lock_expense(p_business_id uuid, p_expense_id uuid)
RETURNS public.business_operating_expenses
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
DECLARE
  v_row public.business_operating_expenses%ROWTYPE;
BEGIN
  SELECT e.* INTO v_row
  FROM public.business_operating_expenses AS e
  WHERE e.id = p_expense_id AND e.business_id = p_business_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Business not found or access denied.' USING ERRCODE = '42501', HINT = 'access_denied';
  END IF;
  RETURN v_row;
END;
$fn$;

CREATE FUNCTION public._opx_expense_result(p_expense_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
  SELECT pg_catalog.jsonb_build_object(
    'expense_id', e.id,
    'expense_number', e.expense_number,
    'business_id', e.business_id,
    'expense_date', e.expense_date,
    'category', e.category,
    'expense_nature', e.expense_nature,
    'description', e.description,
    'vendor_name', e.vendor_name,
    'amount', e.amount,
    'original_accrual_amount', b.original_accrual_amount,
    'void_adjustment_amount', b.void_adjustment_amount,
    'net_accrual_amount', b.net_accrual_amount,
    'receipt_ref', e.receipt_ref,
    'notes', e.notes,
    'is_recurring', e.is_recurring,
    'recurring_series_id', e.recurring_series_id,
    'billing_frequency', e.billing_frequency,
    'billing_period', e.billing_period,
    'ledger_seq', e.ledger_seq,
    'is_voided', b.is_voided,
    'void_number', b.void_number,
    'voided_at', b.voided_at,
    'void_date', b.void_date,
    'void_ledger_seq', b.void_ledger_seq,
    'void_reason', b.void_reason,
    'paid_total', b.paid_total,
    'reversed_total', b.reversed_total,
    'net_paid', b.net_paid,
    'outstanding', b.outstanding,
    'payment_status', b.payment_status
  )
  FROM public.business_operating_expenses AS e
  JOIN public.v_operating_expense_balances AS b
    ON b.operating_expense_id = e.id AND b.business_id = e.business_id
  WHERE e.id = p_expense_id;
$fn$;

ALTER FUNCTION public._opx_begin(uuid) OWNER TO postgres;
ALTER FUNCTION public._opx_idempotency_check(text, text) OWNER TO postgres;
ALTER FUNCTION public._opx_lock_expense(uuid, uuid) OWNER TO postgres;
ALTER FUNCTION public._opx_expense_result(uuid) OWNER TO postgres;

REVOKE ALL ON FUNCTION
  public._opx_begin(uuid),
  public._opx_idempotency_check(text, text),
  public._opx_lock_expense(uuid, uuid),
  public._opx_expense_result(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 6. Public RPCs (EXECUTE for authenticated only)
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.record_operating_expense(
  p_business_id uuid,
  p_idempotency_key uuid,
  p_expense_date date,
  p_category text,
  p_amount numeric,
  p_expense_nature text DEFAULT NULL,
  p_description text DEFAULT NULL,
  p_vendor_name text DEFAULT NULL,
  p_receipt_ref text DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_is_recurring boolean DEFAULT false,
  p_billing_frequency text DEFAULT NULL,
  p_billing_period date DEFAULT NULL,
  p_recurring_series_id uuid DEFAULT NULL,
  p_initial_payment_amount numeric DEFAULT NULL,
  p_paid_at timestamptz DEFAULT NULL,
  p_payment_method text DEFAULT NULL,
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
  v_nature text;
  v_desc text := NULLIF(pg_catalog.btrim(COALESCE(p_description, '')), '');
  v_vendor text := NULLIF(pg_catalog.btrim(COALESCE(p_vendor_name, '')), '');
  v_receipt text := NULLIF(pg_catalog.btrim(COALESCE(p_receipt_ref, '')), '');
  v_notes text := NULLIF(pg_catalog.btrim(COALESCE(p_notes, '')), '');
  v_tx_ref text := NULLIF(pg_catalog.btrim(COALESCE(p_transaction_ref, '')), '');
  v_recurring boolean := COALESCE(p_is_recurring, false);
  v_series_id uuid;
  v_fingerprint text;
  v_stored public.business_operating_expenses%ROWTYPE;
  v_replayed boolean;
  v_exp_seq bigint;
  v_pay_seq bigint;
  v_ledger bigint;
  v_exp_id uuid;
  v_exp_num text;
  v_pay_num text;
BEGIN
  IF p_business_id IS NULL OR p_idempotency_key IS NULL OR p_expense_date IS NULL THEN
    RAISE EXCEPTION 'p_business_id, p_idempotency_key and p_expense_date are required.' USING ERRCODE = '22023';
  END IF;
  IF p_category IS NULL OR p_category NOT IN (
    'electricity_utilities', 'rent_internet', 'water_maintenance',
    'appliance_equipment', 'equipment_repair', 'furniture_fixtures', 'other'
  ) THEN
    RAISE EXCEPTION 'Invalid operating expense category.' USING ERRCODE = '22023';
  END IF;

  v_nature := COALESCE(p_expense_nature, CASE
    WHEN p_category IN ('appliance_equipment', 'furniture_fixtures') THEN 'capital'
    ELSE 'operating'
  END);
  IF v_nature NOT IN ('operating', 'capital') THEN
    RAISE EXCEPTION 'expense_nature must be operating or capital.' USING ERRCODE = '22023';
  END IF;
  IF p_category IN ('appliance_equipment', 'furniture_fixtures') AND v_nature <> 'capital' THEN
    RAISE EXCEPTION 'Appliances and furniture/fixtures must be classified as capital.' USING ERRCODE = '22023';
  END IF;
  IF p_category IN ('electricity_utilities', 'rent_internet', 'water_maintenance', 'equipment_repair') AND v_nature <> 'operating' THEN
    RAISE EXCEPTION 'Utilities, rent, water and repairs must be classified as operating.' USING ERRCODE = '22023';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 OR p_amount > 999999999.99 OR p_amount <> pg_catalog.round(p_amount, 2) THEN
    RAISE EXCEPTION 'The amount must be more than zero, with at most 2 decimals and at most 999999999.99.' USING ERRCODE = '22023';
  END IF;
  IF v_recurring THEN
    IF p_billing_frequency IS NULL OR p_billing_frequency NOT IN ('monthly', 'quarterly', 'yearly')
       OR p_billing_period IS NULL OR p_billing_period <> pg_catalog.date_trunc('month', p_billing_period)::date THEN
      RAISE EXCEPTION 'Recurring expenses require billing_frequency and a month-start billing_period.' USING ERRCODE = '22023';
    END IF;
    v_series_id := COALESCE(p_recurring_series_id, p_idempotency_key);
  ELSIF p_billing_frequency IS NOT NULL OR p_billing_period IS NOT NULL OR p_recurring_series_id IS NOT NULL THEN
    RAISE EXCEPTION 'Non-recurring expenses cannot set recurring_series_id, billing_frequency or billing_period.' USING ERRCODE = '22023';
  END IF;

  IF p_initial_payment_amount IS NOT NULL THEN
    IF p_initial_payment_amount <= 0 OR p_initial_payment_amount > p_amount
       OR p_initial_payment_amount <> pg_catalog.round(p_initial_payment_amount, 2) THEN
      RAISE EXCEPTION 'Initial payment must be between 0.01 and the expense amount.' USING ERRCODE = '22023';
    END IF;
    IF p_paid_at IS NULL OR p_payment_method IS NULL OR p_payment_method NOT IN ('cash', 'upi', 'bank_transfer', 'card', 'other') THEN
      RAISE EXCEPTION 'Initial payment requires paid_at and a valid payment_method.' USING ERRCODE = '22023';
    END IF;
    IF p_paid_at > pg_catalog.clock_timestamp() + interval '5 minutes' THEN
      RAISE EXCEPTION 'Payment date cannot be in the future.' USING ERRCODE = '22023';
    END IF;
  END IF;

  v_fingerprint := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'operation', 'record_operating_expense',
      'business_id', p_business_id,
      'expense_date', p_expense_date,
      'category', p_category,
      'expense_nature', v_nature,
      'amount', p_amount::numeric(12,2)::text,
      'description', v_desc,
      'vendor_name', v_vendor,
      'receipt_ref', v_receipt,
      'notes', v_notes,
      'is_recurring', v_recurring,
      'recurring_series_id', v_series_id,
      'billing_frequency', p_billing_frequency,
      'billing_period', p_billing_period,
      'initial_payment_amount', CASE WHEN p_initial_payment_amount IS NULL THEN NULL ELSE p_initial_payment_amount::numeric(12,2)::text END,
      'paid_at', CASE WHEN p_paid_at IS NULL THEN NULL ELSE EXTRACT(EPOCH FROM p_paid_at)::text END,
      'payment_method', p_payment_method,
      'transaction_ref', v_tx_ref
    )::text, 'UTF8')), 'hex');

  v_uid := public._opx_begin(p_business_id);

  SELECT e.* INTO v_stored
  FROM public.business_operating_expenses AS e
  WHERE e.business_id = p_business_id AND e.idempotency_key = p_idempotency_key;
  v_replayed := public._opx_idempotency_check(v_stored.request_fingerprint, v_fingerprint);

  IF v_replayed THEN
    RETURN public._opx_expense_result(v_stored.id) || pg_catalog.jsonb_build_object('replayed', true);
  END IF;

  IF v_recurring THEN
    IF EXISTS (
      SELECT 1
      FROM public.business_operating_expenses AS e
      LEFT JOIN public.operating_expense_voids AS v
        ON v.operating_expense_id = e.id AND v.business_id = e.business_id
      WHERE e.business_id = p_business_id
        AND e.recurring_series_id = v_series_id
        AND e.billing_period = p_billing_period
        AND v.id IS NULL
    ) THEN
      RAISE EXCEPTION 'A non-voided bill for this recurring series and billing period already exists.'
        USING ERRCODE = '23505', HINT = 'duplicate_recurring_period';
    END IF;
  END IF;

  UPDATE public.business_operating_counters
  SET last_expense_seq = last_expense_seq + 1,
      last_payment_seq = last_payment_seq + CASE WHEN p_initial_payment_amount IS NOT NULL THEN 1 ELSE 0 END,
      last_ledger_seq = last_ledger_seq + CASE WHEN p_initial_payment_amount IS NOT NULL THEN 2 ELSE 1 END,
      updated_at = pg_catalog.now()
  WHERE business_id = p_business_id
  RETURNING last_expense_seq, last_payment_seq, last_ledger_seq INTO v_exp_seq, v_pay_seq, v_ledger;

  v_exp_num := 'OPX-' || CASE WHEN v_exp_seq < 1000000 THEN pg_catalog.lpad(v_exp_seq::text, 6, '0') ELSE v_exp_seq::text END;

  INSERT INTO public.business_operating_expenses (
    business_id, expense_seq, expense_number, expense_date, category, expense_nature,
    description, vendor_name, amount, receipt_ref, notes, is_recurring, recurring_series_id,
    billing_frequency, billing_period, ledger_seq, idempotency_key, request_fingerprint, created_by
  ) VALUES (
    p_business_id, v_exp_seq, v_exp_num, p_expense_date, p_category, v_nature,
    v_desc, v_vendor, p_amount, v_receipt, v_notes, v_recurring, v_series_id,
    p_billing_frequency, p_billing_period,
    CASE WHEN p_initial_payment_amount IS NOT NULL THEN v_ledger - 1 ELSE v_ledger END,
    p_idempotency_key, v_fingerprint, v_uid
  ) RETURNING id INTO v_exp_id;

  IF p_initial_payment_amount IS NOT NULL THEN
    v_pay_num := 'OPY-' || CASE WHEN v_pay_seq < 1000000 THEN pg_catalog.lpad(v_pay_seq::text, 6, '0') ELSE v_pay_seq::text END;
    INSERT INTO public.operating_expense_payments (
      business_id, operating_expense_id, payment_seq, payment_number, amount,
      paid_at, method, transaction_ref, ledger_seq, idempotency_key, request_fingerprint, created_by
    ) VALUES (
      p_business_id, v_exp_id, v_pay_seq, v_pay_num, p_initial_payment_amount,
      p_paid_at, p_payment_method, v_tx_ref, v_ledger, p_idempotency_key, v_fingerprint, v_uid
    );
  END IF;

  RETURN public._opx_expense_result(v_exp_id) || pg_catalog.jsonb_build_object('replayed', false);
END;
$fn$;

CREATE FUNCTION public.record_operating_expense_payment(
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
  v_ref text := NULLIF(pg_catalog.btrim(COALESCE(p_transaction_ref, '')), '');
  v_fingerprint text;
  v_expense public.business_operating_expenses%ROWTYPE;
  v_stored public.operating_expense_payments%ROWTYPE;
  v_balance public.v_operating_expense_balances%ROWTYPE;
  v_replayed boolean;
  v_seq bigint;
  v_ledger bigint;
  v_num text;
BEGIN
  IF p_expense_id IS NULL OR p_idempotency_key IS NULL OR p_paid_at IS NULL THEN
    RAISE EXCEPTION 'p_expense_id, p_idempotency_key and p_paid_at are required.' USING ERRCODE = '22023';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 OR p_amount > 999999999.99 OR p_amount <> pg_catalog.round(p_amount, 2) THEN
    RAISE EXCEPTION 'The amount must be more than zero, with at most 2 decimals and at most 999999999.99.' USING ERRCODE = '22023';
  END IF;
  IF p_method IS NULL OR p_method NOT IN ('cash', 'upi', 'bank_transfer', 'card', 'other') THEN
    RAISE EXCEPTION 'Invalid payment method.' USING ERRCODE = '22023';
  END IF;
  IF p_paid_at > pg_catalog.clock_timestamp() + interval '5 minutes' THEN
    RAISE EXCEPTION 'Payment date cannot be in the future.' USING ERRCODE = '22023';
  END IF;

  v_fingerprint := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'operation', 'record_operating_expense_payment',
      'expense_id', p_expense_id,
      'amount', p_amount::numeric(12,2)::text,
      'paid_at', EXTRACT(EPOCH FROM p_paid_at)::text,
      'method', p_method,
      'transaction_ref', v_ref
    )::text, 'UTF8')), 'hex');

  SELECT e.business_id INTO v_business_id FROM public.business_operating_expenses AS e WHERE e.id = p_expense_id;
  v_uid := public._opx_begin(v_business_id);
  SELECT * INTO v_expense FROM public._opx_lock_expense(v_business_id, p_expense_id);

  SELECT p.* INTO v_stored
  FROM public.operating_expense_payments AS p
  WHERE p.business_id = v_business_id AND p.idempotency_key = p_idempotency_key;
  v_replayed := public._opx_idempotency_check(v_stored.request_fingerprint, v_fingerprint);

  IF v_replayed THEN
    RETURN public._opx_expense_result(p_expense_id) || pg_catalog.jsonb_build_object('payment_id', v_stored.id, 'payment_number', v_stored.payment_number, 'replayed', true);
  END IF;

  SELECT b.* INTO v_balance FROM public.v_operating_expense_balances AS b
  WHERE b.operating_expense_id = p_expense_id AND b.business_id = v_business_id;

  IF v_balance.is_voided THEN
    RAISE EXCEPTION 'Cannot pay a voided operating expense.' USING ERRCODE = '22023', HINT = 'state_conflict';
  END IF;
  IF v_balance.payment_status = 'invalid_balance' THEN
    RAISE EXCEPTION 'Invalid expense balance.' USING ERRCODE = '22023', HINT = 'state_conflict';
  END IF;
  IF p_amount > v_balance.outstanding THEN
    RAISE EXCEPTION 'Payment exceeds outstanding balance.' USING ERRCODE = '22023', HINT = 'overpayment';
  END IF;

  UPDATE public.business_operating_counters
  SET last_payment_seq = last_payment_seq + 1,
      last_ledger_seq = last_ledger_seq + 1,
      updated_at = pg_catalog.now()
  WHERE business_id = v_business_id
  RETURNING last_payment_seq, last_ledger_seq INTO v_seq, v_ledger;

  v_num := 'OPY-' || CASE WHEN v_seq < 1000000 THEN pg_catalog.lpad(v_seq::text, 6, '0') ELSE v_seq::text END;

  INSERT INTO public.operating_expense_payments (
    business_id, operating_expense_id, payment_seq, payment_number, amount,
    paid_at, method, transaction_ref, ledger_seq, idempotency_key, request_fingerprint, created_by
  ) VALUES (
    v_business_id, p_expense_id, v_seq, v_num, p_amount,
    p_paid_at, p_method, v_ref, v_ledger, p_idempotency_key, v_fingerprint, v_uid
  ) RETURNING id INTO v_stored.id;

  RETURN public._opx_expense_result(p_expense_id) || pg_catalog.jsonb_build_object('payment_id', v_stored.id, 'payment_number', v_num, 'replayed', false);
END;
$fn$;

CREATE FUNCTION public.reverse_operating_expense_payment(
  p_payment_id uuid,
  p_idempotency_key uuid,
  p_amount numeric,
  p_reason text,
  p_reversed_at timestamptz DEFAULT pg_catalog.now()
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
  v_reason text := NULLIF(pg_catalog.btrim(COALESCE(p_reason, '')), '');
  v_fingerprint text;
  v_payment public.operating_expense_payments%ROWTYPE;
  v_stored public.operating_expense_payment_reversals%ROWTYPE;
  v_replayed boolean;
  v_reversed_so_far numeric(12,2);
  v_seq bigint;
  v_ledger bigint;
  v_num text;
BEGIN
  IF p_payment_id IS NULL OR p_idempotency_key IS NULL OR p_reversed_at IS NULL OR v_reason IS NULL THEN
    RAISE EXCEPTION 'p_payment_id, p_idempotency_key, p_reversed_at and p_reason are required.' USING ERRCODE = '22023';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 OR p_amount > 999999999.99 OR p_amount <> pg_catalog.round(p_amount, 2) THEN
    RAISE EXCEPTION 'The reversal amount must be more than zero with at most 2 decimals.' USING ERRCODE = '22023';
  END IF;
  IF p_reversed_at > pg_catalog.clock_timestamp() + interval '5 minutes' THEN
    RAISE EXCEPTION 'Reversal date cannot be in the future.' USING ERRCODE = '22023';
  END IF;

  v_fingerprint := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'operation', 'reverse_operating_expense_payment',
      'payment_id', p_payment_id,
      'amount', p_amount::numeric(12,2)::text,
      'reason', v_reason,
      'reversed_at', EXTRACT(EPOCH FROM p_reversed_at)::text
    )::text, 'UTF8')), 'hex');

  SELECT p.business_id INTO v_business_id FROM public.operating_expense_payments AS p WHERE p.id = p_payment_id;
  v_uid := public._opx_begin(v_business_id);

  SELECT p.* INTO v_payment FROM public.operating_expense_payments AS p
  WHERE p.id = p_payment_id AND p.business_id = v_business_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Business not found or access denied.' USING ERRCODE = '42501', HINT = 'access_denied';
  END IF;
  PERFORM public._opx_lock_expense(v_business_id, v_payment.operating_expense_id);

  SELECT r.* INTO v_stored
  FROM public.operating_expense_payment_reversals AS r
  WHERE r.business_id = v_business_id AND r.idempotency_key = p_idempotency_key;
  v_replayed := public._opx_idempotency_check(v_stored.request_fingerprint, v_fingerprint);

  IF v_replayed THEN
    RETURN public._opx_expense_result(v_payment.operating_expense_id) || pg_catalog.jsonb_build_object('reversal_id', v_stored.id, 'reversal_number', v_stored.reversal_number, 'replayed', true);
  END IF;

  SELECT COALESCE(pg_catalog.sum(r.amount), 0.00::numeric(12,2)) INTO v_reversed_so_far
  FROM public.operating_expense_payment_reversals AS r
  WHERE r.operating_expense_payment_id = p_payment_id AND r.business_id = v_business_id;

  IF p_amount > (v_payment.amount - v_reversed_so_far) THEN
    RAISE EXCEPTION 'Reversal exceeds remaining payment amount.' USING ERRCODE = '22023', HINT = 'over_reversal';
  END IF;

  UPDATE public.business_operating_counters
  SET last_reversal_seq = last_reversal_seq + 1,
      last_ledger_seq = last_ledger_seq + 1,
      updated_at = pg_catalog.now()
  WHERE business_id = v_business_id
  RETURNING last_reversal_seq, last_ledger_seq INTO v_seq, v_ledger;

  v_num := 'ORV-' || CASE WHEN v_seq < 1000000 THEN pg_catalog.lpad(v_seq::text, 6, '0') ELSE v_seq::text END;

  INSERT INTO public.operating_expense_payment_reversals (
    business_id, operating_expense_payment_id, reversal_seq, reversal_number,
    amount, reversed_at, reason, ledger_seq, idempotency_key, request_fingerprint, created_by
  ) VALUES (
    v_business_id, p_payment_id, v_seq, v_num,
    p_amount, p_reversed_at, v_reason, v_ledger, p_idempotency_key, v_fingerprint, v_uid
  ) RETURNING id INTO v_stored.id;

  RETURN public._opx_expense_result(v_payment.operating_expense_id) || pg_catalog.jsonb_build_object('reversal_id', v_stored.id, 'reversal_number', v_num, 'replayed', false);
END;
$fn$;

CREATE FUNCTION public.void_operating_expense(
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
  v_reason text := NULLIF(pg_catalog.btrim(COALESCE(p_reason, '')), '');
  v_expense public.business_operating_expenses%ROWTYPE;
  v_balance public.v_operating_expense_balances%ROWTYPE;
  v_void_seq bigint;
  v_ledger bigint;
  v_void_num text;
BEGIN
  IF p_expense_id IS NULL OR v_reason IS NULL THEN
    RAISE EXCEPTION 'p_expense_id and p_reason are required.' USING ERRCODE = '22023';
  END IF;

  SELECT e.business_id INTO v_business_id FROM public.business_operating_expenses AS e WHERE e.id = p_expense_id;
  v_uid := public._opx_begin(v_business_id);
  SELECT * INTO v_expense FROM public._opx_lock_expense(v_business_id, p_expense_id);

  SELECT b.* INTO v_balance FROM public.v_operating_expense_balances AS b
  WHERE b.operating_expense_id = p_expense_id AND b.business_id = v_business_id;

  IF v_balance.is_voided THEN
    RETURN public._opx_expense_result(p_expense_id) || pg_catalog.jsonb_build_object('replayed', true);
  END IF;

  IF v_balance.net_paid <> 0 THEN
    RAISE EXCEPTION 'Reverse all payments before voiding this operating expense.'
      USING ERRCODE = '22023', HINT = 'state_conflict';
  END IF;

  UPDATE public.business_operating_counters
  SET last_void_seq = last_void_seq + 1,
      last_ledger_seq = last_ledger_seq + 1,
      updated_at = pg_catalog.now()
  WHERE business_id = v_business_id
  RETURNING last_void_seq, last_ledger_seq INTO v_void_seq, v_ledger;

  v_void_num := 'OVD-' || CASE WHEN v_void_seq < 1000000 THEN pg_catalog.lpad(v_void_seq::text, 6, '0') ELSE v_void_seq::text END;

  INSERT INTO public.operating_expense_voids (
    business_id, operating_expense_id, void_seq, void_number,
    reason, ledger_seq, created_by
  ) VALUES (
    v_business_id, p_expense_id, v_void_seq, v_void_num,
    v_reason, v_ledger, v_uid
  );

  RETURN public._opx_expense_result(p_expense_id) || pg_catalog.jsonb_build_object('replayed', false);
END;
$fn$;

CREATE FUNCTION public.prepare_next_recurring_operating_expense(p_expense_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_expense public.business_operating_expenses%ROWTYPE;
  v_is_voided boolean;
  v_next_period date;
  v_exists boolean;
BEGIN
  IF p_expense_id IS NULL THEN
    RAISE EXCEPTION 'p_expense_id is required.' USING ERRCODE = '22023';
  END IF;
  IF v_uid IS NULL OR NOT public.is_retailer() THEN
    RAISE EXCEPTION 'Business not found or access denied.' USING ERRCODE = '42501', HINT = 'access_denied';
  END IF;

  SELECT e.* INTO v_expense
  FROM public.business_operating_expenses AS e
  JOIN public.businesses AS b ON b.id = e.business_id
  WHERE e.id = p_expense_id
    AND b.owner_user_id = v_uid
    AND b.is_active
    AND b.archived_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Business not found or access denied.' USING ERRCODE = '42501', HINT = 'access_denied';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.operating_expense_voids AS v
    WHERE v.operating_expense_id = v_expense.id AND v.business_id = v_expense.business_id
  ) INTO v_is_voided;

  IF NOT v_expense.is_recurring OR v_is_voided THEN
    RAISE EXCEPTION 'Only active recurring expenses can prepare a next billing cycle.' USING ERRCODE = '22023', HINT = 'state_conflict';
  END IF;

  v_next_period := (v_expense.billing_period + CASE v_expense.billing_frequency
    WHEN 'monthly' THEN interval '1 month'
    WHEN 'quarterly' THEN interval '3 months'
    WHEN 'yearly' THEN interval '1 year'
  END)::date;

  SELECT EXISTS (
    SELECT 1
    FROM public.business_operating_expenses AS x
    LEFT JOIN public.operating_expense_voids AS xv
      ON xv.operating_expense_id = x.id AND xv.business_id = x.business_id
    WHERE x.business_id = v_expense.business_id
      AND x.recurring_series_id = v_expense.recurring_series_id
      AND x.billing_period = v_next_period
      AND xv.id IS NULL
  ) INTO v_exists;

  RETURN pg_catalog.jsonb_build_object(
    'business_id', v_expense.business_id,
    'category', v_expense.category,
    'expense_nature', v_expense.expense_nature,
    'description', v_expense.description,
    'vendor_name', v_expense.vendor_name,
    'amount', v_expense.amount,
    'is_recurring', true,
    'recurring_series_id', v_expense.recurring_series_id,
    'billing_frequency', v_expense.billing_frequency,
    'next_billing_period', v_next_period,
    'already_recorded', v_exists
  );
END;
$fn$;

ALTER FUNCTION public.record_operating_expense(uuid, uuid, date, text, numeric, text, text, text, text, text, boolean, text, date, uuid, numeric, timestamptz, text, text) OWNER TO postgres;
ALTER FUNCTION public.record_operating_expense_payment(uuid, uuid, numeric, timestamptz, text, text) OWNER TO postgres;
ALTER FUNCTION public.reverse_operating_expense_payment(uuid, uuid, numeric, text, timestamptz) OWNER TO postgres;
ALTER FUNCTION public.void_operating_expense(uuid, text) OWNER TO postgres;
ALTER FUNCTION public.prepare_next_recurring_operating_expense(uuid) OWNER TO postgres;

REVOKE ALL ON FUNCTION
  public.record_operating_expense(uuid, uuid, date, text, numeric, text, text, text, text, text, boolean, text, date, uuid, numeric, timestamptz, text, text),
  public.record_operating_expense_payment(uuid, uuid, numeric, timestamptz, text, text),
  public.reverse_operating_expense_payment(uuid, uuid, numeric, text, timestamptz),
  public.void_operating_expense(uuid, text),
  public.prepare_next_recurring_operating_expense(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
  public.record_operating_expense(uuid, uuid, date, text, numeric, text, text, text, text, text, boolean, text, date, uuid, numeric, timestamptz, text, text),
  public.record_operating_expense_payment(uuid, uuid, numeric, timestamptz, text, text),
  public.reverse_operating_expense_payment(uuid, uuid, numeric, text, timestamptz),
  public.void_operating_expense(uuid, text),
  public.prepare_next_recurring_operating_expense(uuid)
  TO authenticated;

COMMIT;
