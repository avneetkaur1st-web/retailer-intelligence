-- =============================================================================
-- Migration: 005_stage10_employees_payroll.sql
-- Stage 10: Staff & Payroll (MVP)
--
-- Prerequisites:
--   - 002, 003 and 004 applied.
--   - Execute in Supabase PostgreSQL (PG 15+) as role postgres.
--
-- Built in sections, one per Phase 3 checkpoint (P3-0 / 0A plan).
--
-- SECTION 1 (P3-2): schema, RLS enablement, table privileges, views.
--   - extension btree_gist (decision D1)
--   - the 15 approved tables (0A section A), with their columns, CHECK,
--     UNIQUE, EXCLUDE and foreign-key constraints, and indexes
--   - row-level security ON for all 15 tables (no policies yet)
--   - privileges (1D A1 / 0A B3): ALL revoked from PUBLIC, anon,
--     authenticated and service_role on every table; SELECT granted to
--     authenticated and service_role on tables 2-15 only; the counters table
--     gets no privilege at all; no INSERT, UPDATE, DELETE or TRUNCATE anywhere
--   - the 4 approved views, security_invoker = true, SELECT to authenticated
--
-- Before Section 2 adds the owner-only SELECT policies, RLS with no policy means
-- authenticated users see no Stage 10 rows. (service_role bypasses RLS on
-- Supabase, as approved in 1D.)
--
-- NOT in this section: policies, functions, triggers, helper functions and
-- function privileges. Those are in SECTION 2 below.
--
-- SECTION 2 (P3-3a): security foundation.
--   - owner-only SELECT policies on tables 2-15 (section 19)
--   - internal helper functions _stage10_* (section 20)
--   - one shape-based guard trigger per table (section 21): immutability,
--     allowed status changes, counters never going down, the user-reference
--     exemption, plus an AFTER binding for atomic payroll name masking
--   The public write functions come in later checkpoints (P3-4 to P3-9).
--
-- Rules kept from the approved design (0A G7 clarification):
--   - no CHECK constraint depends on any *_by column (ON DELETE SET NULL);
--   - no column default or trigger maintains updated_at automatically;
--   - request_fingerprint is stored once and never derived from *_by columns.
-- =============================================================================
BEGIN;

-- -----------------------------------------------------------------------------
-- 0. Extension (D1): needed by the attendance overlap exclusion constraint
-- -----------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;

-- -----------------------------------------------------------------------------
-- 1. business_staff_counters (per-business lock row and counters; no client
--    access ever; no user references)
-- -----------------------------------------------------------------------------
CREATE TABLE public.business_staff_counters (
  business_id uuid PRIMARY KEY REFERENCES public.businesses(id) ON DELETE RESTRICT,
  last_employee_seq bigint NOT NULL DEFAULT 0,
  last_salary_payment_seq bigint NOT NULL DEFAULT 0,
  last_salary_reversal_seq bigint NOT NULL DEFAULT 0,
  last_expense_seq bigint NOT NULL DEFAULT 0,
  last_expense_refund_seq bigint NOT NULL DEFAULT 0,
  last_reimbursement_seq bigint NOT NULL DEFAULT 0,
  last_reimbursement_reversal_seq bigint NOT NULL DEFAULT 0,
  last_ledger_seq bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT business_staff_counters_seq_check CHECK (
    last_employee_seq >= 0
    AND last_salary_payment_seq >= 0
    AND last_salary_reversal_seq >= 0
    AND last_expense_seq >= 0
    AND last_expense_refund_seq >= 0
    AND last_reimbursement_seq >= 0
    AND last_reimbursement_reversal_seq >= 0
    AND last_ledger_seq >= 0
  )
);

-- -----------------------------------------------------------------------------
-- 2. employees (EMP-)
-- -----------------------------------------------------------------------------
CREATE TABLE public.employees (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  employee_seq bigint NOT NULL,
  employee_code text NOT NULL,
  full_name text NOT NULL,
  phone text,
  designation text NOT NULL,
  joined_on date NOT NULL,
  status text NOT NULL DEFAULT 'active',
  deactivated_on date,
  deactivation_reason text,
  is_anonymized boolean NOT NULL DEFAULT false,
  anonymized_at timestamptz,
  anonymized_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ledger_seq bigint NOT NULL,
  deactivated_seq bigint,
  idempotency_key uuid NOT NULL,
  request_fingerprint text NOT NULL,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT employees_id_business_unique UNIQUE (id, business_id),
  CONSTRAINT employees_business_seq_unique UNIQUE (business_id, employee_seq),
  CONSTRAINT employees_business_code_unique UNIQUE (business_id, employee_code),
  CONSTRAINT employees_business_idempotency_unique UNIQUE (business_id, idempotency_key),
  CONSTRAINT employees_seq_check CHECK (employee_seq > 0),
  CONSTRAINT employees_code_format_check CHECK (
    employee_code = 'EMP-' || CASE WHEN employee_seq < 1000000
      THEN pg_catalog.lpad(employee_seq::text, 6, '0') ELSE employee_seq::text END
  ),
  CONSTRAINT employees_full_name_len_check
    CHECK (pg_catalog.char_length(full_name) BETWEEN 1 AND 120),
  CONSTRAINT employees_phone_check CHECK (phone IS NULL OR phone ~ '^[0-9]{6,15}$'),
  CONSTRAINT employees_designation_len_check
    CHECK (pg_catalog.char_length(designation) BETWEEN 1 AND 80),
  CONSTRAINT employees_status_check CHECK (status IN ('active', 'inactive')),
  CONSTRAINT employees_inactive_iff_deactivated_check
    CHECK ((status = 'inactive') = (deactivated_on IS NOT NULL)),
  CONSTRAINT employees_deactivated_after_joined_check
    CHECK (deactivated_on IS NULL OR deactivated_on >= joined_on),
  CONSTRAINT employees_deactivated_seq_pair_check
    CHECK ((deactivated_seq IS NULL) = (deactivated_on IS NULL)),
  CONSTRAINT employees_deactivation_reason_len_check
    CHECK (deactivation_reason IS NULL OR pg_catalog.char_length(deactivation_reason) <= 300),
  CONSTRAINT employees_anonymized_at_pair_check
    CHECK (is_anonymized = (anonymized_at IS NOT NULL)),
  CONSTRAINT employees_anonymized_shape_check CHECK (
    NOT is_anonymized
    OR (full_name = 'Former employee' AND phone IS NULL AND deactivation_reason IS NULL)
  ),
  CONSTRAINT employees_ledger_seq_check CHECK (ledger_seq > 0),
  CONSTRAINT employees_deactivated_seq_check CHECK (deactivated_seq IS NULL OR deactivated_seq > 0),
  CONSTRAINT employees_fingerprint_format_check
    CHECK (request_fingerprint ~ '^[0-9a-f]{64}$')
);

-- -----------------------------------------------------------------------------
-- 3. employee_compensation (append-only salary history)
-- -----------------------------------------------------------------------------
CREATE TABLE public.employee_compensation (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  employee_id uuid NOT NULL,
  effective_from date NOT NULL,
  revision integer NOT NULL,
  kind text NOT NULL,
  monthly_salary numeric(12,2),
  pay_basis text NOT NULL DEFAULT 'monthly_fixed',
  attendance_deductions_enabled boolean NOT NULL DEFAULT false,
  reason text,
  ledger_seq bigint NOT NULL,
  idempotency_key uuid NOT NULL,
  request_fingerprint text NOT NULL,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT employee_compensation_employee_business_fk
    FOREIGN KEY (employee_id, business_id)
    REFERENCES public.employees(id, business_id) ON DELETE RESTRICT,
  CONSTRAINT employee_compensation_id_business_unique UNIQUE (id, business_id),
  CONSTRAINT employee_compensation_id_employee_business_unique UNIQUE (id, employee_id, business_id),
  CONSTRAINT employee_compensation_employee_from_revision_unique
    UNIQUE (employee_id, effective_from, revision),
  CONSTRAINT employee_compensation_business_idempotency_unique UNIQUE (business_id, idempotency_key),
  CONSTRAINT employee_compensation_revision_check CHECK (revision >= 1),
  CONSTRAINT employee_compensation_kind_check CHECK (kind IN ('set', 'withdrawn')),
  CONSTRAINT employee_compensation_salary_by_kind_check CHECK (
    (kind = 'set' AND monthly_salary IS NOT NULL)
    OR (kind = 'withdrawn' AND monthly_salary IS NULL)
  ),
  CONSTRAINT employee_compensation_salary_range_check
    CHECK (monthly_salary IS NULL OR (monthly_salary >= 0 AND monthly_salary <= 999999999.99)),
  CONSTRAINT employee_compensation_pay_basis_check CHECK (pay_basis = 'monthly_fixed'),
  CONSTRAINT employee_compensation_reason_len_check
    CHECK (reason IS NULL OR pg_catalog.char_length(reason) <= 300),
  CONSTRAINT employee_compensation_ledger_seq_check CHECK (ledger_seq > 0),
  CONSTRAINT employee_compensation_fingerprint_format_check
    CHECK (request_fingerprint ~ '^[0-9a-f]{64}$')
);

CREATE INDEX idx_employee_compensation_employee_business
  ON public.employee_compensation (employee_id, business_id);

-- -----------------------------------------------------------------------------
-- 4. attendance_entries (shifts; overlap-protected)
-- -----------------------------------------------------------------------------
CREATE TABLE public.attendance_entries (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  employee_id uuid NOT NULL,
  started_at timestamptz NOT NULL,
  ended_at timestamptz,
  period tstzrange GENERATED ALWAYS AS (pg_catalog.tstzrange(started_at, ended_at, '[)')) STORED,
  work_date date NOT NULL,
  source text NOT NULL,
  replaces_entry_id uuid,
  status text NOT NULL DEFAULT 'active',
  closed_at timestamptz,
  closed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  closed_seq bigint,
  voided_at timestamptz,
  voided_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  voided_seq bigint,
  void_reason text,
  note text,
  ledger_seq bigint NOT NULL,
  idempotency_key uuid NOT NULL,
  request_fingerprint text NOT NULL,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT attendance_entries_employee_business_fk
    FOREIGN KEY (employee_id, business_id)
    REFERENCES public.employees(id, business_id) ON DELETE RESTRICT,
  CONSTRAINT attendance_entries_replaces_fk
    FOREIGN KEY (replaces_entry_id, employee_id, business_id)
    REFERENCES public.attendance_entries(id, employee_id, business_id) ON DELETE RESTRICT,
  CONSTRAINT attendance_entries_id_business_unique UNIQUE (id, business_id),
  CONSTRAINT attendance_entries_id_employee_business_unique UNIQUE (id, employee_id, business_id),
  CONSTRAINT attendance_entries_business_idempotency_unique UNIQUE (business_id, idempotency_key),
  CONSTRAINT attendance_entries_end_after_start_check
    CHECK (ended_at IS NULL OR ended_at > started_at),
  CONSTRAINT attendance_entries_max_24h_check
    CHECK (ended_at IS NULL OR ended_at - started_at <= interval '24 hours'),
  CONSTRAINT attendance_entries_source_check CHECK (source IN ('clock', 'manual', 'correction')),
  CONSTRAINT attendance_entries_correction_iff_replaces_check
    CHECK ((source = 'correction') = (replaces_entry_id IS NOT NULL)),
  CONSTRAINT attendance_entries_not_self_replacing_check
    CHECK (replaces_entry_id IS NULL OR replaces_entry_id <> id),
  CONSTRAINT attendance_entries_status_check CHECK (status IN ('active', 'voided')),
  CONSTRAINT attendance_entries_voided_iff_voided_at_check
    CHECK ((status = 'voided') = (voided_at IS NOT NULL)),
  CONSTRAINT attendance_entries_void_reason_check CHECK (
    (voided_at IS NULL AND void_reason IS NULL)
    OR (voided_at IS NOT NULL AND void_reason IS NOT NULL
        AND pg_catalog.char_length(void_reason) BETWEEN 1 AND 300)
  ),
  CONSTRAINT attendance_entries_voided_seq_pair_check
    CHECK ((voided_seq IS NULL) = (voided_at IS NULL)),
  CONSTRAINT attendance_entries_closed_seq_pair_check
    CHECK ((closed_seq IS NULL) = (closed_at IS NULL)),
  CONSTRAINT attendance_entries_closed_has_end_check
    CHECK (closed_at IS NULL OR ended_at IS NOT NULL),
  CONSTRAINT attendance_entries_note_len_check
    CHECK (note IS NULL OR pg_catalog.char_length(note) <= 300),
  CONSTRAINT attendance_entries_ledger_seq_check CHECK (ledger_seq > 0),
  CONSTRAINT attendance_entries_status_seq_check CHECK (
    (closed_seq IS NULL OR closed_seq > 0) AND (voided_seq IS NULL OR voided_seq > 0)
  ),
  CONSTRAINT attendance_entries_fingerprint_format_check
    CHECK (request_fingerprint ~ '^[0-9a-f]{64}$'),
  -- One employee's active intervals never overlap; an open shift has an
  -- unbounded end, so it overlaps every later interval (needs btree_gist).
  CONSTRAINT attendance_entries_no_overlap_excl
    EXCLUDE USING gist (employee_id WITH =, period WITH &&) WHERE (status = 'active')
);

-- One open shift per employee.
CREATE UNIQUE INDEX attendance_entries_one_open_shift_uidx
  ON public.attendance_entries (employee_id)
  WHERE status = 'active' AND ended_at IS NULL;

-- Each entry can be replaced (corrected) at most once.
CREATE UNIQUE INDEX attendance_entries_replaces_once_uidx
  ON public.attendance_entries (replaces_entry_id)
  WHERE replaces_entry_id IS NOT NULL;

CREATE INDEX idx_attendance_entries_employee_business
  ON public.attendance_entries (employee_id, business_id);

CREATE INDEX idx_attendance_entries_replaces_employee_business
  ON public.attendance_entries (replaces_entry_id, employee_id, business_id);

-- -----------------------------------------------------------------------------
-- 5. attendance_day_marks (append-only; the latest revision per day counts)
-- -----------------------------------------------------------------------------
CREATE TABLE public.attendance_day_marks (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  employee_id uuid NOT NULL,
  work_date date NOT NULL,
  revision integer NOT NULL,
  mark text NOT NULL,
  reason text,
  ledger_seq bigint NOT NULL,
  idempotency_key uuid NOT NULL,
  request_fingerprint text NOT NULL,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT attendance_day_marks_employee_business_fk
    FOREIGN KEY (employee_id, business_id)
    REFERENCES public.employees(id, business_id) ON DELETE RESTRICT,
  CONSTRAINT attendance_day_marks_id_business_unique UNIQUE (id, business_id),
  CONSTRAINT attendance_day_marks_employee_date_revision_unique
    UNIQUE (employee_id, work_date, revision),
  CONSTRAINT attendance_day_marks_business_idempotency_unique UNIQUE (business_id, idempotency_key),
  CONSTRAINT attendance_day_marks_revision_check CHECK (revision >= 1),
  CONSTRAINT attendance_day_marks_mark_check CHECK (
    mark IN ('present', 'absent_unpaid', 'paid_leave', 'weekly_off', 'holiday', 'cleared')
  ),
  CONSTRAINT attendance_day_marks_reason_len_check
    CHECK (reason IS NULL OR pg_catalog.char_length(reason) <= 300),
  CONSTRAINT attendance_day_marks_ledger_seq_check CHECK (ledger_seq > 0),
  CONSTRAINT attendance_day_marks_fingerprint_format_check
    CHECK (request_fingerprint ~ '^[0-9a-f]{64}$')
);

CREATE INDEX idx_attendance_day_marks_employee_business
  ON public.attendance_day_marks (employee_id, business_id);

-- -----------------------------------------------------------------------------
-- 6. payroll_runs (one per business and month; at most one draft per business)
-- -----------------------------------------------------------------------------
CREATE TABLE public.payroll_runs (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  period_month date NOT NULL,
  status text NOT NULL DEFAULT 'draft',
  calculation_version integer NOT NULL,
  fingerprint text NOT NULL,
  employee_count integer NOT NULL,
  total_base numeric(12,2) NOT NULL,
  total_deductions numeric(12,2) NOT NULL,
  total_net_payable numeric(12,2) NOT NULL,
  computed_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  finalized_at timestamptz,
  finalized_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  finalized_seq bigint,

  CONSTRAINT payroll_runs_id_business_unique UNIQUE (id, business_id),
  CONSTRAINT payroll_runs_business_period_unique UNIQUE (business_id, period_month),
  CONSTRAINT payroll_runs_period_first_of_month_check
    CHECK (EXTRACT(DAY FROM period_month) = 1),
  CONSTRAINT payroll_runs_status_check CHECK (status IN ('draft', 'finalized')),
  CONSTRAINT payroll_runs_finalized_iff_finalized_at_check
    CHECK ((status = 'finalized') = (finalized_at IS NOT NULL)),
  CONSTRAINT payroll_runs_finalized_seq_pair_check
    CHECK ((finalized_seq IS NULL) = (finalized_at IS NULL)),
  CONSTRAINT payroll_runs_finalized_seq_check CHECK (finalized_seq IS NULL OR finalized_seq > 0),
  CONSTRAINT payroll_runs_calculation_version_check CHECK (calculation_version >= 1),
  CONSTRAINT payroll_runs_fingerprint_format_check CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  CONSTRAINT payroll_runs_employee_count_check CHECK (employee_count >= 0),
  CONSTRAINT payroll_runs_totals_range_check CHECK (
    total_base >= 0 AND total_base <= 999999999.99
    AND total_deductions >= 0 AND total_deductions <= total_base
  ),
  CONSTRAINT payroll_runs_totals_math_check
    CHECK (total_net_payable = total_base - total_deductions)
);

-- At most one draft per business (1E, D11).
CREATE UNIQUE INDEX payroll_runs_one_draft_per_business_uidx
  ON public.payroll_runs (business_id)
  WHERE status = 'draft';

CREATE INDEX idx_payroll_runs_business_finalized_seq
  ON public.payroll_runs (business_id, finalized_seq);

-- -----------------------------------------------------------------------------
-- 7. payroll_lines (who was paid, snapshotted per run)
-- -----------------------------------------------------------------------------
CREATE TABLE public.payroll_lines (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  payroll_run_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  employee_code_snapshot text NOT NULL,
  employee_name_snapshot text NOT NULL,
  designation_snapshot text NOT NULL,
  joined_on_snapshot date NOT NULL,
  deactivated_on_snapshot date,
  name_anonymized boolean NOT NULL DEFAULT false,
  days_in_month smallint NOT NULL,
  eligible_from date NOT NULL,
  eligible_to date NOT NULL,
  eligible_days smallint NOT NULL,
  absent_unpaid_days smallint NOT NULL,
  base_amount numeric(12,2) NOT NULL,
  attendance_deduction numeric(12,2) NOT NULL,
  net_payable numeric(12,2) NOT NULL,

  CONSTRAINT payroll_lines_run_business_fk
    FOREIGN KEY (payroll_run_id, business_id)
    REFERENCES public.payroll_runs(id, business_id) ON DELETE RESTRICT,
  CONSTRAINT payroll_lines_employee_business_fk
    FOREIGN KEY (employee_id, business_id)
    REFERENCES public.employees(id, business_id) ON DELETE RESTRICT,
  CONSTRAINT payroll_lines_id_employee_business_unique UNIQUE (id, employee_id, business_id),
  CONSTRAINT payroll_lines_run_employee_unique UNIQUE (payroll_run_id, employee_id),
  CONSTRAINT payroll_lines_code_snapshot_format_check
    CHECK (employee_code_snapshot ~ '^EMP-[0-9]{6,19}$'),
  CONSTRAINT payroll_lines_name_snapshot_len_check
    CHECK (pg_catalog.char_length(employee_name_snapshot) BETWEEN 1 AND 120),
  CONSTRAINT payroll_lines_designation_snapshot_len_check
    CHECK (pg_catalog.char_length(designation_snapshot) BETWEEN 1 AND 80),
  CONSTRAINT payroll_lines_name_anonymized_check
    CHECK (NOT name_anonymized OR employee_name_snapshot = 'Former employee'),
  CONSTRAINT payroll_lines_days_in_month_check CHECK (days_in_month BETWEEN 28 AND 31),
  CONSTRAINT payroll_lines_eligible_order_check CHECK (eligible_to >= eligible_from),
  CONSTRAINT payroll_lines_eligible_days_math_check
    CHECK (eligible_days = eligible_to - eligible_from + 1),
  CONSTRAINT payroll_lines_eligible_days_range_check
    CHECK (eligible_days BETWEEN 1 AND days_in_month),
  CONSTRAINT payroll_lines_absent_days_check
    CHECK (absent_unpaid_days BETWEEN 0 AND eligible_days),
  CONSTRAINT payroll_lines_amounts_check CHECK (
    base_amount >= 0 AND base_amount <= 999999999.99
    AND attendance_deduction >= 0 AND attendance_deduction <= base_amount
  ),
  CONSTRAINT payroll_lines_net_math_check
    CHECK (net_payable = base_amount - attendance_deduction)
);

CREATE INDEX idx_payroll_lines_run_business
  ON public.payroll_lines (payroll_run_id, business_id);

CREATE INDEX idx_payroll_lines_employee_business
  ON public.payroll_lines (employee_id, business_id);

-- -----------------------------------------------------------------------------
-- 8. payroll_line_segments (one per salary period inside a line)
-- -----------------------------------------------------------------------------
CREATE TABLE public.payroll_line_segments (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  payroll_line_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  segment_no smallint NOT NULL,
  compensation_id uuid NOT NULL,
  compensation_revision integer NOT NULL,
  monthly_salary numeric(12,2) NOT NULL,
  deductions_enabled boolean NOT NULL,
  segment_from date NOT NULL,
  segment_to date NOT NULL,
  days smallint NOT NULL,
  absent_unpaid_days smallint NOT NULL,
  base_numerator numeric(14,2) NOT NULL,
  deduction_numerator numeric(14,2) NOT NULL,

  -- Both keys carry employee_id, so a segment can't use another employee's
  -- line or salary record (1D A2 item 8).
  CONSTRAINT payroll_line_segments_line_fk
    FOREIGN KEY (payroll_line_id, employee_id, business_id)
    REFERENCES public.payroll_lines(id, employee_id, business_id) ON DELETE RESTRICT,
  CONSTRAINT payroll_line_segments_compensation_fk
    FOREIGN KEY (compensation_id, employee_id, business_id)
    REFERENCES public.employee_compensation(id, employee_id, business_id) ON DELETE RESTRICT,
  CONSTRAINT payroll_line_segments_line_segment_unique UNIQUE (payroll_line_id, segment_no),
  CONSTRAINT payroll_line_segments_segment_no_check CHECK (segment_no >= 1),
  CONSTRAINT payroll_line_segments_revision_check CHECK (compensation_revision >= 1),
  CONSTRAINT payroll_line_segments_salary_check
    CHECK (monthly_salary >= 0 AND monthly_salary <= 999999999.99),
  CONSTRAINT payroll_line_segments_order_check CHECK (segment_to >= segment_from),
  CONSTRAINT payroll_line_segments_days_math_check
    CHECK (days = segment_to - segment_from + 1),
  CONSTRAINT payroll_line_segments_days_range_check CHECK (days BETWEEN 1 AND 31),
  CONSTRAINT payroll_line_segments_absent_days_check
    CHECK (absent_unpaid_days BETWEEN 0 AND days),
  CONSTRAINT payroll_line_segments_base_numerator_check
    CHECK (base_numerator = monthly_salary * days),
  CONSTRAINT payroll_line_segments_deduction_numerator_check CHECK (
    deduction_numerator = CASE WHEN deductions_enabled
      THEN monthly_salary * absent_unpaid_days ELSE 0 END
  )
);

CREATE INDEX idx_payroll_line_segments_line_employee_business
  ON public.payroll_line_segments (payroll_line_id, employee_id, business_id);

CREATE INDEX idx_payroll_line_segments_compensation_employee_business
  ON public.payroll_line_segments (compensation_id, employee_id, business_id);

-- -----------------------------------------------------------------------------
-- 9. payroll_adjustments (append-only; signed amount)
-- -----------------------------------------------------------------------------
CREATE TABLE public.payroll_adjustments (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  payroll_run_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  amount numeric(12,2) NOT NULL,
  recognized_on date NOT NULL,
  reason text,
  ledger_seq bigint NOT NULL,
  idempotency_key uuid NOT NULL,
  request_fingerprint text NOT NULL,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT payroll_adjustments_run_business_fk
    FOREIGN KEY (payroll_run_id, business_id)
    REFERENCES public.payroll_runs(id, business_id) ON DELETE RESTRICT,
  CONSTRAINT payroll_adjustments_employee_business_fk
    FOREIGN KEY (employee_id, business_id)
    REFERENCES public.employees(id, business_id) ON DELETE RESTRICT,
  CONSTRAINT payroll_adjustments_id_business_unique UNIQUE (id, business_id),
  CONSTRAINT payroll_adjustments_business_idempotency_unique UNIQUE (business_id, idempotency_key),
  CONSTRAINT payroll_adjustments_amount_check
    CHECK (amount <> 0 AND amount >= -999999999.99 AND amount <= 999999999.99),
  CONSTRAINT payroll_adjustments_reason_len_check
    CHECK (reason IS NULL OR pg_catalog.char_length(reason) <= 300),
  CONSTRAINT payroll_adjustments_ledger_seq_check CHECK (ledger_seq > 0),
  CONSTRAINT payroll_adjustments_fingerprint_format_check
    CHECK (request_fingerprint ~ '^[0-9a-f]{64}$')
);

CREATE INDEX idx_payroll_adjustments_run_business
  ON public.payroll_adjustments (payroll_run_id, business_id);

CREATE INDEX idx_payroll_adjustments_employee_business
  ON public.payroll_adjustments (employee_id, business_id);

CREATE INDEX idx_payroll_adjustments_business_ledger_seq
  ON public.payroll_adjustments (business_id, ledger_seq);

-- -----------------------------------------------------------------------------
-- 10. salary_payments (PAY-; append-only)
-- -----------------------------------------------------------------------------
CREATE TABLE public.salary_payments (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  payment_seq bigint NOT NULL,
  payment_number text NOT NULL,
  payroll_run_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  amount numeric(12,2) NOT NULL,
  paid_at timestamptz NOT NULL,
  method text NOT NULL,
  transaction_ref text,
  note text,
  ledger_seq bigint NOT NULL,
  idempotency_key uuid NOT NULL,
  request_fingerprint text NOT NULL,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT salary_payments_run_business_fk
    FOREIGN KEY (payroll_run_id, business_id)
    REFERENCES public.payroll_runs(id, business_id) ON DELETE RESTRICT,
  CONSTRAINT salary_payments_employee_business_fk
    FOREIGN KEY (employee_id, business_id)
    REFERENCES public.employees(id, business_id) ON DELETE RESTRICT,
  CONSTRAINT salary_payments_id_business_unique UNIQUE (id, business_id),
  CONSTRAINT salary_payments_business_seq_unique UNIQUE (business_id, payment_seq),
  CONSTRAINT salary_payments_business_number_unique UNIQUE (business_id, payment_number),
  CONSTRAINT salary_payments_business_idempotency_unique UNIQUE (business_id, idempotency_key),
  CONSTRAINT salary_payments_seq_check CHECK (payment_seq > 0),
  CONSTRAINT salary_payments_number_format_check CHECK (
    payment_number = 'PAY-' || CASE WHEN payment_seq < 1000000
      THEN pg_catalog.lpad(payment_seq::text, 6, '0') ELSE payment_seq::text END
  ),
  CONSTRAINT salary_payments_amount_check CHECK (amount > 0 AND amount <= 999999999.99),
  CONSTRAINT salary_payments_method_check
    CHECK (method IN ('cash', 'upi', 'bank_transfer', 'other')),
  CONSTRAINT salary_payments_transaction_ref_len_check
    CHECK (transaction_ref IS NULL OR pg_catalog.char_length(transaction_ref) BETWEEN 1 AND 64),
  CONSTRAINT salary_payments_note_len_check
    CHECK (note IS NULL OR pg_catalog.char_length(note) <= 300),
  CONSTRAINT salary_payments_ledger_seq_check CHECK (ledger_seq > 0),
  CONSTRAINT salary_payments_fingerprint_format_check
    CHECK (request_fingerprint ~ '^[0-9a-f]{64}$')
);

CREATE INDEX idx_salary_payments_run_business
  ON public.salary_payments (payroll_run_id, business_id);

CREATE INDEX idx_salary_payments_employee_business
  ON public.salary_payments (employee_id, business_id);

CREATE INDEX idx_salary_payments_business_ledger_seq
  ON public.salary_payments (business_id, ledger_seq);

-- -----------------------------------------------------------------------------
-- 11. salary_payment_reversals (REV-; append-only)
-- -----------------------------------------------------------------------------
CREATE TABLE public.salary_payment_reversals (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  reversal_seq bigint NOT NULL,
  reversal_number text NOT NULL,
  salary_payment_id uuid NOT NULL,
  amount numeric(12,2) NOT NULL,
  reversed_at timestamptz NOT NULL,
  reason text,
  ledger_seq bigint NOT NULL,
  idempotency_key uuid NOT NULL,
  request_fingerprint text NOT NULL,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT salary_payment_reversals_payment_business_fk
    FOREIGN KEY (salary_payment_id, business_id)
    REFERENCES public.salary_payments(id, business_id) ON DELETE RESTRICT,
  CONSTRAINT salary_payment_reversals_id_business_unique UNIQUE (id, business_id),
  CONSTRAINT salary_payment_reversals_business_seq_unique UNIQUE (business_id, reversal_seq),
  CONSTRAINT salary_payment_reversals_business_number_unique UNIQUE (business_id, reversal_number),
  CONSTRAINT salary_payment_reversals_business_idempotency_unique
    UNIQUE (business_id, idempotency_key),
  CONSTRAINT salary_payment_reversals_seq_check CHECK (reversal_seq > 0),
  CONSTRAINT salary_payment_reversals_number_format_check CHECK (
    reversal_number = 'REV-' || CASE WHEN reversal_seq < 1000000
      THEN pg_catalog.lpad(reversal_seq::text, 6, '0') ELSE reversal_seq::text END
  ),
  CONSTRAINT salary_payment_reversals_amount_check
    CHECK (amount > 0 AND amount <= 999999999.99),
  CONSTRAINT salary_payment_reversals_reason_len_check
    CHECK (reason IS NULL OR pg_catalog.char_length(reason) <= 300),
  CONSTRAINT salary_payment_reversals_ledger_seq_check CHECK (ledger_seq > 0),
  CONSTRAINT salary_payment_reversals_fingerprint_format_check
    CHECK (request_fingerprint ~ '^[0-9a-f]{64}$')
);

CREATE INDEX idx_salary_payment_reversals_payment_business
  ON public.salary_payment_reversals (salary_payment_id, business_id);

CREATE INDEX idx_salary_payment_reversals_business_ledger_seq
  ON public.salary_payment_reversals (business_id, ledger_seq);

-- -----------------------------------------------------------------------------
-- 12. staff_expenses (EXP-; business-paid expenses and reimbursement claims)
-- -----------------------------------------------------------------------------
CREATE TABLE public.staff_expenses (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  expense_seq bigint NOT NULL,
  expense_number text NOT NULL,
  employee_id uuid,
  category text NOT NULL,
  description text,
  funding text NOT NULL,
  amount numeric(12,2) NOT NULL,
  approved_amount numeric(12,2),
  recognition_date date NOT NULL,
  business_paid_at timestamptz,
  business_payment_method text,
  approval_status text NOT NULL,
  decided_at timestamptz,
  decided_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  decided_seq bigint,
  decision_note text,
  voided_at timestamptz,
  voided_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  voided_seq bigint,
  void_reason text,
  ledger_seq bigint NOT NULL,
  idempotency_key uuid NOT NULL,
  request_fingerprint text NOT NULL,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now(),

  -- Optional employee: not checked when employee_id is NULL (MATCH SIMPLE).
  CONSTRAINT staff_expenses_employee_business_fk
    FOREIGN KEY (employee_id, business_id)
    REFERENCES public.employees(id, business_id) ON DELETE RESTRICT,
  CONSTRAINT staff_expenses_id_business_unique UNIQUE (id, business_id),
  CONSTRAINT staff_expenses_business_seq_unique UNIQUE (business_id, expense_seq),
  CONSTRAINT staff_expenses_business_number_unique UNIQUE (business_id, expense_number),
  CONSTRAINT staff_expenses_business_idempotency_unique UNIQUE (business_id, idempotency_key),
  CONSTRAINT staff_expenses_seq_check CHECK (expense_seq > 0),
  CONSTRAINT staff_expenses_number_format_check CHECK (
    expense_number = 'EXP-' || CASE WHEN expense_seq < 1000000
      THEN pg_catalog.lpad(expense_seq::text, 6, '0') ELSE expense_seq::text END
  ),
  CONSTRAINT staff_expenses_category_check
    CHECK (category IN ('staff_welfare', 'uniform', 'travel', 'training', 'other')),
  CONSTRAINT staff_expenses_description_len_check
    CHECK (description IS NULL OR pg_catalog.char_length(description) <= 300),
  CONSTRAINT staff_expenses_funding_check
    CHECK (funding IN ('business_paid', 'employee_paid_reimbursable')),
  CONSTRAINT staff_expenses_amount_check CHECK (amount >= 0 AND amount <= 999999999.99),
  CONSTRAINT staff_expenses_approval_status_check CHECK (
    approval_status IN ('not_required', 'pending', 'approved', 'rejected', 'withdrawn')
  ),
  CONSTRAINT staff_expenses_payment_method_check CHECK (
    business_payment_method IS NULL
    OR business_payment_method IN ('cash', 'upi', 'bank_transfer', 'other')
  ),
  -- Business-paid: no approval, paid date and method set, no approved amount.
  CONSTRAINT staff_expenses_business_paid_shape_check CHECK (
    funding <> 'business_paid'
    OR (approval_status = 'not_required'
        AND business_paid_at IS NOT NULL
        AND business_payment_method IS NOT NULL
        AND approved_amount IS NULL
        AND decided_at IS NULL)
  ),
  -- Claim: employee set, no business payment, goes through approval.
  CONSTRAINT staff_expenses_claim_shape_check CHECK (
    funding <> 'employee_paid_reimbursable'
    OR (employee_id IS NOT NULL
        AND business_paid_at IS NULL
        AND business_payment_method IS NULL
        AND approval_status IN ('pending', 'approved', 'rejected', 'withdrawn'))
  ),
  CONSTRAINT staff_expenses_pending_shape_check CHECK (
    approval_status <> 'pending' OR (decided_at IS NULL AND approved_amount IS NULL)
  ),
  CONSTRAINT staff_expenses_approved_shape_check CHECK (
    approval_status <> 'approved'
    OR (approved_amount IS NOT NULL AND approved_amount > 0 AND approved_amount <= amount
        AND decided_at IS NOT NULL)
  ),
  CONSTRAINT staff_expenses_rejected_withdrawn_shape_check CHECK (
    approval_status NOT IN ('rejected', 'withdrawn')
    OR (decided_at IS NOT NULL AND approved_amount IS NULL)
  ),
  CONSTRAINT staff_expenses_decided_seq_pair_check
    CHECK ((decided_seq IS NULL) = (decided_at IS NULL)),
  CONSTRAINT staff_expenses_decision_note_len_check
    CHECK (decision_note IS NULL OR pg_catalog.char_length(decision_note) <= 300),
  CONSTRAINT staff_expenses_void_reason_check CHECK (
    (voided_at IS NULL AND void_reason IS NULL)
    OR (voided_at IS NOT NULL AND void_reason IS NOT NULL
        AND pg_catalog.char_length(void_reason) BETWEEN 1 AND 300)
  ),
  CONSTRAINT staff_expenses_voided_seq_pair_check
    CHECK ((voided_seq IS NULL) = (voided_at IS NULL)),
  CONSTRAINT staff_expenses_ledger_seq_check CHECK (ledger_seq > 0),
  CONSTRAINT staff_expenses_status_seq_check CHECK (
    (decided_seq IS NULL OR decided_seq > 0) AND (voided_seq IS NULL OR voided_seq > 0)
  ),
  CONSTRAINT staff_expenses_fingerprint_format_check
    CHECK (request_fingerprint ~ '^[0-9a-f]{64}$')
);

CREATE INDEX idx_staff_expenses_employee_business
  ON public.staff_expenses (employee_id, business_id);

CREATE INDEX idx_staff_expenses_business_ledger_seq
  ON public.staff_expenses (business_id, ledger_seq);

-- -----------------------------------------------------------------------------
-- 13. business_expense_refunds (ERF-; genuine refunds of business-paid
--     expenses; append-only apart from a void)
-- -----------------------------------------------------------------------------
CREATE TABLE public.business_expense_refunds (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  refund_seq bigint NOT NULL,
  refund_number text NOT NULL,
  staff_expense_id uuid NOT NULL,
  amount numeric(12,2) NOT NULL,
  refunded_at timestamptz NOT NULL,
  method text NOT NULL,
  transaction_ref text,
  reason text,
  voided_at timestamptz,
  voided_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  voided_seq bigint,
  void_reason text,
  ledger_seq bigint NOT NULL,
  idempotency_key uuid NOT NULL,
  request_fingerprint text NOT NULL,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT business_expense_refunds_expense_business_fk
    FOREIGN KEY (staff_expense_id, business_id)
    REFERENCES public.staff_expenses(id, business_id) ON DELETE RESTRICT,
  CONSTRAINT business_expense_refunds_id_business_unique UNIQUE (id, business_id),
  CONSTRAINT business_expense_refunds_business_seq_unique UNIQUE (business_id, refund_seq),
  CONSTRAINT business_expense_refunds_business_number_unique UNIQUE (business_id, refund_number),
  CONSTRAINT business_expense_refunds_business_idempotency_unique
    UNIQUE (business_id, idempotency_key),
  CONSTRAINT business_expense_refunds_seq_check CHECK (refund_seq > 0),
  CONSTRAINT business_expense_refunds_number_format_check CHECK (
    refund_number = 'ERF-' || CASE WHEN refund_seq < 1000000
      THEN pg_catalog.lpad(refund_seq::text, 6, '0') ELSE refund_seq::text END
  ),
  CONSTRAINT business_expense_refunds_amount_check
    CHECK (amount > 0 AND amount <= 999999999.99),
  CONSTRAINT business_expense_refunds_method_check
    CHECK (method IN ('cash', 'upi', 'bank_transfer', 'other')),
  CONSTRAINT business_expense_refunds_transaction_ref_len_check
    CHECK (transaction_ref IS NULL OR pg_catalog.char_length(transaction_ref) BETWEEN 1 AND 64),
  CONSTRAINT business_expense_refunds_reason_len_check
    CHECK (reason IS NULL OR pg_catalog.char_length(reason) <= 300),
  CONSTRAINT business_expense_refunds_void_reason_check CHECK (
    (voided_at IS NULL AND void_reason IS NULL)
    OR (voided_at IS NOT NULL AND void_reason IS NOT NULL
        AND pg_catalog.char_length(void_reason) BETWEEN 1 AND 300)
  ),
  CONSTRAINT business_expense_refunds_voided_seq_pair_check
    CHECK ((voided_seq IS NULL) = (voided_at IS NULL)),
  CONSTRAINT business_expense_refunds_voided_seq_check
    CHECK (voided_seq IS NULL OR voided_seq > 0),
  CONSTRAINT business_expense_refunds_ledger_seq_check CHECK (ledger_seq > 0),
  CONSTRAINT business_expense_refunds_fingerprint_format_check
    CHECK (request_fingerprint ~ '^[0-9a-f]{64}$')
);

CREATE INDEX idx_business_expense_refunds_expense_business
  ON public.business_expense_refunds (staff_expense_id, business_id);

CREATE INDEX idx_business_expense_refunds_business_ledger_seq
  ON public.business_expense_refunds (business_id, ledger_seq);

-- -----------------------------------------------------------------------------
-- 14. reimbursement_payments (RMB-; append-only)
-- -----------------------------------------------------------------------------
CREATE TABLE public.reimbursement_payments (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  reimbursement_seq bigint NOT NULL,
  reimbursement_number text NOT NULL,
  staff_expense_id uuid NOT NULL,
  amount numeric(12,2) NOT NULL,
  paid_at timestamptz NOT NULL,
  method text NOT NULL,
  transaction_ref text,
  note text,
  ledger_seq bigint NOT NULL,
  idempotency_key uuid NOT NULL,
  request_fingerprint text NOT NULL,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT reimbursement_payments_expense_business_fk
    FOREIGN KEY (staff_expense_id, business_id)
    REFERENCES public.staff_expenses(id, business_id) ON DELETE RESTRICT,
  CONSTRAINT reimbursement_payments_id_business_unique UNIQUE (id, business_id),
  CONSTRAINT reimbursement_payments_business_seq_unique UNIQUE (business_id, reimbursement_seq),
  CONSTRAINT reimbursement_payments_business_number_unique
    UNIQUE (business_id, reimbursement_number),
  CONSTRAINT reimbursement_payments_business_idempotency_unique
    UNIQUE (business_id, idempotency_key),
  CONSTRAINT reimbursement_payments_seq_check CHECK (reimbursement_seq > 0),
  CONSTRAINT reimbursement_payments_number_format_check CHECK (
    reimbursement_number = 'RMB-' || CASE WHEN reimbursement_seq < 1000000
      THEN pg_catalog.lpad(reimbursement_seq::text, 6, '0') ELSE reimbursement_seq::text END
  ),
  CONSTRAINT reimbursement_payments_amount_check
    CHECK (amount > 0 AND amount <= 999999999.99),
  CONSTRAINT reimbursement_payments_method_check
    CHECK (method IN ('cash', 'upi', 'bank_transfer', 'other')),
  CONSTRAINT reimbursement_payments_transaction_ref_len_check
    CHECK (transaction_ref IS NULL OR pg_catalog.char_length(transaction_ref) BETWEEN 1 AND 64),
  CONSTRAINT reimbursement_payments_note_len_check
    CHECK (note IS NULL OR pg_catalog.char_length(note) <= 300),
  CONSTRAINT reimbursement_payments_ledger_seq_check CHECK (ledger_seq > 0),
  CONSTRAINT reimbursement_payments_fingerprint_format_check
    CHECK (request_fingerprint ~ '^[0-9a-f]{64}$')
);

CREATE INDEX idx_reimbursement_payments_expense_business
  ON public.reimbursement_payments (staff_expense_id, business_id);

CREATE INDEX idx_reimbursement_payments_business_ledger_seq
  ON public.reimbursement_payments (business_id, ledger_seq);

-- -----------------------------------------------------------------------------
-- 15. reimbursement_payment_reversals (RRV-; append-only)
-- -----------------------------------------------------------------------------
CREATE TABLE public.reimbursement_payment_reversals (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  reversal_seq bigint NOT NULL,
  reversal_number text NOT NULL,
  reimbursement_payment_id uuid NOT NULL,
  amount numeric(12,2) NOT NULL,
  reversed_at timestamptz NOT NULL,
  reason text,
  ledger_seq bigint NOT NULL,
  idempotency_key uuid NOT NULL,
  request_fingerprint text NOT NULL,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT reimbursement_payment_reversals_payment_business_fk
    FOREIGN KEY (reimbursement_payment_id, business_id)
    REFERENCES public.reimbursement_payments(id, business_id) ON DELETE RESTRICT,
  CONSTRAINT reimbursement_payment_reversals_id_business_unique UNIQUE (id, business_id),
  CONSTRAINT reimbursement_payment_reversals_business_seq_unique
    UNIQUE (business_id, reversal_seq),
  CONSTRAINT reimbursement_payment_reversals_business_number_unique
    UNIQUE (business_id, reversal_number),
  CONSTRAINT reimbursement_payment_reversals_business_idempotency_unique
    UNIQUE (business_id, idempotency_key),
  CONSTRAINT reimbursement_payment_reversals_seq_check CHECK (reversal_seq > 0),
  CONSTRAINT reimbursement_payment_reversals_number_format_check CHECK (
    reversal_number = 'RRV-' || CASE WHEN reversal_seq < 1000000
      THEN pg_catalog.lpad(reversal_seq::text, 6, '0') ELSE reversal_seq::text END
  ),
  CONSTRAINT reimbursement_payment_reversals_amount_check
    CHECK (amount > 0 AND amount <= 999999999.99),
  CONSTRAINT reimbursement_payment_reversals_reason_len_check
    CHECK (reason IS NULL OR pg_catalog.char_length(reason) <= 300),
  CONSTRAINT reimbursement_payment_reversals_ledger_seq_check CHECK (ledger_seq > 0),
  CONSTRAINT reimbursement_payment_reversals_fingerprint_format_check
    CHECK (request_fingerprint ~ '^[0-9a-f]{64}$')
);

CREATE INDEX idx_reimbursement_payment_reversals_payment_business
  ON public.reimbursement_payment_reversals (reimbursement_payment_id, business_id);

CREATE INDEX idx_reimbursement_payment_reversals_business_ledger_seq
  ON public.reimbursement_payment_reversals (business_id, ledger_seq);

-- -----------------------------------------------------------------------------
-- 16. Row-level security: ON for all 15 tables. No policy is created here;
--     Section 2 adds the owner-only SELECT policies.
-- -----------------------------------------------------------------------------
ALTER TABLE public.business_staff_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employees ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_compensation ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_day_marks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_line_segments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_adjustments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.salary_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.salary_payment_reversals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.business_expense_refunds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reimbursement_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reimbursement_payment_reversals ENABLE ROW LEVEL SECURITY;

-- -----------------------------------------------------------------------------
-- 17. Table privileges (1D A1 / 0A B3). First remove everything, including
--     what Supabase's default privileges grant on new public tables; then
--     grant read-only access to tables 2-15. The counters table stays with no
--     privilege for any client role. No write privilege is granted anywhere.
-- -----------------------------------------------------------------------------
REVOKE ALL ON TABLE
  public.business_staff_counters,
  public.employees,
  public.employee_compensation,
  public.attendance_entries,
  public.attendance_day_marks,
  public.payroll_runs,
  public.payroll_lines,
  public.payroll_line_segments,
  public.payroll_adjustments,
  public.salary_payments,
  public.salary_payment_reversals,
  public.staff_expenses,
  public.business_expense_refunds,
  public.reimbursement_payments,
  public.reimbursement_payment_reversals
FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT ON TABLE
  public.employees,
  public.employee_compensation,
  public.attendance_entries,
  public.attendance_day_marks,
  public.payroll_runs,
  public.payroll_lines,
  public.payroll_line_segments,
  public.payroll_adjustments,
  public.salary_payments,
  public.salary_payment_reversals,
  public.staff_expenses,
  public.business_expense_refunds,
  public.reimbursement_payments,
  public.reimbursement_payment_reversals
TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 18. Views (1D A2; live figures for app screens). Each runs with the
--     reader's own permissions (security_invoker = true), so the tables' RLS
--     and grants apply. Watermarked reports read the base tables instead (1F).
-- -----------------------------------------------------------------------------

-- 18a. Effective salary periods (1C section 5). For each employee and date the
--      highest revision wins; a winning 'withdrawn' removes that date, so the
--      salary falls back to the previous winning 'set'. effective_to is the day
--      before the next winning 'set' date (NULL = still current).
CREATE VIEW public.v_employee_compensation_effective
WITH (security_invoker = true) AS
WITH winning AS (
  SELECT DISTINCT ON (c.employee_id, c.effective_from)
    c.id, c.business_id, c.employee_id, c.effective_from, c.revision, c.kind,
    c.monthly_salary, c.pay_basis, c.attendance_deductions_enabled
  FROM public.employee_compensation AS c
  ORDER BY c.employee_id, c.effective_from, c.revision DESC
)
SELECT
  w.business_id,
  w.employee_id,
  w.id AS compensation_id,
  w.revision,
  w.effective_from,
  pg_catalog.lead(w.effective_from)
    OVER (PARTITION BY w.employee_id ORDER BY w.effective_from) - 1 AS effective_to,
  w.monthly_salary,
  w.pay_basis,
  w.attendance_deductions_enabled
FROM winning AS w
WHERE w.kind = 'set';

-- 18b. Salary balances per finalized run and employee (1C section 6, 1D B1):
--      NP (0 without a line), A, EN = NP + A, P, R, N = P - R, O = EN - N.
--      Totals are exact sums: never rounded or clamped (O may be negative).
--      Status: EN < 0 or N < 0 or N > EN -> invalid_balance; EN = 0 ->
--      not_payable; EN > 0 and N = 0 -> unpaid; 0 < N < EN -> partially_paid;
--      N = EN -> paid.
CREATE VIEW public.v_payroll_employee_balances
WITH (security_invoker = true) AS
WITH keys AS (
  SELECT l.business_id, l.payroll_run_id, l.employee_id FROM public.payroll_lines AS l
  UNION
  SELECT a.business_id, a.payroll_run_id, a.employee_id FROM public.payroll_adjustments AS a
  UNION
  SELECT p.business_id, p.payroll_run_id, p.employee_id FROM public.salary_payments AS p
),
figures AS (
  SELECT
    k.business_id,
    k.payroll_run_id,
    r.period_month,
    k.employee_id,
    COALESCE((SELECT l.net_payable FROM public.payroll_lines AS l
               WHERE l.payroll_run_id = k.payroll_run_id
                 AND l.employee_id = k.employee_id
                 AND l.business_id = k.business_id), 0)::numeric(12,2) AS net_payable,
    COALESCE((SELECT pg_catalog.sum(a.amount) FROM public.payroll_adjustments AS a
               WHERE a.payroll_run_id = k.payroll_run_id
                 AND a.employee_id = k.employee_id
                 AND a.business_id = k.business_id), 0) AS adjustments_total,
    COALESCE((SELECT pg_catalog.sum(p.amount) FROM public.salary_payments AS p
               WHERE p.payroll_run_id = k.payroll_run_id
                 AND p.employee_id = k.employee_id
                 AND p.business_id = k.business_id), 0) AS paid_total,
    COALESCE((SELECT pg_catalog.sum(v.amount)
                FROM public.salary_payment_reversals AS v
                JOIN public.salary_payments AS p
                  ON p.id = v.salary_payment_id AND p.business_id = v.business_id
               WHERE p.payroll_run_id = k.payroll_run_id
                 AND p.employee_id = k.employee_id
                 AND p.business_id = k.business_id), 0) AS reversed_total
  FROM keys AS k
  JOIN public.payroll_runs AS r
    ON r.id = k.payroll_run_id AND r.business_id = k.business_id
  WHERE r.status = 'finalized'
)
SELECT
  f.business_id,
  f.payroll_run_id,
  f.period_month,
  f.employee_id,
  f.net_payable,
  f.adjustments_total,
  f.net_payable + f.adjustments_total AS entitlement,
  f.paid_total,
  f.reversed_total,
  f.paid_total - f.reversed_total AS net_paid,
  f.net_payable + f.adjustments_total - (f.paid_total - f.reversed_total) AS outstanding,
  -- EN = net_payable + adjustments_total; N = paid_total - reversed_total.
  -- The design requires 0 <= N <= EN. Any state breaking it is reported as
  -- invalid_balance first, so it can never be labelled paid. The five
  -- branches cover every value, so there is no ELSE.
  CASE
    WHEN f.net_payable + f.adjustments_total < 0
      OR f.paid_total - f.reversed_total < 0
      OR f.paid_total - f.reversed_total > f.net_payable + f.adjustments_total THEN 'invalid_balance'
    WHEN f.net_payable + f.adjustments_total = 0 THEN 'not_payable'
    WHEN f.net_payable + f.adjustments_total > 0
     AND f.paid_total - f.reversed_total = 0 THEN 'unpaid'
    WHEN f.paid_total - f.reversed_total > 0
     AND f.paid_total - f.reversed_total < f.net_payable + f.adjustments_total THEN 'partially_paid'
    WHEN f.paid_total - f.reversed_total = f.net_payable + f.adjustments_total THEN 'paid'
  END AS payment_status
FROM figures AS f;

-- 18c. Expense and claim balances (1C section 7, 1D B3/B4). Refunds and
--      reimbursement figures count only active (not voided) refunds; payment
--      status is derived, never stored.
CREATE VIEW public.v_staff_expense_balances
WITH (security_invoker = true) AS
WITH sums AS (
  SELECT
    e.id,
    COALESCE((SELECT pg_catalog.sum(f.amount) FROM public.business_expense_refunds AS f
               WHERE f.staff_expense_id = e.id
                 AND f.business_id = e.business_id
                 AND f.voided_at IS NULL), 0) AS refunded_total,
    COALESCE((SELECT pg_catalog.sum(p.amount) FROM public.reimbursement_payments AS p
               WHERE p.staff_expense_id = e.id
                 AND p.business_id = e.business_id), 0) AS reimbursed_total,
    COALESCE((SELECT pg_catalog.sum(v.amount)
                FROM public.reimbursement_payment_reversals AS v
                JOIN public.reimbursement_payments AS p
                  ON p.id = v.reimbursement_payment_id AND p.business_id = v.business_id
               WHERE p.staff_expense_id = e.id
                 AND p.business_id = e.business_id), 0) AS reimbursement_reversed_total
  FROM public.staff_expenses AS e
)
SELECT
  e.id AS staff_expense_id,
  e.business_id,
  e.expense_number,
  e.employee_id,
  e.category,
  e.funding,
  e.approval_status,
  e.recognition_date,
  e.amount,
  e.approved_amount,
  (e.voided_at IS NOT NULL) AS is_voided,
  s.refunded_total,
  -- NULL for claims; 0 for a voided business-paid expense (a voided entry
  -- never happened, 1D B3); amount less active refunds otherwise. amount,
  -- refunded_total and is_voided stay visible as the record.
  CASE
    WHEN e.funding <> 'business_paid' THEN NULL
    WHEN e.voided_at IS NOT NULL THEN 0
    ELSE e.amount - s.refunded_total
  END AS net_business_paid,
  s.reimbursed_total,
  s.reimbursement_reversed_total,
  s.reimbursed_total - s.reimbursement_reversed_total AS net_reimbursed,
  CASE WHEN e.approval_status = 'approved' AND e.voided_at IS NULL
    THEN e.approved_amount - (s.reimbursed_total - s.reimbursement_reversed_total)
    ELSE 0 END AS reimbursement_outstanding,
  CASE
    WHEN e.funding = 'business_paid'
      OR e.voided_at IS NOT NULL
      OR e.approval_status IN ('rejected', 'withdrawn') THEN 'not_payable'
    WHEN e.approval_status = 'pending' THEN 'awaiting_approval'
    WHEN s.reimbursed_total - s.reimbursement_reversed_total <= 0 THEN 'unpaid'
    WHEN s.reimbursed_total - s.reimbursement_reversed_total < e.approved_amount THEN 'partially_paid'
    ELSE 'paid'
  END AS payment_status
FROM public.staff_expenses AS e
JOIN sums AS s ON s.id = e.id;

-- 18d. Absence conflicts (1D B5): the latest mark for a day is absent_unpaid
--      while an active attendance entry (open shifts included) overlaps that
--      day, 00:00 to 24:00 Asia/Kolkata. One row per conflicting entry.
CREATE VIEW public.v_attendance_day_conflicts
WITH (security_invoker = true) AS
WITH latest AS (
  SELECT DISTINCT ON (m.employee_id, m.work_date)
    m.id, m.business_id, m.employee_id, m.work_date, m.revision, m.mark
  FROM public.attendance_day_marks AS m
  ORDER BY m.employee_id, m.work_date, m.revision DESC
)
SELECT
  l.business_id,
  l.employee_id,
  l.work_date,
  l.id AS day_mark_id,
  l.revision AS mark_revision,
  a.id AS attendance_entry_id,
  a.started_at,
  a.ended_at
FROM latest AS l
JOIN public.attendance_entries AS a
  ON a.employee_id = l.employee_id
 AND a.business_id = l.business_id
 AND a.status = 'active'
 AND a.period OPERATOR(pg_catalog.&&) pg_catalog.tstzrange(
       (l.work_date::timestamp AT TIME ZONE 'Asia/Kolkata'),
       ((l.work_date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'),
       '[)')
WHERE l.mark = 'absent_unpaid';

-- View privileges: remove everything (including Supabase default privileges),
-- then read-only access for authenticated only (1D A1).
REVOKE ALL ON TABLE
  public.v_employee_compensation_effective,
  public.v_payroll_employee_balances,
  public.v_staff_expense_balances,
  public.v_attendance_day_conflicts
FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT ON TABLE
  public.v_employee_compensation_effective,
  public.v_payroll_employee_balances,
  public.v_staff_expense_balances,
  public.v_attendance_day_conflicts
TO authenticated;

-- =============================================================================
-- SECTION 2 (P3-3a): security foundation (0A B2/B3 and C, 1D A1-A4, G7).
--   19. owner-only SELECT policies on tables 2-15 (none on the counters table)
--   20. internal helpers (_stage10_*): caller check and lock order, numbers,
--       ledger sequence, idempotency check, standard errors, and the
--       user-reference comparison used by the guard triggers
--   21. guard triggers: one shape-based trigger function per table
--
-- Every function here is owned by postgres, has search_path = '' and has
-- EXECUTE revoked from PUBLIC, anon, authenticated and service_role. Nothing is
-- granted, so no client role can call any of them. The public write functions
-- (P3-4 onward) are the only intended callers of the helpers.
--
-- The triggers check the SHAPE of each change, not who makes it (0A C). A
-- write function runs as postgres, so a direct write by postgres is held to
-- the same shapes; postgres is not blocked in general (it can still TRUNCATE,
-- disable triggers or change the schema: decision D6).
--
-- NOT here: the public write functions (P3-4 to P3-9) and the business-archive
-- anonymization trigger (P3-9).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 19. Owner-only read policies (1D A1). Read only; there are no INSERT,
--     UPDATE or DELETE policies, so RLS also refuses every direct write.
--     is_business_owner (migration 002) requires a signed-in retailer who owns
--     the business, and an active business; archived businesses are always
--     inactive, so their rows are hidden.
-- -----------------------------------------------------------------------------
CREATE POLICY employees_select_own ON public.employees
  FOR SELECT TO authenticated USING (public.is_business_owner(business_id));
CREATE POLICY employee_compensation_select_own ON public.employee_compensation
  FOR SELECT TO authenticated USING (public.is_business_owner(business_id));
CREATE POLICY attendance_entries_select_own ON public.attendance_entries
  FOR SELECT TO authenticated USING (public.is_business_owner(business_id));
CREATE POLICY attendance_day_marks_select_own ON public.attendance_day_marks
  FOR SELECT TO authenticated USING (public.is_business_owner(business_id));
CREATE POLICY payroll_runs_select_own ON public.payroll_runs
  FOR SELECT TO authenticated USING (public.is_business_owner(business_id));
CREATE POLICY payroll_lines_select_own ON public.payroll_lines
  FOR SELECT TO authenticated USING (public.is_business_owner(business_id));
CREATE POLICY payroll_line_segments_select_own ON public.payroll_line_segments
  FOR SELECT TO authenticated USING (public.is_business_owner(business_id));
CREATE POLICY payroll_adjustments_select_own ON public.payroll_adjustments
  FOR SELECT TO authenticated USING (public.is_business_owner(business_id));
CREATE POLICY salary_payments_select_own ON public.salary_payments
  FOR SELECT TO authenticated USING (public.is_business_owner(business_id));
CREATE POLICY salary_payment_reversals_select_own ON public.salary_payment_reversals
  FOR SELECT TO authenticated USING (public.is_business_owner(business_id));
CREATE POLICY staff_expenses_select_own ON public.staff_expenses
  FOR SELECT TO authenticated USING (public.is_business_owner(business_id));
CREATE POLICY business_expense_refunds_select_own ON public.business_expense_refunds
  FOR SELECT TO authenticated USING (public.is_business_owner(business_id));
CREATE POLICY reimbursement_payments_select_own ON public.reimbursement_payments
  FOR SELECT TO authenticated USING (public.is_business_owner(business_id));
CREATE POLICY reimbursement_payment_reversals_select_own ON public.reimbursement_payment_reversals
  FOR SELECT TO authenticated USING (public.is_business_owner(business_id));

-- -----------------------------------------------------------------------------
-- 20. Internal helpers. Owner postgres, SECURITY DEFINER, search_path = '',
--     lock_timeout = '5s'; EXECUTE revoked from everyone (service_role too).
--
--     Call order (1D C): a write function calls _stage10_begin first, then
--     the numbering helpers. PostgreSQL cannot check from inside a function
--     that the caller already holds a row lock, so this order is NOT verified
--     at run time. It is kept by structure: only postgres (and the
--     postgres-owned write functions added from P3-4) can execute these
--     helpers, and each write function's body follows the order. The counter
--     UPDATE itself also takes the row lock, so two increments for the same
--     business can never interleave.
-- -----------------------------------------------------------------------------

-- 20a. Standard error with a HINT (0A error codes). Unknown codes or hints are
--      refused, so a typo in a later function fails loudly instead of sending
--      the app an unexpected error.
CREATE FUNCTION public._stage10_fail(p_sqlstate text, p_hint text, p_message text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
BEGIN
  IF p_sqlstate IS NULL
     OR p_sqlstate NOT IN ('42501', '22023', '23P01', '55P03') THEN
    RAISE EXCEPTION 'Stage 10 internal error: unknown error code %', COALESCE(p_sqlstate, 'NULL');
  END IF;
  IF p_hint IS NULL
     OR p_hint NOT IN (
       'access_denied', 'idempotency_key_conflict', 'state_conflict', 'period_finalized',
       'exceeds_outstanding', 'overlap', 'stale_draft', 'not_approved',
       'has_unreversed_payments', 'pending_claims', 'conflicts_with_absence_mark'
     ) THEN
    RAISE EXCEPTION 'Stage 10 internal error: unknown error hint %', COALESCE(p_hint, 'NULL');
  END IF;
  IF p_message IS NULL OR p_message = '' THEN
    RAISE EXCEPTION 'Stage 10 internal error: empty error message';
  END IF;
  RAISE EXCEPTION USING ERRCODE = p_sqlstate, MESSAGE = p_message, HINT = p_hint;
END;
$fn$;

-- 20b. Caller check and the approved lock order (1D C, the same order as
--      record_sale in migration 004):
--        1. the caller's profile FOR SHARE (must be a retailer);
--           unlike KEY SHARE, this also blocks non-key role updates;
--        2. the business FOR SHARE (owned by the caller, active, not archived);
--        3. the counters row FOR UPDATE (created on first use).
--      Every refusal is 42501 'Business not found or access denied.' with
--      HINT access_denied, so a caller cannot tell another owner's business
--      from a missing one. Returns the caller's user id.
CREATE FUNCTION public._stage10_begin(p_business_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_role text;
BEGIN
  IF v_uid IS NULL OR p_business_id IS NULL THEN
    PERFORM public._stage10_fail('42501', 'access_denied', 'Business not found or access denied.');
  END IF;

  SELECT pr.role
  INTO v_role
  FROM public.profiles AS pr
  WHERE pr.id = v_uid
  FOR SHARE;

  IF v_role IS DISTINCT FROM 'retailer' THEN
    PERFORM public._stage10_fail('42501', 'access_denied', 'Business not found or access denied.');
  END IF;

  PERFORM 1
  FROM public.businesses AS b
  WHERE b.id = p_business_id
    AND b.owner_user_id = v_uid
    AND b.is_active = true
    AND b.archived_at IS NULL
  FOR SHARE;

  IF NOT FOUND THEN
    PERFORM public._stage10_fail('42501', 'access_denied', 'Business not found or access denied.');
  END IF;

  INSERT INTO public.business_staff_counters (business_id)
  VALUES (p_business_id)
  ON CONFLICT (business_id) DO NOTHING;

  PERFORM 1
  FROM public.business_staff_counters AS c
  WHERE c.business_id = p_business_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Stage 10 internal error: counters row missing after insert';
  END IF;

  RETURN v_uid;
END;
$fn$;

-- 20c. Next document number (EMP, PAY, REV, EXP, ERF, RMB, RRV). The increment
--      is an ordinary UPDATE inside the caller's transaction: it is kept when
--      that transaction commits and undone when it rolls back (so a number
--      abandoned by a rollback is reused, 1E A1). No sequence is used.
--      Format: prefix || lpad(seq, 6, '0') below 1,000,000, then plain digits
--      (the same rule as the tables' CHECK constraints).
CREATE FUNCTION public._stage10_next_number(
  p_business_id uuid,
  p_prefix text,
  OUT o_seq bigint,
  OUT o_number text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
BEGIN
  IF p_prefix = 'EMP' THEN
    UPDATE public.business_staff_counters AS c
    SET last_employee_seq = c.last_employee_seq + 1, updated_at = pg_catalog.now()
    WHERE c.business_id = p_business_id
    RETURNING c.last_employee_seq INTO o_seq;
  ELSIF p_prefix = 'PAY' THEN
    UPDATE public.business_staff_counters AS c
    SET last_salary_payment_seq = c.last_salary_payment_seq + 1, updated_at = pg_catalog.now()
    WHERE c.business_id = p_business_id
    RETURNING c.last_salary_payment_seq INTO o_seq;
  ELSIF p_prefix = 'REV' THEN
    UPDATE public.business_staff_counters AS c
    SET last_salary_reversal_seq = c.last_salary_reversal_seq + 1, updated_at = pg_catalog.now()
    WHERE c.business_id = p_business_id
    RETURNING c.last_salary_reversal_seq INTO o_seq;
  ELSIF p_prefix = 'EXP' THEN
    UPDATE public.business_staff_counters AS c
    SET last_expense_seq = c.last_expense_seq + 1, updated_at = pg_catalog.now()
    WHERE c.business_id = p_business_id
    RETURNING c.last_expense_seq INTO o_seq;
  ELSIF p_prefix = 'ERF' THEN
    UPDATE public.business_staff_counters AS c
    SET last_expense_refund_seq = c.last_expense_refund_seq + 1, updated_at = pg_catalog.now()
    WHERE c.business_id = p_business_id
    RETURNING c.last_expense_refund_seq INTO o_seq;
  ELSIF p_prefix = 'RMB' THEN
    UPDATE public.business_staff_counters AS c
    SET last_reimbursement_seq = c.last_reimbursement_seq + 1, updated_at = pg_catalog.now()
    WHERE c.business_id = p_business_id
    RETURNING c.last_reimbursement_seq INTO o_seq;
  ELSIF p_prefix = 'RRV' THEN
    UPDATE public.business_staff_counters AS c
    SET last_reimbursement_reversal_seq = c.last_reimbursement_reversal_seq + 1,
        updated_at = pg_catalog.now()
    WHERE c.business_id = p_business_id
    RETURNING c.last_reimbursement_reversal_seq INTO o_seq;
  ELSE
    RAISE EXCEPTION 'Stage 10 internal error: unknown number prefix %', COALESCE(p_prefix, 'NULL');
  END IF;

  IF o_seq IS NULL THEN
    RAISE EXCEPTION 'Stage 10 internal error: no counters row; _stage10_begin must run first';
  END IF;

  o_number := p_prefix || '-' || CASE WHEN o_seq < 1000000
    THEN pg_catalog.lpad(o_seq::text, 6, '0') ELSE o_seq::text END;
END;
$fn$;

-- 20d. Next ledger (watermark) sequence: every write function calls this
--      exactly once (0A B2). Same transactional behaviour as 20c.
CREATE FUNCTION public._stage10_next_ledger_seq(p_business_id uuid)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
DECLARE
  v_seq bigint;
BEGIN
  UPDATE public.business_staff_counters AS c
  SET last_ledger_seq = c.last_ledger_seq + 1, updated_at = pg_catalog.now()
  WHERE c.business_id = p_business_id
  RETURNING c.last_ledger_seq INTO v_seq;

  IF v_seq IS NULL THEN
    RAISE EXCEPTION 'Stage 10 internal error: no counters row; _stage10_begin must run first';
  END IF;

  RETURN v_seq;
END;
$fn$;

-- 20e. Idempotency check (key retries, 1D). The write function looks up its
--      own table by (business_id, idempotency_key) and passes the stored
--      fingerprint (NULL when no row was found):
--        NULL stored          -> false (a new request: go ahead and write);
--        same fingerprint     -> true  (a replay: return the stored result);
--        different fingerprint-> 22023, HINT idempotency_key_conflict.
CREATE FUNCTION public._stage10_idempotency_check(p_stored_fingerprint text, p_fingerprint text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
BEGIN
  IF p_fingerprint IS NULL OR p_fingerprint !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Stage 10 internal error: invalid request fingerprint';
  END IF;
  IF p_stored_fingerprint IS NULL THEN
    RETURN false;
  END IF;
  IF p_stored_fingerprint = p_fingerprint THEN
    RETURN true;
  END IF;
  PERFORM public._stage10_fail('22023', 'idempotency_key_conflict',
    'This idempotency key was already used for a different request.');
  RETURN false;
END;
$fn$;

-- 20f. User-reference exemption used by every guard trigger (0A G7, the
--      generalized prevent_sales_mutation rule). True only when:
--        - every listed column exists in the row;
--        - each listed column is unchanged or goes from a value to NULL;
--        - at least one of them goes to NULL;
--        - nothing else in the row changes.
--      Pure comparison with the same private execution settings as 20a-e.
CREATE FUNCTION public._stage10_only_refs_cleared(p_old jsonb, p_new jsonb, p_refs text[])
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
DECLARE
  v_ref text;
  v_cleared integer := 0;
BEGIN
  IF p_old IS NULL OR p_new IS NULL OR p_refs IS NULL OR pg_catalog.cardinality(p_refs) = 0 THEN
    RETURN false;
  END IF;
  IF (p_new - p_refs) IS DISTINCT FROM (p_old - p_refs) THEN
    RETURN false;
  END IF;
  FOREACH v_ref IN ARRAY p_refs LOOP
    IF v_ref IS NULL OR NOT (p_old ? v_ref) OR NOT (p_new ? v_ref) THEN
      RETURN false;
    END IF;
    IF (p_new -> v_ref) = (p_old -> v_ref) THEN
      CONTINUE;
    END IF;
    IF (p_old ->> v_ref) IS NOT NULL AND (p_new ->> v_ref) IS NULL THEN
      v_cleared := v_cleared + 1;
    ELSE
      RETURN false;
    END IF;
  END LOOP;
  RETURN v_cleared > 0;
END;
$fn$;

ALTER FUNCTION public._stage10_fail(text, text, text) OWNER TO postgres;
ALTER FUNCTION public._stage10_begin(uuid) OWNER TO postgres;
ALTER FUNCTION public._stage10_next_number(uuid, text) OWNER TO postgres;
ALTER FUNCTION public._stage10_next_ledger_seq(uuid) OWNER TO postgres;
ALTER FUNCTION public._stage10_idempotency_check(text, text) OWNER TO postgres;
ALTER FUNCTION public._stage10_only_refs_cleared(jsonb, jsonb, text[]) OWNER TO postgres;

REVOKE ALL ON FUNCTION public._stage10_fail(text, text, text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._stage10_begin(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._stage10_next_number(uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._stage10_next_ledger_seq(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._stage10_idempotency_check(text, text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._stage10_only_refs_cleared(jsonb, jsonb, text[])
  FROM PUBLIC, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 21. Guard triggers (0A B2, 1D A4, G7). One ordinary (not SECURITY DEFINER,
--     decision D2) trigger function per table, owner postgres, search_path '',
--     EXECUTE revoked from everyone. No role check and no bypass setting.
--
--     How a change is judged: the new row is compared with the old row after
--     removing the fields a rule allows to change (to_jsonb(row) - fields);
--     the allowed fields must also hold allowed values. Anything else is
--     refused with 42501 and HINT immutable_change. Every rule also allows the
--     user-reference exemption (20f). Deletes are refused except where noted.
--     The table CHECK constraints still apply on top of these rules.
-- -----------------------------------------------------------------------------

-- 21.1 business_staff_counters: each counter only goes up; updated_at may
--      change; business_id is fixed; never deleted. (Inserted on demand.)
CREATE FUNCTION public._stage10_guard_business_staff_counters()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
DECLARE
  v_counters text[] := ARRAY[
    'last_employee_seq', 'last_salary_payment_seq', 'last_salary_reversal_seq',
    'last_expense_seq', 'last_expense_refund_seq', 'last_reimbursement_seq',
    'last_reimbursement_reversal_seq', 'last_ledger_seq', 'updated_at'
  ];
BEGIN
  IF TG_OP = 'UPDATE'
     AND (pg_catalog.to_jsonb(NEW) - v_counters) = (pg_catalog.to_jsonb(OLD) - v_counters)
     AND NEW.last_employee_seq >= OLD.last_employee_seq
     AND NEW.last_salary_payment_seq >= OLD.last_salary_payment_seq
     AND NEW.last_salary_reversal_seq >= OLD.last_salary_reversal_seq
     AND NEW.last_expense_seq >= OLD.last_expense_seq
     AND NEW.last_expense_refund_seq >= OLD.last_expense_refund_seq
     AND NEW.last_reimbursement_seq >= OLD.last_reimbursement_seq
     AND NEW.last_reimbursement_reversal_seq >= OLD.last_reimbursement_reversal_seq
     AND NEW.last_ledger_seq >= OLD.last_ledger_seq THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'business_staff_counters: % refused (counters only go up; rows are never deleted).', TG_OP
    USING ERRCODE = '42501', HINT = 'immutable_change';
END;
$fn$;

-- 21.2 employees: details; deactivation once; anonymization once (exact A4
--      shape, status unchanged); user references; never deleted.
CREATE FUNCTION public._stage10_guard_employees()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
-- Fail closed if a writer subject to RLS could silently miss payroll rows.
SET row_security = off
AS $fn$
DECLARE
  v_old jsonb;
  v_new jsonb;
BEGIN
  -- The AFTER binding fires only for a validated false -> true transition.
  -- A failure here aborts the employee change and every line update together.
  IF TG_WHEN = 'AFTER' THEN
    -- Only fresh statement snapshots are supported, including when other
    -- payroll writers use a different isolation level. A rejection aborts
    -- the employee statement before any payroll locks or writes below.
    IF pg_catalog.current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
      RAISE EXCEPTION 'Employee anonymization requires Read Committed isolation (current: %)',
        pg_catalog.current_setting('transaction_isolation')
        USING ERRCODE = '0A000';
    END IF;

    -- The employee is already locked. Never wait on an inverted parent/child
    -- lock order. Retrying 55P03 must restart the entire caller transaction.
    PERFORM r.id
    FROM public.payroll_runs AS r
    JOIN public.payroll_lines AS l
      ON l.payroll_run_id = r.id AND l.business_id = r.business_id
    WHERE l.business_id = NEW.business_id AND l.employee_id = NEW.id
      AND NOT l.name_anonymized
    ORDER BY r.id
    FOR SHARE OF r NOWAIT;

    PERFORM l.id
    FROM public.payroll_lines AS l
    WHERE l.business_id = NEW.business_id AND l.employee_id = NEW.id
      AND NOT l.name_anonymized
    ORDER BY l.id
    FOR UPDATE OF l NOWAIT;

    -- Keep the ordinary payroll guard active, including on finalized runs.
    UPDATE public.payroll_lines AS l
    SET employee_name_snapshot = 'Former employee', name_anonymized = true
    WHERE l.business_id = NEW.business_id AND l.employee_id = NEW.id
      AND NOT l.name_anonymized;

    IF EXISTS (
      SELECT 1 FROM public.payroll_lines AS l
      WHERE l.business_id = NEW.business_id AND l.employee_id = NEW.id
        AND (NOT l.name_anonymized OR l.employee_name_snapshot <> 'Former employee')
    ) THEN
      RAISE EXCEPTION 'Employee anonymization left an unmasked payroll line'
        USING ERRCODE = '42501', HINT = 'immutable_change';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    v_old := pg_catalog.to_jsonb(OLD);
    v_new := pg_catalog.to_jsonb(NEW);

    IF public._stage10_only_refs_cleared(v_old, v_new, ARRAY['created_by', 'anonymized_by']) THEN
      RETURN NEW;
    END IF;

    -- Details: never after anonymization (personal fields stay cleared).
    IF NOT OLD.is_anonymized
       AND (v_new - ARRAY['full_name', 'phone', 'designation', 'updated_at'])
         = (v_old - ARRAY['full_name', 'phone', 'designation', 'updated_at']) THEN
      RETURN NEW;
    END IF;

    -- Deactivation, once: active -> inactive.
    IF OLD.status = 'active' AND NEW.status = 'inactive'
       AND OLD.deactivated_on IS NULL AND NEW.deactivated_on IS NOT NULL
       AND OLD.deactivated_seq IS NULL AND NEW.deactivated_seq IS NOT NULL
       AND (v_new - ARRAY['status', 'deactivated_on', 'deactivation_reason', 'deactivated_seq', 'updated_at'])
         = (v_old - ARRAY['status', 'deactivated_on', 'deactivation_reason', 'deactivated_seq', 'updated_at']) THEN
      RETURN NEW;
    END IF;

    -- Anonymization, once (1D A4): exactly these six fields, these values.
    IF NOT OLD.is_anonymized AND NEW.is_anonymized
       AND OLD.anonymized_at IS NULL AND NEW.anonymized_at IS NOT NULL
       AND NEW.full_name = 'Former employee'
       AND NEW.phone IS NULL
       AND NEW.deactivation_reason IS NULL
       AND (v_new - ARRAY['full_name', 'phone', 'deactivation_reason', 'is_anonymized', 'anonymized_at', 'anonymized_by'])
         = (v_old - ARRAY['full_name', 'phone', 'deactivation_reason', 'is_anonymized', 'anonymized_at', 'anonymized_by']) THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'employees: % refused (only the approved changes; rows are never deleted).', TG_OP
    USING ERRCODE = '42501', HINT = 'immutable_change';
END;
$fn$;

-- 21.3 employee_compensation: append-only; user references only.
CREATE FUNCTION public._stage10_guard_employee_compensation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
BEGIN
  IF TG_OP = 'UPDATE'
     AND public._stage10_only_refs_cleared(pg_catalog.to_jsonb(OLD), pg_catalog.to_jsonb(NEW), ARRAY['created_by']) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'employee_compensation is append-only: % refused.', TG_OP
    USING ERRCODE = '42501', HINT = 'immutable_change';
END;
$fn$;

-- 21.4 attendance_entries: close once; void once; user references; never
--      deleted. The generated column period is left out of the comparison
--      (decision D4); its inputs started_at and ended_at are compared.
CREATE FUNCTION public._stage10_guard_attendance_entries()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
DECLARE
  v_old jsonb;
  v_new jsonb;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    v_old := pg_catalog.to_jsonb(OLD) - 'period';
    v_new := pg_catalog.to_jsonb(NEW) - 'period';

    IF public._stage10_only_refs_cleared(v_old, v_new, ARRAY['created_by', 'closed_by', 'voided_by']) THEN
      RETURN NEW;
    END IF;

    -- Close, once: an open active entry gets its end and close fields.
    IF OLD.status = 'active' AND NEW.status = 'active'
       AND OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL
       AND OLD.closed_at IS NULL AND NEW.closed_at IS NOT NULL
       AND OLD.closed_seq IS NULL AND NEW.closed_seq IS NOT NULL
       AND (v_new - ARRAY['ended_at', 'closed_at', 'closed_by', 'closed_seq'])
         = (v_old - ARRAY['ended_at', 'closed_at', 'closed_by', 'closed_seq']) THEN
      RETURN NEW;
    END IF;

    -- Void, once: active -> voided with the void fields.
    IF OLD.status = 'active' AND NEW.status = 'voided'
       AND OLD.voided_at IS NULL AND NEW.voided_at IS NOT NULL
       AND OLD.voided_seq IS NULL AND NEW.voided_seq IS NOT NULL
       AND (v_new - ARRAY['status', 'voided_at', 'voided_by', 'voided_seq', 'void_reason'])
         = (v_old - ARRAY['status', 'voided_at', 'voided_by', 'voided_seq', 'void_reason']) THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'attendance_entries: % refused (close once, void once; rows are never deleted).', TG_OP
    USING ERRCODE = '42501', HINT = 'immutable_change';
END;
$fn$;

-- 21.5 attendance_day_marks: append-only; user references only.
CREATE FUNCTION public._stage10_guard_attendance_day_marks()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
BEGIN
  IF TG_OP = 'UPDATE'
     AND public._stage10_only_refs_cleared(pg_catalog.to_jsonb(OLD), pg_catalog.to_jsonb(NEW), ARRAY['created_by']) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'attendance_day_marks is append-only: % refused.', TG_OP
    USING ERRCODE = '42501', HINT = 'immutable_change';
END;
$fn$;

-- 21.6 payroll_runs: draft recalculation; draft -> finalized once; a draft
--      can be deleted; finalized: user references only, never deleted.
CREATE FUNCTION public._stage10_guard_payroll_runs()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
DECLARE
  v_old jsonb;
  v_new jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'draft' THEN
      RETURN OLD;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    v_old := pg_catalog.to_jsonb(OLD);
    v_new := pg_catalog.to_jsonb(NEW);

    IF public._stage10_only_refs_cleared(v_old, v_new, ARRAY['finalized_by']) THEN
      RETURN NEW;
    END IF;

    -- Recalculation of a draft.
    IF OLD.status = 'draft' AND NEW.status = 'draft'
       AND (v_new - ARRAY['calculation_version', 'fingerprint', 'employee_count', 'total_base',
                          'total_deductions', 'total_net_payable', 'computed_at'])
         = (v_old - ARRAY['calculation_version', 'fingerprint', 'employee_count', 'total_base',
                          'total_deductions', 'total_net_payable', 'computed_at']) THEN
      RETURN NEW;
    END IF;

    -- Finalize, once.
    IF OLD.status = 'draft' AND NEW.status = 'finalized'
       AND OLD.finalized_at IS NULL AND NEW.finalized_at IS NOT NULL
       AND OLD.finalized_seq IS NULL AND NEW.finalized_seq IS NOT NULL
       AND (v_new - ARRAY['status', 'finalized_at', 'finalized_by', 'finalized_seq'])
         = (v_old - ARRAY['status', 'finalized_at', 'finalized_by', 'finalized_seq']) THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'payroll_runs: % refused (drafts change or are deleted; finalized runs are fixed).', TG_OP
    USING ERRCODE = '42501', HINT = 'immutable_change';
END;
$fn$;

-- 21.7 payroll_lines: insert, update or delete only while the parent run is
--      a draft (the line's id, business, run and employee never change);
--      finalized: only the anonymization shape. Lock the run through the end
--      of the transaction, including for segments. Future writers must still
--      call _stage10_begin before reading or calculating payroll totals.
CREATE FUNCTION public._stage10_guard_payroll_lines()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
DECLARE
  v_run_status text;
  v_employee_anonymized boolean;
  v_line public.payroll_lines%ROWTYPE;
  v_old jsonb;
  v_new jsonb;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_line := NEW;
  ELSE
    v_line := OLD;
  END IF;

  SELECT r.status INTO v_run_status
  FROM public.payroll_runs AS r
  WHERE r.id = v_line.payroll_run_id AND r.business_id = v_line.business_id
  FOR SHARE OF r;

  IF v_run_status = 'draft' THEN
    -- Keep the privacy decision stable until the draft change finishes.
    SELECT e.is_anonymized INTO v_employee_anonymized
    FROM public.employees AS e
    WHERE e.id = v_line.employee_id AND e.business_id = v_line.business_id
    FOR SHARE OF e NOWAIT;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'payroll_lines: employee missing from business'
        USING ERRCODE = '42501', HINT = 'immutable_change';
    END IF;
    IF TG_OP = 'DELETE' THEN
      -- A masked line may be the only record of masking until the employee
      -- is anonymized. Do not discard that marker during a rebuild.
      IF NOT OLD.name_anonymized OR v_employee_anonymized THEN
        RETURN OLD;
      END IF;
    ELSIF v_employee_anonymized AND
          (NEW.name_anonymized IS DISTINCT FROM true OR
           NEW.employee_name_snapshot IS DISTINCT FROM 'Former employee') THEN
      RAISE EXCEPTION 'payroll_lines: anonymized employee requires a masked snapshot'
        USING ERRCODE = '42501', HINT = 'immutable_change';
    ELSIF TG_OP = 'INSERT' THEN
      RETURN NEW;
    ELSIF NEW.id = OLD.id AND NEW.business_id = OLD.business_id
       AND NEW.payroll_run_id = OLD.payroll_run_id AND NEW.employee_id = OLD.employee_id
       AND NEW.name_anonymized = OLD.name_anonymized
       AND (NOT OLD.name_anonymized OR NEW.employee_name_snapshot = OLD.employee_name_snapshot) THEN
      RETURN NEW;
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    v_old := pg_catalog.to_jsonb(OLD);
    v_new := pg_catalog.to_jsonb(NEW);
    IF v_run_status IN ('draft', 'finalized')
       AND NOT OLD.name_anonymized AND NEW.name_anonymized
       AND NEW.employee_name_snapshot = 'Former employee'
       AND (v_new - ARRAY['employee_name_snapshot', 'name_anonymized'])
         = (v_old - ARRAY['employee_name_snapshot', 'name_anonymized']) THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'payroll_lines: % refused (only while the run is a draft; finalized lines allow only anonymization).', TG_OP
    USING ERRCODE = '42501', HINT = 'immutable_change';
END;
$fn$;

-- 21.8 payroll_line_segments: insert, update or delete only while the parent
--      run (found through the line) is a draft; the segment's id, business,
--      line and employee never change; finalized: no change at all.
CREATE FUNCTION public._stage10_guard_payroll_line_segments()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
DECLARE
  v_run_status text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT r.status INTO v_run_status
    FROM public.payroll_lines AS l
    JOIN public.payroll_runs AS r ON r.id = l.payroll_run_id AND r.business_id = l.business_id
    WHERE l.id = NEW.payroll_line_id AND l.business_id = NEW.business_id
    FOR SHARE OF r;
    IF v_run_status = 'draft' THEN
      RETURN NEW;
    END IF;
  ELSIF TG_OP = 'DELETE' THEN
    SELECT r.status INTO v_run_status
    FROM public.payroll_lines AS l
    JOIN public.payroll_runs AS r ON r.id = l.payroll_run_id AND r.business_id = l.business_id
    WHERE l.id = OLD.payroll_line_id AND l.business_id = OLD.business_id
    FOR SHARE OF r;
    IF v_run_status = 'draft' THEN
      RETURN OLD;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    SELECT r.status INTO v_run_status
    FROM public.payroll_lines AS l
    JOIN public.payroll_runs AS r ON r.id = l.payroll_run_id AND r.business_id = l.business_id
    WHERE l.id = OLD.payroll_line_id AND l.business_id = OLD.business_id
    FOR SHARE OF r;
    IF v_run_status = 'draft'
       AND NEW.id = OLD.id AND NEW.business_id = OLD.business_id
       AND NEW.payroll_line_id = OLD.payroll_line_id AND NEW.employee_id = OLD.employee_id THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'payroll_line_segments: % refused (only while the run is a draft).', TG_OP
    USING ERRCODE = '42501', HINT = 'immutable_change';
END;
$fn$;

-- 21.9 payroll_adjustments: append-only; user references only.
CREATE FUNCTION public._stage10_guard_payroll_adjustments()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
BEGIN
  IF TG_OP = 'UPDATE'
     AND public._stage10_only_refs_cleared(pg_catalog.to_jsonb(OLD), pg_catalog.to_jsonb(NEW), ARRAY['created_by']) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'payroll_adjustments is append-only: % refused.', TG_OP
    USING ERRCODE = '42501', HINT = 'immutable_change';
END;
$fn$;

-- 21.10 salary_payments: append-only; user references only.
CREATE FUNCTION public._stage10_guard_salary_payments()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
BEGIN
  IF TG_OP = 'UPDATE'
     AND public._stage10_only_refs_cleared(pg_catalog.to_jsonb(OLD), pg_catalog.to_jsonb(NEW), ARRAY['created_by']) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'salary_payments is append-only: % refused.', TG_OP
    USING ERRCODE = '42501', HINT = 'immutable_change';
END;
$fn$;

-- 21.11 salary_payment_reversals: append-only; user references only.
CREATE FUNCTION public._stage10_guard_salary_payment_reversals()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
BEGIN
  IF TG_OP = 'UPDATE'
     AND public._stage10_only_refs_cleared(pg_catalog.to_jsonb(OLD), pg_catalog.to_jsonb(NEW), ARRAY['created_by']) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'salary_payment_reversals is append-only: % refused.', TG_OP
    USING ERRCODE = '42501', HINT = 'immutable_change';
END;
$fn$;

-- 21.12 staff_expenses: pending -> approved / rejected / withdrawn once; void
--       once; user references; never deleted.
CREATE FUNCTION public._stage10_guard_staff_expenses()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
DECLARE
  v_old jsonb;
  v_new jsonb;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    v_old := pg_catalog.to_jsonb(OLD);
    v_new := pg_catalog.to_jsonb(NEW);

    IF public._stage10_only_refs_cleared(v_old, v_new, ARRAY['created_by', 'decided_by', 'voided_by']) THEN
      RETURN NEW;
    END IF;

    -- Decide, once.
    IF OLD.approval_status = 'pending'
       AND NEW.approval_status IN ('approved', 'rejected', 'withdrawn')
       AND OLD.decided_at IS NULL AND NEW.decided_at IS NOT NULL
       AND OLD.decided_seq IS NULL AND NEW.decided_seq IS NOT NULL
       AND (v_new - ARRAY['approval_status', 'approved_amount', 'decided_at', 'decided_by',
                          'decided_seq', 'decision_note', 'updated_at'])
         = (v_old - ARRAY['approval_status', 'approved_amount', 'decided_at', 'decided_by',
                          'decided_seq', 'decision_note', 'updated_at']) THEN
      RETURN NEW;
    END IF;

    -- Void, once.
    IF OLD.voided_at IS NULL AND NEW.voided_at IS NOT NULL
       AND OLD.voided_seq IS NULL AND NEW.voided_seq IS NOT NULL
       AND (v_new - ARRAY['voided_at', 'voided_by', 'voided_seq', 'void_reason', 'updated_at'])
         = (v_old - ARRAY['voided_at', 'voided_by', 'voided_seq', 'void_reason', 'updated_at']) THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'staff_expenses: % refused (decide once, void once; rows are never deleted).', TG_OP
    USING ERRCODE = '42501', HINT = 'immutable_change';
END;
$fn$;

-- 21.13 business_expense_refunds: void once; user references; never deleted.
CREATE FUNCTION public._stage10_guard_business_expense_refunds()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
DECLARE
  v_old jsonb;
  v_new jsonb;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    v_old := pg_catalog.to_jsonb(OLD);
    v_new := pg_catalog.to_jsonb(NEW);

    IF public._stage10_only_refs_cleared(v_old, v_new, ARRAY['created_by', 'voided_by']) THEN
      RETURN NEW;
    END IF;

    IF OLD.voided_at IS NULL AND NEW.voided_at IS NOT NULL
       AND OLD.voided_seq IS NULL AND NEW.voided_seq IS NOT NULL
       AND (v_new - ARRAY['voided_at', 'voided_by', 'voided_seq', 'void_reason'])
         = (v_old - ARRAY['voided_at', 'voided_by', 'voided_seq', 'void_reason']) THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'business_expense_refunds: % refused (void once; rows are never deleted).', TG_OP
    USING ERRCODE = '42501', HINT = 'immutable_change';
END;
$fn$;

-- 21.14 reimbursement_payments: append-only; user references only.
CREATE FUNCTION public._stage10_guard_reimbursement_payments()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
BEGIN
  IF TG_OP = 'UPDATE'
     AND public._stage10_only_refs_cleared(pg_catalog.to_jsonb(OLD), pg_catalog.to_jsonb(NEW), ARRAY['created_by']) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'reimbursement_payments is append-only: % refused.', TG_OP
    USING ERRCODE = '42501', HINT = 'immutable_change';
END;
$fn$;

-- 21.15 reimbursement_payment_reversals: append-only; user references only.
CREATE FUNCTION public._stage10_guard_reimbursement_payment_reversals()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
BEGIN
  IF TG_OP = 'UPDATE'
     AND public._stage10_only_refs_cleared(pg_catalog.to_jsonb(OLD), pg_catalog.to_jsonb(NEW), ARRAY['created_by']) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'reimbursement_payment_reversals is append-only: % refused.', TG_OP
    USING ERRCODE = '42501', HINT = 'immutable_change';
END;
$fn$;

-- 21.16 Ownership and privileges of the guard functions.
ALTER FUNCTION public._stage10_guard_business_staff_counters() OWNER TO postgres;
ALTER FUNCTION public._stage10_guard_employees() OWNER TO postgres;
ALTER FUNCTION public._stage10_guard_employee_compensation() OWNER TO postgres;
ALTER FUNCTION public._stage10_guard_attendance_entries() OWNER TO postgres;
ALTER FUNCTION public._stage10_guard_attendance_day_marks() OWNER TO postgres;
ALTER FUNCTION public._stage10_guard_payroll_runs() OWNER TO postgres;
ALTER FUNCTION public._stage10_guard_payroll_lines() OWNER TO postgres;
ALTER FUNCTION public._stage10_guard_payroll_line_segments() OWNER TO postgres;
ALTER FUNCTION public._stage10_guard_payroll_adjustments() OWNER TO postgres;
ALTER FUNCTION public._stage10_guard_salary_payments() OWNER TO postgres;
ALTER FUNCTION public._stage10_guard_salary_payment_reversals() OWNER TO postgres;
ALTER FUNCTION public._stage10_guard_staff_expenses() OWNER TO postgres;
ALTER FUNCTION public._stage10_guard_business_expense_refunds() OWNER TO postgres;
ALTER FUNCTION public._stage10_guard_reimbursement_payments() OWNER TO postgres;
ALTER FUNCTION public._stage10_guard_reimbursement_payment_reversals() OWNER TO postgres;

REVOKE ALL ON FUNCTION public._stage10_guard_business_staff_counters()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._stage10_guard_employees()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._stage10_guard_employee_compensation()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._stage10_guard_attendance_entries()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._stage10_guard_attendance_day_marks()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._stage10_guard_payroll_runs()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._stage10_guard_payroll_lines()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._stage10_guard_payroll_line_segments()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._stage10_guard_payroll_adjustments()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._stage10_guard_salary_payments()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._stage10_guard_salary_payment_reversals()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._stage10_guard_staff_expenses()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._stage10_guard_business_expense_refunds()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._stage10_guard_reimbursement_payments()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._stage10_guard_reimbursement_payment_reversals()
  FROM PUBLIC, anon, authenticated, service_role;

-- 21.17 The triggers: BEFORE UPDATE OR DELETE on every table; lines and
--       segments also BEFORE INSERT (the draft-only rule).
CREATE TRIGGER trg_stage10_guard_business_staff_counters
  BEFORE UPDATE OR DELETE ON public.business_staff_counters
  FOR EACH ROW EXECUTE FUNCTION public._stage10_guard_business_staff_counters();
CREATE TRIGGER trg_stage10_guard_employees
  BEFORE UPDATE OR DELETE ON public.employees
  FOR EACH ROW EXECUTE FUNCTION public._stage10_guard_employees();
-- Local employee privacy transition only. No business archive hook.
CREATE TRIGGER trg_stage10_scrub_employee_snapshots
  AFTER UPDATE ON public.employees
  FOR EACH ROW WHEN (NOT OLD.is_anonymized AND NEW.is_anonymized)
  EXECUTE FUNCTION public._stage10_guard_employees();
CREATE TRIGGER trg_stage10_guard_employee_compensation
  BEFORE UPDATE OR DELETE ON public.employee_compensation
  FOR EACH ROW EXECUTE FUNCTION public._stage10_guard_employee_compensation();
CREATE TRIGGER trg_stage10_guard_attendance_entries
  BEFORE UPDATE OR DELETE ON public.attendance_entries
  FOR EACH ROW EXECUTE FUNCTION public._stage10_guard_attendance_entries();
CREATE TRIGGER trg_stage10_guard_attendance_day_marks
  BEFORE UPDATE OR DELETE ON public.attendance_day_marks
  FOR EACH ROW EXECUTE FUNCTION public._stage10_guard_attendance_day_marks();
CREATE TRIGGER trg_stage10_guard_payroll_runs
  BEFORE UPDATE OR DELETE ON public.payroll_runs
  FOR EACH ROW EXECUTE FUNCTION public._stage10_guard_payroll_runs();
CREATE TRIGGER trg_stage10_guard_payroll_lines
  BEFORE INSERT OR UPDATE OR DELETE ON public.payroll_lines
  FOR EACH ROW EXECUTE FUNCTION public._stage10_guard_payroll_lines();
CREATE TRIGGER trg_stage10_guard_payroll_line_segments
  BEFORE INSERT OR UPDATE OR DELETE ON public.payroll_line_segments
  FOR EACH ROW EXECUTE FUNCTION public._stage10_guard_payroll_line_segments();
CREATE TRIGGER trg_stage10_guard_payroll_adjustments
  BEFORE UPDATE OR DELETE ON public.payroll_adjustments
  FOR EACH ROW EXECUTE FUNCTION public._stage10_guard_payroll_adjustments();
CREATE TRIGGER trg_stage10_guard_salary_payments
  BEFORE UPDATE OR DELETE ON public.salary_payments
  FOR EACH ROW EXECUTE FUNCTION public._stage10_guard_salary_payments();
CREATE TRIGGER trg_stage10_guard_salary_payment_reversals
  BEFORE UPDATE OR DELETE ON public.salary_payment_reversals
  FOR EACH ROW EXECUTE FUNCTION public._stage10_guard_salary_payment_reversals();
CREATE TRIGGER trg_stage10_guard_staff_expenses
  BEFORE UPDATE OR DELETE ON public.staff_expenses
  FOR EACH ROW EXECUTE FUNCTION public._stage10_guard_staff_expenses();
CREATE TRIGGER trg_stage10_guard_business_expense_refunds
  BEFORE UPDATE OR DELETE ON public.business_expense_refunds
  FOR EACH ROW EXECUTE FUNCTION public._stage10_guard_business_expense_refunds();
CREATE TRIGGER trg_stage10_guard_reimbursement_payments
  BEFORE UPDATE OR DELETE ON public.reimbursement_payments
  FOR EACH ROW EXECUTE FUNCTION public._stage10_guard_reimbursement_payments();
CREATE TRIGGER trg_stage10_guard_reimbursement_payment_reversals
  BEFORE UPDATE OR DELETE ON public.reimbursement_payment_reversals
  FOR EACH ROW EXECUTE FUNCTION public._stage10_guard_reimbursement_payment_reversals();

COMMIT;
