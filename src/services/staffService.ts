import type { SupabaseClient } from '@supabase/supabase-js'
import type {
  CompensationRecord,
  CreateEmployeePayload,
  EmployeeDetailsPayload,
  EmployeeRecord,
  EmployeeWithSalary,
  SalaryChangePayload,
  SalaryPeriod,
  StaffResult,
} from '../types/staff.ts'
import { paiseToDecimalString, parseUnitPriceToPaise } from '../utils/money.ts'
import { mapStaffError, staffError } from '../utils/staffErrors.ts'
import { attachSalaries } from '../utils/staffRecords.ts'
import { isCalendarDate } from '../utils/staffValidation.ts'

export type StaffClient = Pick<SupabaseClient, 'from' | 'rpc'>

// Keys, fingerprints and user references are deliberately not requested.
const EMPLOYEE_COLUMNS =
  'id, business_id, employee_code, full_name, phone, designation, joined_on, status, deactivated_on, deactivation_reason, is_anonymized, updated_at'
const PERIOD_COLUMNS = 'employee_id, effective_from, effective_to, monthly_salary'
const COMPENSATION_COLUMNS =
  'id, employee_id, effective_from, revision, kind, monthly_salary, attendance_deductions_enabled, reason, created_at'

const PAGE_SIZE = 500

export type Row = Record<string, unknown>

/** A row that does not match the schema must not be shown as if it were real. */
export class UnexpectedRowError extends Error {}

export function text(row: Row, key: string): string {
  const value = row[key]
  if (typeof value !== 'string') throw new UnexpectedRowError(key)
  return value
}

export function optionalText(row: Row, key: string): string | null {
  return row[key] === null ? null : text(row, key)
}

export function date(row: Row, key: string): string {
  const value = text(row, key)
  if (!isCalendarDate(value)) throw new UnexpectedRowError(key)
  return value
}

function flag(row: Row, key: string): boolean {
  const value = row[key]
  if (typeof value !== 'boolean') throw new UnexpectedRowError(key)
  return value
}

function salary(row: Row): bigint {
  const value = row.monthly_salary
  if (typeof value !== 'string' && typeof value !== 'number') {
    throw new UnexpectedRowError('monthly_salary')
  }
  const parsed = parseUnitPriceToPaise(value)
  if (!parsed.ok) throw new UnexpectedRowError('monthly_salary')
  return parsed.value
}

function mapEmployee(row: Row, businessId: string): EmployeeRecord {
  const status = row.status
  if (status !== 'active' && status !== 'inactive') {
    throw new UnexpectedRowError('status')
  }
  // RLS and the filter already guarantee this; never show another business.
  if (row.business_id !== businessId) throw new UnexpectedRowError('business_id')
  return {
    id: text(row, 'id'),
    businessId,
    employeeCode: text(row, 'employee_code'),
    fullName: text(row, 'full_name'),
    phone: optionalText(row, 'phone'),
    designation: text(row, 'designation'),
    joinedOn: date(row, 'joined_on'),
    status,
    deactivatedOn: row.deactivated_on === null ? null : date(row, 'deactivated_on'),
    deactivationReason: optionalText(row, 'deactivation_reason'),
    isAnonymized: flag(row, 'is_anonymized'),
    updatedAt: text(row, 'updated_at'),
  }
}

function mapPeriod(row: Row): SalaryPeriod {
  return {
    employeeId: text(row, 'employee_id'),
    effectiveFrom: date(row, 'effective_from'),
    effectiveTo: row.effective_to === null ? null : date(row, 'effective_to'),
    monthlySalaryPaise: salary(row),
  }
}

function mapCompensation(row: Row): CompensationRecord {
  const { kind, revision } = row
  if (kind !== 'set' && kind !== 'withdrawn') throw new UnexpectedRowError('kind')
  if (typeof revision !== 'number') throw new UnexpectedRowError('revision')
  return {
    id: text(row, 'id'),
    employeeId: text(row, 'employee_id'),
    effectiveFrom: date(row, 'effective_from'),
    revision,
    kind,
    monthlySalaryPaise: kind === 'set' ? salary(row) : null,
    attendanceDeductionsEnabled: flag(row, 'attendance_deductions_enabled'),
    reason: optionalText(row, 'reason'),
    createdAt: text(row, 'created_at'),
  }
}

export const NOT_CONFIGURED = staffError('unknown', 'Supabase client is not configured.')
const UNREADABLE = staffError(
  'unknown',
  'Staff records could not be read correctly, so they are not shown. Try again.',
)

interface PageResponse {
  readonly data: unknown
  readonly error: unknown
  readonly status: number
  readonly count?: number | null
}

/**
 * Reads every page. A failed page fails the whole read, so a partial staff
 * list or salary total is never presented as complete.
 */
export async function readAll<T>(
  readPage: (from: number, to: number) => PromiseLike<PageResponse>,
  mapRow: (row: Row) => T,
): Promise<StaffResult<T[]>> {
  const items: T[] = []
  try {
    for (;;) {
      const { data, error, status, count } = await readPage(
        items.length,
        items.length + PAGE_SIZE - 1,
      )
      if (error) return { ok: false, error: mapStaffError(error, status, 'read') }
      if (!Array.isArray(data)) return { ok: false, error: UNREADABLE }
      for (const row of data as Row[]) items.push(mapRow(row))
      // Stops on an empty page or once exact server count is reached, avoiding a wasted second round-trip.
      if (data.length === 0 || (typeof count === 'number' && items.length >= count)) {
        return { ok: true, value: items }
      }
    }
  } catch (error: unknown) {
    if (error instanceof UnexpectedRowError) return { ok: false, error: UNREADABLE }
    return { ok: false, error: mapStaffError(error, 0, 'read') }
  }
}

export async function fetchEmployees(
  client: StaffClient | null,
  businessId: string,
  today: string,
): Promise<StaffResult<EmployeeWithSalary[]>> {
  if (!client) return { ok: false, error: NOT_CONFIGURED }

  const [employees, periods] = await Promise.all([
    readAll(
      (from, to) =>
        client
          .from('employees')
          .select(EMPLOYEE_COLUMNS)
          .eq('business_id', businessId)
          .order('employee_seq', { ascending: true })
          .range(from, to),
      (row) => mapEmployee(row, businessId),
    ),
    readAll(
      (from, to) =>
        client
          .from('v_employee_compensation_effective')
          .select(PERIOD_COLUMNS)
          .eq('business_id', businessId)
          .order('employee_id', { ascending: true })
          .order('effective_from', { ascending: true })
          .range(from, to),
      mapPeriod,
    ),
  ])

  if (!employees.ok) return employees
  if (!periods.ok) return periods
  return { ok: true, value: attachSalaries(employees.value, periods.value, today) }
}

export async function fetchCompensationHistory(
  client: StaffClient | null,
  businessId: string,
  employeeId: string,
): Promise<StaffResult<CompensationRecord[]>> {
  if (!client) return { ok: false, error: NOT_CONFIGURED }
  return readAll(
    (from, to) =>
      client
        .from('employee_compensation')
        .select(COMPENSATION_COLUMNS)
        .eq('business_id', businessId)
        .eq('employee_id', employeeId)
        .order('effective_from', { ascending: false })
        .order('revision', { ascending: false })
        .range(from, to),
    mapCompensation,
  )
}

/**
 * Calls one write function. `expected` holds fields the answer must repeat, and
 * `idKey` the field with the saved record's id; anything else is unconfirmed.
 */
export async function callStaffFunction(
  client: StaffClient | null,
  name: string,
  args: Record<string, unknown>,
  idKey: string,
  expected: Readonly<Record<string, string>> = {},
): Promise<StaffResult<{ readonly id: string }>> {
  if (!client) return { ok: false, error: NOT_CONFIGURED }
  try {
    const { data, error, status } = await client.rpc(name, args)
    if (error) return { ok: false, error: mapStaffError(error, status, 'write') }
    const row = (data ?? {}) as Row
    const id = row[idKey]
    if (
      typeof id !== 'string' ||
      Object.entries(expected).some(([key, value]) => row[key] !== value)
    ) {
      return { ok: false, error: staffError('unconfirmed') }
    }
    return { ok: true, value: { id } }
  } catch (error: unknown) {
    return { ok: false, error: mapStaffError(error, 0, 'write') }
  }
}

async function callWrite(
  client: StaffClient | null,
  name: string,
  args: Record<string, unknown>,
  expectedEmployeeId?: string,
): Promise<StaffResult<{ readonly employeeId: string }>> {
  const result = await callStaffFunction(
    client,
    name,
    args,
    'employee_id',
    expectedEmployeeId === undefined ? {} : { employee_id: expectedEmployeeId },
  )
  return result.ok ? { ok: true, value: { employeeId: result.value.id } } : result
}

export function createEmployee(
  client: StaffClient | null,
  params: {
    readonly businessId: string
    readonly idempotencyKey: string
    readonly employee: CreateEmployeePayload
  },
) {
  const { businessId, idempotencyKey, employee } = params
  return callWrite(client, 'create_employee', {
    p_business_id: businessId,
    p_idempotency_key: idempotencyKey,
    p_full_name: employee.fullName,
    p_phone: employee.phone,
    p_designation: employee.designation,
    p_joined_on: employee.joinedOn,
    p_monthly_salary: paiseToDecimalString(employee.monthlySalaryPaise),
    p_attendance_deductions_enabled: employee.attendanceDeductionsEnabled,
  })
}

export function updateEmployeeDetails(
  client: StaffClient | null,
  params: {
    readonly employeeId: string
    readonly expectedUpdatedAt: string
    readonly details: EmployeeDetailsPayload
  },
) {
  const { employeeId, expectedUpdatedAt, details } = params
  return callWrite(
    client,
    'update_employee_details',
    {
      p_employee_id: employeeId,
      p_full_name: details.fullName,
      p_phone: details.phone,
      p_designation: details.designation,
      p_expected_updated_at: expectedUpdatedAt,
    },
    employeeId,
  )
}

export function deactivateEmployee(
  client: StaffClient | null,
  params: {
    readonly employeeId: string
    readonly deactivatedOn: string
    readonly reason: string | null
  },
) {
  return callWrite(
    client,
    'deactivate_employee',
    {
      p_employee_id: params.employeeId,
      p_deactivated_on: params.deactivatedOn,
      p_reason: params.reason,
    },
    params.employeeId,
  )
}

export function setEmployeeCompensation(
  client: StaffClient | null,
  params: {
    readonly employeeId: string
    readonly idempotencyKey: string
    readonly change: SalaryChangePayload
  },
) {
  const { employeeId, idempotencyKey, change } = params
  return callWrite(
    client,
    'set_employee_compensation',
    {
      p_employee_id: employeeId,
      p_idempotency_key: idempotencyKey,
      p_effective_from: change.effectiveFrom,
      p_monthly_salary: paiseToDecimalString(change.monthlySalaryPaise),
      p_attendance_deductions_enabled: change.attendanceDeductionsEnabled,
      p_reason: change.reason,
    },
    employeeId,
  )
}

export function withdrawEmployeeCompensation(
  client: StaffClient | null,
  params: {
    readonly employeeId: string
    readonly idempotencyKey: string
    readonly effectiveFrom: string
    readonly reason: string | null
  },
) {
  return callWrite(
    client,
    'withdraw_employee_compensation',
    {
      p_employee_id: params.employeeId,
      p_idempotency_key: params.idempotencyKey,
      p_effective_from: params.effectiveFrom,
      p_reason: params.reason,
    },
    params.employeeId,
  )
}

/** Permanently replaces a settled former employee's name. Cannot be undone. */
export function anonymizeFormerEmployee(client: StaffClient | null, employeeId: string) {
  return callWrite(client, 'anonymize_former_employee', { p_employee_id: employeeId }, employeeId)
}
