-- =============================================================================
-- Migration: 007_stage10_attendance_functions.sql
-- Stage 10, P3-5: attendance and shift write functions
--
-- STATUS: LOCAL DRAFT. Not installed anywhere and not yet run against
-- PostgreSQL. Needs its own database tests and an explicit approval first.
--
-- Prerequisites: 005 (tables, policies, helpers, guard triggers) and 006
-- (_stage10_frozen_through). Neither file is changed here.
--
-- Two additions to the 005 attendance tables (section 1):
--   - attendance_entries.shift_label (optional text);
--   - 'half_day' as an allowed day mark.
--   Row security, policies, grants and guard triggers stay as they are. The
--   guard compares whole rows, so a stored shift label can never be edited.
--
-- Public functions (EXECUTE for authenticated only):
--   clock_in                    key retry    opens a shift
--   clock_out                   state retry  closes it, once
--   record_attendance_interval  key retry    adds a finished shift
--   correct_attendance_entry    key retry    voids an entry + linked replacement
--   void_attendance_entry       state retry  voids an entry, once
--   set_attendance_day_mark     key retry    new revision of a day's mark
--
-- Shared rules (approved 1D sections B5 and C):
--   - Locks: profile, business, counters (_stage10_begin), employee, entry.
--   - work_date is the India date the shift started on. An overnight shift
--     counts as worked time on both dates.
--   - Entries of one employee never overlap. Back-to-back shifts are allowed.
--     An open shift overlaps everything after its start.
--   - An absent_unpaid mark and worked time can't share a day.
--   - Nothing on or before the last finalized payroll day can be added,
--     closed, voided, corrected or marked.
--   - Nothing here reads or writes salary. Only absent_unpaid can matter to a
--     later payroll run, and only where deductions are turned on. half_day is
--     a record only: the approved payroll rules count whole absent days.
--   - Each completed write takes exactly one ledger sequence.
-- =============================================================================
BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Table additions
-- -----------------------------------------------------------------------------
ALTER TABLE public.attendance_entries
  ADD COLUMN shift_label text,
  ADD CONSTRAINT attendance_entries_shift_label_len_check
    CHECK (shift_label IS NULL OR pg_catalog.char_length(shift_label) BETWEEN 1 AND 40);

-- The 005 list plus 'half_day'. Every mark that was allowed stays allowed.
ALTER TABLE public.attendance_day_marks
  DROP CONSTRAINT attendance_day_marks_mark_check,
  ADD CONSTRAINT attendance_day_marks_mark_check CHECK (
    mark IN ('present', 'absent_unpaid', 'half_day', 'paid_leave', 'weekly_off', 'holiday', 'cleared')
  );

-- -----------------------------------------------------------------------------
-- 2. Internal helpers (EXECUTE for nobody)
--    _stage10_lock_employee: after _stage10_begin, locks the employee. Former
--    employees are accepted (history can be corrected), anonymized ones not.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public._stage10_lock_employee(
  p_business_id uuid,
  p_employee_id uuid
)
RETURNS public.employees
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
DECLARE
  v_employee public.employees%ROWTYPE;
BEGIN
  SELECT e.* INTO v_employee
  FROM public.employees AS e
  WHERE e.id = p_employee_id AND e.business_id = p_business_id
  FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM public._stage10_fail('42501', 'access_denied', 'Business not found or access denied.');
  END IF;
  IF v_employee.is_anonymized THEN
    PERFORM public._stage10_fail('22023', 'state_conflict',
      'This employee record was anonymized and can no longer be changed.');
  END IF;
  RETURN v_employee;
END;
$fn$;

-- Every rule for one shift, in one place. p_ended_at NULL means still open.
-- p_ignore_entry_id is the entry being closed or replaced. Returns work_date.
CREATE FUNCTION public._stage10_check_shift(
  p_business_id uuid,
  p_employee_id uuid,
  p_joined_on date,
  p_left_on date,
  p_started_at timestamptz,
  p_ended_at timestamptz,
  p_ignore_entry_id uuid
)
RETURNS date
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
DECLARE
  v_latest timestamptz := pg_catalog.clock_timestamp() + interval '5 minutes';
  v_work_date date;
  v_period tstzrange;
BEGIN
  IF p_started_at IS NULL OR NOT pg_catalog.isfinite(p_started_at)
     OR (p_ended_at IS NOT NULL AND NOT pg_catalog.isfinite(p_ended_at)) THEN
    RAISE EXCEPTION 'A valid start and end time are required.' USING ERRCODE = '22023';
  END IF;
  -- Five minutes of allowance for clock differences.
  IF p_started_at > v_latest OR p_ended_at > v_latest THEN
    RAISE EXCEPTION 'Attendance times cannot be in the future.' USING ERRCODE = '22023';
  END IF;
  IF p_ended_at <= p_started_at THEN
    RAISE EXCEPTION 'The end time must be after the start time.' USING ERRCODE = '22023';
  END IF;
  IF p_ended_at - p_started_at > interval '24 hours' THEN
    RAISE EXCEPTION 'A shift cannot be longer than 24 hours.' USING ERRCODE = '22023';
  END IF;

  v_work_date := (p_started_at AT TIME ZONE 'Asia/Kolkata')::date;
  IF v_work_date < p_joined_on OR v_work_date > p_left_on THEN
    RAISE EXCEPTION 'The shift must start within the employment period.' USING ERRCODE = '22023';
  END IF;
  IF v_work_date <= public._stage10_frozen_through(p_business_id) THEN
    PERFORM public._stage10_fail('22023', 'period_finalized',
      'The shift starts inside a finalized payroll month.');
  END IF;

  v_period := pg_catalog.tstzrange(p_started_at, p_ended_at, '[)');
  IF EXISTS (
    SELECT 1 FROM public.attendance_entries AS a
    WHERE a.employee_id = p_employee_id AND a.business_id = p_business_id
      AND a.status = 'active' AND a.id IS DISTINCT FROM p_ignore_entry_id
      AND a.period OPERATOR(pg_catalog.&&) v_period
  ) THEN
    PERFORM public._stage10_fail('23P01', 'overlap',
      'This overlaps another shift of the same employee.');
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (
      SELECT DISTINCT ON (m.work_date) m.work_date, m.mark
      FROM public.attendance_day_marks AS m
      WHERE m.employee_id = p_employee_id AND m.business_id = p_business_id
        AND m.work_date >= v_work_date
      ORDER BY m.work_date, m.revision DESC
    ) AS latest
    WHERE latest.mark = 'absent_unpaid'
      AND v_period OPERATOR(pg_catalog.&&) pg_catalog.tstzrange(
        (latest.work_date::timestamp AT TIME ZONE 'Asia/Kolkata'),
        ((latest.work_date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'), '[)')
  ) THEN
    PERFORM public._stage10_fail('22023', 'conflicts_with_absence_mark',
      'The shift covers a day marked as an unpaid absence. Clear that mark first.');
  END IF;

  RETURN v_work_date;
END;
$fn$;

CREATE FUNCTION public._stage10_attendance_result(
  p_entry public.attendance_entries,
  p_replayed boolean
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $fn$
  SELECT pg_catalog.jsonb_build_object(
    'entry_id', (p_entry).id, 'employee_id', (p_entry).employee_id,
    'work_date', (p_entry).work_date, 'started_at', (p_entry).started_at,
    'ended_at', (p_entry).ended_at, 'status', (p_entry).status,
    'shift_label', (p_entry).shift_label, 'replaces_entry_id', (p_entry).replaces_entry_id,
    'replayed', p_replayed);
$fn$;

-- -----------------------------------------------------------------------------
-- 3. clock_in. Without p_started_at the shift starts now; the retry check then
--    stores "no time given", so repeating the call still finds the same shift.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.clock_in(
  p_employee_id uuid,
  p_idempotency_key uuid,
  p_started_at timestamptz DEFAULT NULL,
  p_shift_label text DEFAULT NULL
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
  v_label text := NULLIF(pg_catalog.btrim(COALESCE(p_shift_label, '')), '');
  v_employee public.employees%ROWTYPE;
  v_stored public.attendance_entries%ROWTYPE;
  v_started_at timestamptz;
  v_fingerprint text;
  v_work_date date;
  v_ledger bigint;
BEGIN
  IF p_employee_id IS NULL OR p_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'p_employee_id and p_idempotency_key are required.' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.char_length(v_label) > 40 THEN
    RAISE EXCEPTION 'Shift label must be 40 characters or fewer.' USING ERRCODE = '22023';
  END IF;

  -- Epoch numbers keep the fingerprint independent of the session time zone.
  v_fingerprint := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'operation', 'clock_in',
      'employee_id', p_employee_id,
      'started_at', EXTRACT(EPOCH FROM p_started_at),
      'shift_label', v_label
    )::text, 'UTF8')), 'hex');

  SELECT e.business_id INTO v_business_id FROM public.employees AS e WHERE e.id = p_employee_id;
  v_uid := public._stage10_begin(v_business_id);
  SELECT * INTO v_employee FROM public._stage10_lock_employee(v_business_id, p_employee_id);

  SELECT a.* INTO v_stored
  FROM public.attendance_entries AS a
  WHERE a.business_id = v_business_id AND a.idempotency_key = p_idempotency_key;
  IF public._stage10_idempotency_check(v_stored.request_fingerprint, v_fingerprint) THEN
    RETURN public._stage10_attendance_result(v_stored, true);
  END IF;

  IF v_employee.status <> 'active' THEN
    PERFORM public._stage10_fail('22023', 'state_conflict',
      'Attendance can only be added for an active employee.');
  END IF;
  v_started_at := COALESCE(p_started_at, pg_catalog.clock_timestamp());
  v_work_date := public._stage10_check_shift(
    v_business_id, v_employee.id, v_employee.joined_on, v_employee.deactivated_on,
    v_started_at, NULL, NULL);

  v_ledger := public._stage10_next_ledger_seq(v_business_id);

  INSERT INTO public.attendance_entries (
    business_id, employee_id, started_at, ended_at, work_date, source, replaces_entry_id,
    note, shift_label, ledger_seq, idempotency_key, request_fingerprint, created_by
  ) VALUES (
    v_business_id, p_employee_id, v_started_at, NULL, v_work_date, 'clock', NULL,
    NULL, v_label, v_ledger, p_idempotency_key, v_fingerprint, v_uid
  ) RETURNING * INTO v_stored;

  RETURN public._stage10_attendance_result(v_stored, false);
END;
$fn$;

-- -----------------------------------------------------------------------------
-- 4. clock_out. Without p_ended_at the shift ends now. Repeating it, with the
--    same end time or none, returns the stored shift.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.clock_out(
  p_entry_id uuid,
  p_ended_at timestamptz DEFAULT NULL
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
  v_employee public.employees%ROWTYPE;
  v_entry public.attendance_entries%ROWTYPE;
  v_ended_at timestamptz;
  v_ledger bigint;
BEGIN
  IF p_entry_id IS NULL THEN
    RAISE EXCEPTION 'p_entry_id is required.' USING ERRCODE = '22023';
  END IF;

  SELECT a.business_id, a.employee_id INTO v_business_id, v_employee_id
  FROM public.attendance_entries AS a WHERE a.id = p_entry_id;
  v_uid := public._stage10_begin(v_business_id);
  SELECT * INTO v_employee FROM public._stage10_lock_employee(v_business_id, v_employee_id);
  SELECT a.* INTO v_entry
  FROM public.attendance_entries AS a
  WHERE a.id = p_entry_id AND a.business_id = v_business_id
  FOR UPDATE;

  IF v_entry.status <> 'active' THEN
    PERFORM public._stage10_fail('22023', 'state_conflict', 'This attendance entry was voided.');
  END IF;
  IF v_entry.ended_at IS NOT NULL THEN
    IF v_entry.closed_at IS NOT NULL AND (p_ended_at IS NULL OR p_ended_at = v_entry.ended_at) THEN
      RETURN public._stage10_attendance_result(v_entry, true);
    END IF;
    PERFORM public._stage10_fail('22023', 'state_conflict', 'This shift has already ended.');
  END IF;

  v_ended_at := COALESCE(p_ended_at, pg_catalog.clock_timestamp());
  PERFORM public._stage10_check_shift(
    v_business_id, v_employee.id, v_employee.joined_on, v_employee.deactivated_on,
    v_entry.started_at, v_ended_at, v_entry.id);

  v_ledger := public._stage10_next_ledger_seq(v_business_id);

  UPDATE public.attendance_entries AS a
  SET ended_at = v_ended_at, closed_at = pg_catalog.clock_timestamp(), closed_by = v_uid, closed_seq = v_ledger
  WHERE a.id = p_entry_id AND a.business_id = v_business_id
  RETURNING a.* INTO v_entry;

  RETURN public._stage10_attendance_result(v_entry, false);
END;
$fn$;

-- -----------------------------------------------------------------------------
-- 5. record_attendance_interval. A finished shift entered by hand.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.record_attendance_interval(
  p_employee_id uuid,
  p_idempotency_key uuid,
  p_started_at timestamptz,
  p_ended_at timestamptz,
  p_note text DEFAULT NULL,
  p_shift_label text DEFAULT NULL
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
  v_note text := NULLIF(pg_catalog.btrim(COALESCE(p_note, '')), '');
  v_label text := NULLIF(pg_catalog.btrim(COALESCE(p_shift_label, '')), '');
  v_employee public.employees%ROWTYPE;
  v_stored public.attendance_entries%ROWTYPE;
  v_fingerprint text;
  v_work_date date;
  v_ledger bigint;
BEGIN
  IF p_employee_id IS NULL OR p_idempotency_key IS NULL OR p_started_at IS NULL OR p_ended_at IS NULL THEN
    RAISE EXCEPTION 'p_employee_id, p_idempotency_key, p_started_at and p_ended_at are required.' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.char_length(v_note) > 300 THEN
    RAISE EXCEPTION 'Note must be 300 characters or fewer.' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.char_length(v_label) > 40 THEN
    RAISE EXCEPTION 'Shift label must be 40 characters or fewer.' USING ERRCODE = '22023';
  END IF;

  v_fingerprint := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'operation', 'record_attendance_interval',
      'employee_id', p_employee_id,
      'started_at', EXTRACT(EPOCH FROM p_started_at),
      'ended_at', EXTRACT(EPOCH FROM p_ended_at),
      'note', v_note,
      'shift_label', v_label
    )::text, 'UTF8')), 'hex');

  SELECT e.business_id INTO v_business_id FROM public.employees AS e WHERE e.id = p_employee_id;
  v_uid := public._stage10_begin(v_business_id);
  SELECT * INTO v_employee FROM public._stage10_lock_employee(v_business_id, p_employee_id);

  SELECT a.* INTO v_stored
  FROM public.attendance_entries AS a
  WHERE a.business_id = v_business_id AND a.idempotency_key = p_idempotency_key;
  IF public._stage10_idempotency_check(v_stored.request_fingerprint, v_fingerprint) THEN
    RETURN public._stage10_attendance_result(v_stored, true);
  END IF;

  IF v_employee.status <> 'active' THEN
    PERFORM public._stage10_fail('22023', 'state_conflict',
      'Attendance can only be added for an active employee.');
  END IF;
  v_work_date := public._stage10_check_shift(
    v_business_id, v_employee.id, v_employee.joined_on, v_employee.deactivated_on,
    p_started_at, p_ended_at, NULL);

  v_ledger := public._stage10_next_ledger_seq(v_business_id);

  INSERT INTO public.attendance_entries (
    business_id, employee_id, started_at, ended_at, work_date, source, replaces_entry_id,
    note, shift_label, ledger_seq, idempotency_key, request_fingerprint, created_by
  ) VALUES (
    v_business_id, p_employee_id, p_started_at, p_ended_at, v_work_date, 'manual', NULL,
    v_note, v_label, v_ledger, p_idempotency_key, v_fingerprint, v_uid
  ) RETURNING * INTO v_stored;

  RETURN public._stage10_attendance_result(v_stored, false);
END;
$fn$;

-- -----------------------------------------------------------------------------
-- 6. correct_attendance_entry. The old entry is voided with the reason and a
--    linked replacement is added, together or not at all. Each entry can be
--    replaced once, so the chain of corrections stays readable. p_ended_at may
--    be NULL only while the old entry is still open. For p_note and
--    p_shift_label, NULL keeps the old value and '' removes it.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.correct_attendance_entry(
  p_entry_id uuid,
  p_idempotency_key uuid,
  p_started_at timestamptz,
  p_ended_at timestamptz,
  p_reason text,
  p_note text DEFAULT NULL,
  p_shift_label text DEFAULT NULL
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
  v_note text := NULLIF(pg_catalog.btrim(COALESCE(p_note, '')), '');
  v_label text := NULLIF(pg_catalog.btrim(COALESCE(p_shift_label, '')), '');
  v_employee public.employees%ROWTYPE;
  v_entry public.attendance_entries%ROWTYPE;
  v_stored public.attendance_entries%ROWTYPE;
  v_fingerprint text;
  v_work_date date;
  v_ledger bigint;
BEGIN
  IF p_entry_id IS NULL OR p_idempotency_key IS NULL OR p_started_at IS NULL THEN
    RAISE EXCEPTION 'p_entry_id, p_idempotency_key and p_started_at are required.' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.char_length(v_reason) NOT BETWEEN 1 AND 300 THEN
    RAISE EXCEPTION 'A reason of 1 to 300 characters is required.' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.char_length(v_note) > 300 THEN
    RAISE EXCEPTION 'Note must be 300 characters or fewer.' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.char_length(v_label) > 40 THEN
    RAISE EXCEPTION 'Shift label must be 40 characters or fewer.' USING ERRCODE = '22023';
  END IF;

  v_fingerprint := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'operation', 'correct_attendance_entry',
      'entry_id', p_entry_id,
      'started_at', EXTRACT(EPOCH FROM p_started_at),
      'ended_at', EXTRACT(EPOCH FROM p_ended_at),
      'reason', v_reason,
      'note', pg_catalog.btrim(p_note),
      'shift_label', pg_catalog.btrim(p_shift_label)
    )::text, 'UTF8')), 'hex');

  SELECT a.business_id, a.employee_id INTO v_business_id, v_employee_id
  FROM public.attendance_entries AS a WHERE a.id = p_entry_id;
  v_uid := public._stage10_begin(v_business_id);
  SELECT * INTO v_employee FROM public._stage10_lock_employee(v_business_id, v_employee_id);
  SELECT a.* INTO v_entry
  FROM public.attendance_entries AS a
  WHERE a.id = p_entry_id AND a.business_id = v_business_id
  FOR UPDATE;

  SELECT a.* INTO v_stored
  FROM public.attendance_entries AS a
  WHERE a.business_id = v_business_id AND a.idempotency_key = p_idempotency_key;
  IF public._stage10_idempotency_check(v_stored.request_fingerprint, v_fingerprint) THEN
    RETURN public._stage10_attendance_result(v_stored, true);
  END IF;

  IF v_entry.status <> 'active' THEN
    PERFORM public._stage10_fail('22023', 'state_conflict',
      'This attendance entry was already voided or corrected.');
  END IF;
  IF p_ended_at IS NULL AND v_entry.ended_at IS NOT NULL THEN
    RAISE EXCEPTION 'An end time is required to correct a finished shift.' USING ERRCODE = '22023';
  END IF;
  IF v_entry.work_date <= public._stage10_frozen_through(v_business_id) THEN
    PERFORM public._stage10_fail('22023', 'period_finalized',
      'The shift starts inside a finalized payroll month.');
  END IF;
  v_work_date := public._stage10_check_shift(
    v_business_id, v_employee.id, v_employee.joined_on, v_employee.deactivated_on,
    p_started_at, p_ended_at, v_entry.id);
  IF p_note IS NULL THEN
    v_note := v_entry.note;
  END IF;
  IF p_shift_label IS NULL THEN
    v_label := v_entry.shift_label;
  END IF;

  v_ledger := public._stage10_next_ledger_seq(v_business_id);

  UPDATE public.attendance_entries AS a
  SET status = 'voided', voided_at = pg_catalog.clock_timestamp(), voided_by = v_uid,
      voided_seq = v_ledger, void_reason = v_reason
  WHERE a.id = p_entry_id AND a.business_id = v_business_id;

  INSERT INTO public.attendance_entries (
    business_id, employee_id, started_at, ended_at, work_date, source, replaces_entry_id,
    note, shift_label, ledger_seq, idempotency_key, request_fingerprint, created_by
  ) VALUES (
    v_business_id, v_entry.employee_id, p_started_at, p_ended_at, v_work_date, 'correction', v_entry.id,
    v_note, v_label, v_ledger, p_idempotency_key, v_fingerprint, v_uid
  ) RETURNING * INTO v_stored;

  RETURN public._stage10_attendance_result(v_stored, false);
END;
$fn$;

-- -----------------------------------------------------------------------------
-- 7. void_attendance_entry. For an entry that never happened.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.void_attendance_entry(
  p_entry_id uuid,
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
  v_employee public.employees%ROWTYPE;
  v_entry public.attendance_entries%ROWTYPE;
  v_ledger bigint;
BEGIN
  IF p_entry_id IS NULL THEN
    RAISE EXCEPTION 'p_entry_id is required.' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.char_length(v_reason) NOT BETWEEN 1 AND 300 THEN
    RAISE EXCEPTION 'A reason of 1 to 300 characters is required.' USING ERRCODE = '22023';
  END IF;

  SELECT a.business_id, a.employee_id INTO v_business_id, v_employee_id
  FROM public.attendance_entries AS a WHERE a.id = p_entry_id;
  v_uid := public._stage10_begin(v_business_id);
  SELECT * INTO v_employee FROM public._stage10_lock_employee(v_business_id, v_employee_id);
  SELECT a.* INTO v_entry
  FROM public.attendance_entries AS a
  WHERE a.id = p_entry_id AND a.business_id = v_business_id
  FOR UPDATE;

  IF v_entry.status = 'voided' THEN
    IF v_entry.void_reason = v_reason AND NOT EXISTS (
      SELECT 1 FROM public.attendance_entries AS r
      WHERE r.replaces_entry_id = v_entry.id AND r.business_id = v_business_id
    ) THEN
      RETURN public._stage10_attendance_result(v_entry, true);
    END IF;
    PERFORM public._stage10_fail('22023', 'state_conflict',
      'This attendance entry was already voided or corrected.');
  END IF;
  IF v_entry.work_date <= public._stage10_frozen_through(v_business_id) THEN
    PERFORM public._stage10_fail('22023', 'period_finalized',
      'The shift starts inside a finalized payroll month.');
  END IF;

  v_ledger := public._stage10_next_ledger_seq(v_business_id);

  UPDATE public.attendance_entries AS a
  SET status = 'voided', voided_at = pg_catalog.clock_timestamp(), voided_by = v_uid,
      voided_seq = v_ledger, void_reason = v_reason
  WHERE a.id = p_entry_id AND a.business_id = v_business_id
  RETURNING a.* INTO v_entry;

  RETURN public._stage10_attendance_result(v_entry, false);
END;
$fn$;

-- -----------------------------------------------------------------------------
-- 8. set_attendance_day_mark. Never edits a mark: a change is a new revision and
--    needs a reason. 'cleared' removes the current mark and keeps the history.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.set_attendance_day_mark(
  p_employee_id uuid,
  p_idempotency_key uuid,
  p_work_date date,
  p_mark text,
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
  v_stored public.attendance_day_marks%ROWTYPE;
  v_latest public.attendance_day_marks%ROWTYPE;
  v_ledger bigint;
BEGIN
  IF p_employee_id IS NULL OR p_idempotency_key IS NULL OR p_work_date IS NULL OR p_mark IS NULL THEN
    RAISE EXCEPTION 'p_employee_id, p_idempotency_key, p_work_date and p_mark are required.' USING ERRCODE = '22023';
  END IF;
  IF p_mark NOT IN ('present', 'absent_unpaid', 'half_day', 'paid_leave', 'weekly_off', 'holiday', 'cleared') THEN
    RAISE EXCEPTION 'Unknown attendance mark.' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.char_length(v_reason) > 300 THEN
    RAISE EXCEPTION 'Reason must be 300 characters or fewer.' USING ERRCODE = '22023';
  END IF;

  v_fingerprint := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'operation', 'set_attendance_day_mark',
      'employee_id', p_employee_id,
      'work_date', p_work_date,
      'mark', p_mark,
      'reason', v_reason
    )::text, 'UTF8')), 'hex');

  SELECT e.business_id INTO v_business_id FROM public.employees AS e WHERE e.id = p_employee_id;
  v_uid := public._stage10_begin(v_business_id);
  SELECT * INTO v_employee FROM public._stage10_lock_employee(v_business_id, p_employee_id);

  SELECT m.* INTO v_stored
  FROM public.attendance_day_marks AS m
  WHERE m.business_id = v_business_id AND m.idempotency_key = p_idempotency_key;
  IF public._stage10_idempotency_check(v_stored.request_fingerprint, v_fingerprint) THEN
    RETURN pg_catalog.jsonb_build_object(
      'mark_id', v_stored.id, 'employee_id', v_stored.employee_id, 'work_date', v_stored.work_date,
      'mark', v_stored.mark, 'revision', v_stored.revision, 'replayed', true);
  END IF;

  IF p_work_date > (pg_catalog.clock_timestamp() AT TIME ZONE 'Asia/Kolkata')::date THEN
    RAISE EXCEPTION 'The date cannot be in the future.' USING ERRCODE = '22023';
  END IF;
  IF p_work_date < v_employee.joined_on OR p_work_date > v_employee.deactivated_on THEN
    RAISE EXCEPTION 'The date must be within the employment period.' USING ERRCODE = '22023';
  END IF;
  IF p_work_date <= public._stage10_frozen_through(v_business_id) THEN
    PERFORM public._stage10_fail('22023', 'period_finalized',
      'The date is inside a finalized payroll month.');
  END IF;

  SELECT m.* INTO v_latest
  FROM public.attendance_day_marks AS m
  WHERE m.employee_id = p_employee_id AND m.business_id = v_business_id AND m.work_date = p_work_date
  ORDER BY m.revision DESC
  LIMIT 1;
  IF p_mark = 'cleared' AND (v_latest.id IS NULL OR v_latest.mark = 'cleared') THEN
    PERFORM public._stage10_fail('22023', 'state_conflict', 'There is no mark on this date to clear.');
  END IF;
  IF v_latest.id IS NOT NULL AND v_reason IS NULL THEN
    RAISE EXCEPTION 'A reason is required to change an existing mark.' USING ERRCODE = '22023';
  END IF;

  IF p_mark = 'absent_unpaid' AND EXISTS (
    SELECT 1 FROM public.attendance_entries AS a
    WHERE a.employee_id = p_employee_id AND a.business_id = v_business_id AND a.status = 'active'
      AND a.period OPERATOR(pg_catalog.&&) pg_catalog.tstzrange(
        (p_work_date::timestamp AT TIME ZONE 'Asia/Kolkata'),
        ((p_work_date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'), '[)')
  ) THEN
    PERFORM public._stage10_fail('22023', 'conflicts_with_absence_mark',
      'There is recorded working time on this day, so it cannot be an unpaid absence.');
  END IF;

  v_ledger := public._stage10_next_ledger_seq(v_business_id);

  INSERT INTO public.attendance_day_marks (
    business_id, employee_id, work_date, revision, mark, reason,
    ledger_seq, idempotency_key, request_fingerprint, created_by
  ) VALUES (
    v_business_id, p_employee_id, p_work_date, COALESCE(v_latest.revision, 0) + 1, p_mark, v_reason,
    v_ledger, p_idempotency_key, v_fingerprint, v_uid
  ) RETURNING * INTO v_stored;

  RETURN pg_catalog.jsonb_build_object(
    'mark_id', v_stored.id, 'employee_id', v_stored.employee_id, 'work_date', v_stored.work_date,
    'mark', v_stored.mark, 'revision', v_stored.revision, 'replayed', false);
END;
$fn$;

-- -----------------------------------------------------------------------------
-- 9. Ownership and privileges
-- -----------------------------------------------------------------------------
ALTER FUNCTION public._stage10_lock_employee(uuid, uuid) OWNER TO postgres;
ALTER FUNCTION public._stage10_check_shift(uuid, uuid, date, date, timestamptz, timestamptz, uuid) OWNER TO postgres;
ALTER FUNCTION public._stage10_attendance_result(public.attendance_entries, boolean) OWNER TO postgres;
ALTER FUNCTION public.clock_in(uuid, uuid, timestamptz, text) OWNER TO postgres;
ALTER FUNCTION public.clock_out(uuid, timestamptz) OWNER TO postgres;
ALTER FUNCTION public.record_attendance_interval(uuid, uuid, timestamptz, timestamptz, text, text) OWNER TO postgres;
ALTER FUNCTION public.correct_attendance_entry(uuid, uuid, timestamptz, timestamptz, text, text, text) OWNER TO postgres;
ALTER FUNCTION public.void_attendance_entry(uuid, text) OWNER TO postgres;
ALTER FUNCTION public.set_attendance_day_mark(uuid, uuid, date, text, text) OWNER TO postgres;

REVOKE ALL ON FUNCTION public._stage10_lock_employee(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._stage10_check_shift(uuid, uuid, date, date, timestamptz, timestamptz, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._stage10_attendance_result(public.attendance_entries, boolean)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.clock_in(uuid, uuid, timestamptz, text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.clock_out(uuid, timestamptz)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.record_attendance_interval(uuid, uuid, timestamptz, timestamptz, text, text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.correct_attendance_entry(uuid, uuid, timestamptz, timestamptz, text, text, text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.void_attendance_entry(uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.set_attendance_day_mark(uuid, uuid, date, text, text)
  FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.clock_in(uuid, uuid, timestamptz, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.clock_out(uuid, timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_attendance_interval(uuid, uuid, timestamptz, timestamptz, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.correct_attendance_entry(uuid, uuid, timestamptz, timestamptz, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.void_attendance_entry(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_attendance_day_mark(uuid, uuid, date, text, text) TO authenticated;

COMMIT;
