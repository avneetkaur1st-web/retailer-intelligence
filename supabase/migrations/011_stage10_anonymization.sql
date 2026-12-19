-- =============================================================================
-- Migration: 011_stage10_anonymization.sql
-- Stage 10, P3-9: anonymizing one former employee, and all staff on archive
--
-- STATUS: LOCAL DRAFT. Not installed anywhere and not yet run against
-- PostgreSQL. Needs its own database tests and an explicit approval first.
--
-- Prerequisites: 005 (tables, balance views, guards, helpers, and the trigger
-- trg_stage10_scrub_employee_snapshots) and 006 (_stage10_frozen_through).
-- Nothing in 002 to 010 is changed; 002 already sets businesses.archived_at
-- when an owner's account is deleted.
--
-- Adds:
--   anonymize_former_employee(employee)   EXECUTE for authenticated only
--   anonymize_staff_on_business_archive() trigger function, EXECUTE for nobody
--   trg_anonymize_staff_on_business_archive on public.businesses
--
-- Rules (approved 1D A4, 1E section 4, D4, D5, D9, D13):
--   * Only these fields change. employees: full_name, phone,
--     deactivation_reason, is_anonymized, anonymized_at, anonymized_by.
--     payroll_lines: employee_name_snapshot, name_anonymized. Both functions
--     write the employee row only; the 005 trigger masks that employee's
--     payroll lines in the same statement, and the 005 guards refuse any other
--     change. Amounts, dates, codes, numbers, reasons, notes, updated_at and
--     every payment, reversal, refund and claim stay as they are.
--   * One former employee: inactive, last working day inside the finalized
--     months, no pending claim, and nothing owed either way.
--   * Archive: everyone, whatever is owed. Refusing would block the deletion of
--     the account. Balances and pending claims are left exactly as they are.
--   * It cannot be undone. Text typed into notes and reasons is not scrubbed.
--   * No ledger number is used: no figure changes.
--
-- Not a claim of compliance with any privacy or record-keeping law.
--
-- Both need Read Committed (the 005 trigger raises 0A000 otherwise), and both
-- lock payroll runs before employees, each in id order.
-- =============================================================================
BEGIN;

-- -----------------------------------------------------------------------------
-- 1. anonymize_former_employee
--    Repeating it for an anonymized employee is a retry and changes nothing.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.anonymize_former_employee(p_employee_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
DECLARE
  v_uid uuid;
  v_business_id uuid;
  v_employee public.employees%ROWTYPE;
  v_frozen date;
  v_replayed boolean;
BEGIN
  IF p_employee_id IS NULL THEN
    RAISE EXCEPTION 'p_employee_id is required.' USING ERRCODE = '22023';
  END IF;

  SELECT e.business_id INTO v_business_id FROM public.employees AS e WHERE e.id = p_employee_id;
  v_uid := public._stage10_begin(v_business_id);

  -- The runs whose lines will be masked, before the employee.
  PERFORM r.id
  FROM public.payroll_runs AS r
  JOIN public.payroll_lines AS l ON l.payroll_run_id = r.id AND l.business_id = r.business_id
  WHERE l.business_id = v_business_id AND l.employee_id = p_employee_id
    AND NOT l.name_anonymized
  ORDER BY r.id
  FOR SHARE OF r;

  -- Not _stage10_lock_employee: it refuses anonymized employees, and a retry
  -- must be recognized here.
  SELECT e.* INTO v_employee
  FROM public.employees AS e
  WHERE e.id = p_employee_id AND e.business_id = v_business_id
  FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM public._stage10_fail('42501', 'access_denied', 'Business not found or access denied.');
  END IF;

  v_replayed := v_employee.is_anonymized;

  IF NOT v_replayed THEN
    IF v_employee.status <> 'inactive' THEN
      PERFORM public._stage10_fail('22023', 'state_conflict',
        'Only a former employee can be anonymized. Record the last working day first.');
    END IF;
    v_frozen := public._stage10_frozen_through(v_business_id);
    IF v_frozen IS NULL OR v_employee.deactivated_on > v_frozen THEN
      PERFORM public._stage10_fail('22023', 'state_conflict',
        'Finalize payroll up to the last working day first.');
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.v_staff_expense_balances AS b
      WHERE b.business_id = v_business_id AND b.employee_id = p_employee_id
        AND b.approval_status = 'pending' AND NOT b.is_voided
    ) THEN
      PERFORM public._stage10_fail('22023', 'pending_claims',
        'This employee has a reimbursement claim that is not decided yet.');
    END IF;
    -- <> 0, not > 0: an overpayment must be settled too.
    IF EXISTS (
      SELECT 1 FROM public.v_payroll_employee_balances AS b
      WHERE b.business_id = v_business_id AND b.employee_id = p_employee_id AND b.outstanding <> 0
    ) THEN
      PERFORM public._stage10_fail('22023', 'state_conflict',
        'The salary of this employee is not settled yet.');
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.v_staff_expense_balances AS b
      WHERE b.business_id = v_business_id AND b.employee_id = p_employee_id
        AND b.reimbursement_outstanding <> 0
    ) THEN
      PERFORM public._stage10_fail('22023', 'state_conflict',
        'The reimbursements of this employee are not settled yet.');
    END IF;

    UPDATE public.employees AS e
    SET full_name = 'Former employee', phone = NULL, deactivation_reason = NULL,
        is_anonymized = true, anonymized_at = pg_catalog.clock_timestamp(), anonymized_by = v_uid
    WHERE e.id = p_employee_id AND e.business_id = v_business_id
    RETURNING e.* INTO v_employee;
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'employee_id', v_employee.id, 'employee_code', v_employee.employee_code,
    'full_name', v_employee.full_name, 'is_anonymized', v_employee.is_anonymized,
    'anonymized_at', v_employee.anonymized_at, 'replayed', v_replayed);
END;
$fn$;

-- -----------------------------------------------------------------------------
-- 2. Archive: all staff of the business that was just archived
--    Runs inside the statement that archives the business, so a failure here
--    undoes the archive as well. That statement already holds the business row,
--    and every Stage 10 writer holds it FOR SHARE until it commits, so no
--    writer can be at work in this business. anonymized_by stays empty: during
--    an account deletion the owner's profile is being removed.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.anonymize_staff_on_business_archive()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
BEGIN
  PERFORM r.id
  FROM public.payroll_runs AS r
  WHERE r.business_id = NEW.id
  ORDER BY r.id
  FOR SHARE OF r;

  PERFORM e.id
  FROM public.employees AS e
  WHERE e.business_id = NEW.id AND NOT e.is_anonymized
  ORDER BY e.id
  FOR UPDATE OF e;

  UPDATE public.employees AS e
  SET full_name = 'Former employee', phone = NULL, deactivation_reason = NULL,
      is_anonymized = true, anonymized_at = pg_catalog.clock_timestamp(), anonymized_by = NULL
  WHERE e.business_id = NEW.id AND NOT e.is_anonymized;

  RETURN NULL;
END;
$fn$;

-- -----------------------------------------------------------------------------
-- 3. Ownership and privileges
-- -----------------------------------------------------------------------------
ALTER FUNCTION public.anonymize_former_employee(uuid) OWNER TO postgres;
ALTER FUNCTION public.anonymize_staff_on_business_archive() OWNER TO postgres;

REVOKE ALL ON FUNCTION public.anonymize_former_employee(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.anonymize_staff_on_business_archive()
  FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.anonymize_former_employee(uuid) TO authenticated;

-- -----------------------------------------------------------------------------
-- 4. Archive trigger: only when archived_at goes from empty to set
-- -----------------------------------------------------------------------------
CREATE TRIGGER trg_anonymize_staff_on_business_archive
  AFTER UPDATE OF archived_at ON public.businesses
  FOR EACH ROW WHEN (OLD.archived_at IS NULL AND NEW.archived_at IS NOT NULL)
  EXECUTE FUNCTION public.anonymize_staff_on_business_archive();

COMMIT;
