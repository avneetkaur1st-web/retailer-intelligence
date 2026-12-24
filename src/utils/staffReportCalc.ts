// Stage 10 report formulas (approved 1D B7, 1E A5, 1F B2, 1G C).
//
//   gross profit          sales total - sales cost (unchanged from Stage 9)
//   payroll cost          finalized net pay for the month + adjustments
//   staff expenses        business-paid - refunds + approved claims
//   net operating profit  gross profit - payroll cost - staff expenses
//   cash                  what was really paid, less what came back
//   owed                  entitlement less what was paid, whatever the period
//
// Salary payments and reimbursements settle a cost that is already counted, so
// they appear in cash and owed only, never in profit.
//
// Pure functions, exact bigint paise. A version that has been released is never
// edited: changed formulas get a new version next to it, and the fixed digests
// in tests/unit/staffReports.test.ts fail if an old one changes.

import type {
  CalculatedReport,
  FigureUnit,
  Recorded,
  ReportCell,
  ReportColumn,
  ReportCutoff,
  ReportData,
  ReportExpense,
  ReportFigure,
  ReportPayment,
  ReportPeriod,
  ReportTable,
  ReportType,
} from '../types/staffReports.ts'
import { timestampNanos } from '../hooks/useSalesHistory.ts'
import { toIstDateString } from './dashboardSalesPeriod.ts'

/** Rows that contradict each other must never become a report. */
export class ReportDataError extends Error {}

// ---------------------------------------------------------------------------
// Periods: whole months, India time
// ---------------------------------------------------------------------------

const MONTH_START_RE = /^(\d{4})-(0[1-9]|1[0-2])-01$/
export const MAX_REPORT_MONTHS = 12

export function addMonths(monthStart: string, count: number): string {
  const index = Number(monthStart.slice(0, 4)) * 12 + Number(monthStart.slice(5, 7)) - 1 + count
  return `${String(Math.floor(index / 12)).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}-01`
}

/** monthPeriod('2027-03-01') is March 2027. null for anything invalid. */
export function monthPeriod(firstMonth: string, months = 1): ReportPeriod | null {
  if (!MONTH_START_RE.test(firstMonth) || !Number.isInteger(months) || months < 1 || months > MAX_REPORT_MONTHS) {
    return null
  }
  return { startDate: firstMonth, endDateExclusive: addMonths(firstMonth, months) }
}

/** The first day of each month; empty when the period is not whole months. */
export function periodMonths(period: ReportPeriod): string[] {
  const months: string[] = []
  if (!MONTH_START_RE.test(period.startDate) || !MONTH_START_RE.test(period.endDateExclusive)) return months
  for (let m = period.startDate; m < period.endDateExclusive; m = addMonths(m, 1)) {
    months.push(m)
    if (months.length > MAX_REPORT_MONTHS) return []
  }
  return months
}

function nanos(timestamp: string): bigint {
  const value = timestampNanos(timestamp)
  if (value === null) throw new ReportDataError(`timestamp ${timestamp}`)
  return value
}

/** Calendar date in India of a stored moment. */
function indiaDate(timestamp: string): string {
  const date = toIstDateString(Number(nanos(timestamp) / 1_000_000n))
  if (date === null) throw new ReportDataError(`timestamp ${timestamp}`)
  return date
}

// ---------------------------------------------------------------------------
// Version 1
// ---------------------------------------------------------------------------

const sum = <T>(rows: readonly T[], amount: (row: T) => bigint): bigint =>
  rows.reduce((total, row) => total + amount(row), 0n)

function column(key: string, label: string, unit: FigureUnit | 'text' = 'text'): ReportColumn {
  return { key, label, unit }
}

function find<T>(map: ReadonlyMap<string, T>, id: string, what: string): T {
  const value = map.get(id)
  if (value === undefined) throw new ReportDataError(`${what} ${id} is missing`)
  return value
}

function calcV1(type: ReportType, data: ReportData, period: ReportPeriod, cutoff: ReportCutoff): CalculatedReport {
  const months = periodMonths(period)
  if (months.length === 0) throw new ReportDataError('period')
  const at = cutoff.kind === 'time' ? nanos(cutoff.at) : null

  // 1F B2: an event counts when its number is within the cutoff; a status
  // change above it has not happened yet.
  const byTime = (r: Recorded) => at === null || nanos(r.at) <= at
  const counted = (r: Recorded | null): boolean => r !== null && r.seq <= cutoff.staffSeq && byTime(r)
  const inPeriod = (date: string) => date >= period.startDate && date < period.endDateExclusive
  const active = (r: { readonly recorded: Recorded; readonly voided: Recorded | null }) =>
    counted(r.recorded) && !counted(r.voided)

  const employees = new Map(data.employees.map((e) => [e.id, e]))
  const runs = data.runs.filter((r) => counted(r.finalized)).sort((a, b) => (a.month < b.month ? -1 : 1))
  const runById = new Map(runs.map((r) => [r.id, r]))
  const lines = data.lines.filter((l) => runById.has(l.runId))
  const adjustments = data.adjustments.filter((a) => counted(a.recorded))
  const payments = data.salaryPayments.filter((p) => counted(p.recorded))
  const reversals = data.salaryReversals.filter((r) => counted(r.recorded))
  const expenses = data.expenses.filter((e) => counted(e.recorded))
  const expenseById = new Map(data.expenses.map((e) => [e.id, e]))
  const refunds = data.refunds.filter(active)
  const reimbursements = data.reimbursements.filter((p) => counted(p.recorded))
  const reimbursementReversals = data.reimbursementReversals.filter((r) => counted(r.recorded))
  const salaryPaymentById = new Map(data.salaryPayments.map((p) => [p.id, p]))
  const reimbursementById = new Map(data.reimbursements.map((p) => [p.id, p]))

  // --- Payroll ---
  const periodLines = lines.filter((l) => inPeriod(find(runById, l.runId, 'payroll').month))
  const periodAdjustments = adjustments.filter((a) => inPeriod(a.recognizedOn))
  const netPay = sum(periodLines, (l) => l.netPaise)
  const adjusted = sum(periodAdjustments, (a) => a.amountPaise)
  const payrollCost = netPay + adjusted

  const startMonth = runs[0]?.month ?? null
  const finalizedMonths = new Set(runs.map((r) => r.month))
  const employedIn = (month: string) =>
    data.employees.some(
      (e) =>
        counted(e.recorded) &&
        e.joinedOn < addMonths(month, 1) &&
        !(e.deactivatedOn !== null && counted(e.deactivated) && e.deactivatedOn < month),
    )
  const untrackedMonths = months.filter((m) => startMonth !== null && m < startMonth)
  const provisionalMonths = months.filter(
    (m) => (startMonth === null || m >= startMonth) && !finalizedMonths.has(m) && employedIn(m),
  )

  // --- Expenses ---
  const statusOf = (e: ReportExpense) =>
    e.funding === 'employee_paid_reimbursable' && !counted(e.decided) ? 'pending' : e.approvalStatus
  const live = expenses.filter((e) => !counted(e.voided))
  const businessPaid = live.filter((e) => e.funding === 'business_paid')
  const approved = live.filter((e) => statusOf(e) === 'approved')
  const approvedAmount = (e: ReportExpense): bigint => {
    if (e.approvedPaise === null) throw new ReportDataError(`${e.number} has no approved amount`)
    return e.approvedPaise
  }
  const periodBusinessPaid = businessPaid.filter((e) => inPeriod(e.recognitionDate))
  const periodApproved = approved.filter((e) => inPeriod(e.recognitionDate))
  const periodRefunds = refunds.filter((r) => inPeriod(indiaDate(r.refundedAt)))
  const expensePaid = sum(periodBusinessPaid, (e) => e.amountPaise)
  const refunded = sum(periodRefunds, (r) => r.amountPaise)
  const claimsApproved = sum(periodApproved, approvedAmount)
  const operatingExpenses = expensePaid - refunded + claimsApproved
  const pending = sum(
    live.filter((e) => statusOf(e) === 'pending' && inPeriod(e.recognitionDate)),
    (e) => e.amountPaise,
  )

  // --- Owed (never limited to the period) ---
  interface Balance { runId: string; employeeId: string; net: bigint; adjusted: bigint; paid: bigint }
  const balances = new Map<string, Balance>()
  const balance = (runId: string, employeeId: string | null): Balance | null => {
    if (employeeId === null) throw new ReportDataError('salary payment without employee')
    if (!runById.has(runId)) {
      // Only an approximate time can separate a payment from its payroll.
      if (at === null) throw new ReportDataError(`payroll ${runId} is missing`)
      return null
    }
    const key = `${runId}/${employeeId}`
    let entry = balances.get(key)
    if (entry === undefined) {
      entry = { runId, employeeId, net: 0n, adjusted: 0n, paid: 0n }
      balances.set(key, entry)
    }
    return entry
  }
  const salaryPayment = (id: string): ReportPayment => find(salaryPaymentById, id, 'salary payment')
  for (const l of lines) balance(l.runId, l.employeeId)!.net += l.netPaise
  for (const a of adjustments) {
    const b = balance(a.runId, a.employeeId)
    if (b !== null) b.adjusted += a.amountPaise
  }
  for (const p of payments) {
    const b = balance(p.parentId, p.employeeId)
    if (b !== null) b.paid += p.amountPaise
  }
  for (const r of reversals) {
    const p = salaryPayment(r.paymentId)
    const b = balance(p.parentId, p.employeeId)
    if (b !== null) b.paid -= r.amountPaise
  }
  const salaryOwed = (b: Balance) => b.net + b.adjusted - b.paid

  const reimbursed = new Map<string, bigint>()
  for (const p of reimbursements) reimbursed.set(p.parentId, (reimbursed.get(p.parentId) ?? 0n) + p.amountPaise)
  for (const r of reimbursementReversals) {
    const { parentId } = find(reimbursementById, r.paymentId, 'reimbursement')
    reimbursed.set(parentId, (reimbursed.get(parentId) ?? 0n) - r.amountPaise)
  }
  const claimOwed = (e: ReportExpense) => approvedAmount(e) - (reimbursed.get(e.id) ?? 0n)

  // --- Presentation ---
  const employee = (id: string) => find(employees, id, 'employee')
  const person = (id: string | null): [string, string] =>
    id === null ? ['', ''] : [employee(id).code, employee(id).name]
  const runMonth = (id: string) => data.runs.find((r) => r.id === id)?.month.slice(0, 7) ?? ''
  const money = (key: string, label: string, value: bigint): ReportFigure => ({ key, label, unit: 'money', value })
  const count = (key: string, label: string, value: number): ReportFigure => ({ key, label, unit: 'count', value: BigInt(value) })
  const table = (
    key: string, title: string, columns: ReportColumn[], rows: { key: string; cells: ReportCell[] }[],
  ): ReportTable => ({ key, title, columns, rows })
  const byNumber = <T extends { readonly number: string; readonly recorded: Recorded }>(rows: readonly T[]) =>
    [...rows].sort((a, b) => a.recorded.seq - b.recorded.seq)
  const codeThenMonth = (a: Balance, b: Balance) => {
    const x = `${runMonth(a.runId)}/${employee(a.employeeId).code}`
    const y = `${runMonth(b.runId)}/${employee(b.employeeId).code}`
    return x < y ? -1 : x > y ? 1 : 0
  }
  const PERSON = [column('code', 'Employee code'), column('name', 'Employee')]
  const AMOUNT = column('amount', 'Amount', 'money')

  const payrollFigures = [
    money('payroll.net_pay', 'Net pay of finalized months', netPay),
    money('payroll.adjustments', 'Payroll adjustments', adjusted),
    money('payroll.cost', 'Payroll cost', payrollCost),
  ]
  const expenseFigures = [
    money('expenses.business_paid', 'Expenses paid by the business', expensePaid),
    money('expenses.refunds', 'Less refunds received', refunded),
    money('expenses.approved_claims', 'Approved employee claims', claimsApproved),
    money('expenses.total', 'Staff expenses', operatingExpenses),
  ]
  const pendingFigure = money('memo.pending_claims', 'Claims waiting for a decision (not counted)', pending)

  let figures: ReportFigure[] = []
  let tables: ReportTable[] = []

  switch (type) {
    case 'net_operating_profit': {
      const sales = data.sales.filter(
        (s) => s.recorded.seq <= cutoff.salesSeq && byTime(s.recorded) && inPeriod(indiaDate(s.recorded.at)),
      )
      const revenue = sum(sales, (s) => s.totalPaise)
      const cost = sum(sales, (s) => s.costPaise)
      figures = [
        money('sales.revenue', 'Sales', revenue),
        money('sales.cost', 'Cost of goods sold', cost),
        money('profit.gross', 'Gross profit', revenue - cost),
        ...payrollFigures,
        ...expenseFigures,
        money('profit.net_operating', 'Net operating profit', revenue - cost - payrollCost - operatingExpenses),
        pendingFigure,
      ]
      break
    }

    case 'operating_expenses': {
      const categories = [...new Set(data.expenses.map((e) => e.category))].sort()
      const rows = categories.map((category) => {
        const of = (e: ReportExpense) => e.category === category
        const paid = sum(periodBusinessPaid.filter(of), (e) => e.amountPaise)
        const back = sum(periodRefunds.filter((r) => of(find(expenseById, r.expenseId, 'expense'))), (r) => r.amountPaise)
        const claims = sum(periodApproved.filter(of), approvedAmount)
        return { key: category, cells: [category, paid, back, claims, paid - back + claims] as ReportCell[] }
      })
      figures = [...expenseFigures, pendingFigure]
      tables = [
        table('categories', 'Expenses by category', [
          column('category', 'Category'),
          column('business_paid', 'Paid by the business', 'money'),
          column('refunds', 'Refunds', 'money'),
          column('approved_claims', 'Approved claims', 'money'),
          column('total', 'Total', 'money'),
        ], rows.filter((r) => r.cells.some((c) => typeof c === 'bigint' && c !== 0n))),
      ]
      break
    }

    case 'payroll_register': {
      const lineOf = new Map(lines.map((l) => [`${l.runId}/${l.employeeId}`, l]))
      const rows = [...balances.values()]
        .filter((b) => inPeriod(find(runById, b.runId, 'payroll').month))
        .sort(codeThenMonth)
        .map((b) => {
          // Finalized snapshots; a bonus without salary has no payroll line.
          const l = lineOf.get(`${b.runId}/${b.employeeId}`)
          const [code, name] = l === undefined ? person(b.employeeId) : [l.code, l.name]
          return {
            key: `${runMonth(b.runId)}/${code}`,
            cells: [
              runMonth(b.runId), code, name, l?.designation ?? '', l?.basePaise ?? 0n, l?.deductionPaise ?? 0n,
              b.net, b.adjusted, b.net + b.adjusted, b.paid, salaryOwed(b),
            ] as ReportCell[],
          }
        })
      figures = [
        count('payroll.finalized_months', 'Finalized months', runs.filter((r) => inPeriod(r.month)).length),
        money('payroll.base', 'Salary before deductions', sum(periodLines, (l) => l.basePaise)),
        money('payroll.deductions', 'Absence deductions', sum(periodLines, (l) => l.deductionPaise)),
        ...payrollFigures,
      ]
      tables = [
        table('register', 'Payroll register', [
          column('month', 'Payroll month'), ...PERSON, column('designation', 'Designation'),
          column('base', 'Salary', 'money'), column('deduction', 'Deductions', 'money'), column('net', 'Net pay', 'money'),
          column('adjustments', 'Adjustments to this month', 'money'), column('entitlement', 'To be paid', 'money'),
          column('paid', 'Paid', 'money'), column('owed', 'Still owed', 'money'),
        ], rows),
        table('adjustments', 'Adjustments counted in this period', [
          column('date', 'Date'), column('month', 'Payroll month'), ...PERSON, AMOUNT, column('reason', 'Reason'),
        ], [...periodAdjustments].sort((a, b) => a.recorded.seq - b.recorded.seq).map((a) => ({
          key: a.id,
          cells: [a.recognizedOn, runMonth(a.runId), ...person(a.employeeId), a.amountPaise, a.reason ?? ''],
        }))),
      ]
      break
    }

    case 'salary_history': {
      const paid = byNumber(payments).filter((p) => inPeriod(indiaDate(p.paidAt)))
      const back = byNumber(reversals).filter((r) => inPeriod(indiaDate(r.reversedAt)))
      const paidTotal = sum(paid, (p) => p.amountPaise)
      const backTotal = sum(back, (r) => r.amountPaise)
      const totals = new Map<string, [bigint, bigint]>()
      const add = (id: string | null, p: bigint, r: bigint) => {
        const [x, y] = totals.get(id ?? '') ?? [0n, 0n]
        totals.set(id ?? '', [x + p, y + r])
      }
      for (const p of paid) add(p.employeeId, p.amountPaise, 0n)
      for (const r of back) add(salaryPayment(r.paymentId).employeeId, 0n, r.amountPaise)
      figures = [
        money('salary.paid', 'Salary paid', paidTotal),
        money('salary.reversed', 'Less payments reversed', backTotal),
        money('salary.net', 'Net salary paid', paidTotal - backTotal),
      ]
      tables = [
        table('employees', 'By employee', [
          ...PERSON, column('paid', 'Paid', 'money'), column('reversed', 'Reversed', 'money'), column('net', 'Net paid', 'money'),
        ], [...totals].map(([id, [p, r]]) => ({ key: employee(id).code, cells: [...person(id), p, r, p - r] }))
          .sort((a, b) => (a.key < b.key ? -1 : 1))),
        table('payments', 'Salary payments', [
          column('number', 'Number'), column('date', 'Date'), ...PERSON, column('month', 'Payroll month'),
          column('method', 'Method'), AMOUNT,
        ], paid.map((p) => ({
          key: p.number,
          cells: [p.number, indiaDate(p.paidAt), ...person(p.employeeId), runMonth(p.parentId), p.method, p.amountPaise],
        }))),
        table('reversals', 'Reversals', [
          column('number', 'Number'), column('date', 'Date'), column('payment', 'Payment'), ...PERSON, AMOUNT, column('reason', 'Reason'),
        ], back.map((r) => {
          const p = salaryPayment(r.paymentId)
          return { key: r.number, cells: [r.number, indiaDate(r.reversedAt), p.number, ...person(p.employeeId), r.amountPaise, r.reason ?? ''] }
        })),
      ]
      break
    }

    case 'staff_expenses': {
      const refundedOn = new Map<string, bigint>()
      for (const r of refunds) refundedOn.set(r.expenseId, (refundedOn.get(r.expenseId) ?? 0n) + r.amountPaise)
      figures = [...expenseFigures, pendingFigure]
      tables = [
        table('expenses', 'Expenses and claims', [
          column('number', 'Number'), column('date', 'Expense date'), column('category', 'Category'), column('description', 'Description'),
          ...PERSON, column('funding', 'Paid by'), column('status', 'Status'), AMOUNT, column('approved', 'Approved', 'money'),
          column('refunded', 'Refunded', 'money'), column('reimbursed', 'Reimbursed', 'money'), column('owed', 'Owed to employee', 'money'),
        ], byNumber(expenses).filter((e) => inPeriod(e.recognitionDate)).map((e) => {
          const voided = counted(e.voided)
          const isApproved = !voided && statusOf(e) === 'approved'
          return {
            key: e.number,
            cells: [
              e.number, e.recognitionDate, e.category, e.description ?? '', ...person(e.employeeId),
              e.funding === 'business_paid' ? 'Business' : 'Employee',
              voided ? 'voided' : e.funding === 'business_paid' ? 'paid' : statusOf(e),
              e.amountPaise, isApproved ? approvedAmount(e) : 0n, refundedOn.get(e.id) ?? 0n, reimbursed.get(e.id) ?? 0n,
              isApproved ? claimOwed(e) : 0n,
            ],
          }
        })),
        table('refunds', 'Refunds received', [
          column('number', 'Number'), column('date', 'Date'), column('expense', 'Expense'), AMOUNT,
        ], byNumber(periodRefunds).map((r) => ({
          key: r.number, cells: [r.number, indiaDate(r.refundedAt), find(expenseById, r.expenseId, 'expense').number, r.amountPaise],
        }))),
      ]
      break
    }

    case 'staff_cash': {
      const pay = payments.filter((p) => inPeriod(indiaDate(p.paidAt)))
      const rev = reversals.filter((r) => inPeriod(indiaDate(r.reversedAt)))
      const rmb = byNumber(reimbursements).filter((p) => inPeriod(indiaDate(p.paidAt)))
      const rrv = byNumber(reimbursementReversals).filter((r) => inPeriod(indiaDate(r.reversedAt)))
      const direct = businessPaid.filter((e) => e.businessPaidAt !== null && inPeriod(indiaDate(e.businessPaidAt)))
      const [a, b, c, d] = [sum(pay, (p) => p.amountPaise), sum(rev, (r) => r.amountPaise), sum(rmb, (p) => p.amountPaise), sum(rrv, (r) => r.amountPaise)]
      const spent = sum(direct, (e) => e.amountPaise)
      const claim = (id: string) => find(expenseById, id, 'expense')
      const entry = (number: string, date: string, e: ReportExpense, amount: bigint) =>
        ({ key: number, cells: [number, date, e.number, ...person(e.employeeId), amount] })
      figures = [
        money('cash.salary_paid', 'Salary paid', a),
        money('cash.salary_reversed', 'Less salary payments reversed', b),
        money('cash.reimbursed', 'Reimbursements paid', c),
        money('cash.reimbursements_reversed', 'Less reimbursements reversed', d),
        money('cash.to_staff', 'Cash paid to staff', a - b + c - d),
        money('cash.business_paid', 'Expenses paid by the business', spent),
        money('cash.refunds', 'Less refunds received', refunded),
        money('cash.total', 'Total staff cash out', a - b + c - d + spent - refunded),
      ]
      tables = [
        table('reimbursements', 'Reimbursements paid and reversed', [
          column('number', 'Number'), column('date', 'Date'), column('expense', 'Expense'), ...PERSON, AMOUNT,
        ], [
          ...rmb.map((p) => entry(p.number, indiaDate(p.paidAt), claim(p.parentId), p.amountPaise)),
          ...rrv.map((r) => entry(r.number, indiaDate(r.reversedAt),
            claim(find(reimbursementById, r.paymentId, 'reimbursement').parentId), -r.amountPaise)),
        ]),
      ]
      break
    }

    case 'balances_owed': {
      const salary = [...balances.values()]
      const salaryTotal = sum(salary, salaryOwed)
      const claimsTotal = sum(approved, claimOwed)
      figures = [
        money('owed.salary', 'Salary owed', salaryTotal),
        money('owed.reimbursements', 'Reimbursements owed', claimsTotal),
        money('owed.total', 'Total owed to staff', salaryTotal + claimsTotal),
      ]
      tables = [
        table('salary', 'Salary owed', [
          column('month', 'Payroll month'), ...PERSON, column('entitlement', 'To be paid', 'money'),
          column('paid', 'Paid', 'money'), column('owed', 'Still owed', 'money'),
        ], salary.filter((b) => salaryOwed(b) !== 0n).sort(codeThenMonth).map((b) => ({
          key: `${runMonth(b.runId)}/${employee(b.employeeId).code}`,
          cells: [runMonth(b.runId), ...person(b.employeeId), b.net + b.adjusted, b.paid, salaryOwed(b)],
        }))),
        table('reimbursements', 'Reimbursements owed', [
          column('number', 'Expense'), column('date', 'Expense date'), ...PERSON, column('approved', 'Approved', 'money'),
          column('paid', 'Reimbursed', 'money'), column('owed', 'Still owed', 'money'),
        ], byNumber(approved).filter((e) => claimOwed(e) !== 0n).map((e) => ({
          key: e.number,
          cells: [e.number, e.recognitionDate, ...person(e.employeeId), approvedAmount(e), reimbursed.get(e.id) ?? 0n, claimOwed(e)],
        }))),
      ]
      break
    }

    case 'attendance_summary': {
      const MARKS = ['present', 'half_day', 'paid_leave', 'absent_unpaid', 'weekly_off', 'holiday'] as const
      const entries = data.attendance.filter((e) => active(e) && inPeriod(e.workDate))
      const latest = new Map<string, { employeeId: string; revision: number; mark: string }>()
      for (const m of data.dayMarks) {
        if (!counted(m.recorded) || !inPeriod(m.workDate)) continue
        const key = `${m.employeeId}/${m.workDate}`
        if ((latest.get(key)?.revision ?? 0) < m.revision) latest.set(key, m)
      }
      const rows = data.employees
        .filter((e) => counted(e.recorded) && months.some((m) =>
          e.joinedOn < addMonths(m, 1) && !(e.deactivatedOn !== null && counted(e.deactivated) && e.deactivatedOn < m)))
        .sort((a, b) => (a.code < b.code ? -1 : 1))
        .map((e) => {
          const own = entries.filter((x) => x.employeeId === e.id)
          // A shift clocked out after the cutoff was still running at it.
          const done = own.filter((x) => x.endedAt !== null && (x.closed === null || counted(x.closed)))
          const worked = sum(done, (x) => nanos(x.endedAt!) - nanos(x.startedAt)) / 1_000_000_000n
          const marks = [...latest.values()].filter((m) => m.employeeId === e.id)
          return {
            key: e.code,
            cells: [
              e.code, e.name, BigInt(new Set(own.map((x) => x.workDate)).size), BigInt(done.length), worked,
              BigInt(own.length - done.length), ...MARKS.map((k) => BigInt(marks.filter((m) => m.mark === k).length)),
            ] as ReportCell[],
          }
        })
      figures = [
        count('attendance.employees', 'Employees', rows.length),
        count('attendance.shifts', 'Completed shifts', rows.reduce((n, r) => n + Number(r.cells[3]), 0)),
        { key: 'attendance.worked', label: 'Time worked', unit: 'seconds', value: sum(rows, (r) => r.cells[4] as bigint) },
        count('attendance.open_shifts', 'Shifts not clocked out', rows.reduce((n, r) => n + Number(r.cells[5]), 0)),
      ]
      tables = [
        table('employees', 'Attendance by employee', [
          ...PERSON, column('days', 'Days with a shift', 'count'), column('shifts', 'Completed shifts', 'count'),
          column('worked', 'Time worked', 'seconds'), column('open', 'Not clocked out', 'count'),
          column('present', 'Marked present', 'count'), column('half_day', 'Half day', 'count'), column('paid_leave', 'Paid leave', 'count'),
          column('absent_unpaid', 'Unpaid absence', 'count'), column('weekly_off', 'Weekly off', 'count'), column('holiday', 'Holiday', 'count'),
        ], rows),
      ]
      break
    }
  }

  return { type, period, calculationVersion: 1, figures, tables, provisionalMonths, untrackedMonths }
}

// ---------------------------------------------------------------------------
// Version 2: net operating profit only
// ---------------------------------------------------------------------------

export type ReportCalculation = typeof calcV1

/**
 * Version 1 unchanged, followed by what was spent on production. For information
 * only: that cost becomes the cost of the finished goods and is already deducted
 * as cost of goods sold when they are sold.
 */
const calcV2: ReportCalculation = (type, data, period, cutoff) => {
  const { production } = data
  if (type !== 'net_operating_profit' || production === undefined) throw new ReportDataError('production cost')
  const report = calcV1(type, data, period, cutoff)
  const memo = (key: string, label: string, value: bigint): ReportFigure =>
    ({ key: `memo.production_${key}`, label: `${label} (information only)`, unit: 'money', value })
  return {
    ...report,
    calculationVersion: 2,
    figures: [
      ...report.figures,
      memo('materials', 'Production materials', production.materialsPaise),
      memo('wastage', 'Production wastage', production.wastagePaise),
      memo('extra', 'Production extra cost', production.extraPaise),
      memo('total', 'Total production cost', production.totalPaise),
    ],
  }
}

/**
 * Version 3: operational accrual reporting for Business Operating Expenses (migration 020).
 * Not formal tax or GAAP compliance.
 *   - Operating expenses (`nature = 'operating'`) reduce Net Operating Profit in `expenseDate`'s period.
 *   - Void events record a negative adjustment (`-amount`) in `voidDate`'s period without erasing original accrual.
 *   - Capital purchases (`nature = 'capital'`) are disclosed separately as a memo and excluded from operating profit.
 *   - Payments and reversals affect cash-paid and outstanding memos only, never profit.
 */
export const calcOperatingProfitV3: ReportCalculation = (type, data, period, cutoff) => {
  if (type !== 'net_operating_profit') throw new ReportDataError('operating expenses report version')
  if (cutoff.operatingSeq === undefined) throw new ReportDataError('operating cutoff')
  const base = calcV2(type, data, period, cutoff)
  const opSeq = cutoff.operatingSeq
  const byOpCutoff = (r: Recorded) =>
    r.seq <= opSeq && (cutoff.kind === 'sequence' || nanos(r.at) <= nanos(cutoff.at))
  const inPeriod = (day: string) => day >= period.startDate && day < period.endDateExclusive

  const allExpenses = (data.operatingExpenses ?? []).filter((e) => byOpCutoff(e.recorded))
  const allVoids = (data.operatingVoids ?? []).filter((v) => byOpCutoff(v.recorded))
  const allPayments = (data.operatingPayments ?? []).filter((p) => byOpCutoff(p.recorded))
  const allReversals = (data.operatingReversals ?? []).filter((r) => byOpCutoff(r.recorded))

  const expById = new Map(allExpenses.map((e) => [e.id, e]))
  const voidedIds = new Set(allVoids.map((v) => v.expenseId))

  const opAccrual = allExpenses
    .filter((e) => e.nature === 'operating' && inPeriod(e.expenseDate))
    .reduce((s, e) => s + e.amountPaise, 0n)
  const opVoidAdj = allVoids
    .filter((v) => inPeriod(v.voidDate) && expById.get(v.expenseId)?.nature === 'operating')
    .reduce((s, v) => s + (expById.get(v.expenseId)?.amountPaise ?? 0n), 0n)
  const netOpOverhead = opAccrual - opVoidAdj

  const capAccrual = allExpenses
    .filter((e) => e.nature === 'capital' && inPeriod(e.expenseDate))
    .reduce((s, e) => s + e.amountPaise, 0n)
  const capVoidAdj = allVoids
    .filter((v) => inPeriod(v.voidDate) && expById.get(v.expenseId)?.nature === 'capital')
    .reduce((s, v) => s + (expById.get(v.expenseId)?.amountPaise ?? 0n), 0n)
  const netCapital = capAccrual - capVoidAdj

  const periodPaid =
    allPayments.filter((p) => inPeriod(indiaDate(p.paidAt))).reduce((s, p) => s + p.amountPaise, 0n) -
    allReversals.filter((r) => inPeriod(indiaDate(r.reversedAt))).reduce((s, r) => s + r.amountPaise, 0n)

  const totalNonVoided = allExpenses.filter((e) => !voidedIds.has(e.id)).reduce((s, e) => s + e.amountPaise, 0n)
  const totalNetPaid =
    allPayments.reduce((s, p) => s + p.amountPaise, 0n) - allReversals.reduce((s, r) => s + r.amountPaise, 0n)
  const outstanding = totalNonVoided - totalNetPaid

  const updatedFigures = base.figures.map((f) =>
    f.key === 'profit.net_operating' ? { ...f, value: f.value - netOpOverhead } : f,
  )

  return {
    ...base,
    calculationVersion: 3,
    figures: [
      ...updatedFigures,
      { key: 'operating_overhead.total', label: 'Business operating expenses (accrual)', unit: 'money', value: netOpOverhead },
      { key: 'memo.capital_purchases', label: 'Capital purchases (disclosed separately)', unit: 'money', value: netCapital },
      { key: 'memo.operating_cash_paid', label: 'Operating & capital cash paid in period', unit: 'money', value: periodPaid },
      { key: 'memo.operating_outstanding', label: 'Operating & capital bills outstanding', unit: 'money', value: outstanding },
    ],
  }
}

// ---------------------------------------------------------------------------
// Versions
// ---------------------------------------------------------------------------

/** Every released version stays here, so old exports can be reproduced. */
export const CALCULATION_VERSIONS: ReadonlyMap<number, ReportCalculation> = new Map([
  [1, calcV1],
  [2, calcV2],
  [3, calcOperatingProfitV3],
])
export const CURRENT_CALCULATION_VERSION = 1
/** From this version on, a calculation needs the production numbers. */
export const PRODUCTION_CALCULATION_VERSION = 2
export const OPERATING_CALCULATION_VERSION = 3

export const currentVersion = (type: ReportType): number =>
  type === 'net_operating_profit' ? PRODUCTION_CALCULATION_VERSION : CURRENT_CALCULATION_VERSION

/** Every number of a report as [line key, whole number], for its digest. */
export function digestLines(report: CalculatedReport): [string, string][] {
  const lines = report.figures.map((f): [string, string] => [f.key, f.value.toString()])
  for (const t of report.tables) {
    for (const row of t.rows) {
      row.cells.forEach((cell, i) => {
        if (typeof cell === 'bigint') lines.push([`${t.key}/${row.key}/${t.columns[i].key}`, cell.toString()])
      })
    }
  }
  lines.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  if (new Set(lines.map((l) => l[0])).size !== lines.length) throw new ReportDataError('duplicate line')
  return lines
}
