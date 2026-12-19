// Pure derivations shown on the Staff page.

import type {
  CompensationHistoryEntry,
  CompensationRecord,
  CompensationState,
  EmployeeRecord,
  EmployeeStatus,
  EmployeeWithSalary,
  SalaryPeriod,
} from '../types/staff.ts'
import { addDays } from './staffValidation.ts'

/**
 * The date an employee's salary is judged on: today, or the last working day
 * once they have left. A raise dated after leaving never applied.
 */
export function salaryDateFor(
  employee: Pick<EmployeeRecord, 'deactivatedOn'>,
  today: string,
): string {
  return employee.deactivatedOn ?? today
}

/** Attaches the salary in force (or the last one), and the next dated change. */
export function attachSalaries(
  employees: readonly EmployeeRecord[],
  periods: readonly SalaryPeriod[],
  today: string,
): EmployeeWithSalary[] {
  const dates = new Map(
    employees.map((employee) => [employee.id, salaryDateFor(employee, today)]),
  )
  const current = new Map<string, SalaryPeriod>()
  const next = new Map<string, SalaryPeriod>()
  for (const period of periods) {
    const { employeeId, effectiveFrom, effectiveTo } = period
    const asOf = dates.get(employeeId)
    if (asOf === undefined) continue
    if (effectiveFrom > asOf) {
      const known = next.get(employeeId)
      if (!known || effectiveFrom < known.effectiveFrom) next.set(employeeId, period)
    } else if (effectiveTo === null || effectiveTo >= asOf) {
      current.set(employeeId, period)
    }
  }
  return employees.map((employee) => ({
    ...employee,
    currentSalary: current.get(employee.id) ?? null,
    nextSalary: next.get(employee.id) ?? null,
  }))
}

/**
 * Labels every stored row, newest date first. Same rule as the database view
 * v_employee_compensation_effective: per date the highest revision wins, and a
 * winning 'withdrawn' row lets the previous salary continue.
 */
export function buildCompensationHistory(
  records: readonly CompensationRecord[],
  today: string,
): CompensationHistoryEntry[] {
  const winners = new Map<string, CompensationRecord>()
  for (const record of records) {
    const known = winners.get(record.effectiveFrom)
    if (!known || record.revision > known.revision) {
      winners.set(record.effectiveFrom, record)
    }
  }
  const starts = [...winners.values()]
    .filter((record) => record.kind === 'set')
    .map((record) => record.effectiveFrom)
    .sort()

  return [...records]
    .sort(
      (a, b) =>
        b.effectiveFrom.localeCompare(a.effectiveFrom) || b.revision - a.revision,
    )
    .map((record) => {
      const isWinner = winners.get(record.effectiveFrom) === record
      if (!isWinner || record.kind === 'withdrawn') {
        return {
          ...record,
          state: isWinner ? 'withdrawn' : 'replaced',
          effectiveTo: null,
        }
      }
      const following = starts.find((start) => start > record.effectiveFrom)
      const effectiveTo = following ? addDays(following, -1) : null
      let state: CompensationState = 'current'
      if (record.effectiveFrom > today) state = 'scheduled'
      else if (effectiveTo !== null && effectiveTo < today) state = 'past'
      return { ...record, state, effectiveTo }
    })
}

export type EmployeeStatusFilter = 'all' | EmployeeStatus

export function filterEmployees<T extends EmployeeRecord>(
  employees: readonly T[],
  search: string,
  status: EmployeeStatusFilter,
): T[] {
  const words = search.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
  return employees.filter((employee) => {
    if (status !== 'all' && employee.status !== status) return false
    const text =
      `${employee.fullName} ${employee.employeeCode} ${employee.designation} ${employee.phone ?? ''}`.toLocaleLowerCase()
    return words.every((word) => text.includes(word))
  })
}

/** Total of the salaries in force today for active employees, in paise. */
export function totalCurrentSalary(employees: readonly EmployeeWithSalary[]): bigint {
  return employees.reduce(
    (total, employee) =>
      employee.status === 'active' && employee.currentSalary
        ? total + employee.currentSalary.monthlySalaryPaise
        : total,
    0n,
  )
}
