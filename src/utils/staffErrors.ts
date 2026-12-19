// Maps database and network failures of the Staff module to fixed messages.
// Contract: supabase/migrations/005 (_stage10_fail hints) to 011.

import type { StaffError, StaffErrorKind } from '../types/staff.ts'

const MESSAGES: Record<StaffErrorKind, string> = {
  validation: 'Some details were not accepted. Check the form and try again.',
  access_denied: 'You do not have access to this staff record.',
  state_conflict:
    'This record has changed or does not allow this action. Close this form, refresh the list and check it.',
  period_finalized:
    'That date falls in a month whose payroll is already finalized. Choose a later date.',
  already_submitted:
    'An earlier attempt from this form was already saved with different details. Close it and check the staff list.',
  overlap: 'This overlaps another shift of the same employee. Check the times.',
  absence_conflict:
    'Worked time and an unpaid absence cannot be on the same day. Change the shift or the mark first.',
  stale_draft:
    'Something changed since this payroll was calculated. Recalculate it and review it again.',
  exceeds_outstanding:
    'The amount is more than what is left. Close this form and check the current balance.',
  unreversed_payments: 'Reverse every reimbursement of this claim first.',
  pending_claims: 'This employee has a claim that is not decided yet. Decide it first.',
  busy: 'Another staff change is being saved right now. Wait a moment and try again.',
  session: 'Your session has expired. Sign in again to continue.',
  not_installed: 'Staff management is not set up in the database yet.',
  unconfirmed:
    'We could not confirm whether this was saved. Try again from this form; it will not be saved twice.',
  unknown: 'Something went wrong. Try again.',
}

export function staffError(kind: StaffErrorKind, message?: string): StaffError {
  return { kind, message: message ?? MESSAGES[kind] }
}

const NOT_INSTALLED_CODES = new Set(['42P01', '42883', 'PGRST202', 'PGRST205'])
const BUSY_CODES = new Set(['55P03', '40P01', '40001', '57014'])
const SESSION_CODES = new Set(['PGRST301', 'PGRST302', 'PGRST303'])

const HINT_KINDS: Readonly<Record<string, StaffErrorKind>> = {
  access_denied: 'access_denied',
  immutable_change: 'state_conflict',
  state_conflict: 'state_conflict',
  period_finalized: 'period_finalized',
  idempotency_key_conflict: 'already_submitted',
  overlap: 'overlap',
  conflicts_with_absence_mark: 'absence_conflict',
  stale_draft: 'stale_draft',
  exceeds_outstanding: 'exceeds_outstanding',
  has_unreversed_payments: 'unreversed_payments',
  pending_claims: 'pending_claims',
}

/**
 * Sentences our own functions (007 to 011) raise for a refused action. They say
 * what to do next, so they are shown as they are. Any other text is not.
 */
const KNOWN_REFUSALS: ReadonlySet<string> = new Set([
  'Attendance can only be added for an active employee.',
  'This attendance entry was voided.',
  'This shift has already ended.',
  'This attendance entry was already voided or corrected.',
  'There is no mark on this date to clear.',
  'The first payroll month must already have ended.',
  'This payroll is already finalized.',
  'Payroll months must be finalized in order.',
  'Payroll can only be finalized after the month has ended.',
  'An open shift started in or before this month. Close or void it first.',
  'Only a finalized payroll can be adjusted. Recalculate the draft instead.',
  'Only a finalized payroll can be paid.',
  'This salary balance is invalid and must be corrected before anything is paid.',
  'An employee has days in this month without a salary. Add the salary first.',
  'This claim was already decided or withdrawn.',
  'Only an active reimbursement claim can be decided.',
  'Only an active reimbursement claim can be withdrawn.',
  'Only an approved reimbursement claim can be paid.',
  'Only an active business-paid expense can be refunded.',
  'This expense was already voided.',
  'An expense with a refund cannot be voided.',
  'This refund was already voided.',
  'This employee record was anonymized and can no longer be changed.',
  'Only a former employee can be anonymized. Record the last working day first.',
  'Finalize payroll up to the last working day first.',
  'The salary of this employee is not settled yet.',
  'The reimbursements of this employee are not settled yet.',
])

/**
 * action 'read':  a lost request changed nothing, so it is a plain failure.
 * action 'write': a lost or unreadable response leaves the outcome unknown.
 */
export function mapStaffError(
  error: unknown,
  status: number,
  action: 'read' | 'write',
): StaffError {
  const record = (error && typeof error === 'object' ? error : {}) as {
    code?: unknown
    hint?: unknown
    message?: unknown
  }
  const code = typeof record.code === 'string' ? record.code : ''
  const hint = typeof record.hint === 'string' ? record.hint : ''

  if (hint === 'state_conflict' && KNOWN_REFUSALS.has(String(record.message))) {
    return staffError('state_conflict', String(record.message))
  }
  if (Object.hasOwn(HINT_KINDS, hint)) return staffError(HINT_KINDS[hint])
  if (NOT_INSTALLED_CODES.has(code)) return staffError('not_installed')
  if (SESSION_CODES.has(code) || status === 401) return staffError('session')
  if (BUSY_CODES.has(code)) return staffError('busy')
  if (code === '42501') return staffError('access_denied')
  if (code === '22023' || code === '23514' || code.startsWith('22')) {
    return staffError('validation')
  }
  // A database error code means the server answered and rolled back.
  if (code !== '') return staffError('unknown')
  if (action === 'write') return staffError('unconfirmed')
  return staffError(
    'unknown',
    'Staff records could not be loaded. Check your connection and try again.',
  )
}
