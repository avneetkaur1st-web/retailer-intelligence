// Daylight Phase 5: small sums and words on the staff screens.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { AttendanceDay, AttendanceEntry, DayMarkRecord } from '../../src/types/staffAttendance.ts'
import type { StaffExpense } from '../../src/types/staffExpenses.ts'
import type { SalaryBalance } from '../../src/types/staffPayroll.ts'
import { REPORT_TYPES, type CalculatedReport } from '../../src/types/staffReports.ts'
import * as ui from '../../src/utils/staffDisplay.ts'

const DAY = '2026-12-18'
const at = (time: string, day = DAY) => `${day}T${time}:00+05:30`
const NOW = Date.parse(at('19:20'))

const shift = (employeeId: string, start: string, end: string | null, extra: Partial<AttendanceEntry> = {}): AttendanceEntry => ({
  id: `${employeeId}${start}`, employeeId, workDate: DAY, startedAt: start, endedAt: end, shiftLabel: null, note: null,
  isCorrection: false, isVoided: false, voidReason: null, ...extra,
})
const mark = (employeeId: string, value: DayMarkRecord['mark']): [string, DayMarkRecord] =>
  [employeeId, { employeeId, workDate: DAY, revision: 1, mark: value, reason: null }]
const day = (entries: AttendanceEntry[], marks: [string, DayMarkRecord][] = []): AttendanceDay => ({
  entries, marks: new Map(marks), openEntries: entries.filter((e) => e.endedAt === null && !e.isVoided), conflicts: [], frozenThrough: null,
})

describe('names and bars', () => {
  it('takes the first letters of the first and last name, in any script', () => {
    assert.deepEqual(['Asha Rao', ' ravi ', 'A B Cole', 'आशा राव', ''].map(ui.initialsOf), ['AR', 'R', 'AC', 'आर', ''])
  })
  it('keeps a bar between empty and full', () => {
    assert.deepEqual([ui.percentOf(1n, 4n), ui.percentOf(5n, 4n), ui.percentOf(-1n, 4n), ui.percentOf(1n, 0n)], [25, 100, 0, 0])
  })
})

describe('the day on the attendance page', () => {
  it('says who is at work, who finished and what was marked', () => {
    const data = day([shift('a', at('09:00'), null), shift('b', at('10:00'), at('18:30')), shift('d', at('09:00'), at('10:00'), { isVoided: true })], [mark('c', 'half_day')])
    assert.deepEqual(ui.dayStatus('a', data), { label: 'At work now', isWorking: true })
    assert.match(ui.dayStatus('b', data)!.label, /^Finished 6:30/)
    assert.equal(ui.dayStatus('c', data)!.label, 'Half day')
    assert.equal(ui.dayStatus('d', data), null)
  })

  it('counts a running shift up to now today, and leaves it out on earlier days', () => {
    const entries = [shift('a', at('09:00'), at('13:00')), shift('a', at('17:20'), null), shift('a', at('13:00'), at('14:00'), { isVoided: true })]
    assert.equal(ui.workedMinutes(entries, DAY, NOW, true), 360)
    assert.equal(ui.workedMinutes(entries, DAY, NOW, false), 240)
    assert.equal(ui.formatMinutes(625.9), '10h 25m')
  })

  it('counts people with neither a shift nor a mark', () => {
    const data = day([shift('a', at('09:00'), null), shift('b', at('09:00'), at('10:00'), { isVoided: true })], [mark('c', 'weekly_off')])
    assert.equal(ui.countNotMarked([{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }], data.entries, data.marks), 2)
  })

  it('shows 8 am to 10 pm, and more for early or overnight shifts', () => {
    assert.deepEqual(ui.dayAxis([]), { from: 8, to: 22, ticks: [8, 10, 12, 14, 16, 18, 20, 22] })
    const night = ui.shiftMinutes(shift('a', at('21:30'), at('05:15', '2026-12-19')), DAY, NOW)
    assert.deepEqual(night, { start: 1290, end: 1755 })
    assert.equal(ui.dayAxis([night]).to, 30)
    assert.equal(ui.dayAxis([{ start: 330, end: 400 }]).from, 5)
    assert.deepEqual([0, 8, 12, 13, 24, 30].map(ui.hourLabel), ['12 am', '8 am', '12 pm', '1 pm', '12 am', '6 am'])
  })

  it('never draws a forgotten shift past its own day, or backwards', () => {
    assert.equal(ui.shiftMinutes(shift('a', at('20:00'), null), DAY, NOW + 5 * 86_400_000).end, 1440)
    const justStarted = ui.shiftMinutes(shift('a', at('19:21'), null), DAY, NOW)
    assert.equal(justStarted.start, justStarted.end)
    const axis = ui.dayAxis([])
    assert.deepEqual([ui.axisPercent(480, axis), ui.axisPercent(900, axis), ui.axisPercent(5000, axis)], [0, 50, 100])
  })
})

describe('payroll and expenses', () => {
  it('adds up the saved balances of one payroll', () => {
    const b = (entitlement: bigint, paid: bigint, adjustments = 0n) =>
      ({ entitlementPaise: entitlement, paidPaise: paid, owedPaise: entitlement - paid, adjustmentsPaise: adjustments }) as SalaryBalance
    assert.deepEqual(ui.runTotals({ balances: [b(2950000n, 1500000n, 50000n), b(750025n, 750025n)] }), {
      adjustmentsPaise: 50000n, toPayPaise: 3700025n, paidPaise: 2250025n, owedPaise: 1450000n,
    })
  })

  it('counts business payments and approved claims of the month only', () => {
    const e = (extra: Partial<StaffExpense>) =>
      ({ expenseDate: '2026-12-05', funding: 'business_paid', amountPaise: 100n, approvedPaise: null, approvalStatus: 'not_required', isVoided: false, ...extra }) as StaffExpense
    const claim = { funding: 'employee_paid_reimbursable' } as const
    const list = [
      e({}), e({ isVoided: true }), e({ expenseDate: '2026-11-30' }),
      e({ ...claim, approvalStatus: 'approved', approvedPaise: 60n }), e({ ...claim, approvalStatus: 'pending' }), e({ ...claim, approvalStatus: 'rejected' }),
    ]
    assert.deepEqual(ui.monthSpending(list, '2026-12-23'), { businessPaise: 100n, totalPaise: 160n })
  })
})

describe('reports', () => {
  const report = (extra: Partial<CalculatedReport>) => ({ type: 'payroll_register', figures: [], tables: [], ...extra }) as unknown as CalculatedReport
  it('has one large figure for every report, taken from its own figures', () => {
    for (const type of REPORT_TYPES) assert.equal(ui.mainFigure(report({ type })), null)
    const figure = { key: 'profit.net_operating', label: 'Net operating profit', unit: 'money', value: -5n } as const
    assert.equal(ui.mainFigure(report({ type: 'net_operating_profit', figures: [figure] })), figure)
  })
  it('adds the register by month without changing it', () => {
    const tables = [{
      key: 'register', title: '', columns: [{ key: 'month', label: '', unit: 'text' }, { key: 'entitlement', label: '', unit: 'money' }],
      rows: [['2026-11', 5n], ['2026-10', 1n], ['2026-11', 2n]].map((cells, i) => ({ key: String(i), cells })),
    }] as unknown as CalculatedReport['tables']
    assert.deepEqual(ui.registerByMonth(report({ tables })), [{ month: '2026-10', paise: 1n }, { month: '2026-11', paise: 7n }])
    assert.deepEqual(ui.registerByMonth(report({ type: 'staff_cash', tables })), [])
  })
})
