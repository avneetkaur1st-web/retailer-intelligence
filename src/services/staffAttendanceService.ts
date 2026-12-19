// Attendance and shifts. Contract: migration 007. Writes go through its
// functions only; reads are limited to the owner's business.

import type { StaffResult } from '../types/staff.ts'
import { DAY_MARKS, type AttendanceDay, type AttendanceEntry, type DayMark } from '../types/staffAttendance.ts'
import { lastDayOfMonth, latestMarks } from '../utils/staffOperations.ts'
import { moment, oneOf, optionalMoment, seq } from './staffRows.ts'
import {
  callStaffFunction,
  date,
  NOT_CONFIGURED,
  optionalText,
  readAll,
  text,
  type Row,
  type StaffClient,
} from './staffService.ts'

const ENTRY_COLUMNS =
  'id, employee_id, work_date, started_at, ended_at, source, status, shift_label, note, void_reason'

function mapEntry(row: Row): AttendanceEntry {
  return {
    id: text(row, 'id'),
    employeeId: text(row, 'employee_id'),
    workDate: date(row, 'work_date'),
    startedAt: moment(row, 'started_at'),
    endedAt: optionalMoment(row, 'ended_at'),
    shiftLabel: optionalText(row, 'shift_label'),
    note: optionalText(row, 'note'),
    isCorrection: oneOf(row, 'source', ['clock', 'manual', 'correction']) === 'correction',
    isVoided: oneOf(row, 'status', ['active', 'voided']) === 'voided',
    voidReason: optionalText(row, 'void_reason'),
  }
}

export async function fetchAttendanceDay(
  client: StaffClient | null,
  businessId: string,
  day: string,
): Promise<StaffResult<AttendanceDay>> {
  if (!client) return { ok: false, error: NOT_CONFIGURED }
  const table = (name: string, columns: string) =>
    client.from(name).select(columns).eq('business_id', businessId)

  const [entries, openEntries, marks, conflicts, frozen] = await Promise.all([
    readAll(
      (from, to) =>
        table('attendance_entries', ENTRY_COLUMNS).eq('work_date', day).order('id', { ascending: true }).range(from, to),
      mapEntry,
    ),
    readAll(
      (from, to) =>
        table('attendance_entries', ENTRY_COLUMNS)
          .eq('status', 'active')
          .is('ended_at', null)
          .order('id', { ascending: true })
          .range(from, to),
      mapEntry,
    ),
    readAll(
      (from, to) =>
        table('attendance_day_marks', 'employee_id, work_date, revision, mark, reason')
          .eq('work_date', day)
          .order('id', { ascending: true })
          .range(from, to),
      (row) => ({
        employeeId: text(row, 'employee_id'),
        workDate: date(row, 'work_date'),
        revision: seq(row, 'revision'),
        mark: oneOf(row, 'mark', [...DAY_MARKS, 'cleared' as const]),
        reason: optionalText(row, 'reason'),
      }),
    ),
    readAll(
      (from, to) =>
        table('v_attendance_day_conflicts', 'employee_id, work_date, attendance_entry_id')
          .order('work_date', { ascending: true })
          .order('attendance_entry_id', { ascending: true })
          .range(from, to),
      (row) => ({ employeeId: text(row, 'employee_id'), workDate: date(row, 'work_date') }),
    ),
    readAll(
      (from, to) =>
        table('payroll_runs', 'period_month').eq('status', 'finalized').order('period_month', { ascending: true }).range(from, to),
      (row) => date(row, 'period_month'),
    ),
  ])

  if (!entries.ok) return entries
  if (!openEntries.ok) return openEntries
  if (!marks.ok) return marks
  if (!conflicts.ok) return conflicts
  if (!frozen.ok) return frozen
  const lastMonth = frozen.value.at(-1)
  return {
    ok: true,
    value: {
      entries: [...entries.value].sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt)),
      openEntries: openEntries.value,
      marks: latestMarks(marks.value),
      conflicts: conflicts.value,
      frozenThrough: lastMonth === undefined ? null : lastDayOfMonth(lastMonth),
    },
  }
}

/** startedAt null: now, by the server's clock. */
export function clockIn(
  client: StaffClient | null,
  params: { readonly employeeId: string; readonly idempotencyKey: string; readonly startedAt: string | null; readonly shiftLabel: string | null },
) {
  return callStaffFunction(
    client,
    'clock_in',
    {
      p_employee_id: params.employeeId,
      p_idempotency_key: params.idempotencyKey,
      p_started_at: params.startedAt,
      p_shift_label: params.shiftLabel,
    },
    'entry_id',
    { employee_id: params.employeeId },
  )
}

/** endedAt null: now, by the server's clock. */
export function clockOut(client: StaffClient | null, params: { readonly entryId: string; readonly endedAt: string | null }) {
  return callStaffFunction(
    client,
    'clock_out',
    { p_entry_id: params.entryId, p_ended_at: params.endedAt },
    'entry_id',
    { entry_id: params.entryId },
  )
}

export interface ShiftPayload {
  readonly startedAt: string
  readonly endedAt: string | null
  readonly note: string | null
  readonly shiftLabel: string | null
}

export function recordShift(
  client: StaffClient | null,
  params: { readonly employeeId: string; readonly idempotencyKey: string; readonly shift: ShiftPayload },
) {
  return callStaffFunction(
    client,
    'record_attendance_interval',
    {
      p_employee_id: params.employeeId,
      p_idempotency_key: params.idempotencyKey,
      p_started_at: params.shift.startedAt,
      p_ended_at: params.shift.endedAt,
      p_note: params.shift.note,
      p_shift_label: params.shift.shiftLabel,
    },
    'entry_id',
    { employee_id: params.employeeId },
  )
}

/** The old entry is voided and a linked replacement is stored. */
export function correctShift(
  client: StaffClient | null,
  params: { readonly entryId: string; readonly idempotencyKey: string; readonly shift: ShiftPayload; readonly reason: string },
) {
  return callStaffFunction(
    client,
    'correct_attendance_entry',
    {
      p_entry_id: params.entryId,
      p_idempotency_key: params.idempotencyKey,
      p_started_at: params.shift.startedAt,
      p_ended_at: params.shift.endedAt,
      p_reason: params.reason,
      p_note: params.shift.note,
      p_shift_label: params.shift.shiftLabel,
    },
    'entry_id',
    { replaces_entry_id: params.entryId },
  )
}

export function voidShift(client: StaffClient | null, params: { readonly entryId: string; readonly reason: string }) {
  return callStaffFunction(
    client,
    'void_attendance_entry',
    { p_entry_id: params.entryId, p_reason: params.reason },
    'entry_id',
    { entry_id: params.entryId },
  )
}

export function setDayMark(
  client: StaffClient | null,
  params: {
    readonly employeeId: string
    readonly idempotencyKey: string
    readonly workDate: string
    readonly mark: DayMark | 'cleared'
    readonly reason: string | null
  },
) {
  return callStaffFunction(
    client,
    'set_attendance_day_mark',
    {
      p_employee_id: params.employeeId,
      p_idempotency_key: params.idempotencyKey,
      p_work_date: params.workDate,
      p_mark: params.mark,
      p_reason: params.reason,
    },
    'mark_id',
    { employee_id: params.employeeId, work_date: params.workDate, mark: params.mark },
  )
}
