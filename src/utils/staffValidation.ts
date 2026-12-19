// Pure form rules for the Staff module. The database repeats every rule; these
// checks only give faster and clearer messages.

import type {
  CreateEmployeePayload,
  EmployeeDetailsPayload,
  EmployeeFormInput,
  EmployeeRecord,
  SalaryChangePayload,
  SalaryFormInput,
} from '../types/staff.ts'
import { parseUnitPriceToPaise } from './money.ts'

export const MAX_NAME_LENGTH = 120
export const MAX_DESIGNATION_LENGTH = 80
export const MAX_REASON_LENGTH = 300
const MIN_DATE = '1900-01-01'

export type FieldErrors<K extends string> = Partial<Record<K, string>>

export type FormResult<T, K extends string> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly errors: FieldErrors<K> }

type DetailField = 'fullName' | 'phone' | 'designation'
type SalaryField = 'effectiveFrom' | 'monthlySalary' | 'reason'

/** Today's calendar date in India, YYYY-MM-DD, whatever the device's zone. */
export function todayInIndia(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

/** True for a real calendar date written as YYYY-MM-DD, from 1900 on. */
export function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value < MIN_DATE) return false
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

/** Adds days to a calendar date without using the device's time zone. */
export function addDays(value: string, days: number): string {
  const date = new Date(`${value}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

export function formatCalendarDate(value: string): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(`${value}T00:00:00Z`))
}

// Counts characters as PostgreSQL does, not UTF-16 units.
const charLength = (value: string) => [...value].length

function checkDetails(input: {
  fullName: string
  phone: string
  designation: string
}): { value: EmployeeDetailsPayload; errors: FieldErrors<DetailField> } {
  const errors: FieldErrors<DetailField> = {}
  const fullName = input.fullName.trim()
  const designation = input.designation.trim()
  const phone = input.phone.replace(/[\s()+-]/g, '')

  if (fullName === '') errors.fullName = 'Enter the employee’s name.'
  else if (charLength(fullName) > MAX_NAME_LENGTH) {
    errors.fullName = `Use ${MAX_NAME_LENGTH} characters or fewer.`
  }
  if (designation === '') errors.designation = 'Enter a job title.'
  else if (charLength(designation) > MAX_DESIGNATION_LENGTH) {
    errors.designation = `Use ${MAX_DESIGNATION_LENGTH} characters or fewer.`
  }
  if (phone !== '' && !/^[0-9]{6,15}$/.test(phone)) {
    errors.phone = 'Enter 6 to 15 digits, or leave this empty.'
  }
  return {
    value: { fullName, designation, phone: phone === '' ? null : phone },
    errors,
  }
}

function parseSalary(text: string): { paise: bigint } | { error: string } {
  // Accepts Indian or Western grouping commas, e.g. 1,25,000.50.
  const parsed = parseUnitPriceToPaise(text.trim().replace(/,/g, ''))
  if (parsed.ok) return { paise: parsed.value }
  switch (parsed.reason) {
    case 'empty':
      return { error: 'Enter the monthly salary.' }
    case 'negative':
      return { error: 'Salary cannot be negative.' }
    case 'too_many_decimals':
      return { error: 'Use at most 2 decimal places.' }
    case 'out_of_range':
      return { error: 'This salary is too large.' }
    default:
      return { error: 'Enter an amount such as 15000 or 15000.50.' }
  }
}

export function validateNewEmployee(
  input: EmployeeFormInput,
): FormResult<CreateEmployeePayload, DetailField | 'joinedOn' | 'monthlySalary'> {
  const details = checkDetails(input)
  const errors: FieldErrors<DetailField | 'joinedOn' | 'monthlySalary'> = {
    ...details.errors,
  }
  if (!isCalendarDate(input.joinedOn)) errors.joinedOn = 'Enter a valid joining date.'
  const salary = parseSalary(input.monthlySalary)
  if ('error' in salary) errors.monthlySalary = salary.error

  if ('error' in salary || Object.keys(errors).length > 0) return { ok: false, errors }
  return {
    ok: true,
    value: {
      ...details.value,
      joinedOn: input.joinedOn,
      monthlySalaryPaise: salary.paise,
      attendanceDeductionsEnabled: input.attendanceDeductionsEnabled,
    },
  }
}

export function validateEmployeeDetails(
  input: Pick<EmployeeFormInput, DetailField>,
): FormResult<EmployeeDetailsPayload, DetailField> {
  const { value, errors } = checkDetails(input)
  return Object.keys(errors).length > 0 ? { ok: false, errors } : { ok: true, value }
}

function checkReason(reason: string): string | undefined {
  return charLength(reason.trim()) > MAX_REASON_LENGTH
    ? `Use ${MAX_REASON_LENGTH} characters or fewer.`
    : undefined
}

export function validateSalaryChange(
  input: SalaryFormInput,
  employee: Pick<EmployeeRecord, 'joinedOn'>,
): FormResult<SalaryChangePayload, SalaryField> {
  const errors: FieldErrors<SalaryField> = {}
  if (!isCalendarDate(input.effectiveFrom)) {
    errors.effectiveFrom = 'Enter a valid start date.'
  } else if (input.effectiveFrom < employee.joinedOn) {
    errors.effectiveFrom = `Choose ${formatCalendarDate(employee.joinedOn)} (joining date) or later.`
  }
  const salary = parseSalary(input.monthlySalary)
  if ('error' in salary) errors.monthlySalary = salary.error
  const reasonError = checkReason(input.reason)
  if (reasonError) errors.reason = reasonError

  if ('error' in salary || Object.keys(errors).length > 0) return { ok: false, errors }
  return {
    ok: true,
    value: {
      effectiveFrom: input.effectiveFrom,
      monthlySalaryPaise: salary.paise,
      attendanceDeductionsEnabled: input.attendanceDeductionsEnabled,
      reason: input.reason.trim() || null,
    },
  }
}

export function validateDeactivation(
  input: { deactivatedOn: string; reason: string },
  employee: Pick<EmployeeRecord, 'joinedOn'>,
  today: string,
): FormResult<
  { readonly deactivatedOn: string; readonly reason: string | null },
  'deactivatedOn' | 'reason'
> {
  const errors: FieldErrors<'deactivatedOn' | 'reason'> = {}
  if (!isCalendarDate(input.deactivatedOn)) {
    errors.deactivatedOn = 'Enter a valid last working day.'
  } else if (input.deactivatedOn > today) {
    errors.deactivatedOn = 'The last working day cannot be in the future.'
  } else if (input.deactivatedOn < employee.joinedOn) {
    errors.deactivatedOn = `This is before the joining date (${formatCalendarDate(employee.joinedOn)}).`
  }
  const reasonError = checkReason(input.reason)
  if (reasonError) errors.reason = reasonError

  if (Object.keys(errors).length > 0) return { ok: false, errors }
  return {
    ok: true,
    value: {
      deactivatedOn: input.deactivatedOn,
      reason: input.reason.trim() || null,
    },
  }
}
