-- =============================================================================
-- Migration: 008_stage10_payroll_functions.sql
-- Stage 10, P3-6: payroll calculation, finalization and adjustments
--
-- STATUS: LOCAL DRAFT. Not installed anywhere and not yet run against
-- PostgreSQL. Needs its own database tests and an explicit approval first.
--
-- Prerequisites: 005 (tables, views, guards, helpers), 006
-- (_stage10_frozen_through) and 007 (_stage10_lock_employee). None is changed,
-- and no table, column, policy, trigger or view is added here.
--
-- Public functions (EXECUTE for authenticated only):
--   compute_payroll_draft    state   creates or recalculates the one draft
--   discard_payroll_draft    state   deletes a draft, never a finalized run
--   finalize_payroll_run     state   recalculates, compares, then freezes
--   add_payroll_adjustment   key     signed correction to a finalized month
--
-- Calculation (approved 1D section B1), per employee and month:
--   eligible window = [max(month start, joined_on),
--                      min(month end, deactivated_on or month end)]
--   segments        = the window split at each effective salary date
--   base_amount     = round_half_up(sum(salary x days) / days_in_month, 2)
--   deduction       = min(base, round_half_up(sum(salary x absent days) / days_in_month, 2))
--   net_payable     = base_amount - deduction
--   Only days whose latest mark is absent_unpaid count as absent, and only
--   where the salary in effect has deductions turned on. Every other mark
--   (half_day included) and unmarked days never reduce pay. A day that also has
--   recorded work is a conflict: it is not deducted and it blocks finalizing.
--
-- Month order (approved 1E section 2): the first finalized month is the start
-- month and must have ended. After that only the next month can be drafted.
-- A month without eligible employees is finalized as an empty run.
--
-- Locks: profile, business, counters (_stage10_begin), payroll run, employees
-- in id order, then lines and segments. Every other Stage 10 writer also takes
-- the counters lock, so the inputs cannot change during a calculation.
--
-- Statutory items (PF, ESI, TDS) are not calculated.
-- =============================================================================
BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Internal helpers (EXECUTE for nobody)
-- -----------------------------------------------------------------------------
-- Call after _stage10_begin. Locks the run first, before any child row.
CREATE FUNCTION public._stage10_lock_payroll_run(
  p_business_id uuid,
  p_run_id uuid
)
RETURNS public.payroll_runs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
DECLARE
  v_run public.payroll_runs%ROWTYPE;
BEGIN
  SELECT r.* INTO v_run
  FROM public.payroll_runs AS r
  WHERE r.id = p_run_id AND r.business_id = p_business_id
  FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM public._stage10_fail('42501', 'access_denied', 'Business not found or access denied.');
  END IF;
  RETURN v_run;
END;
$fn$;

-- Calculates one month from the current data and writes nothing. Returns the
-- lines with their segments (sorted by employee id), the totals, what blocks
-- finalizing, and the fingerprint over every input and result (1E section 3).
-- The caller must hold the _stage10_begin locks.
CREATE FUNCTION public._stage10_calculate_payroll(
  p_business_id uuid,
  p_period_month date
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
DECLARE
  -- Change the rules id whenever a calculation rule changes.
  c_version constant integer := 1;
  c_rules constant text := 'stage10-payroll-v1';
  v_month_end date := (p_period_month + interval '1 month' - interval '1 day')::date;
  v_days integer := v_month_end - p_period_month + 1;
  v_month_range tstzrange := pg_catalog.tstzrange(
    (p_period_month::timestamp AT TIME ZONE 'Asia/Kolkata'),
    ((v_month_end + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'), '[)');
  v_lines jsonb;
  v_conflicts jsonb;
  v_open_shifts jsonb;
  v_count integer;
  v_base numeric;
  v_deductions numeric;
  v_covered boolean;
  v_employees jsonb;
  v_results jsonb;
  v_fingerprint text;
BEGIN
  PERFORM e.id
  FROM public.employees AS e
  WHERE e.business_id = p_business_id AND e.joined_on <= v_month_end
  ORDER BY e.id
  FOR SHARE;

  WITH eligible AS (
    SELECT e.id, e.employee_code, e.full_name, e.designation, e.joined_on, e.deactivated_on, e.is_anonymized,
      GREATEST(e.joined_on, p_period_month) AS eligible_from,
      LEAST(v_month_end, COALESCE(e.deactivated_on, v_month_end)) AS eligible_to
    FROM public.employees AS e
    WHERE e.business_id = p_business_id AND e.joined_on <= v_month_end
      AND (e.deactivated_on IS NULL OR e.deactivated_on >= p_period_month)
  ),
  latest_marks AS (
    SELECT DISTINCT ON (m.employee_id, m.work_date) m.employee_id, m.work_date, m.mark
    FROM public.attendance_day_marks AS m
    WHERE m.business_id = p_business_id AND m.work_date BETWEEN p_period_month AND v_month_end
    ORDER BY m.employee_id, m.work_date, m.revision DESC
  ),
  absences AS (
    SELECT lm.employee_id, lm.work_date, EXISTS (
      SELECT 1 FROM public.attendance_entries AS a
      WHERE a.employee_id = lm.employee_id AND a.business_id = p_business_id AND a.status = 'active'
        AND a.period OPERATOR(pg_catalog.&&) pg_catalog.tstzrange(
          (lm.work_date::timestamp AT TIME ZONE 'Asia/Kolkata'),
          ((lm.work_date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'), '[)')
    ) AS in_conflict
    FROM latest_marks AS lm
    WHERE lm.mark = 'absent_unpaid'
  ),
  -- Same rule as v_employee_compensation_effective, limited to this business:
  -- the highest revision of a date wins, and a withdrawn date has no change.
  winning AS (
    SELECT DISTINCT ON (c.employee_id, c.effective_from)
      c.id, c.employee_id, c.effective_from, c.revision, c.kind, c.monthly_salary, c.attendance_deductions_enabled
    FROM public.employee_compensation AS c
    WHERE c.business_id = p_business_id AND c.effective_from <= v_month_end
    ORDER BY c.employee_id, c.effective_from, c.revision DESC
  ),
  salaries AS (
    SELECT w.*, pg_catalog.lead(w.effective_from)
      OVER (PARTITION BY w.employee_id ORDER BY w.effective_from) AS next_from
    FROM winning AS w
    WHERE w.kind = 'set'
  ),
  parts AS (
    SELECT s.employee_id, s.id AS compensation_id, s.revision, s.monthly_salary,
      s.attendance_deductions_enabled AS deductions_enabled,
      GREATEST(s.effective_from, x.eligible_from) AS segment_from,
      LEAST(COALESCE(s.next_from - 1, x.eligible_to), x.eligible_to) AS segment_to
    FROM eligible AS x
    JOIN salaries AS s ON s.employee_id = x.id
    WHERE s.effective_from <= x.eligible_to
      AND (s.next_from IS NULL OR s.next_from > x.eligible_from)
  ),
  segments AS (
    SELECT p.*,
      pg_catalog.row_number() OVER (PARTITION BY p.employee_id ORDER BY p.segment_from) AS segment_no,
      p.segment_to - p.segment_from + 1 AS days,
      (SELECT pg_catalog.count(*) FROM absences AS b
        WHERE b.employee_id = p.employee_id AND NOT b.in_conflict
          AND b.work_date BETWEEN p.segment_from AND p.segment_to) AS absent_days
    FROM parts AS p
  ),
  sums AS (
    SELECT g.employee_id,
      pg_catalog.sum(g.days) AS days,
      pg_catalog.sum(g.absent_days) AS absent_days,
      pg_catalog.round(pg_catalog.sum(g.monthly_salary * g.days) / v_days, 2) AS base_amount,
      pg_catalog.round(pg_catalog.sum(
        CASE WHEN g.deductions_enabled THEN g.monthly_salary * g.absent_days ELSE 0 END) / v_days, 2) AS deduction,
      pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'segment_no', g.segment_no,
        'compensation_id', g.compensation_id,
        'compensation_revision', g.revision,
        'monthly_salary', g.monthly_salary,
        'deductions_enabled', g.deductions_enabled,
        'segment_from', g.segment_from,
        'segment_to', g.segment_to,
        'days', g.days,
        'absent_unpaid_days', g.absent_days,
        'base_numerator', (g.monthly_salary * g.days)::numeric(14,2),
        'deduction_numerator', (CASE WHEN g.deductions_enabled
          THEN g.monthly_salary * g.absent_days ELSE 0 END)::numeric(14,2)
      ) ORDER BY g.segment_no) AS segments
    FROM segments AS g
    GROUP BY g.employee_id
  ),
  lines AS (
    SELECT x.id AS employee_id,
      COALESCE(t.days, 0) = x.eligible_to - x.eligible_from + 1 AS covered,
      t.base_amount,
      LEAST(t.base_amount, t.deduction) AS deduction,
      pg_catalog.jsonb_build_object(
        'employee_id', x.id,
        'employee_code', x.employee_code,
        'employee_name', x.full_name,
        'designation', x.designation,
        'joined_on', x.joined_on,
        'deactivated_on', x.deactivated_on,
        'name_anonymized', x.is_anonymized,
        'days_in_month', v_days,
        'eligible_from', x.eligible_from,
        'eligible_to', x.eligible_to,
        'eligible_days', x.eligible_to - x.eligible_from + 1,
        'absent_unpaid_days', t.absent_days,
        'base_amount', t.base_amount::numeric(12,2),
        'attendance_deduction', LEAST(t.base_amount, t.deduction)::numeric(12,2),
        'net_payable', (t.base_amount - LEAST(t.base_amount, t.deduction))::numeric(12,2),
        'segments', t.segments
      ) AS line
    FROM eligible AS x
    LEFT JOIN sums AS t ON t.employee_id = x.id
  )
  SELECT
    COALESCE(pg_catalog.jsonb_agg(n.line ORDER BY n.employee_id), '[]'::jsonb),
    pg_catalog.count(*),
    COALESCE(pg_catalog.sum(n.base_amount), 0),
    COALESCE(pg_catalog.sum(n.deduction), 0),
    COALESCE(pg_catalog.bool_and(n.covered), true),
    (SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'employee_id', b.employee_id, 'work_date', b.work_date) ORDER BY b.employee_id, b.work_date), '[]'::jsonb)
      FROM absences AS b WHERE b.in_conflict)
  INTO v_lines, v_count, v_base, v_deductions, v_covered, v_conflicts
  FROM lines AS n;

  -- Never underpay silently because a salary record is missing.
  IF NOT v_covered THEN
    PERFORM public._stage10_fail('22023', 'state_conflict',
      'An employee has days in this month without a salary. Add the salary first.');
  END IF;
  IF v_base > 999999999.99 THEN
    RAISE EXCEPTION 'The payroll total is above the supported maximum.' USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'entry_id', a.id, 'employee_id', a.employee_id, 'work_date', a.work_date
    ) ORDER BY a.started_at, a.id), '[]'::jsonb)
  INTO v_open_shifts
  FROM public.attendance_entries AS a
  WHERE a.business_id = p_business_id AND a.status = 'active' AND a.ended_at IS NULL
    AND a.started_at < pg_catalog.upper(v_month_range);

  -- The fingerprint document uses arrays with fixed positions only. Dates,
  -- times and money are written as fixed-format text, so session settings
  -- cannot change it. Notes, reasons, keys, user references, created_at and
  -- ledger numbers are left out on purpose: none of them changes pay.
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(
      e.id::text, e.employee_code, e.full_name, e.designation,
      pg_catalog.to_char(e.joined_on::timestamp, 'YYYY-MM-DD'),
      pg_catalog.to_char(e.deactivated_on::timestamp, 'YYYY-MM-DD'),
      e.status, e.is_anonymized,
      (SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(
          c.id::text, pg_catalog.to_char(c.effective_from::timestamp, 'YYYY-MM-DD'), c.revision, c.kind,
          c.monthly_salary::numeric(12,2)::text, c.attendance_deductions_enabled
        ) ORDER BY c.effective_from, c.revision), '[]'::jsonb)
        FROM public.employee_compensation AS c
        WHERE c.employee_id = e.id AND c.business_id = e.business_id AND c.effective_from <= v_month_end),
      (SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(
          m.id::text, pg_catalog.to_char(m.work_date::timestamp, 'YYYY-MM-DD'), m.revision, m.mark
        ) ORDER BY m.work_date, m.revision), '[]'::jsonb)
        FROM public.attendance_day_marks AS m
        WHERE m.employee_id = e.id AND m.business_id = e.business_id
          AND m.work_date BETWEEN p_period_month AND v_month_end),
      (SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(
          a.id::text,
          pg_catalog.to_char(a.started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
          pg_catalog.to_char(a.ended_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
          a.status, a.replaces_entry_id::text
        ) ORDER BY a.started_at, a.id), '[]'::jsonb)
        FROM public.attendance_entries AS a
        WHERE a.employee_id = e.id AND a.business_id = e.business_id
          AND a.period OPERATOR(pg_catalog.&&) v_month_range)
    ) ORDER BY e.id), '[]'::jsonb)
  INTO v_employees
  FROM public.employees AS e
  WHERE e.business_id = p_business_id AND e.joined_on <= v_month_end;

  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(
      t.line ->> 'employee_id', t.line ->> 'eligible_from', t.line ->> 'eligible_to',
      (t.line ->> 'absent_unpaid_days')::integer, t.line ->> 'base_amount',
      t.line ->> 'attendance_deduction', t.line ->> 'net_payable'
    ) ORDER BY t.line_no), '[]'::jsonb)
  INTO v_results
  FROM pg_catalog.jsonb_array_elements(v_lines) WITH ORDINALITY AS t(line, line_no);

  v_fingerprint := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_array(
      c_version, c_rules,
      p_business_id::text, pg_catalog.to_char(p_period_month::timestamp, 'YYYY-MM-DD'), v_days,
      v_employees,
      v_results,
      pg_catalog.jsonb_build_array(v_count, v_base::numeric(12,2)::text,
        v_deductions::numeric(12,2)::text, (v_base - v_deductions)::numeric(12,2)::text)
    )::text, 'UTF8')), 'hex');

  RETURN pg_catalog.jsonb_build_object(
    'calculation_version', c_version, 'fingerprint', v_fingerprint,
    'employee_count', v_count, 'total_base', v_base::numeric(12,2),
    'total_deductions', v_deductions::numeric(12,2),
    'total_net_payable', (v_base - v_deductions)::numeric(12,2),
    'lines', v_lines, 'conflicts', v_conflicts, 'open_shifts', v_open_shifts);
END;
$fn$;

-- The stored lines and segments, in the shape _stage10_calculate_payroll uses.
CREATE FUNCTION public._stage10_stored_payroll_lines(p_run_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'employee_id', l.employee_id,
    'employee_code', l.employee_code_snapshot,
    'employee_name', l.employee_name_snapshot,
    'designation', l.designation_snapshot,
    'joined_on', l.joined_on_snapshot,
    'deactivated_on', l.deactivated_on_snapshot,
    'name_anonymized', l.name_anonymized,
    'days_in_month', l.days_in_month,
    'eligible_from', l.eligible_from,
    'eligible_to', l.eligible_to,
    'eligible_days', l.eligible_days,
    'absent_unpaid_days', l.absent_unpaid_days,
    'base_amount', l.base_amount,
    'attendance_deduction', l.attendance_deduction,
    'net_payable', l.net_payable,
    'segments', (
      SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'segment_no', g.segment_no,
        'compensation_id', g.compensation_id,
        'compensation_revision', g.compensation_revision,
        'monthly_salary', g.monthly_salary,
        'deductions_enabled', g.deductions_enabled,
        'segment_from', g.segment_from,
        'segment_to', g.segment_to,
        'days', g.days,
        'absent_unpaid_days', g.absent_unpaid_days,
        'base_numerator', g.base_numerator,
        'deduction_numerator', g.deduction_numerator
      ) ORDER BY g.segment_no)
      FROM public.payroll_line_segments AS g
      WHERE g.payroll_line_id = l.id AND g.business_id = l.business_id)
  ) ORDER BY l.employee_id), '[]'::jsonb)
  FROM public.payroll_lines AS l
  WHERE l.payroll_run_id = p_run_id;
$fn$;

CREATE FUNCTION public._stage10_payroll_result(p_run public.payroll_runs)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
  SELECT pg_catalog.jsonb_build_object(
    'run_id', (p_run).id, 'period_month', (p_run).period_month, 'status', (p_run).status,
    'calculation_version', (p_run).calculation_version, 'fingerprint', (p_run).fingerprint,
    'employee_count', (p_run).employee_count, 'total_base', (p_run).total_base,
    'total_deductions', (p_run).total_deductions, 'total_net_payable', (p_run).total_net_payable,
    'computed_at', (p_run).computed_at, 'finalized_at', (p_run).finalized_at,
    'lines', public._stage10_stored_payroll_lines((p_run).id));
$fn$;

-- -----------------------------------------------------------------------------
-- 2. compute_payroll_draft. Creates the draft, or recalculates it in place.
--    Repeating the call with unchanged data keeps the run id and fingerprint.
--    The result lists what would block finalizing: conflicts and open shifts.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.compute_payroll_draft(
  p_business_id uuid,
  p_period_month date
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
DECLARE
  v_run public.payroll_runs%ROWTYPE;
  v_frozen date;
  v_calc jsonb;
  v_recalculated boolean;
BEGIN
  IF p_business_id IS NULL OR p_period_month IS NULL THEN
    RAISE EXCEPTION 'p_business_id and p_period_month are required.' USING ERRCODE = '22023';
  END IF;
  -- The range check also refuses 'infinity'.
  IF p_period_month < DATE '1900-01-01' OR p_period_month > DATE '9999-12-01' THEN
    RAISE EXCEPTION 'A valid payroll month is required.' USING ERRCODE = '22023';
  END IF;
  IF EXTRACT(DAY FROM p_period_month) <> 1 THEN
    RAISE EXCEPTION 'The payroll month must be the first day of a month.' USING ERRCODE = '22023';
  END IF;

  PERFORM public._stage10_begin(p_business_id);

  SELECT r.* INTO v_run
  FROM public.payroll_runs AS r
  WHERE r.business_id = p_business_id AND r.status = 'draft'
  FOR UPDATE;

  v_frozen := public._stage10_frozen_through(p_business_id);
  IF v_frozen IS NULL THEN
    IF (p_period_month + interval '1 month')::date > (pg_catalog.now() AT TIME ZONE 'Asia/Kolkata')::date THEN
      PERFORM public._stage10_fail('22023', 'state_conflict',
        'The first payroll month must already have ended.');
    END IF;
  ELSIF p_period_month <= v_frozen THEN
    PERFORM public._stage10_fail('22023', 'period_finalized',
      'Payroll for this month, or for a later one, is already finalized.');
  ELSIF p_period_month <> v_frozen + 1 THEN
    PERFORM public._stage10_fail('22023', 'state_conflict',
      'Payroll months cannot be skipped. The next month is '
        || pg_catalog.to_char((v_frozen + 1)::timestamp, 'YYYY-MM') || '.');
  END IF;

  IF v_run.period_month <> p_period_month THEN
    PERFORM public._stage10_fail('22023', 'state_conflict',
      'There is already a draft for ' || pg_catalog.to_char(v_run.period_month::timestamp, 'YYYY-MM')
        || '. Discard it first.');
  END IF;
  v_recalculated := v_run.id IS NOT NULL;

  v_calc := public._stage10_calculate_payroll(p_business_id, p_period_month);
  PERFORM public._stage10_next_ledger_seq(p_business_id);

  IF v_recalculated THEN
    DELETE FROM public.payroll_line_segments AS g
    USING public.payroll_lines AS l
    WHERE l.id = g.payroll_line_id AND l.business_id = g.business_id
      AND l.payroll_run_id = v_run.id AND l.business_id = p_business_id;
    DELETE FROM public.payroll_lines AS l
    WHERE l.payroll_run_id = v_run.id AND l.business_id = p_business_id;

    UPDATE public.payroll_runs AS r
    SET calculation_version = (v_calc ->> 'calculation_version')::integer,
        fingerprint = v_calc ->> 'fingerprint',
        employee_count = (v_calc ->> 'employee_count')::integer,
        total_base = (v_calc ->> 'total_base')::numeric,
        total_deductions = (v_calc ->> 'total_deductions')::numeric,
        total_net_payable = (v_calc ->> 'total_net_payable')::numeric,
        computed_at = pg_catalog.now()
    WHERE r.id = v_run.id AND r.business_id = p_business_id
    RETURNING r.* INTO v_run;
  ELSE
    INSERT INTO public.payroll_runs (
      business_id, period_month, calculation_version, fingerprint, employee_count,
      total_base, total_deductions, total_net_payable
    ) VALUES (
      p_business_id, p_period_month, (v_calc ->> 'calculation_version')::integer, v_calc ->> 'fingerprint',
      (v_calc ->> 'employee_count')::integer, (v_calc ->> 'total_base')::numeric,
      (v_calc ->> 'total_deductions')::numeric, (v_calc ->> 'total_net_payable')::numeric
    ) RETURNING * INTO v_run;
  END IF;

  INSERT INTO public.payroll_lines (
    business_id, payroll_run_id, employee_id, employee_code_snapshot, employee_name_snapshot,
    designation_snapshot, joined_on_snapshot, deactivated_on_snapshot, name_anonymized,
    days_in_month, eligible_from, eligible_to, eligible_days, absent_unpaid_days,
    base_amount, attendance_deduction, net_payable
  )
  SELECT p_business_id, v_run.id, n.employee_id, n.employee_code, n.employee_name,
    n.designation, n.joined_on, n.deactivated_on, n.name_anonymized,
    n.days_in_month, n.eligible_from, n.eligible_to, n.eligible_days, n.absent_unpaid_days,
    n.base_amount, n.attendance_deduction, n.net_payable
  FROM pg_catalog.jsonb_to_recordset(v_calc -> 'lines') AS n(
    employee_id uuid, employee_code text, employee_name text, designation text, joined_on date,
    deactivated_on date, name_anonymized boolean, days_in_month smallint, eligible_from date,
    eligible_to date, eligible_days smallint, absent_unpaid_days smallint, base_amount numeric,
    attendance_deduction numeric, net_payable numeric)
  ORDER BY n.employee_id;

  INSERT INTO public.payroll_line_segments (
    business_id, payroll_line_id, employee_id, segment_no, compensation_id, compensation_revision,
    monthly_salary, deductions_enabled, segment_from, segment_to, days, absent_unpaid_days,
    base_numerator, deduction_numerator
  )
  SELECT p_business_id, l.id, l.employee_id, s.segment_no, s.compensation_id, s.compensation_revision,
    s.monthly_salary, s.deductions_enabled, s.segment_from, s.segment_to, s.days, s.absent_unpaid_days,
    s.base_numerator, s.deduction_numerator
  FROM pg_catalog.jsonb_array_elements(v_calc -> 'lines') AS n(line)
  JOIN public.payroll_lines AS l
    ON l.payroll_run_id = v_run.id AND l.business_id = p_business_id
   AND l.employee_id = (n.line ->> 'employee_id')::uuid
  CROSS JOIN LATERAL pg_catalog.jsonb_to_recordset(n.line -> 'segments') AS s(
    segment_no smallint, compensation_id uuid, compensation_revision integer, monthly_salary numeric,
    deductions_enabled boolean, segment_from date, segment_to date, days smallint,
    absent_unpaid_days smallint, base_numerator numeric, deduction_numerator numeric)
  ORDER BY l.employee_id, s.segment_no;

  RETURN public._stage10_payroll_result(v_run) || pg_catalog.jsonb_build_object(
    'conflicts', v_calc -> 'conflicts', 'open_shifts', v_calc -> 'open_shifts',
    'recalculated', v_recalculated);
END;
$fn$;

-- -----------------------------------------------------------------------------
-- 3. discard_payroll_draft. Drafts are not financial records. A run that no
--    longer exists gives the same answer as one that belongs to someone else.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.discard_payroll_draft(p_run_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
DECLARE
  v_business_id uuid;
  v_run public.payroll_runs%ROWTYPE;
BEGIN
  IF p_run_id IS NULL THEN
    RAISE EXCEPTION 'p_run_id is required.' USING ERRCODE = '22023';
  END IF;

  SELECT r.business_id INTO v_business_id FROM public.payroll_runs AS r WHERE r.id = p_run_id;
  PERFORM public._stage10_begin(v_business_id);
  SELECT * INTO v_run FROM public._stage10_lock_payroll_run(v_business_id, p_run_id);

  IF v_run.status <> 'draft' THEN
    PERFORM public._stage10_fail('22023', 'period_finalized', 'A finalized payroll cannot be deleted.');
  END IF;

  PERFORM public._stage10_next_ledger_seq(v_business_id);

  DELETE FROM public.payroll_line_segments AS g
  USING public.payroll_lines AS l
  WHERE l.id = g.payroll_line_id AND l.business_id = g.business_id
    AND l.payroll_run_id = p_run_id AND l.business_id = v_business_id;
  DELETE FROM public.payroll_lines AS l
  WHERE l.payroll_run_id = p_run_id AND l.business_id = v_business_id;
  DELETE FROM public.payroll_runs AS r
  WHERE r.id = p_run_id AND r.business_id = v_business_id;

  RETURN pg_catalog.jsonb_build_object(
    'run_id', v_run.id, 'period_month', v_run.period_month, 'discarded', true);
END;
$fn$;

-- -----------------------------------------------------------------------------
-- 4. finalize_payroll_run. The fingerprint the owner reviewed, the stored one
--    and a fresh calculation must all agree, so nothing unseen is finalized.
--    Repeating a successful call returns the finalized run.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.finalize_payroll_run(
  p_run_id uuid,
  p_expected_fingerprint text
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
  v_run public.payroll_runs%ROWTYPE;
  v_frozen date;
  v_calc jsonb;
  v_ledger bigint;
BEGIN
  IF p_run_id IS NULL OR p_expected_fingerprint IS NULL OR p_expected_fingerprint !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'p_run_id and the reviewed fingerprint are required.' USING ERRCODE = '22023';
  END IF;

  SELECT r.business_id INTO v_business_id FROM public.payroll_runs AS r WHERE r.id = p_run_id;
  v_uid := public._stage10_begin(v_business_id);
  SELECT * INTO v_run FROM public._stage10_lock_payroll_run(v_business_id, p_run_id);

  IF v_run.status = 'finalized' THEN
    IF v_run.fingerprint = p_expected_fingerprint THEN
      RETURN public._stage10_payroll_result(v_run) || pg_catalog.jsonb_build_object('replayed', true);
    END IF;
    PERFORM public._stage10_fail('22023', 'state_conflict', 'This payroll is already finalized.');
  END IF;

  v_frozen := public._stage10_frozen_through(v_business_id);
  IF v_frozen IS NOT NULL AND v_run.period_month <> v_frozen + 1 THEN
    PERFORM public._stage10_fail('22023', 'state_conflict', 'Payroll months must be finalized in order.');
  END IF;
  IF (v_run.period_month + interval '1 month')::date > (pg_catalog.now() AT TIME ZONE 'Asia/Kolkata')::date THEN
    PERFORM public._stage10_fail('22023', 'state_conflict',
      'Payroll can only be finalized after the month has ended.');
  END IF;

  v_calc := public._stage10_calculate_payroll(v_business_id, v_run.period_month);
  IF v_run.fingerprint <> p_expected_fingerprint
     OR v_run.fingerprint <> v_calc ->> 'fingerprint'
     OR v_run.calculation_version <> (v_calc ->> 'calculation_version')::integer
     OR v_run.employee_count <> (v_calc ->> 'employee_count')::integer
     OR v_run.total_base <> (v_calc ->> 'total_base')::numeric
     OR v_run.total_deductions <> (v_calc ->> 'total_deductions')::numeric
     OR public._stage10_stored_payroll_lines(v_run.id) <> v_calc -> 'lines' THEN
    PERFORM public._stage10_fail('22023', 'stale_draft',
      'Something changed since this payroll was reviewed. Recalculate and review it again.');
  END IF;
  IF pg_catalog.jsonb_array_length(v_calc -> 'open_shifts') > 0 THEN
    PERFORM public._stage10_fail('22023', 'state_conflict',
      'An open shift started in or before this month. Close or void it first.');
  END IF;
  IF pg_catalog.jsonb_array_length(v_calc -> 'conflicts') > 0 THEN
    PERFORM public._stage10_fail('22023', 'conflicts_with_absence_mark',
      'A day is marked as an unpaid absence but has recorded working time. Correct it first.');
  END IF;

  v_ledger := public._stage10_next_ledger_seq(v_business_id);

  UPDATE public.payroll_runs AS r
  SET status = 'finalized', finalized_at = pg_catalog.now(), finalized_by = v_uid, finalized_seq = v_ledger
  WHERE r.id = p_run_id AND r.business_id = v_business_id
  RETURNING r.* INTO v_run;

  RETURN public._stage10_payroll_result(v_run) || pg_catalog.jsonb_build_object('replayed', false);
END;
$fn$;

-- -----------------------------------------------------------------------------
-- 5. add_payroll_adjustment. The finalized line never changes: a correction is
--    a new signed row with a reason, counted on the India date it is recorded.
--    It cannot push the entitlement below what was already paid (or below 0).
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.add_payroll_adjustment(
  p_run_id uuid,
  p_employee_id uuid,
  p_idempotency_key uuid,
  p_amount numeric,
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
  v_fingerprint text;
  v_run public.payroll_runs%ROWTYPE;
  v_employee public.employees%ROWTYPE;
  v_stored public.payroll_adjustments%ROWTYPE;
  v_balance public.v_payroll_employee_balances%ROWTYPE;
  v_replayed boolean;
  v_ledger bigint;
BEGIN
  IF p_run_id IS NULL OR p_employee_id IS NULL OR p_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'p_run_id, p_employee_id and p_idempotency_key are required.' USING ERRCODE = '22023';
  END IF;
  -- NaN sorts above every number, so the range check refuses it too.
  IF p_amount IS NULL OR p_amount = 0 OR p_amount < -999999999.99 OR p_amount > 999999999.99
     OR p_amount <> pg_catalog.round(p_amount, 2) THEN
    RAISE EXCEPTION 'The amount must not be zero, with at most 2 decimals and at most 999999999.99 either way.'
      USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.char_length(v_reason) NOT BETWEEN 1 AND 300 THEN
    RAISE EXCEPTION 'A reason of 1 to 300 characters is required.' USING ERRCODE = '22023';
  END IF;

  v_fingerprint := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'operation', 'add_payroll_adjustment',
      'run_id', p_run_id,
      'employee_id', p_employee_id,
      'amount', p_amount::numeric(12,2)::text,
      'reason', v_reason
    )::text, 'UTF8')), 'hex');

  SELECT r.business_id INTO v_business_id FROM public.payroll_runs AS r WHERE r.id = p_run_id;
  v_uid := public._stage10_begin(v_business_id);
  SELECT * INTO v_run FROM public._stage10_lock_payroll_run(v_business_id, p_run_id);
  SELECT * INTO v_employee FROM public._stage10_lock_employee(v_business_id, p_employee_id);

  SELECT j.* INTO v_stored
  FROM public.payroll_adjustments AS j
  WHERE j.business_id = v_business_id AND j.idempotency_key = p_idempotency_key;
  v_replayed := public._stage10_idempotency_check(v_stored.request_fingerprint, v_fingerprint);

  IF NOT v_replayed THEN
    IF v_run.status <> 'finalized' THEN
      PERFORM public._stage10_fail('22023', 'state_conflict',
        'Only a finalized payroll can be adjusted. Recalculate the draft instead.');
    END IF;
    IF v_employee.joined_on >= (v_run.period_month + interval '1 month')::date
       OR v_employee.deactivated_on < v_run.period_month THEN
      RAISE EXCEPTION 'This employee was not employed in that month.' USING ERRCODE = '22023';
    END IF;

    SELECT b.* INTO v_balance
    FROM public.v_payroll_employee_balances AS b
    WHERE b.payroll_run_id = p_run_id AND b.employee_id = p_employee_id AND b.business_id = v_business_id;
    IF COALESCE(v_balance.entitlement, 0) + p_amount < COALESCE(v_balance.net_paid, 0) THEN
      PERFORM public._stage10_fail('22023', 'exceeds_outstanding',
        'This would reduce the salary below what was already paid.');
    END IF;

    v_ledger := public._stage10_next_ledger_seq(v_business_id);

    INSERT INTO public.payroll_adjustments (
      business_id, payroll_run_id, employee_id, amount, recognized_on, reason,
      ledger_seq, idempotency_key, request_fingerprint, created_by
    ) VALUES (
      v_business_id, p_run_id, p_employee_id, p_amount,
      (pg_catalog.now() AT TIME ZONE 'Asia/Kolkata')::date, v_reason,
      v_ledger, p_idempotency_key, v_fingerprint, v_uid
    ) RETURNING * INTO v_stored;
  END IF;

  SELECT b.* INTO v_balance
  FROM public.v_payroll_employee_balances AS b
  WHERE b.payroll_run_id = p_run_id AND b.employee_id = p_employee_id AND b.business_id = v_business_id;

  RETURN pg_catalog.jsonb_build_object(
    'adjustment_id', v_stored.id, 'run_id', v_stored.payroll_run_id, 'employee_id', v_stored.employee_id,
    'amount', v_stored.amount, 'recognized_on', v_stored.recognized_on, 'reason', v_stored.reason,
    'entitlement', v_balance.entitlement, 'net_paid', v_balance.net_paid,
    'outstanding', v_balance.outstanding, 'payment_status', v_balance.payment_status,
    'replayed', v_replayed);
END;
$fn$;

-- -----------------------------------------------------------------------------
-- 6. Ownership and privileges
-- -----------------------------------------------------------------------------
ALTER FUNCTION public._stage10_lock_payroll_run(uuid, uuid) OWNER TO postgres;
ALTER FUNCTION public._stage10_calculate_payroll(uuid, date) OWNER TO postgres;
ALTER FUNCTION public._stage10_stored_payroll_lines(uuid) OWNER TO postgres;
ALTER FUNCTION public._stage10_payroll_result(public.payroll_runs) OWNER TO postgres;
ALTER FUNCTION public.compute_payroll_draft(uuid, date) OWNER TO postgres;
ALTER FUNCTION public.discard_payroll_draft(uuid) OWNER TO postgres;
ALTER FUNCTION public.finalize_payroll_run(uuid, text) OWNER TO postgres;
ALTER FUNCTION public.add_payroll_adjustment(uuid, uuid, uuid, numeric, text) OWNER TO postgres;

REVOKE ALL ON FUNCTION public._stage10_lock_payroll_run(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._stage10_calculate_payroll(uuid, date)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._stage10_stored_payroll_lines(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._stage10_payroll_result(public.payroll_runs)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.compute_payroll_draft(uuid, date)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.discard_payroll_draft(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.finalize_payroll_run(uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.add_payroll_adjustment(uuid, uuid, uuid, numeric, text)
  FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.compute_payroll_draft(uuid, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.discard_payroll_draft(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_payroll_run(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.add_payroll_adjustment(uuid, uuid, uuid, numeric, text) TO authenticated;

COMMIT;
