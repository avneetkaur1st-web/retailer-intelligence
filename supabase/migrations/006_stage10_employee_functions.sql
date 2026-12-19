-- =============================================================================
-- Migration: 006_stage10_employee_functions.sql
-- Stage 10, P3-4: employee and salary write functions
--
-- STATUS: LOCAL DRAFT. Not installed anywhere and not yet run against
-- PostgreSQL. Needs its own database tests and an explicit approval first.
--
-- Prerequisite: 005_stage10_employees_payroll.sql (tables, owner-only read
-- policies, _stage10_* helpers and guard triggers). 005 is not changed here.
--
-- Public functions (EXECUTE for authenticated only):
--   create_employee                 key retry    employee + first salary record
--   update_employee_details         state retry  name, phone, designation
--   deactivate_employee             state retry  active -> inactive, once
--   set_employee_compensation       key retry    new salary revision
--   withdraw_employee_compensation  key retry    cancels one dated change
-- Internal: _stage10_frozen_through (EXECUTE for nobody).
--
-- Shared rules (approved 1D section C):
--   - When a call names an employee, its business is read first without a lock,
--     then _stage10_begin checks the caller and takes the approved locks, then
--     the employee is locked again by (id, business_id). A missing employee
--     and another owner's employee give the same access_denied error.
--   - Key retry: the same key and details return the stored result with
--     replayed = true; the same key with other details is refused.
--   - State retry: repeating the same details returns replayed = true.
--   - Plain input mistakes are 22023 without a HINT.
--   - "Today" is the calendar date in India.
--   - Each completed write takes exactly one ledger sequence.
-- =============================================================================
BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Last day of the latest finalized payroll month (NULL when there is none).
--    Salary dates and joining dates must be later than this day.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public._stage10_frozen_through(p_business_id uuid)
RETURNS date
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
  SELECT (pg_catalog.max(r.period_month) + interval '1 month' - interval '1 day')::date
  FROM public.payroll_runs AS r
  WHERE r.business_id = p_business_id
    AND r.status = 'finalized';
$fn$;

-- -----------------------------------------------------------------------------
-- 2. create_employee
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.create_employee(
  p_business_id uuid,
  p_idempotency_key uuid,
  p_full_name text,
  p_phone text,
  p_designation text,
  p_joined_on date,
  p_monthly_salary numeric,
  p_attendance_deductions_enabled boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
DECLARE
  v_uid uuid;
  v_name text := pg_catalog.btrim(COALESCE(p_full_name, ''));
  v_phone text := NULLIF(pg_catalog.btrim(COALESCE(p_phone, '')), '');
  v_designation text := pg_catalog.btrim(COALESCE(p_designation, ''));
  v_deductions boolean := COALESCE(p_attendance_deductions_enabled, false);
  v_fingerprint text;
  v_employee public.employees%ROWTYPE;
  v_compensation_id uuid;
  v_seq bigint;
  v_code text;
  v_ledger bigint;
  v_frozen date;
BEGIN
  IF p_business_id IS NULL OR p_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'p_business_id and p_idempotency_key are required.' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.char_length(v_name) NOT BETWEEN 1 AND 120 THEN
    RAISE EXCEPTION 'Employee name must be 1 to 120 characters.' USING ERRCODE = '22023';
  END IF;
  IF v_phone IS NOT NULL AND v_phone !~ '^[0-9]{6,15}$' THEN
    RAISE EXCEPTION 'Phone must be 6 to 15 digits.' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.char_length(v_designation) NOT BETWEEN 1 AND 80 THEN
    RAISE EXCEPTION 'Designation must be 1 to 80 characters.' USING ERRCODE = '22023';
  END IF;
  -- Also refuses 'infinity' dates.
  IF p_joined_on IS NULL OR p_joined_on < DATE '1900-01-01' OR p_joined_on > DATE '9999-12-31' THEN
    RAISE EXCEPTION 'A valid joining date is required.' USING ERRCODE = '22023';
  END IF;
  -- NaN sorts above every number, so the range check refuses it too.
  IF p_monthly_salary IS NULL OR p_monthly_salary < 0 OR p_monthly_salary > 999999999.99
     OR p_monthly_salary <> pg_catalog.round(p_monthly_salary, 2) THEN
    RAISE EXCEPTION 'Monthly salary must be 0 to 999999999.99 with at most 2 decimals.'
      USING ERRCODE = '22023';
  END IF;

  v_fingerprint := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'operation', 'create_employee',
      'business_id', p_business_id,
      'full_name', v_name,
      'phone', v_phone,
      'designation', v_designation,
      'joined_on', p_joined_on,
      'monthly_salary', p_monthly_salary::numeric(12,2),
      'attendance_deductions_enabled', v_deductions
    )::text, 'UTF8')), 'hex');

  v_uid := public._stage10_begin(p_business_id);

  SELECT e.* INTO v_employee
  FROM public.employees AS e
  WHERE e.business_id = p_business_id AND e.idempotency_key = p_idempotency_key;

  IF public._stage10_idempotency_check(v_employee.request_fingerprint, v_fingerprint) THEN
    SELECT c.id INTO v_compensation_id
    FROM public.employee_compensation AS c
    WHERE c.business_id = p_business_id AND c.idempotency_key = p_idempotency_key;
    RETURN pg_catalog.jsonb_build_object(
      'employee_id', v_employee.id, 'employee_code', v_employee.employee_code,
      'compensation_id', v_compensation_id, 'replayed', true);
  END IF;

  -- The first salary record stores the same key, so the key must also be
  -- unused in the salary table. Any stored fingerprint there is different.
  PERFORM public._stage10_idempotency_check(
    (SELECT c.request_fingerprint FROM public.employee_compensation AS c
     WHERE c.business_id = p_business_id AND c.idempotency_key = p_idempotency_key),
    v_fingerprint);

  v_frozen := public._stage10_frozen_through(p_business_id);
  IF p_joined_on <= v_frozen THEN
    PERFORM public._stage10_fail('22023', 'period_finalized',
      'The joining date is inside a finalized payroll month.');
  END IF;

  SELECT n.o_seq, n.o_number INTO v_seq, v_code
  FROM public._stage10_next_number(p_business_id, 'EMP') AS n;
  v_ledger := public._stage10_next_ledger_seq(p_business_id);

  INSERT INTO public.employees (
    business_id, employee_seq, employee_code, full_name, phone, designation,
    joined_on, ledger_seq, idempotency_key, request_fingerprint, created_by
  ) VALUES (
    p_business_id, v_seq, v_code, v_name, v_phone, v_designation,
    p_joined_on, v_ledger, p_idempotency_key, v_fingerprint, v_uid
  ) RETURNING * INTO v_employee;

  INSERT INTO public.employee_compensation (
    business_id, employee_id, effective_from, revision, kind, monthly_salary,
    attendance_deductions_enabled, ledger_seq, idempotency_key, request_fingerprint, created_by
  ) VALUES (
    p_business_id, v_employee.id, p_joined_on, 1, 'set', p_monthly_salary,
    v_deductions, v_ledger, p_idempotency_key, v_fingerprint, v_uid
  ) RETURNING id INTO v_compensation_id;

  RETURN pg_catalog.jsonb_build_object(
    'employee_id', v_employee.id, 'employee_code', v_employee.employee_code,
    'compensation_id', v_compensation_id, 'replayed', false);
END;
$fn$;

-- -----------------------------------------------------------------------------
-- 3. update_employee_details. Allowed for inactive employees too (corrections),
--    never after anonymization. The joining date and code can never change.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.update_employee_details(
  p_employee_id uuid,
  p_full_name text,
  p_phone text,
  p_designation text,
  p_expected_updated_at timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
DECLARE
  v_business_id uuid;
  v_name text := pg_catalog.btrim(COALESCE(p_full_name, ''));
  v_phone text := NULLIF(pg_catalog.btrim(COALESCE(p_phone, '')), '');
  v_designation text := pg_catalog.btrim(COALESCE(p_designation, ''));
  v_employee public.employees%ROWTYPE;
BEGIN
  IF p_employee_id IS NULL OR p_expected_updated_at IS NULL THEN
    RAISE EXCEPTION 'p_employee_id and p_expected_updated_at are required.' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.char_length(v_name) NOT BETWEEN 1 AND 120 THEN
    RAISE EXCEPTION 'Employee name must be 1 to 120 characters.' USING ERRCODE = '22023';
  END IF;
  IF v_phone IS NOT NULL AND v_phone !~ '^[0-9]{6,15}$' THEN
    RAISE EXCEPTION 'Phone must be 6 to 15 digits.' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.char_length(v_designation) NOT BETWEEN 1 AND 80 THEN
    RAISE EXCEPTION 'Designation must be 1 to 80 characters.' USING ERRCODE = '22023';
  END IF;

  SELECT e.business_id INTO v_business_id FROM public.employees AS e WHERE e.id = p_employee_id;
  PERFORM public._stage10_begin(v_business_id);

  SELECT e.* INTO v_employee
  FROM public.employees AS e
  WHERE e.id = p_employee_id AND e.business_id = v_business_id
  FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM public._stage10_fail('42501', 'access_denied', 'Business not found or access denied.');
  END IF;

  IF v_employee.is_anonymized THEN
    PERFORM public._stage10_fail('22023', 'state_conflict',
      'This employee record was anonymized and can no longer be edited.');
  END IF;

  IF v_employee.full_name = v_name
     AND v_employee.phone IS NOT DISTINCT FROM v_phone
     AND v_employee.designation = v_designation THEN
    RETURN pg_catalog.jsonb_build_object(
      'employee_id', v_employee.id, 'updated_at', v_employee.updated_at, 'replayed', true);
  END IF;

  IF v_employee.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    PERFORM public._stage10_fail('22023', 'state_conflict',
      'This employee record was changed by someone else.');
  END IF;

  -- employees.ledger_seq records the creation and is fixed, so this sequence
  -- only advances the business ledger (one per completed write).
  PERFORM public._stage10_next_ledger_seq(v_business_id);

  UPDATE public.employees AS e
  SET full_name = v_name, phone = v_phone, designation = v_designation,
      updated_at = pg_catalog.clock_timestamp()
  WHERE e.id = p_employee_id AND e.business_id = v_business_id
  RETURNING e.* INTO v_employee;

  RETURN pg_catalog.jsonb_build_object(
    'employee_id', v_employee.id, 'updated_at', v_employee.updated_at, 'replayed', false);
END;
$fn$;

-- -----------------------------------------------------------------------------
-- 4. deactivate_employee. The last working day is today (India) or earlier.
--    Nothing is deleted; salary, attendance and payroll history all stay.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.deactivate_employee(
  p_employee_id uuid,
  p_deactivated_on date,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
DECLARE
  v_business_id uuid;
  v_reason text := NULLIF(pg_catalog.btrim(COALESCE(p_reason, '')), '');
  v_employee public.employees%ROWTYPE;
  v_ledger bigint;
BEGIN
  IF p_employee_id IS NULL OR p_deactivated_on IS NULL THEN
    RAISE EXCEPTION 'p_employee_id and p_deactivated_on are required.' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.char_length(v_reason) > 300 THEN
    RAISE EXCEPTION 'Reason must be 300 characters or fewer.' USING ERRCODE = '22023';
  END IF;

  SELECT e.business_id INTO v_business_id FROM public.employees AS e WHERE e.id = p_employee_id;
  PERFORM public._stage10_begin(v_business_id);

  SELECT e.* INTO v_employee
  FROM public.employees AS e
  WHERE e.id = p_employee_id AND e.business_id = v_business_id
  FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM public._stage10_fail('42501', 'access_denied', 'Business not found or access denied.');
  END IF;

  IF v_employee.status = 'inactive' THEN
    IF v_employee.deactivated_on = p_deactivated_on
       AND v_employee.deactivation_reason IS NOT DISTINCT FROM v_reason THEN
      RETURN pg_catalog.jsonb_build_object(
        'employee_id', v_employee.id, 'status', v_employee.status,
        'deactivated_on', v_employee.deactivated_on, 'replayed', true);
    END IF;
    PERFORM public._stage10_fail('22023', 'state_conflict', 'This employee is already inactive.');
  END IF;

  IF p_deactivated_on > (pg_catalog.now() AT TIME ZONE 'Asia/Kolkata')::date THEN
    RAISE EXCEPTION 'The last working day cannot be in the future.' USING ERRCODE = '22023';
  END IF;
  IF p_deactivated_on < v_employee.joined_on THEN
    RAISE EXCEPTION 'The last working day cannot be before the joining date.' USING ERRCODE = '22023';
  END IF;
  IF p_deactivated_on < public._stage10_frozen_through(v_business_id) THEN
    PERFORM public._stage10_fail('22023', 'period_finalized',
      'The last working day is inside a finalized payroll month.');
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.attendance_entries AS a
    WHERE a.employee_id = p_employee_id AND a.business_id = v_business_id
      AND a.status = 'active'
      AND (a.ended_at IS NULL OR a.work_date > p_deactivated_on)
  ) OR EXISTS (
    SELECT 1
    FROM (
      SELECT DISTINCT ON (m.work_date) m.mark
      FROM public.attendance_day_marks AS m
      WHERE m.employee_id = p_employee_id AND m.business_id = v_business_id
        AND m.work_date > p_deactivated_on
      ORDER BY m.work_date, m.revision DESC
    ) AS latest
    WHERE latest.mark <> 'cleared'
  ) THEN
    PERFORM public._stage10_fail('22023', 'state_conflict',
      'This employee has an open shift, or attendance after the last working day.');
  END IF;

  v_ledger := public._stage10_next_ledger_seq(v_business_id);

  UPDATE public.employees AS e
  SET status = 'inactive', deactivated_on = p_deactivated_on, deactivation_reason = v_reason,
      deactivated_seq = v_ledger, updated_at = pg_catalog.clock_timestamp()
  WHERE e.id = p_employee_id AND e.business_id = v_business_id
  RETURNING e.* INTO v_employee;

  RETURN pg_catalog.jsonb_build_object(
    'employee_id', v_employee.id, 'status', v_employee.status,
    'deactivated_on', v_employee.deactivated_on, 'replayed', false);
END;
$fn$;

-- -----------------------------------------------------------------------------
-- 5. set_employee_compensation. Adds a revision; never edits a stored one. A
--    second change for the same date gets the next revision, which then wins.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.set_employee_compensation(
  p_employee_id uuid,
  p_idempotency_key uuid,
  p_effective_from date,
  p_monthly_salary numeric,
  p_attendance_deductions_enabled boolean DEFAULT false,
  p_reason text DEFAULT NULL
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
  v_deductions boolean := COALESCE(p_attendance_deductions_enabled, false);
  v_fingerprint text;
  v_employee public.employees%ROWTYPE;
  v_record public.employee_compensation%ROWTYPE;
  v_revision integer;
  v_ledger bigint;
BEGIN
  IF p_employee_id IS NULL OR p_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'p_employee_id and p_idempotency_key are required.' USING ERRCODE = '22023';
  END IF;
  IF p_effective_from IS NULL OR p_effective_from < DATE '1900-01-01'
     OR p_effective_from > DATE '9999-12-31' THEN
    RAISE EXCEPTION 'A valid effective date is required.' USING ERRCODE = '22023';
  END IF;
  IF p_monthly_salary IS NULL OR p_monthly_salary < 0 OR p_monthly_salary > 999999999.99
     OR p_monthly_salary <> pg_catalog.round(p_monthly_salary, 2) THEN
    RAISE EXCEPTION 'Monthly salary must be 0 to 999999999.99 with at most 2 decimals.'
      USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.char_length(v_reason) > 300 THEN
    RAISE EXCEPTION 'Reason must be 300 characters or fewer.' USING ERRCODE = '22023';
  END IF;

  v_fingerprint := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'operation', 'set_employee_compensation',
      'employee_id', p_employee_id,
      'effective_from', p_effective_from,
      'monthly_salary', p_monthly_salary::numeric(12,2),
      'attendance_deductions_enabled', v_deductions,
      'reason', v_reason
    )::text, 'UTF8')), 'hex');

  SELECT e.business_id INTO v_business_id FROM public.employees AS e WHERE e.id = p_employee_id;
  v_uid := public._stage10_begin(v_business_id);

  SELECT e.* INTO v_employee
  FROM public.employees AS e
  WHERE e.id = p_employee_id AND e.business_id = v_business_id
  FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM public._stage10_fail('42501', 'access_denied', 'Business not found or access denied.');
  END IF;

  SELECT c.* INTO v_record
  FROM public.employee_compensation AS c
  WHERE c.business_id = v_business_id AND c.idempotency_key = p_idempotency_key;
  IF public._stage10_idempotency_check(v_record.request_fingerprint, v_fingerprint) THEN
    RETURN pg_catalog.jsonb_build_object(
      'compensation_id', v_record.id, 'employee_id', v_record.employee_id,
      'effective_from', v_record.effective_from, 'revision', v_record.revision, 'replayed', true);
  END IF;

  IF v_employee.status <> 'active' THEN
    PERFORM public._stage10_fail('22023', 'state_conflict',
      'Salary can only be changed for an active employee.');
  END IF;
  IF p_effective_from < v_employee.joined_on THEN
    RAISE EXCEPTION 'The effective date cannot be before the joining date.' USING ERRCODE = '22023';
  END IF;
  IF p_effective_from <= public._stage10_frozen_through(v_business_id) THEN
    PERFORM public._stage10_fail('22023', 'period_finalized',
      'The effective date is inside a finalized payroll month.');
  END IF;

  SELECT COALESCE(pg_catalog.max(c.revision), 0) + 1 INTO v_revision
  FROM public.employee_compensation AS c
  WHERE c.employee_id = p_employee_id AND c.business_id = v_business_id
    AND c.effective_from = p_effective_from;

  v_ledger := public._stage10_next_ledger_seq(v_business_id);

  INSERT INTO public.employee_compensation (
    business_id, employee_id, effective_from, revision, kind, monthly_salary,
    attendance_deductions_enabled, reason, ledger_seq, idempotency_key,
    request_fingerprint, created_by
  ) VALUES (
    v_business_id, p_employee_id, p_effective_from, v_revision, 'set', p_monthly_salary,
    v_deductions, v_reason, v_ledger, p_idempotency_key, v_fingerprint, v_uid
  ) RETURNING * INTO v_record;

  RETURN pg_catalog.jsonb_build_object(
    'compensation_id', v_record.id, 'employee_id', v_record.employee_id,
    'effective_from', v_record.effective_from, 'revision', v_record.revision, 'replayed', false);
END;
$fn$;

-- -----------------------------------------------------------------------------
-- 6. withdraw_employee_compensation. Adds a 'withdrawn' revision, so the salary
--    falls back to the previous one. The joining-date salary can be corrected
--    with set_employee_compensation but never withdrawn. Like a salary change,
--    this needs an active employee.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.withdraw_employee_compensation(
  p_employee_id uuid,
  p_idempotency_key uuid,
  p_effective_from date,
  p_reason text DEFAULT NULL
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
  v_employee public.employees%ROWTYPE;
  v_record public.employee_compensation%ROWTYPE;
  v_latest public.employee_compensation%ROWTYPE;
  v_ledger bigint;
BEGIN
  IF p_employee_id IS NULL OR p_idempotency_key IS NULL OR p_effective_from IS NULL THEN
    RAISE EXCEPTION 'p_employee_id, p_idempotency_key and p_effective_from are required.'
      USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.char_length(v_reason) > 300 THEN
    RAISE EXCEPTION 'Reason must be 300 characters or fewer.' USING ERRCODE = '22023';
  END IF;

  v_fingerprint := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'operation', 'withdraw_employee_compensation',
      'employee_id', p_employee_id,
      'effective_from', p_effective_from,
      'reason', v_reason
    )::text, 'UTF8')), 'hex');

  SELECT e.business_id INTO v_business_id FROM public.employees AS e WHERE e.id = p_employee_id;
  v_uid := public._stage10_begin(v_business_id);

  SELECT e.* INTO v_employee
  FROM public.employees AS e
  WHERE e.id = p_employee_id AND e.business_id = v_business_id
  FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM public._stage10_fail('42501', 'access_denied', 'Business not found or access denied.');
  END IF;

  SELECT c.* INTO v_record
  FROM public.employee_compensation AS c
  WHERE c.business_id = v_business_id AND c.idempotency_key = p_idempotency_key;
  IF public._stage10_idempotency_check(v_record.request_fingerprint, v_fingerprint) THEN
    RETURN pg_catalog.jsonb_build_object(
      'compensation_id', v_record.id, 'employee_id', v_record.employee_id,
      'effective_from', v_record.effective_from, 'revision', v_record.revision, 'replayed', true);
  END IF;

  IF v_employee.status <> 'active' THEN
    PERFORM public._stage10_fail('22023', 'state_conflict',
      'Salary can only be changed for an active employee.');
  END IF;
  IF p_effective_from = v_employee.joined_on THEN
    RAISE EXCEPTION 'The joining-date salary cannot be withdrawn; set a corrected salary instead.'
      USING ERRCODE = '22023';
  END IF;
  IF p_effective_from <= public._stage10_frozen_through(v_business_id) THEN
    PERFORM public._stage10_fail('22023', 'period_finalized',
      'The effective date is inside a finalized payroll month.');
  END IF;

  SELECT c.* INTO v_latest
  FROM public.employee_compensation AS c
  WHERE c.employee_id = p_employee_id AND c.business_id = v_business_id
    AND c.effective_from = p_effective_from
  ORDER BY c.revision DESC
  LIMIT 1;
  IF v_latest.id IS NULL OR v_latest.kind <> 'set' THEN
    PERFORM public._stage10_fail('22023', 'state_conflict',
      'There is no salary change on this date to withdraw.');
  END IF;

  v_ledger := public._stage10_next_ledger_seq(v_business_id);

  INSERT INTO public.employee_compensation (
    business_id, employee_id, effective_from, revision, kind, monthly_salary,
    reason, ledger_seq, idempotency_key, request_fingerprint, created_by
  ) VALUES (
    v_business_id, p_employee_id, p_effective_from, v_latest.revision + 1, 'withdrawn', NULL,
    v_reason, v_ledger, p_idempotency_key, v_fingerprint, v_uid
  ) RETURNING * INTO v_record;

  RETURN pg_catalog.jsonb_build_object(
    'compensation_id', v_record.id, 'employee_id', v_record.employee_id,
    'effective_from', v_record.effective_from, 'revision', v_record.revision, 'replayed', false);
END;
$fn$;

-- -----------------------------------------------------------------------------
-- 7. Ownership and privileges
-- -----------------------------------------------------------------------------
ALTER FUNCTION public._stage10_frozen_through(uuid) OWNER TO postgres;
ALTER FUNCTION public.create_employee(uuid, uuid, text, text, text, date, numeric, boolean) OWNER TO postgres;
ALTER FUNCTION public.update_employee_details(uuid, text, text, text, timestamptz) OWNER TO postgres;
ALTER FUNCTION public.deactivate_employee(uuid, date, text) OWNER TO postgres;
ALTER FUNCTION public.set_employee_compensation(uuid, uuid, date, numeric, boolean, text) OWNER TO postgres;
ALTER FUNCTION public.withdraw_employee_compensation(uuid, uuid, date, text) OWNER TO postgres;

REVOKE ALL ON FUNCTION public._stage10_frozen_through(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.create_employee(uuid, uuid, text, text, text, date, numeric, boolean)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.update_employee_details(uuid, text, text, text, timestamptz)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.deactivate_employee(uuid, date, text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.set_employee_compensation(uuid, uuid, date, numeric, boolean, text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.withdraw_employee_compensation(uuid, uuid, date, text)
  FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.create_employee(uuid, uuid, text, text, text, date, numeric, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_employee_details(uuid, text, text, text, timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.deactivate_employee(uuid, date, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_employee_compensation(uuid, uuid, date, numeric, boolean, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.withdraw_employee_compensation(uuid, uuid, date, text) TO authenticated;

COMMIT;
