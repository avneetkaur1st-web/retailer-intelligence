// Staff reports (P3-10): formulas, cutoffs, references, loading and exports.
// The SQL side is covered by supabase/tests/stage10/tests/K01 and K02.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import * as XLSX from 'xlsx'
import {
  fetchReportWatermark,
  loadApproximateReport,
  loadLiveReport,
  recalculateReport,
  REPORT_MESSAGES,
  reproduceReport,
  unsupportedVersion,
} from '../../src/services/staffReportService.ts'
import type { StaffClient } from '../../src/services/staffService.ts'
import { REPORT_TYPES, type ReportReference, type ReportType, type StaffReport } from '../../src/types/staffReports.ts'
import { buildReference, parseReference, reportDigest, serializeReference, toUtcMicros } from '../../src/utils/reportReference.ts'
import { CALCULATION_VERSIONS, digestLines, monthPeriod, periodMonths } from '../../src/utils/staffReportCalc.ts'
import { describeReport, formatDuration, reportFileName, reportToCsv, reportToXlsx, safeCell } from '../../src/utils/staffReportExport.ts'

const BA = 'aaaaaaaa-0000-4000-8000-000000000001'
const BB = 'bbbbbbbb-0000-4000-8000-000000000001'

// ---------------------------------------------------------------------------
// A small database in memory. It applies the filters a query asks for, records
// them, and returns at most 3 rows per page so that paging is always used.
// ---------------------------------------------------------------------------

type Row = Record<string, unknown>
type Tables = Record<string, Row[]>
interface Query { table: string; filters: [string, string, unknown][]; order: string | null }

function value(v: unknown): string | number {
  if (typeof v === 'number') return v
  const s = String(v)
  return /^\d{4}-\d\d-\d\dT/.test(s) ? (toUtcMicros(s) ?? s) : s
}

function database(tables: Tables, watermark: Row | { error: Row }) {
  const queries: Query[] = []
  const from = (table: string) => {
    const query: Query = { table, filters: [], order: null }
    queries.push(query)
    const builder = {
      select: () => builder,
      order: (column: string) => { query.order = column; return builder },
      range: (first: number, last: number) => {
        const test = ([op, column, limit]: [string, string, unknown]) => (row: Row) => {
          const v = row[column]
          if (op === 'in') return (limit as unknown[]).includes(v)
          if (v === null || v === undefined) return false
          const [a, b] = [value(v), value(limit)]
          return op === 'eq' ? a === b : op === 'lte' ? a <= b : op === 'gte' ? a >= b : a < b
        }
        const rows = query.filters.reduce((r, f) => r.filter(test(f)), tables[table] ?? [])
        const key = query.order!
        const sorted = [...rows].sort((a, b) => (value(a[key]) < value(b[key]) ? -1 : 1))
        return Promise.resolve({ data: sorted.slice(first, Math.min(last + 1, first + 3)), error: null, status: 200 })
      },
    } as Record<string, unknown>
    for (const op of ['eq', 'lte', 'gte', 'lt', 'in']) {
      builder[op] = (column: string, v: unknown) => { query.filters.push([op, column, v]); return builder }
    }
    return builder
  }
  const rpc = (name: string, args: Row) => {
    assert.deepEqual([name, args], ['get_report_watermark', { p_business_id: BA }])
    return Promise.resolve('error' in watermark ? { data: null, error: watermark.error, status: 403 } : { data: watermark, error: null, status: 200 })
  }
  return { client: { from, rpc } as unknown as StaffClient, queries }
}

// ---------------------------------------------------------------------------
// One business, January to April 2027. Ledger numbers are given as `n`, and
// number n was recorded at the time of n below unless stated otherwise.
// ---------------------------------------------------------------------------

const recordedAt = (n: number) => `2027-03-${String(Math.min(n, 28)).padStart(2, '0')}T06:00:00.000001+00:00`
let nextId = 0
const led = (n: number, row: Row): Row => ({ id: `id-${String(++nextId).padStart(4, '0')}`, business_id: BA, ledger_seq: n, created_at: recordedAt(n), ...row })
const un = { voided_seq: null, voided_at: null }
const voidedBy = (n: number) => ({ voided_seq: n, voided_at: recordedAt(n) })

function books(): Tables {
  nextId = 0
  const person = (n: number, code: string, name: string, joined_on: string, extra: Row = {}) =>
    led(n, { id: code, employee_code: code, full_name: name, joined_on, deactivated_on: null, deactivated_seq: null, updated_at: recordedAt(n), ...extra })
  const line = (run: string, employee: string, base: string, cut: string, net: string) => ({
    id: `${run}-${employee}`, business_id: BA, payroll_run_id: run, employee_id: employee, employee_code_snapshot: employee,
    employee_name_snapshot: `${employee} then`, designation_snapshot: 'Cashier', base_amount: base, attendance_deduction: cut, net_payable: net,
  })
  const expense = (n: number, id: string, extra: Row) => led(n, {
    id, expense_number: `EXP-${id}`, employee_id: 'E1', category: 'travel', description: null, funding: 'business_paid', amount: '0', approved_amount: null,
    recognition_date: '2027-02-10', business_paid_at: null, approval_status: 'not_required', decided_seq: null, decided_at: null, ...un, ...extra,
  })
  const claim = { funding: 'employee_paid_reimbursable', approval_status: 'pending' }
  const sale = (n: number, created_at: string, total_amount: string, total_cost: string) => ({ business_id: BA, invoice_seq: n, total_amount, total_cost, created_at })
  return {
    sales: [
      sale(1, '2027-01-31T18:29:59.999999+00:00', '1000.00', '1.00'), // 31 January in India
      sale(2, '2027-01-31T18:30:00+00:00', '100.10', '60.05'), // 1 February, 00:00 in India
      sale(3, '2027-02-28T18:29:59.999999+00:00', '200.20', '150.15'), // 28 February
      sale(4, '2027-02-28T18:30:00+00:00', '5000.00', '2.00'), // 1 March
      sale(5, '2027-02-15T06:00:00+00:00', '0.10', '0.20'), // sold below cost
    ],
    employees: [
      person(1, 'E1', 'Asha Patil', '2026-01-01'),
      person(2, 'E2', 'Ravi Kumar', '2027-02-10', { deactivated_on: '2027-03-31', deactivated_seq: 25, updated_at: recordedAt(25) }),
    ],
    payroll_runs: [
      { id: 'R2', business_id: BA, status: 'finalized', period_month: '2027-02-01', employee_count: 2, total_net_payable: '15333.33', finalized_seq: 3, finalized_at: recordedAt(3) },
      { id: 'R3', business_id: BA, status: 'finalized', period_month: '2027-03-01', employee_count: 1, total_net_payable: '9000.00', finalized_seq: 21, finalized_at: recordedAt(21) },
      { id: 'R4', business_id: BA, status: 'draft', period_month: '2027-04-01', employee_count: 1, total_net_payable: '7777.00', finalized_seq: null, finalized_at: null },
    ],
    payroll_lines: [
      line('R2', 'E1', '10000.00', '1333.34', '8666.66'), line('R2', 'E2', '6666.67', '0.00', '6666.67'),
      line('R3', 'E1', '10000.00', '1000.00', '9000.00'), line('R4', 'E1', '7777.00', '0.00', '7777.00'),
    ],
    payroll_adjustments: [
      led(4, { payroll_run_id: 'R2', employee_id: 'E1', amount: '500.25', recognized_on: '2027-02-28', reason: 'Bonus' }),
      led(5, { payroll_run_id: 'R2', employee_id: 'E1', amount: '-100.05', recognized_on: '2027-03-01', reason: '=cmd()' }), // corrected in March
    ],
    salary_payments: [
      led(6, { id: 'P1', payment_number: 'PAY-1', payroll_run_id: 'R2', employee_id: 'E1', amount: '5000.00', paid_at: '2027-02-28T18:29:59+00:00', method: 'cash' }),
      led(7, { id: 'P2', payment_number: 'PAY-2', payroll_run_id: 'R2', employee_id: 'E2', amount: '6666.67', paid_at: '2027-02-28T18:30:00+00:00', method: 'upi' }),
    ],
    salary_payment_reversals: [
      led(8, { reversal_number: 'REV-1', salary_payment_id: 'P1', amount: '1000.00', reversed_at: '2027-03-02T06:00:00+00:00', reason: 'Sent twice' }),
    ],
    staff_expenses: [
      expense(9, 'X1', { amount: '300.00', business_paid_at: '2027-02-10T06:00:00+00:00' }),
      expense(10, 'X2', { amount: '40.00', business_paid_at: '2027-02-11T06:00:00+00:00', employee_id: null, ...voidedBy(22) }),
      expense(11, 'C1', { ...claim, amount: '400.00', approved_amount: '350.50', approval_status: 'approved', decided_seq: 12, decided_at: recordedAt(12) }),
      expense(13, 'C2', { ...claim, amount: '90.00', approved_amount: '80.00', approval_status: 'approved', category: 'supplies', decided_seq: 23, decided_at: recordedAt(23) }),
      expense(14, 'C3', { ...claim, amount: '55.00', approval_status: 'rejected', decided_seq: 15, decided_at: recordedAt(15) }),
    ],
    business_expense_refunds: [
      led(16, { refund_number: 'ERF-1', staff_expense_id: 'X1', amount: '20.00', refunded_at: '2027-02-20T06:00:00+00:00', ...un }),
      led(17, { refund_number: 'ERF-2', staff_expense_id: 'X1', amount: '30.00', refunded_at: '2027-02-21T06:00:00+00:00', ...voidedBy(24) }),
    ],
    reimbursement_payments: [
      led(18, { id: 'M1', reimbursement_number: 'RMB-1', staff_expense_id: 'C1', amount: '200.00', paid_at: '2027-02-25T06:00:00+00:00', method: 'upi' }),
    ],
    reimbursement_payment_reversals: [
      led(19, { reversal_number: 'RRV-1', reimbursement_payment_id: 'M1', amount: '50.00', reversed_at: '2027-02-26T06:00:00+00:00', reason: 'Wrong account' }),
    ],
    attendance_entries: [
      led(6, { employee_id: 'E1', work_date: '2027-02-01', started_at: '2027-02-01T03:30:00+00:00', ended_at: '2027-02-01T12:00:00+00:00', closed_seq: null, closed_at: null, ...un }),
      led(7, { employee_id: 'E1', work_date: '2027-02-02', started_at: '2027-02-02T03:30:00+00:00', ended_at: '2027-02-02T04:00:00+00:00', closed_seq: 22, closed_at: recordedAt(22), ...un }),
      led(8, { employee_id: 'E1', work_date: '2027-02-03', started_at: '2027-02-03T03:30:00+00:00', ended_at: '2027-02-03T04:00:00+00:00', closed_seq: null, closed_at: null, ...voidedBy(9) }),
      led(9, { employee_id: 'E1', work_date: '2027-03-01', started_at: '2027-03-01T03:30:00+00:00', ended_at: null, closed_seq: null, closed_at: null, ...un }),
    ],
    attendance_day_marks: [
      led(10, { employee_id: 'E1', work_date: '2027-02-05', revision: 1, mark: 'absent_unpaid' }),
      led(23, { employee_id: 'E1', work_date: '2027-02-05', revision: 2, mark: 'paid_leave' }),
    ],
  }
}

const mark = (sales_seq = 5, staff_seq = 20, extra: Row = {}): Row => ({
  business_id: BA, sales_seq, staff_seq, rules_version: 'stage10-rules-1', timezone: 'Asia/Kolkata', captured_at: '2027-04-05T14:42:33.5+05:30', ...extra,
})
const FEB = monthPeriod('2027-02-01')!
const MAR = monthPeriod('2027-03-01')!
const request = (type: ReportType, period = FEB) => ({ businessId: BA, type, period })

type Outcome<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: { readonly message: string } }
function ok<T>(result: Outcome<T>): T {
  if (!result.ok) assert.fail(result.error.message)
  return result.value
}
const refused = (result: Outcome<unknown>, message: string) =>
  assert.equal(result.ok ? 'a report' : result.error.message, message)

// Version 1 of every report. Version 2 of the profit report has its own file.
async function live(type: ReportType, period = FEB, tables = books(), w = mark()): Promise<StaffReport> {
  return ok(await loadLiveReport(database(tables, w).client, request(type, period), 1))
}
const figure = (view: StaffReport, key: string) => view.report.figures.find((f) => f.key === key)?.value ?? assert.fail(key)
const rows = (view: StaffReport, key: string) => view.report.tables.find((t) => t.key === key)!.rows

describe('report formulas', () => {
  it('net operating profit: gross profit less payroll cost and staff expenses, in exact paise', async () => {
    const view = await live('net_operating_profit')
    assert.deepEqual(view.report.figures.map((f) => [f.key, f.value]), [
      ['sales.revenue', 30040n], ['sales.cost', 21040n], ['profit.gross', 9000n],
      ['payroll.net_pay', 1533333n], ['payroll.adjustments', 50025n], ['payroll.cost', 1583358n],
      // X2 is voided, C2 decided and ERF-2 voided only after number 20.
      ['expenses.business_paid', 34000n], ['expenses.refunds', 5000n], ['expenses.approved_claims', 35050n], ['expenses.total', 64050n],
      ['profit.net_operating', 9000n - 1583358n - 64050n], ['memo.pending_claims', 9000n],
    ])
  })

  it('an adjustment counts in the month it was recognized, not the month it corrects', async () => {
    assert.equal(figure(await live('payroll_register'), 'payroll.adjustments'), 50025n)
    assert.equal(figure(await live('payroll_register', MAR), 'payroll.adjustments'), -10005n)
  })

  it('payments, reversals and reimbursements never change profit', async () => {
    const without = { ...books(), salary_payments: [], salary_payment_reversals: [], reimbursement_payments: [], reimbursement_payment_reversals: [] }
    for (const type of ['net_operating_profit', 'operating_expenses'] as const) {
      assert.deepEqual((await live(type, FEB, without)).report, (await live(type)).report)
    }
  })

  it('cash counts what was paid less what came back, on the India date it moved', async () => {
    const feb = await live('staff_cash')
    assert.deepEqual(feb.report.figures.map((f) => f.value), [500000n, 0n, 20000n, 5000n, 515000n, 34000n, 5000n, 544000n])
    const march = await live('staff_cash', MAR)
    assert.deepEqual(march.report.figures.map((f) => f.value), [666667n, 100000n, 0n, 0n, 566667n, 0n, 0n, 566667n])
    assert.deepEqual(rows(feb, 'reimbursements').map((r) => r.cells.at(-1)), [20000n, -5000n])
  })

  it('what is owed counts every finalized month, whatever the period', async () => {
    const feb = await live('balances_owed')
    // 15333.33 + 500.25 - 100.05 - (11666.67 - 1000) and 350.50 - (200 - 50)
    assert.deepEqual(feb.report.figures.map((f) => f.value), [506686n, 20050n, 526736n])
    assert.deepEqual(feb.report.figures, (await live('balances_owed', monthPeriod('2026-12-01')!)).report.figures)
    assert.deepEqual(rows(feb, 'salary').map((r) => r.key), ['2027-02/E1'])
    assert.deepEqual(rows(feb, 'reimbursements').map((r) => r.key), ['EXP-C1'])
  })

  it('payroll register uses the finalized snapshot and leaves drafts out', async () => {
    const view = await live('payroll_register')
    assert.deepEqual(rows(view, 'register').map((r) => r.cells), [
      ['2027-02', 'E1', 'E1 then', 'Cashier', 1000000n, 133334n, 866666n, 40020n, 906686n, 400000n, 506686n],
      ['2027-02', 'E2', 'E2 then', 'Cashier', 666667n, 0n, 666667n, 0n, 666667n, 666667n, 0n],
    ])
    const april = await live('payroll_register', monthPeriod('2027-04-01')!, books(), mark(5, 99))
    assert.equal(figure(april, 'payroll.cost'), 0n)
    assert.deepEqual(april.report.provisionalMonths, ['2027-04-01'])
  })

  it('salary history lists payments and reversals with totals per employee', async () => {
    const view = await live('salary_history', monthPeriod('2027-02-01', 2)!)
    assert.deepEqual(view.report.figures.map((f) => f.value), [1166667n, 100000n, 1066667n])
    assert.deepEqual(rows(view, 'employees').map((r) => r.cells), [
      ['E1', 'Asha Patil', 500000n, 100000n, 400000n], ['E2', 'Ravi Kumar', 666667n, 0n, 666667n],
    ])
    assert.deepEqual(rows(view, 'payments').map((r) => r.cells[1]), ['2027-02-28', '2027-03-01'])
    assert.deepEqual(rows(view, 'reversals').map((r) => r.cells[2]), ['PAY-1'])
  })

  it('staff expenses shows each status; only approved claims are owed', async () => {
    const cells = (view: StaffReport) => rows(view, 'expenses').map((r) => [r.cells[0], r.cells[7], ...r.cells.slice(9)])
    assert.deepEqual(cells(await live('staff_expenses')), [
      ['EXP-X1', 'paid', 0n, 5000n, 0n, 0n], ['EXP-X2', 'paid', 0n, 0n, 0n, 0n], ['EXP-C1', 'approved', 35050n, 0n, 15000n, 20050n],
      ['EXP-C2', 'pending', 0n, 0n, 0n, 0n], ['EXP-C3', 'rejected', 0n, 0n, 0n, 0n],
    ])
    const later = cells(await live('staff_expenses', FEB, books(), mark(5, 99)))
    assert.deepEqual([later[0][3], later[1][1], later[3].slice(1, 3)], [2000n, 'voided', ['approved', 8000n]])
  })

  it('operating expenses by category add up to the total', async () => {
    const view = await live('operating_expenses', FEB, books(), mark(5, 99))
    assert.deepEqual(rows(view, 'categories').map((r) => r.cells), [
      ['supplies', 0n, 0n, 8000n, 8000n], ['travel', 30000n, 2000n, 35050n, 63050n],
    ])
    assert.equal(figure(view, 'expenses.total'), 71050n)
  })

  it('attendance counts finished shifts and the latest mark at the cutoff', async () => {
    const at = async (n: number) => rows(await live('attendance_summary', FEB, books(), mark(5, n)), 'employees').map((r) => r.cells)
    // days, completed, seconds, open, present, half day, paid leave, unpaid absence, weekly off, holiday
    assert.deepEqual((await at(20))[0], ['E1', 'Asha Patil', 2n, 1n, 30600n, 1n, 0n, 0n, 0n, 1n, 0n, 0n])
    assert.deepEqual((await at(99))[0], ['E1', 'Asha Patil', 2n, 2n, 32400n, 0n, 0n, 0n, 1n, 0n, 0n, 0n])
    assert.equal((await at(1)).length, 1)
  })

  /** E1 in February: a half day on a worked day, one changed later to it, one changed away from it, and a full day. */
  const withHalfDays = () => {
    const tables = books()
    const day = (seq: number, workDate: string, revision: number, value: string) =>
      led(seq, { employee_id: 'E1', work_date: workDate, revision, mark: value })
    tables.attendance_day_marks.push(
      day(11, '2027-02-01', 1, 'half_day'), day(12, '2027-02-06', 1, 'present'), day(13, '2027-02-08', 1, 'half_day'),
      day(14, '2027-02-08', 2, 'weekly_off'), day(15, '2027-03-01', 1, 'half_day'), day(24, '2027-02-06', 2, 'half_day'),
    )
    return tables
  }
  const marksOf = (view: StaffReport, code = 'E1') => {
    const table = view.report.tables[0]
    const cells = table.rows.find((r) => r.key === code)!.cells
    return Object.fromEntries(table.columns.map((c, i) => [c.key, cells[i]]))
  }

  it('attendance shows half days in their own column, by the latest mark, inside the period', async () => {
    const view = await live('attendance_summary', FEB, withHalfDays())
    const own = marksOf(view)
    assert.deepEqual([own.present, own.half_day, own.absent_unpaid, own.weekly_off], [1n, 1n, 1n, 1n])
    // A half day changes neither the shifts nor the time worked.
    const before = marksOf(await live('attendance_summary'))
    for (const key of ['days', 'shifts', 'worked', 'open']) assert.equal(own[key], before[key], key)
    assert.equal(view.report.tables[0].columns.find((c) => c.key === 'half_day')!.label, 'Half day')
    const later = marksOf(await live('attendance_summary', FEB, withHalfDays(), mark(5, 99)))
    assert.deepEqual([later.present, later.half_day], [0n, 2n])
    assert.equal(marksOf(view, 'E2').half_day, 0n)
  })

  it('half days change no financial report', async () => {
    for (const type of REPORT_TYPES) {
      if (type === 'attendance_summary') continue
      const [a, b] = [await live(type, FEB), await live(type, FEB, withHalfDays())]
      assert.equal(a.reference!.result_digest, b.reference!.result_digest, type)
    }
  })

  it('half days are in the CSV and Excel files, and the report reproduces from its reference', async () => {
    const tables = withHalfDays()
    const view = await live('attendance_summary', FEB, tables)
    const isTable = (r: unknown[]) => r[0] === 'Employee code'
    const csv = XLSX.utils.sheet_to_json<string[]>(
      XLSX.read(reportToCsv(view).slice(1), { type: 'string', raw: true }).Sheets.Sheet1, { header: 1 })
    const book = XLSX.read(reportToXlsx(view), { type: 'array' })
    const excel = XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[book.SheetNames[1]], { header: 1 })
    for (const file of [csv, excel]) {
      const start = file.findIndex(isTable)
      const [head, row] = [file[start], file[start + 1]]
      assert.equal(row[0], 'E1')
      assert.deepEqual(
        ['Marked present', 'Half day', 'Paid leave', 'Unpaid absence', 'Weekly off', 'Holiday'].map((h) => Number(row[head.indexOf(h)])),
        [1, 1, 0, 1, 1, 0])
    }
    const again = ok(await reproduceReport(database(tables, mark()).client, BA, view.reference))
    assert.equal(again.status, 'reproduced')
  })

  it('a business with no records gets zeros, and a provisional mark only when staff are employed', async () => {
    for (const type of REPORT_TYPES) {
      const { report } = await live(type, FEB, {}, mark(0, 0))
      assert.ok(report.figures.length > 0 && report.figures.every((f) => f.value === 0n), type)
      assert.ok(report.tables.every((t) => t.rows.length === 0), type)
      assert.deepEqual([report.provisionalMonths, report.untrackedMonths], [[], []])
    }
    const staffOnly = await live('net_operating_profit', FEB, { employees: books().employees }, mark(0, 2))
    assert.deepEqual(staffOnly.report.provisionalMonths, ['2027-02-01'])
  })

  it('marks unfinished months as provisional and months before the first payroll as not tracked', async () => {
    const { report } = await live('net_operating_profit', monthPeriod('2027-01-01', 4)!)
    assert.deepEqual([report.untrackedMonths, report.provisionalMonths], [['2027-01-01'], ['2027-03-01', '2027-04-01']])
  })

  it('keeps amounts exact beyond floating-point precision', async () => {
    const big = { ...books(), sales: Array.from({ length: 10 }, (_, i) => ({ business_id: BA, invoice_seq: i + 1, total_amount: '999999999999.99', total_cost: '0.01', created_at: '2027-02-03T00:00:00Z' })) }
    assert.equal(figure(await live('net_operating_profit', FEB, big, mark(10)), 'profit.gross'), 999999999999980n)
  })
})

describe('periods', () => {
  it('are one to twelve whole months', () => {
    assert.deepEqual(monthPeriod('2027-12-01', 2), { startDate: '2027-12-01', endDateExclusive: '2028-02-01' })
    assert.equal(periodMonths(monthPeriod('2027-04-01', 12)!).length, 12)
    for (const [start, n] of [['2027-02-02', 1], ['2027-13-01', 1], ['2027-02-01', 0], ['2027-02-01', 13], ['2027-02-01', 1.5]] as const) {
      assert.equal(monthPeriod(start, n), null)
    }
    assert.deepEqual(periodMonths({ startDate: '2027-02-01', endDateExclusive: '2027-02-15' }), [])
  })

  it('may not start or end after the current India month', async () => {
    // 30 April 23:59 UTC is already 1 May in India.
    const may = monthPeriod('2027-05-01')!
    const { client } = database(books(), mark(5, 20, { captured_at: '2027-04-30T18:29:59+00:00' }))
    refused(await loadLiveReport(client, request('staff_cash', may)), REPORT_MESSAGES.period)
    assert.ok(await live('staff_cash', may, books(), mark(5, 20, { captured_at: '2027-04-30T18:30:00+00:00' })))
    refused(await loadLiveReport(client, request('staff_cash', { startDate: '2027-02-01', endDateExclusive: '2027-02-01' })), REPORT_MESSAGES.period)
  })
})

describe('watermark and isolation', () => {
  it('filters every query by business and by the captured numbers, in a fixed order', async () => {
    for (const type of REPORT_TYPES) {
      const { client, queries } = database(books(), mark())
      ok(await loadLiveReport(client, request(type), 1))
      for (const { table, filters, order } of queries) {
        const has = (op: string, column: string, v: unknown) => filters.some((f) => f[0] === op && f[1] === column && f[2] === v)
        assert.ok(has('eq', 'business_id', BA), `${type} ${table} business`)
        if (table === 'sales') assert.ok(has('lte', 'invoice_seq', 5), table)
        else if (table === 'payroll_runs') assert.ok(has('lte', 'finalized_seq', 20) && has('eq', 'status', 'finalized'), table)
        else if (table === 'payroll_lines') assert.deepEqual(filters.find((f) => f[0] === 'in'), ['in', 'payroll_run_id', ['R2']])
        else assert.ok(has('lte', 'ledger_seq', 20), `${type} ${table} cutoff`)
        assert.equal(order, table === 'sales' ? 'invoice_seq' : 'id')
      }
      assert.ok(queries.length > 1)
    }
  })

  it('never counts rows of another business, even if a query returned them', async () => {
    const tables = books()
    for (const list of Object.values(tables)) list.push({ ...list[0], id: 'other', business_id: BB })
    for (const type of REPORT_TYPES) assert.deepEqual((await live(type, FEB, tables)).report, (await live(type)).report)

    const { client } = database(books(), mark())
    const leaky = { rpc: client.rpc, from: (t: string) => {
      const q = client.from(t) as unknown as { range: (a: number, b: number) => Promise<{ data: Row[] }> }
      const { range } = q
      q.range = async (a, b) => { const page = await range(a, b); return { ...page, data: page.data.map((r) => ({ ...r, business_id: BB })) } }
      return q
    } } as unknown as StaffClient
    for (const type of REPORT_TYPES) assert.equal((await loadLiveReport(leaky, request(type), 1)).ok, false)
  })

  it('refuses when access is denied, the app is not connected, or the answer is not usable', async () => {
    const denied = database({}, { error: { code: '42501', message: 'Business not found or access denied.', hint: 'access_denied' } })
    assert.equal((await loadLiveReport(denied.client, request('staff_cash'))).ok, false)
    assert.equal(denied.queries.length, 0)
    assert.equal((await loadLiveReport(null, request('staff_cash'))).ok, false)
    for (const extra of [{ business_id: BB }, { sales_seq: -1 }, { staff_seq: '20' }, { captured_at: 'yesterday' }]) {
      assert.equal((await fetchReportWatermark(database({}, mark(5, 20, extra)).client, BA)).ok, false)
    }
    for (const extra of [{ rules_version: 'stage10-rules-2' }, { timezone: 'UTC' }]) {
      refused(await loadLiveReport(database(books(), mark(5, 20, extra)).client, request('staff_cash')), REPORT_MESSAGES.rules)
    }
  })

  it('shows no report when payroll lines do not add up to the finalized totals', async () => {
    const missing = books()
    missing.payroll_lines.splice(1, 1)
    const changed = books()
    changed.payroll_lines[0].net_payable = '8666.67'
    for (const tables of [missing, changed]) {
      refused(await loadLiveReport(database(tables, mark()).client, request('payroll_register')), REPORT_MESSAGES.inconsistent)
    }
  })
})

describe('reproducing a report', () => {
  const exported = async (type: ReportType = 'net_operating_profit') => (await live(type)).reference!

  it('gives the same figures after later changes', async () => {
    for (const type of REPORT_TYPES) {
      const reference = await exported(type)
      const result = ok(await reproduceReport(database(books(), mark(5, 99)).client, BA, parseReference(serializeReference(reference))))
      assert.equal(result.status, 'reproduced', type)
      assert.ok(result.status === 'reproduced')
      assert.match(result.report.label, /^As of 05 Apr 2027, 14:42:33 IST · Report reference S-5\/T-20 · Reproduced exactly from reference S-5\/T-20$/)
      assert.deepEqual(result.report.reference, reference)
    }
    // The later changes are real: a new live report differs.
    assert.notDeepEqual((await live('net_operating_profit', FEB, books(), mark(5, 99))).report.figures, (await live('net_operating_profit')).report.figures)
  })

  it('a later sale does not change it', async () => {
    const tables = books()
    tables.sales.push({ business_id: BA, invoice_seq: 6, total_amount: '10.00', total_cost: '1.00', created_at: '2027-02-20T06:00:00Z' })
    const result = ok(await reproduceReport(database(tables, mark(6, 20)).client, BA, await exported()))
    assert.equal(result.status, 'reproduced')
  })

  it('says so when figures differ, and shows the new ones', async () => {
    const tables = books()
    tables.sales[1].total_amount = '100.11'
    const result = ok(await reproduceReport(database(tables, mark()).client, BA, await exported()))
    assert.ok(result.status === 'different')
    assert.equal(result.message, 'Could not reproduce: figures differ from the exported report.')
    assert.equal(result.recomputed.figures[0].value, 30041n)
  })

  it('refuses a reference that is damaged, foreign, ahead of the records or under other rules', async () => {
    const reference = await exported()
    const { client, queries } = database(books(), mark())
    const attempt = (change: Partial<ReportReference>) => reproduceReport(client, BA, { ...reference, ...change })
    refused(await reproduceReport(client, BA, null), REPORT_MESSAGES.invalidReference)
    refused(await attempt({ business_id: BB }), REPORT_MESSAGES.otherBusiness)
    refused(await attempt({ sales_seq: 6 }), REPORT_MESSAGES.aheadOfRecords)
    refused(await attempt({ staff_seq: 21 }), REPORT_MESSAGES.aheadOfRecords)
    refused(await attempt({ rules_version: 'other' }), REPORT_MESSAGES.rules)
    refused(await attempt({ timezone: 'UTC' }), REPORT_MESSAGES.rules)
    refused(await attempt({ calculation_version: 7 }), unsupportedVersion(7))
    assert.equal(queries.length, 0)
  })

  it('recalculating is labelled as a new report, not a reproduction', async () => {
    const reference = { ...(await exported()), calculation_version: 7 }
    const view = ok(await recalculateReport(database(books(), mark(5, 99)).client, BA, reference))
    assert.equal(view.kind, 'recalculated')
    assert.match(view.label, /Recalculated with version 1; not a reproduction$/)
    assert.equal(view.reference?.calculation_version, 1)
    assert.equal(view.reference?.staff_seq, 20)
  })

  it('reads back only a complete reference', async () => {
    const reference = await exported()
    const text = serializeReference(reference)
    assert.deepEqual(parseReference(text), reference)
    for (const key of Object.keys(reference)) {
      const copy: Row = { ...reference }
      delete copy[key]
      assert.equal(parseReference(JSON.stringify(copy)), null, key)
    }
    const bad: Row[] = [
      { extra: 1 }, { ref_format: 2 }, { report_type: 'toString' }, { business_id: 'x' }, { sales_seq: -1 }, { staff_seq: 1.5 },
      { staff_seq: '20' }, { calculation_version: 0 }, { captured_at: '2027-04-05' }, { result_digest: 'ABC' },
      { period: { start_date: '2027-02-01', end_date_exclusive: '2027-02-01' } },
    ]
    for (const change of bad) assert.equal(parseReference(JSON.stringify({ ...reference, ...change })), null, JSON.stringify(change))
    for (const other of ['', 'null', '[]', '{', `${text}${' '.repeat(3000)}`]) assert.equal(parseReference(other), null)
  })

  // Released formulas never change. If this fails, add a new version instead.
  it('version 1 always gives the same digests', async () => {
    const digests: Record<string, string> = {}
    for (const type of REPORT_TYPES) digests[type] = (await live(type)).reference!.result_digest.slice(0, 16)
    assert.deepEqual(digests, DIGESTS_V1)
    assert.deepEqual([...CALCULATION_VERSIONS.keys()], [1, 2, 3])
  })

  // Printed by the app before version 2 of the profit report existed.
  it('references exported earlier are still read and repeated exactly', async () => {
    assert.equal(FROZEN_REFERENCES_V1.length, REPORT_TYPES.length)
    for (const text of FROZEN_REFERENCES_V1) {
      const reference = parseReference(text)
      assert.ok(reference)
      const result = ok(await reproduceReport(database(books(), mark(5, 99)).client, BA, reference))
      assert.ok(result.status === 'reproduced', reference.report_type)
      assert.equal(serializeReference(result.report.reference!), text)
    }
  })

  it('the digest covers every number and ignores names', async () => {
    const { report } = await live('payroll_register')
    const digest = await reportDigest(report)
    assert.equal(digestLines(report).length, report.figures.length + 2 * 7 + 1)
    const renamed = books()
    renamed.employees[0].full_name = 'Former employee'
    assert.equal(await reportDigest((await live('payroll_register', FEB, renamed)).report), digest)
    const changed = { ...report, figures: report.figures.map((f, i) => (i === 0 ? { ...f, value: f.value + 1n } : f)) }
    assert.notEqual((await buildReference(changed, { businessId: BA, salesSeq: 5, staffSeq: 20, rulesVersion: 'r', timezone: 't', capturedAt: '' })).result_digest, digest)
  })
})

describe('approximate past view', () => {
  const past = async (at: string, type: ReportType = 'staff_expenses') =>
    loadApproximateReport(database(books(), mark(5, 99)).client, request(type), at)

  it('uses recorded times, is labelled and cannot be reproduced', async () => {
    const view = ok(await past('2027-03-20T12:00:00+05:30'))
    assert.deepEqual(view.report.figures, (await live('staff_expenses')).report.figures)
    assert.equal(view.reference, null)
    assert.match(view.label, /^Approximate historical view for 20 Mar 2027, 12:00:00 IST: not exactly repeatable\. /)
    assert.deepEqual(view.warnings, [])
    assert.equal(figure(ok(await past('2027-03-01T00:00:00Z')), 'expenses.total'), 0n)
  })

  it('leaves out a payment whose payroll was not finalized yet', async () => {
    const tables = books()
    tables.payroll_runs[0].finalized_at = recordedAt(26)
    const view = ok(await loadApproximateReport(database(tables, mark(5, 99)).client, request('balances_owed'), '2027-03-20T12:00:00Z'))
    assert.equal(figure(view, 'owed.salary'), 0n)
  })

  it('warns only about the last five minutes, and refuses the future', async () => {
    const warnings = async (at: string) => ok(await past(at)).warnings
    assert.deepEqual(await warnings('2027-04-05T14:37:33.5+05:30'), [])
    assert.deepEqual(await warnings('2027-04-05T14:37:33.500001+05:30'), ['Recent changes may still be saving.'])
    assert.deepEqual((await live('staff_cash')).warnings, [])
    refused(await past('2027-04-05T14:42:33.500001+05:30'), REPORT_MESSAGES.invalidTime)
    refused(await past('last week'), REPORT_MESSAGES.invalidTime)
  })
})

describe('exports', () => {
  it('neutralizes every text that could start a formula', () => {
    for (const text of ['=1+1', '+91 98', '-2', '@SUM(A1)', '\t=1', '\r=1', '\n=1', '  =1', '\u200B=1', '\uFEFF=1', '＝1', '\tname']) {
      assert.equal(safeCell(text), `'${text}`, JSON.stringify(text))
    }
    for (const text of ['Asha', 'a=b', '', '12', 'आशा', "'quoted"]) assert.equal(safeCell(text), text)
  })

  const hostile = () => {
    const tables = books()
    tables.employees[0].full_name = '=HYPERLINK("http://x","a, b")'
    tables.payroll_lines[0].employee_name_snapshot = '@evil'
    tables.staff_expenses[0].description = '+1\nsecond "line"'
    return tables
  }

  it('CSV keeps text safe and quoted, and money as plain numbers', async () => {
    const history = reportToCsv(await live('salary_history', monthPeriod('2027-02-01', 2)!, hostile()))
    assert.ok(history.startsWith('\uFEFFReport,Salary payment history\r\n') && history.endsWith('\r\n'))
    assert.ok(history.includes(`E1,"'=HYPERLINK(""http://x"",""a, b"")",5000.00,1000.00,4000.00\r\n`))
    assert.ok(reportToCsv(await live('staff_expenses', FEB, hostile())).includes(`"'+1\nsecond ""line"""`))
    const march = reportToCsv(await live('payroll_register', MAR, hostile()))
    assert.ok(march.includes(`,-100.05,'=cmd()\r\n`))
    assert.ok(reportToCsv(await live('payroll_register', FEB, hostile())).includes(`2027-02,E1,'@evil,Cashier,10000.00,1333.34,8666.66,`))
    assert.ok(reportToCsv(await live('attendance_summary')).includes('Time worked,8h 30m\r\n'))
    assert.equal(formatDuration(3599n), '0h 59m')
  })

  it('Excel has no formulas, and exact numeric money', async () => {
    const book = XLSX.read(reportToXlsx(await live('payroll_register', MAR, hostile())), { type: 'array', cellFormula: true })
    assert.deepEqual(book.SheetNames, ['Report', 'Payroll register', 'Adjustments counted in this period'.slice(0, 31)])
    const cells = Object.values(book.Sheets).flatMap((s) => Object.entries(s).filter(([k]) => !k.startsWith('!')).map(([, c]) => c as XLSX.CellObject))
    assert.ok(cells.every((c) => c.f === undefined && (c.t === 'n' || c.t === 's')))
    assert.ok(cells.some((c) => c.t === 'n' && c.v === -100.05) && cells.some((c) => c.v === "'=cmd()"))
    for (const type of REPORT_TYPES) assert.ok(reportToXlsx(await live(type)).byteLength > 0, type)
  })

  it('carry the time, reference, kind and limits a reader needs', async () => {
    const view = await live('net_operating_profit', monthPeriod('2027-01-01', 3)!)
    const block = new Map(describeReport(view))
    assert.deepEqual([block.get('Period'), block.get('Report kind'), block.get('As of (India time)'), block.get('As of (UTC)')],
      ['01 Jan 2027 – 31 Mar 2027 (India time)', 'Live', '05 Apr 2027, 14:42:33 IST', '2027-04-05T09:12:33.500000Z'])
    assert.equal(block.get('Reference data'), serializeReference(view.reference!))
    assert.match(block.get('Report reference')!, /^RI-REPORT v1 · Net operating profit · .* · Ref S-5\/T-20 · Calc v1 · Rules stage10-rules-1 · /)
    assert.match(block.get('PROVISIONAL')!, /Mar 2027/)
    assert.match(block.get('Payroll not tracked')!, /^Jan 2027/)
    assert.match(block.get('Scope')!, /Rent, electricity/)
    // The reference survives the CSV file.
    const csvRow = XLSX.utils.sheet_to_json<string[]>(XLSX.read(reportToCsv(view).slice(1), { type: 'string', raw: true }).Sheets.Sheet1, { header: 1 })
      .find((r) => r[0] === 'Reference data')!
    assert.deepEqual(parseReference(csvRow[1]), view.reference)

    const old = ok(await loadApproximateReport(database(books(), mark()).client, request('staff_cash'), '2027-04-05T14:42:00+05:30'))
    const oldBlock = new Map(describeReport(old))
    assert.match(oldBlock.get('Note')!, /not exactly repeatable/)
    assert.equal(oldBlock.get('Warning'), 'Recent changes may still be saving.')
    assert.match(oldBlock.get('Report reference')!, /cannot be reproduced/)
    assert.equal(reportFileName(view, 'csv'), 'staff-report-net-operating-profit-2027-01.csv')
  })
})

describe('migration 012', () => {
  const code = readFileSync(new URL('../../supabase/migrations/012_stage10_report_watermark.sql', import.meta.url), 'utf8').replace(/--.*/g, '')

  it('adds one read-only, hardened function for signed-in owners', () => {
    assert.deepEqual(code.match(/CREATE [^\n(]*/g), ['CREATE FUNCTION public.get_report_watermark'])
    assert.match(code, /STABLE\nSECURITY DEFINER\nSET search_path = ''\nAS/)
    assert.match(code, /REVOKE ALL ON FUNCTION public\.get_report_watermark\(uuid\)\s+FROM PUBLIC, anon, authenticated, service_role;/)
    assert.deepEqual(code.match(/GRANT [^;]*;/g), ['GRANT EXECUTE ON FUNCTION public.get_report_watermark(uuid) TO authenticated;'])
    assert.doesNotMatch(code, /INSERT|UPDATE|DELETE|LOCK|ALTER TABLE|DROP|FOR (SHARE|KEY)/)
  })

  it('checks the owner and reads both numbers in one statement', () => {
    const body = code.slice(code.indexOf('BEGIN\n  SELECT'), code.indexOf('END;'))
    assert.equal(body.match(/;/g)?.length, 4) // the read, the refusal, END IF, RETURN
    assert.match(body, /b\.owner_user_id = auth\.uid\(\)\s+AND b\.is_active AND b\.archived_at IS NULL\s+AND public\.is_retailer\(\)/)
    assert.match(body, /max\(s\.invoice_seq\)[\s\S]*c\.last_ledger_seq/)
  })
})

const DIGESTS_V1: Record<ReportType, string> = {
  net_operating_profit: 'c36512eec5bf11c3',
  operating_expenses: '65f404c476668d87',
  payroll_register: '111b445c703f0158',
  salary_history: 'd70e97731ba67fe4',
  staff_expenses: '7ec6246f258843d0',
  staff_cash: 'eab6499130335fc2',
  balances_owed: '8eda5998f74c89d7',
  // Set again when half days were added, before any version was released.
  attendance_summary: '051da0312804cf82',
}

const FROZEN_REFERENCES_V1: readonly string[] = [
  '{"ref_format":1,"report_type":"net_operating_profit","business_id":"aaaaaaaa-0000-4000-8000-000000000001","period":{"start_date":"2027-02-01","end_date_exclusive":"2027-03-01"},"timezone":"Asia/Kolkata","sales_seq":5,"staff_seq":20,"calculation_version":1,"rules_version":"stage10-rules-1","captured_at":"2027-04-05T09:12:33.500000Z","result_digest":"c36512eec5bf11c37823bba826a329e187b02e00a4fe47b7c43e37451ee4ac42"}',
  '{"ref_format":1,"report_type":"operating_expenses","business_id":"aaaaaaaa-0000-4000-8000-000000000001","period":{"start_date":"2027-02-01","end_date_exclusive":"2027-03-01"},"timezone":"Asia/Kolkata","sales_seq":5,"staff_seq":20,"calculation_version":1,"rules_version":"stage10-rules-1","captured_at":"2027-04-05T09:12:33.500000Z","result_digest":"65f404c476668d8755f608154ec1b18678b520ebaede7088859a298e1b6972a6"}',
  '{"ref_format":1,"report_type":"payroll_register","business_id":"aaaaaaaa-0000-4000-8000-000000000001","period":{"start_date":"2027-02-01","end_date_exclusive":"2027-03-01"},"timezone":"Asia/Kolkata","sales_seq":5,"staff_seq":20,"calculation_version":1,"rules_version":"stage10-rules-1","captured_at":"2027-04-05T09:12:33.500000Z","result_digest":"111b445c703f01580dae7b0e0ca5f5eae5457d47e1d29bfbe5579099a92d324d"}',
  '{"ref_format":1,"report_type":"salary_history","business_id":"aaaaaaaa-0000-4000-8000-000000000001","period":{"start_date":"2027-02-01","end_date_exclusive":"2027-03-01"},"timezone":"Asia/Kolkata","sales_seq":5,"staff_seq":20,"calculation_version":1,"rules_version":"stage10-rules-1","captured_at":"2027-04-05T09:12:33.500000Z","result_digest":"d70e97731ba67fe4c1194ff72d810974d4ec59ae693c546d8eb19302ad4e3a24"}',
  '{"ref_format":1,"report_type":"staff_expenses","business_id":"aaaaaaaa-0000-4000-8000-000000000001","period":{"start_date":"2027-02-01","end_date_exclusive":"2027-03-01"},"timezone":"Asia/Kolkata","sales_seq":5,"staff_seq":20,"calculation_version":1,"rules_version":"stage10-rules-1","captured_at":"2027-04-05T09:12:33.500000Z","result_digest":"7ec6246f258843d062e31740163572484efa73c1edff7df7522133c00db76806"}',
  '{"ref_format":1,"report_type":"staff_cash","business_id":"aaaaaaaa-0000-4000-8000-000000000001","period":{"start_date":"2027-02-01","end_date_exclusive":"2027-03-01"},"timezone":"Asia/Kolkata","sales_seq":5,"staff_seq":20,"calculation_version":1,"rules_version":"stage10-rules-1","captured_at":"2027-04-05T09:12:33.500000Z","result_digest":"eab6499130335fc242d2950d2c9664be38127cb5801cee62c92d437b0194890c"}',
  '{"ref_format":1,"report_type":"balances_owed","business_id":"aaaaaaaa-0000-4000-8000-000000000001","period":{"start_date":"2027-02-01","end_date_exclusive":"2027-03-01"},"timezone":"Asia/Kolkata","sales_seq":5,"staff_seq":20,"calculation_version":1,"rules_version":"stage10-rules-1","captured_at":"2027-04-05T09:12:33.500000Z","result_digest":"8eda5998f74c89d73134c9a686b14ce758016d95a0231997529fb30c34e38712"}',
  '{"ref_format":1,"report_type":"attendance_summary","business_id":"aaaaaaaa-0000-4000-8000-000000000001","period":{"start_date":"2027-02-01","end_date_exclusive":"2027-03-01"},"timezone":"Asia/Kolkata","sales_seq":5,"staff_seq":20,"calculation_version":1,"rules_version":"stage10-rules-1","captured_at":"2027-04-05T09:12:33.500000Z","result_digest":"051da0312804cf82993fe16e90fda4a234980810cbf421dfce6854a37585489b"}',
]
