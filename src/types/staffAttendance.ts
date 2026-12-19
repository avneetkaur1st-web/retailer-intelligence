export const DAY_MARKS = [
  'present',
  'half_day',
  'paid_leave',
  'absent_unpaid',
  'weekly_off',
  'holiday',
] as const
export type DayMark = (typeof DAY_MARKS)[number]

export interface AttendanceEntry {
  readonly id: string
  readonly employeeId: string
  /** India date on which the shift started. */
  readonly workDate: string
  readonly startedAt: string
  /** null while the shift is still running. */
  readonly endedAt: string | null
  readonly shiftLabel: string | null
  readonly note: string | null
  readonly isCorrection: boolean
  readonly isVoided: boolean
  readonly voidReason: string | null
}

export interface DayMarkRecord {
  readonly employeeId: string
  readonly workDate: string
  readonly revision: number
  readonly mark: DayMark | 'cleared'
  readonly reason: string | null
}

export interface AttendanceConflict {
  readonly employeeId: string
  readonly workDate: string
}

export interface AttendanceDay {
  readonly entries: readonly AttendanceEntry[]
  /** Newest mark per employee. A cleared mark is left out. */
  readonly marks: ReadonlyMap<string, DayMarkRecord>
  /** Running shifts of any day; they block finalizing payroll. */
  readonly openEntries: readonly AttendanceEntry[]
  readonly conflicts: readonly AttendanceConflict[]
  /** Nothing on or before this date can change. null: no payroll finalized. */
  readonly frozenThrough: string | null
}
