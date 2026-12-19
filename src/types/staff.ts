import type { Paise } from './sales.ts'

export type EmployeeStatus = 'active' | 'inactive'

export interface EmployeeRecord {
  readonly id: string
  readonly businessId: string
  readonly employeeCode: string
  readonly fullName: string
  readonly phone: string | null
  readonly designation: string
  /** Calendar date, YYYY-MM-DD. */
  readonly joinedOn: string
  readonly status: EmployeeStatus
  readonly deactivatedOn: string | null
  readonly deactivationReason: string | null
  readonly isAnonymized: boolean
  /**
   * Exact server text. It is sent back unchanged when saving, so a change made
   * elsewhere is detected; parsing it to a Date would drop microseconds.
   */
  readonly updatedAt: string
}

/** One winning salary period (v_employee_compensation_effective). */
export interface SalaryPeriod {
  readonly employeeId: string
  readonly effectiveFrom: string
  readonly effectiveTo: string | null
  readonly monthlySalaryPaise: Paise
}

export interface EmployeeWithSalary extends EmployeeRecord {
  readonly currentSalary: SalaryPeriod | null
  readonly nextSalary: SalaryPeriod | null
}

/** One stored row of the append-only salary history. */
export interface CompensationRecord {
  readonly id: string
  readonly employeeId: string
  readonly effectiveFrom: string
  readonly revision: number
  readonly kind: 'set' | 'withdrawn'
  readonly monthlySalaryPaise: Paise | null
  readonly attendanceDeductionsEnabled: boolean
  readonly reason: string | null
  readonly createdAt: string
}

/** replaced: a later entry for the same date took over. */
export type CompensationState =
  | 'current'
  | 'scheduled'
  | 'past'
  | 'replaced'
  | 'withdrawn'

export interface CompensationHistoryEntry extends CompensationRecord {
  readonly state: CompensationState
  readonly effectiveTo: string | null
}

export interface EmployeeFormInput {
  fullName: string
  phone: string
  designation: string
  joinedOn: string
  monthlySalary: string
  attendanceDeductionsEnabled: boolean
}

export interface SalaryFormInput {
  effectiveFrom: string
  monthlySalary: string
  attendanceDeductionsEnabled: boolean
  reason: string
}

export interface EmployeeDetailsPayload {
  readonly fullName: string
  readonly phone: string | null
  readonly designation: string
}

export interface CreateEmployeePayload extends EmployeeDetailsPayload {
  readonly joinedOn: string
  readonly monthlySalaryPaise: Paise
  readonly attendanceDeductionsEnabled: boolean
}

export interface SalaryChangePayload {
  readonly effectiveFrom: string
  readonly monthlySalaryPaise: Paise
  readonly attendanceDeductionsEnabled: boolean
  readonly reason: string | null
}

export type StaffErrorKind =
  | 'validation'
  | 'access_denied'
  | 'state_conflict'
  | 'period_finalized'
  | 'already_submitted'
  | 'overlap'
  | 'absence_conflict'
  | 'stale_draft'
  | 'exceeds_outstanding'
  | 'unreversed_payments'
  | 'pending_claims'
  | 'busy'
  | 'session'
  | 'not_installed'
  | 'unconfirmed'
  | 'unknown'

export interface StaffError {
  readonly kind: StaffErrorKind
  /** Fixed, user-facing text. Raw database text is never shown. */
  readonly message: string
}

export type StaffResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: StaffError }
