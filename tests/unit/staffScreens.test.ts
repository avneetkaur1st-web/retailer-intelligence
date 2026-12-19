// Stage 10 P3-11: services, rules and wiring behind the attendance, payroll,
// expense and report screens. Mocked clients only; no SQL is executed.

import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import {
  clockIn, clockOut, correctShift, fetchAttendanceDay, recordShift, setDayMark, voidShift,
} from '../../src/services/staffAttendanceService.ts'
import {
  decideClaim, fetchExpenseActivity, fetchStaffExpenses, recordExpenseRefund, recordReimbursement, recordStaffExpense,
  reverseReimbursement, voidExpenseRefund, voidStaffExpense, withdrawClaim,
} from '../../src/services/staffExpenseService.ts'
import {
  addPayrollAdjustment, computePayrollDraft, discardPayrollDraft, fetchPayrollOverview, fetchPayrollRun, finalizePayrollRun,
  recordSalaryPayment, reverseSalaryPayment,
} from '../../src/services/staffPayrollService.ts'
import { anonymizeFormerEmployee, type StaffClient } from '../../src/services/staffService.ts'
import { loadLiveReport } from '../../src/services/staffReportService.ts'
import type { StaffExpense } from '../../src/types/staffExpenses.ts'
import type { PayrollRun } from '../../src/types/staffPayroll.ts'
import { mapStaffError } from '../../src/utils/staffErrors.ts'
import * as ops from '../../src/utils/staffOperations.ts'

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')
const SQL = readdirSync(new URL('../../supabase/migrations/', import.meta.url))
  .filter((name) => /^0(0[5-9]|1[0-2])_/.test(name))
  .sort()
  .map((name) => read(`supabase/migrations/${name}`).replace(/--.*/g, ''))
  .join('\n')

type Data = Record<string, unknown>
const B = 'b-1'
const KEY = 'key-1'

/** Applies eq, is and in filters to in-memory rows, and records every call. */
function fakeClient(tables: Record<string, Data[]>, answer: unknown = {}) {
  const selects: { table: string; columns: string[] }[] = []
  const filters: { table: string; column: string; value: unknown }[] = []
  const calls: { name: string; args: Data }[] = []
  const client = {
    from(table: string) {
      let rows = tables[table] ?? []
      const keep = (column: string, value: unknown, test: (v: unknown) => boolean) => {
        filters.push({ table, column, value })
        rows = rows.filter((row) => test(row[column]))
        return query
      }
      const query = {
        select(columns: string) {
          selects.push({ table, columns: columns.split(',').map((c) => c.trim()) })
          return query
        },
        eq: (c: string, v: unknown) => keep(c, v, (x) => x === v),
        is: (c: string, v: unknown) => keep(c, v, (x) => x === v),
        in: (c: string, v: unknown[]) => keep(c, v, (x) => v.includes(x)),
        lte: () => query,
        gte: () => query,
        lt: () => query,
        order(column: string) {
          filters.push({ table, column, value: 'order' })
          return query
        },
        range: (from: number, to: number) => Promise.resolve({ data: rows.slice(from, to + 1), error: null, status: 200 }),
      }
      return query
    },
    rpc(name: string, args: Data) {
      calls.push({ name, args })
      return Promise.resolve({ data: answer, error: null, status: 200 })
    },
  }
  return { client: client as unknown as StaffClient, selects, filters, calls }
}

const run = (id: string, month: string, status: string, extra: Data = {}) => ({
  id, business_id: B, period_month: month, status, fingerprint: `fp-${id}`, employee_count: 1,
  total_base: 15000, total_deductions: 500, total_net_payable: 14500, ...extra,
})
const line = (extra: Data = {}) => ({
  business_id: B, payroll_run_id: 'r1', employee_id: 'e1', employee_code_snapshot: 'EMP-1', employee_name_snapshot: 'Asha',
  designation_snapshot: 'Cashier', eligible_days: 30, days_in_month: 30, absent_unpaid_days: 1, base_amount: 15000,
  attendance_deduction: 500, net_payable: 14500, ...extra,
})
const entry = (id: string, extra: Data = {}) => ({
  id, business_id: B, employee_id: 'e1', work_date: '2026-12-18', started_at: '2026-12-18T03:30:00+00:00',
  ended_at: '2026-12-18T11:30:00+00:00', source: 'manual', status: 'active', shift_label: null, note: null, void_reason: null, ...extra,
})
const expenseRow = (id: string, extra: Data = {}) => ({
  id, business_id: B, expense_number: `EXP-${id}`, employee_id: 'e1', category: 'travel', description: 'Bus', receipt_ref: null,
  funding: 'employee_paid_reimbursable', amount: 500, approved_amount: null, recognition_date: '2026-12-10', business_paid_at: null,
  business_payment_method: null, approval_status: 'pending', decision_note: null, voided_at: null, void_reason: null, ...extra,
})
const expenseBalance = (id: string) => ({
  business_id: B, staff_expense_id: id, refunded_total: 0, net_reimbursed: 0, reimbursement_outstanding: 0,
})

describe('staff screen services: reading', () => {
  it('builds one attendance day: newest mark wins, cleared marks go, open shifts and the freeze date are found', async () => {
    const mark = (employee: string, revision: number, value: string) => ({
      id: `${employee}${revision}`, business_id: B, employee_id: employee, work_date: '2026-12-18', revision, mark: value, reason: null,
    })
    const { client } = fakeClient({
      attendance_entries: [
        entry('b', { started_at: '2026-12-18T05:00:00+00:00' }),
        entry('a'),
        entry('open', { work_date: '2026-12-15', ended_at: null, source: 'clock' }),
        entry('other', { business_id: 'b-2' }),
      ],
      attendance_day_marks: [mark('e1', 1, 'present'), mark('e1', 2, 'half_day'), mark('e2', 1, 'holiday'), mark('e2', 2, 'cleared')],
      payroll_runs: [run('r1', '2026-10-01', 'finalized'), run('r2', '2026-11-01', 'finalized'), run('r3', '2026-12-01', 'draft')],
    })
    const result = await fetchAttendanceDay(client, B, '2026-12-18')
    assert.ok(result.ok)
    assert.deepEqual(result.value.entries.map((e) => e.id), ['a', 'b'])
    assert.deepEqual(result.value.openEntries.map((e) => e.id), ['open'])
    assert.deepEqual([...result.value.marks].map(([id, m]) => [id, m.mark]), [['e1', 'half_day']])
    assert.equal(result.value.frozenThrough, '2026-11-30')
  })

  it('refuses a value the schema does not allow instead of showing it', async () => {
    for (const bad of [{ source: 'robot' }, { started_at: 'soon' }, { status: null }]) {
      const result = await fetchAttendanceDay(fakeClient({ attendance_entries: [entry('a', bad)] }).client, B, '2026-12-18')
      assert.equal(result.ok, false)
    }
  })

  it('reads a payroll exactly in paise, with reversals of its own payments only', async () => {
    const payment = (id: string, runId: string) => ({
      id, business_id: B, payroll_run_id: runId, payment_number: id, employee_id: 'e1', amount: 100.1,
      paid_at: '2026-12-01T06:30:00+00:00', method: 'upi', transaction_ref: null,
    })
    const reversal = (id: string, paymentId: string) => ({
      id, business_id: B, salary_payment_id: paymentId, reversal_number: id, amount: 0.3, reversed_at: '2026-12-02T06:30:00+00:00', reason: 'Wrong',
    })
    const { client } = fakeClient({
      payroll_runs: [run('r1', '2026-11-01', 'finalized')],
      payroll_lines: [line()],
      salary_payments: [payment('p1', 'r1'), payment('p2', 'r2')],
      salary_payment_reversals: [reversal('x1', 'p1'), reversal('x2', 'p2')],
    })
    const result = await fetchPayrollRun(client, B, 'r1')
    assert.ok(result.ok)
    assert.equal(result.value.lines[0].netPaise, 1450000n)
    assert.deepEqual(result.value.payments.map((p) => [p.id, p.amountPaise]), [['p1', 10010n]])
    assert.deepEqual(result.value.reversals.map((r) => [r.id, r.amountPaise]), [['x1', 30n]])
  })

  it('never shows a payroll whose lines and totals come from different calculations', async () => {
    for (const lines of [[], [line({ net_payable: 14000 })], [line(), line({ employee_id: 'e2' })]]) {
      const result = await fetchPayrollRun(
        fakeClient({ payroll_runs: [run('r1', '2026-11-01', 'draft')], payroll_lines: lines }).client, B, 'r1')
      assert.equal(result.ok, false)
    }
    assert.equal((await fetchPayrollRun(fakeClient({}).client, B, 'gone')).ok, false)
  })

  it('reads reversals in batches, so many payments do not make a too long request', async () => {
    const payments = Array.from({ length: 120 }, (_, i) => ({
      id: `p${i}`, business_id: B, staff_expense_id: 'x', reimbursement_number: `N${i}`, amount: 1,
      paid_at: '2026-12-01T06:30:00+00:00', method: 'cash', transaction_ref: null,
    }))
    const fake = fakeClient({ reimbursement_payments: payments })
    assert.ok((await fetchExpenseActivity(fake.client, B, 'x')).ok)
    const batches = fake.filters.filter((f) => f.column === 'reimbursement_payment_id').map((f) => (f.value as string[]).length)
    assert.deepEqual(batches, [50, 50, 20])
  })

  it('joins expenses with their balances, newest first, and reports a missing balance', async () => {
    const tables = { staff_expenses: [expenseRow('1'), expenseRow('2')], v_staff_expense_balances: [expenseBalance('1'), expenseBalance('2')] }
    const result = await fetchStaffExpenses(fakeClient(tables).client, B)
    assert.ok(result.ok)
    assert.deepEqual(result.value.map((e) => e.id), ['2', '1'])
    assert.equal((await fetchStaffExpenses(fakeClient({ ...tables, v_staff_expense_balances: [expenseBalance('1')] }).client, B)).ok, false)
  })
})

const reversal = { paymentId: 'p1', idempotencyKey: KEY, amountPaise: 100n, reason: 'Wrong', reversedAt: null }
const shift = { startedAt: '2026-12-18T09:00:00+05:30', endedAt: '2026-12-18T17:00:00+05:30', note: null, shiftLabel: null }
const expensePayload = {
  funding: 'business_paid', employeeId: null, category: 'travel', description: 'Bus', amountPaise: 12345n, expenseDate: '2026-12-10',
  businessPaidAt: '2026-12-10T12:00:00+05:30', businessMethod: 'cash', receiptRef: null,
} as const

/** Every write of the screens, with the answer its SQL function gives. */
const WRITES: readonly [string, (c: StaffClient) => Promise<{ ok: boolean }>, Data][] = [
  ['clock_in', (c) => clockIn(c, { employeeId: 'e1', idempotencyKey: KEY, startedAt: null, shiftLabel: null }), { entry_id: 'a', employee_id: 'e1' }],
  ['clock_out', (c) => clockOut(c, { entryId: 'a', endedAt: null }), { entry_id: 'a' }],
  ['record_attendance_interval', (c) => recordShift(c, { employeeId: 'e1', idempotencyKey: KEY, shift }), { entry_id: 'a', employee_id: 'e1' }],
  ['correct_attendance_entry', (c) => correctShift(c, { entryId: 'a', idempotencyKey: KEY, shift, reason: 'Late' }), { entry_id: 'b', replaces_entry_id: 'a' }],
  ['void_attendance_entry', (c) => voidShift(c, { entryId: 'a', reason: 'Wrong' }), { entry_id: 'a' }],
  ['set_attendance_day_mark', (c) => setDayMark(c, { employeeId: 'e1', idempotencyKey: KEY, workDate: '2026-12-18', mark: 'holiday', reason: null }), { mark_id: 'm', employee_id: 'e1', work_date: '2026-12-18', mark: 'holiday' }],
  ['compute_payroll_draft', (c) => computePayrollDraft(c, B, '2026-11-01'), { run_id: 'r1', period_month: '2026-11-01', status: 'draft' }],
  ['discard_payroll_draft', (c) => discardPayrollDraft(c, 'r1'), { run_id: 'r1' }],
  ['finalize_payroll_run', (c) => finalizePayrollRun(c, { id: 'r1', fingerprint: 'fp' }), { run_id: 'r1', status: 'finalized' }],
  ['add_payroll_adjustment', (c) => addPayrollAdjustment(c, { runId: 'r1', employeeId: 'e1', idempotencyKey: KEY, amountPaise: -50n, reason: 'Advance' }), { adjustment_id: 'j', run_id: 'r1', employee_id: 'e1' }],
  ['record_salary_payment', (c) => recordSalaryPayment(c, { runId: 'r1', employeeId: 'e1', idempotencyKey: KEY, amountPaise: 1n, paidAt: 't', method: 'cash', reference: null }), { payment_id: 'p1', run_id: 'r1', employee_id: 'e1' }],
  ['reverse_salary_payment', (c) => reverseSalaryPayment(c, reversal), { reversal_id: 'x', payment_id: 'p1' }],
  ['record_staff_expense', (c) => recordStaffExpense(c, { businessId: B, idempotencyKey: KEY, expense: expensePayload }), { expense_id: 'x', funding: 'business_paid' }],
  ['decide_reimbursement_claim', (c) => decideClaim(c, { expenseId: 'x', approvedPaise: 100n, note: null }), { expense_id: 'x' }],
  ['withdraw_reimbursement_claim', (c) => withdrawClaim(c, 'x', 'Not needed'), { expense_id: 'x' }],
  ['void_staff_expense', (c) => voidStaffExpense(c, 'x', 'Wrong'), { expense_id: 'x' }],
  ['record_business_expense_refund', (c) => recordExpenseRefund(c, { expenseId: 'x', idempotencyKey: KEY, amountPaise: 1n, refundedAt: 't', method: 'cash', reason: 'Returned', reference: null }), { refund_id: 'f' }],
  ['void_business_expense_refund', (c) => voidExpenseRefund(c, 'f', 'Wrong'), { refund_id: 'f' }],
  ['record_reimbursement_payment', (c) => recordReimbursement(c, { expenseId: 'x', idempotencyKey: KEY, amountPaise: 1n, paidAt: 't', method: 'cash', reference: null }), { payment_id: 'p1' }],
  ['reverse_reimbursement_payment', (c) => reverseReimbursement(c, reversal), { reversal_id: 'x', payment_id: 'p1' }],
  ['anonymize_former_employee', (c) => anonymizeFormerEmployee(c, 'e1'), { employee_id: 'e1' }],
]

describe('staff screen services: writing', () => {
  for (const [name, send, answer] of WRITES) {
    it(`${name}: argument names match the migration, and only its own answer confirms it`, async () => {
      const fake = fakeClient({}, answer)
      assert.equal((await send(fake.client)).ok, true)
      assert.equal(fake.calls.length, 1)
      assert.equal(fake.calls[0].name, name)
      const declaration = new RegExp(`CREATE (?:OR REPLACE )?FUNCTION public\\.${name}\\(([\\s\\S]*?)\\)\\s*RETURNS`).exec(SQL)
      assert.ok(declaration, `${name} is not in the migrations`)
      const parameters = [...declaration[1].matchAll(/\b(p_[a-z_]+)\s/g)].map((m) => m[1])
      assert.deepEqual(Object.keys(fake.calls[0].args).sort(), parameters.sort())
      // Answer keys are read from the SQL text as well.
      for (const key of Object.keys(answer)) assert.ok(SQL.includes(`'${key}',`), key)
      for (const key of Object.keys(answer)) {
        const wrong = key.endsWith('_id') && Object.keys(answer)[0] === key ? null : 'something else'
        const result = await send(fakeClient({}, { ...answer, [key]: wrong }).client)
        assert.equal(result.ok, false, `accepted a wrong ${key}`)
      }
    })
  }

  it('sends money as exact decimal text and keeps the sign of a reduction', async () => {
    const fake = fakeClient({}, {})
    await recordStaffExpense(fake.client, { businessId: B, idempotencyKey: KEY, expense: expensePayload })
    await addPayrollAdjustment(fake.client, { runId: 'r', employeeId: 'e', idempotencyKey: KEY, amountPaise: -1005n, reason: 'x' })
    await decideClaim(fake.client, { expenseId: 'x', approvedPaise: null, note: 'No bill' })
    assert.deepEqual(fake.calls.map((c) => c.args.p_amount), ['123.45', '-10.05', undefined])
    assert.deepEqual([fake.calls[2].args.p_decision, fake.calls[2].args.p_approved_amount], ['rejected', null])
  })

  it('treats a lost connection as unconfirmed, never as refused', async () => {
    const client = { rpc: () => Promise.reject(new TypeError('Failed to fetch')) } as unknown as StaffClient
    const result = await discardPayrollDraft(client, 'r1')
    assert.ok(!result.ok)
    assert.equal(result.error.kind, 'unconfirmed')
  })
})

describe('staff screen reads match the migrations', () => {
  it('every selected, filtered and sorted column exists', async () => {
    const fake = fakeClient({
      payroll_runs: [run('r1', '2026-11-01', 'finalized')], payroll_lines: [line()],
      salary_payments: [{ id: 'p', business_id: B, payroll_run_id: 'r1', payment_number: 'P', employee_id: 'e1', amount: 1, paid_at: '2026-12-01T06:30:00+00:00', method: 'cash', transaction_ref: null }],
      reimbursement_payments: [{ id: 'p', business_id: B, staff_expense_id: 'x', reimbursement_number: 'P', amount: 1, paid_at: '2026-12-01T06:30:00+00:00', method: 'cash', transaction_ref: null }],
    })
    for (const result of await Promise.all([
      fetchAttendanceDay(fake.client, B, '2026-12-18'), fetchPayrollOverview(fake.client, B), fetchPayrollRun(fake.client, B, 'r1'),
      fetchStaffExpenses(fake.client, B), fetchExpenseActivity(fake.client, B, 'x'),
    ])) assert.ok(result.ok)

    const used = new Map<string, Set<string>>()
    const add = (table: string, column: string) => used.set(table, (used.get(table) ?? new Set()).add(column))
    for (const s of fake.selects) s.columns.forEach((c) => add(s.table, c))
    for (const f of fake.filters) add(f.table, f.column)
    assert.equal(used.size, 14)
    for (const [table, columns] of used) {
      assert.ok(fake.filters.some((f) => f.table === table && f.column === 'business_id' && f.value === B), `${table} is not limited to the business`)
      const isView = table.startsWith('v_')
      const body = new RegExp(isView ? `CREATE VIEW public\\.${table}\\b([\\s\\S]*?);` : `CREATE TABLE public\\.${table} \\(([\\s\\S]*?)\\n\\);`).exec(SQL)?.[1]
      assert.ok(body, table)
      const added = isView ? '' : [...SQL.matchAll(new RegExp(`ALTER TABLE public\\.${table}\\b[^;]*;`, 'g'))].map((m) => m[0]).join('\n')
      // A view's own columns are in its last SELECT.
      const text = isView ? body.slice(body.lastIndexOf('\nSELECT')) : body
      for (const column of columns) {
        const found = isView
          ? new RegExp(`\\b${column}\\b`).test(text)
          : new RegExp(`^  ${column} `, 'm').test(text) || new RegExp(`ADD COLUMN ${column}\\b`).test(added)
        assert.ok(found, `${table}.${column} is not in the migrations`)
      }
    }
  })
})

describe('staff errors from migrations 007 to 012', () => {
  it('every hint the functions raise has its own meaning', () => {
    const hints = new Set([...SQL.matchAll(/_stage10_fail\('[0-9A-Z]{5}', '([a-z_]+)'/g)].map((m) => m[1]))
    assert.ok(hints.size >= 10)
    for (const hint of hints) {
      const { kind } = mapStaffError({ code: hint === 'access_denied' ? '42501' : '22023', hint, message: 'x' }, 400, 'write')
      assert.ok(kind !== 'validation' && kind !== 'unknown', hint)
    }
  })

  it('shows our own refusal texts, and no other server text', () => {
    const refused = (message: string) => mapStaffError({ code: '22023', hint: 'state_conflict', message }, 400, 'write')
    assert.equal(refused('Payroll months must be finalized in order.').message, 'Payroll months must be finalized in order.')
    const other = refused('secret detail from the server')
    assert.equal(other.kind, 'state_conflict')
    assert.ok(!other.message.includes('secret'))
    const source = read('src/utils/staffErrors.ts')
    const list = source.slice(source.indexOf('KNOWN_REFUSALS'), source.indexOf('])', source.indexOf('KNOWN_REFUSALS')))
    const known = [...list.matchAll(/'([^'\n]+\.)'/g)].map((m) => m[1])
    assert.ok(known.length > 20)
    for (const text of known) assert.ok(SQL.includes(`'${text}'`), text)
  })
})

describe('attendance report', () => {
  it('calls a month provisional only while its payroll is not finalized', async () => {
    const own = { business_id: 'b0b0b0b0-0000-4000-8000-000000000001' }
    const at = '2026-12-01T06:30:00+00:00'
    const { client } = fakeClient({
      employees: [{
        ...own, id: 'e1', employee_code: 'EMP-1', full_name: 'Asha', joined_on: '2026-09-01', deactivated_on: null,
        deactivated_seq: null, updated_at: at, ledger_seq: 1, created_at: at,
      }],
      payroll_runs: [run('r1', '2026-10-01', 'finalized', { ...own, finalized_seq: 5, finalized_at: at })],
      payroll_lines: [line(own)],
    }, { ...own, sales_seq: 0, staff_seq: 9, rules_version: 'stage10-rules-1', timezone: 'Asia/Kolkata', captured_at: '2026-12-19T06:00:00.000001+00:00' })
    const result = await loadLiveReport(client, {
      businessId: own.business_id, type: 'attendance_summary', period: { startDate: '2026-09-01', endDateExclusive: '2026-12-01' },
    })
    assert.ok(result.ok)
    assert.deepEqual(result.value.report.provisionalMonths, ['2026-11-01'])
    assert.deepEqual(result.value.report.untrackedMonths, ['2026-09-01'])
  })
})

describe('staff form rules', () => {
  const NOW = '2026-12-19T06:00:00.000Z' // 11:30 in India

  it('reads typed times as India time, whatever the device zone', () => {
    assert.equal(ops.indiaDateTime('2026-12-18T09:05'), '2026-12-18T09:05:00+05:30')
    assert.equal(ops.toDateTimeInput('2026-12-18T20:00:00Z'), '2026-12-19T01:30')
    assert.equal(ops.indiaDay('2026-12-18T20:00:00Z'), '2026-12-19')
    for (const bad of ['', '2026-02-30T09:00', '2026-12-18T24:00', '2026-12-18']) assert.equal(ops.indiaDateTime(bad), null)
  })

  it('checks shift times', () => {
    const check = (start: string, end: string, needsEnd = true) => ops.checkShift({ start, end }, needsEnd, NOW)
    assert.deepEqual(check('2026-12-18T22:00', '2026-12-19T06:00').value, {
      startedAt: '2026-12-18T22:00:00+05:30', endedAt: '2026-12-19T06:00:00+05:30',
    })
    assert.match(check('2026-12-18T09:00', '2026-12-18T09:00').end!, /after the start/)
    assert.equal(check('2026-12-17T09:00', '2026-12-18T09:00').value !== null, true)
    assert.match(check('2026-12-17T09:00', '2026-12-18T09:01').end!, /24 hours/)
    assert.match(check('2026-12-19T11:31', '').start!, /future/)
    assert.match(check('2026-12-19T09:00', '2026-12-19T11:31').end!, /future/)
    assert.ok(check('2026-12-18T09:00', '').end)
    assert.deepEqual(check('2026-12-18T09:00', '', false).value, { startedAt: '2026-12-18T09:00:00+05:30', endedAt: null })
  })

  it('checks amounts in exact paise', () => {
    const value = (input: string, max: bigint | null = null) => {
      const r = ops.checkAmount(input, max)
      return r.ok ? r.value : r.error
    }
    assert.equal(value(' 1,500.50 '), 150050n)
    assert.equal(value('1500', 150000n), 150000n)
    assert.match(String(value('1500.01', 150000n)), /₹1,500 is left/)
    for (const bad of ['', '0', '0.00', '-5', '1.005', 'abc', '1e3', '99999999999']) assert.equal(typeof value(bad), 'string', bad)
  })

  it('dates a payment at now today, at noon before, and never before its start', () => {
    assert.equal(ops.momentOn('2026-12-19', NOW, null), NOW)
    assert.equal(ops.momentOn('2026-12-10', NOW, null), '2026-12-10T12:00:00+05:30')
    const paid = '2026-12-10T10:00:00.5+00:00' // 15:30 in India
    assert.equal(ops.momentOn('2026-12-10', NOW, paid), paid)
    assert.equal(ops.momentOn('2026-12-11', NOW, paid), '2026-12-11T12:00:00+05:30')
    assert.equal(ops.checkPastDay('2026-12-20', null, '2026-12-19').ok, false)
    assert.equal(ops.checkPastDay('2026-12-09', '2026-12-10', '2026-12-19').ok, false)
  })

  it('shows overnight shifts with their end date', () => {
    const text = ops.describeShift({ workDate: '2026-12-18', startedAt: '2026-12-18T16:30:00Z', endedAt: '2026-12-19T00:35:00Z' })
    assert.match(text, /10:00.*6:05.*19 Dec 2026.*8h 05m/)
  })

  it('offers only the payroll month the database accepts', () => {
    const r = (month: string, status: 'draft' | 'finalized') => ({ id: month, month, status }) as PayrollRun
    assert.deepEqual(ops.nextPayroll([], '2027-01-05'), { kind: 'first', latestMonth: '2026-12-01' })
    assert.deepEqual(ops.nextPayroll([r('2026-11-01', 'finalized')], '2026-12-31'), { kind: 'next', month: '2026-12-01', hasEnded: false })
    assert.deepEqual(ops.nextPayroll([r('2026-12-01', 'finalized'), r('2026-11-01', 'finalized')], '2027-02-01'), { kind: 'next', month: '2027-01-01', hasEnded: true })
    assert.equal(ops.nextPayroll([r('2026-12-01', 'draft'), r('2026-11-01', 'finalized')], '2027-02-01').kind, 'draft')
  })

  it('offers only the expense actions the database accepts', () => {
    const claim = (extra: Partial<StaffExpense> = {}) => ({
      id: 'x', number: 'EXP-1', employeeId: 'e1', category: 'travel', description: 'Bus fare', receiptRef: null, isVoided: false,
      funding: 'employee_paid_reimbursable', amountPaise: 100n, approvedPaise: null, approvalStatus: 'pending', refundedPaise: 0n,
      reimbursedPaise: 0n, owedPaise: 0n, ...extra,
    }) as StaffExpense
    const bought = (refundedPaise: bigint) => claim({ funding: 'business_paid', approvalStatus: 'not_required', refundedPaise })
    const approved = (reimbursedPaise: bigint) => claim({ approvalStatus: 'approved', reimbursedPaise, owedPaise: 100n - reimbursedPaise })
    assert.deepEqual(ops.expenseActions(claim()), ['decide', 'withdraw', 'void'])
    assert.deepEqual(ops.expenseActions(approved(0n)), ['reimburse', 'void'])
    assert.deepEqual(ops.expenseActions(approved(40n)), ['reimburse'])
    assert.deepEqual(ops.expenseActions(approved(100n)), [])
    assert.deepEqual(ops.expenseActions(bought(0n)), ['refund', 'void'])
    assert.deepEqual(ops.expenseActions(bought(50n)), ['refund'])
    assert.deepEqual(ops.expenseActions(bought(100n)), [])
    for (const status of ['rejected', 'withdrawn'] as const) assert.deepEqual(ops.expenseActions(claim({ approvalStatus: status })), [])
    assert.deepEqual(ops.expenseActions(claim({ isVoided: true })), [])

    const list = [claim(), approved(40n), bought(0n), claim({ isVoided: true })]
    const count = (filter: ops.ExpenseFilter, search = '') => ops.filterExpenses(list, filter, search, () => 'Asha Patil').length
    assert.deepEqual([count('all'), count('to_decide'), count('to_pay'), count('business_paid'), count('all', 'asha fare'), count('all', 'zzz')], [4, 1, 1, 1, 4, 0])
    assert.deepEqual(ops.expenseTotals(list), { waitingCount: 1, waitingPaise: 100n, owedPaise: 60n })
  })
})

describe('staff routes and navigation', () => {
  const PATHS = ['/staff', '/staff/attendance', '/staff/payroll', '/staff/expenses', '/staff/reports']
  it('are inside the retailer guard and business setup, and only in the retailer menu', () => {
    const app = read('src/App.tsx')
    const retailer = app.indexOf("allowedRoles={['retailer']}")
    const setup = app.indexOf('<RequireBusinessSetup', retailer)
    const investor = app.indexOf("allowedRoles={['investor']}")
    assert.ok(retailer > 0 && setup > retailer && investor > 0)
    const nav = read('src/data/navigation.ts')
    const investorMenu = nav.indexOf('INVESTOR_NAV_ITEMS')
    for (const path of PATHS) {
      const route = app.indexOf(`path="${path}"`)
      assert.ok(route > setup && (investor < retailer || route < investor), path)
      assert.equal(app.split(`path="${path}"`).length, 2)
      const item = nav.indexOf(`to: '${path}'`)
      assert.ok(item > 0 && item < investorMenu, path)
      assert.equal(nav.indexOf(`to: '${path}'`, investorMenu), -1)
    }
  })
})
