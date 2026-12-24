import assert from 'node:assert/strict'
import test from 'node:test'
import { RETAILER_NAV_ITEMS } from '../../src/data/navigation.ts'
import {
  fetchOperatingExpenseActivity,
  fetchOperatingExpenses,
  prepareNextRecurringOperatingExpense,
  recordOperatingExpense,
  recordOperatingExpensePayment,
  reverseOperatingExpensePayment,
  voidOperatingExpense,
} from '../../src/services/operatingExpenseService.ts'
import {
  fetchReportWatermark,
  loadLiveReport,
  recalculateReport,
  REPORT_MESSAGES,
  reproduceReport,
} from '../../src/services/staffReportService.ts'
import type { StaffClient } from '../../src/services/staffService.ts'
import type { OperatingExpense } from '../../src/types/operatingExpenses.ts'
import type { ReportData, ReportReferenceV3 } from '../../src/types/staffReports.ts'
import {
  filterOperatingExpenses,
  operatingExpenseStatusBadge,
  summarizeOperatingExpenses,
} from '../../src/utils/operatingExpenses.ts'
import { parseReference, serializeReference, toUtcMicros } from '../../src/utils/reportReference.ts'
import { calcOperatingProfitV3, CALCULATION_VERSIONS, monthPeriod, ReportDataError } from '../../src/utils/staffReportCalc.ts'
import { describeReport } from '../../src/utils/staffReportExport.ts'

const BIZ = '9a1e5100-0000-4000-8000-000000000201'

function makeExpense(overrides: Partial<OperatingExpense> = {}): OperatingExpense {
  return {
    id: 'e1',
    number: 'OPX-000001',
    expenseDate: '2026-04-05',
    category: 'rent_internet',
    nature: 'operating',
    description: 'Shop rent',
    vendorName: 'Landlord',
    amountPaise: 15000_00n,
    originalAccrualPaise: 15000_00n,
    voidAdjustmentPaise: 0n,
    netAccrualPaise: 15000_00n,
    receiptRef: 'RENT-04',
    notes: null,
    isRecurring: true,
    recurringSeriesId: 'series-1',
    billingFrequency: 'monthly',
    billingPeriod: '2026-04-01',
    ledgerSeq: 1,
    isVoided: false,
    voidNumber: null,
    voidedAt: null,
    voidDate: null,
    voidReason: null,
    paidTotalPaise: 0n,
    reversedTotalPaise: 0n,
    netPaidPaise: 0n,
    outstandingPaise: 15000_00n,
    paymentStatus: 'pending',
    ...overrides,
  }
}

test('summarizeOperatingExpenses separates operating accrual from capital purchases and void periods', () => {
  const expenses: OperatingExpense[] = [
    // Unpaid operating expense in April -> full accrual counted
    makeExpense({ id: 'e1', expenseDate: '2026-04-05', amountPaise: 15000_00n, originalAccrualPaise: 15000_00n, outstandingPaise: 15000_00n }),
    // Capital purchase in April -> disclosed separately, excluded from operating accrual
    makeExpense({
      id: 'e2',
      category: 'appliance_equipment',
      nature: 'capital',
      expenseDate: '2026-04-10',
      amountPaise: 28000_00n,
      originalAccrualPaise: 28000_00n,
      outstandingPaise: 0n,
      paymentStatus: 'paid',
      isRecurring: false,
    }),
    // Expense incurred in March, voided in April -> April gets -2400 void adjustment
    makeExpense({
      id: 'e3',
      expenseDate: '2026-03-20',
      amountPaise: 2400_00n,
      originalAccrualPaise: 2400_00n,
      voidAdjustmentPaise: -2400_00n,
      netAccrualPaise: 0n,
      isVoided: true,
      voidNumber: 'OVD-000001',
      voidDate: '2026-04-02',
      outstandingPaise: 0n,
      paymentStatus: 'voided',
      isRecurring: false,
    }),
  ]

  const april = summarizeOperatingExpenses(expenses, '2026-04')
  assert.equal(april.monthOperatingAccrualPaise, 15000_00n - 2400_00n)
  assert.equal(april.monthCapitalPaise, 28000_00n)
  assert.equal(april.outstandingPayablePaise, 15000_00n)
  assert.equal(april.activeRecurringCount, 1)

  const march = summarizeOperatingExpenses(expenses, '2026-03')
  assert.equal(march.monthOperatingAccrualPaise, 2400_00n)
})

test('filterOperatingExpenses and status badges filter cleanly', () => {
  const list = [
    makeExpense({ id: '1', number: 'OPX-000001', paymentStatus: 'pending', vendorName: 'MSEDCL' }),
    makeExpense({ id: '2', number: 'OPX-000002', paymentStatus: 'paid', nature: 'capital', category: 'appliance_equipment', isRecurring: false }),
    makeExpense({ id: '3', number: 'OPX-000003', paymentStatus: 'voided', isVoided: true }),
  ]
  assert.equal(filterOperatingExpenses(list, 'pending', '').length, 1)
  assert.equal(filterOperatingExpenses(list, 'capital', '').length, 1)
  assert.equal(filterOperatingExpenses(list, 'voided', '').length, 1)
  assert.equal(filterOperatingExpenses(list, 'all', 'msedcl').length, 1)
  assert.equal(operatingExpenseStatusBadge('partially_paid').tone, 'warning')
})

test('navigation includes top-level Operating Expenses route', () => {
  const item = RETAILER_NAV_ITEMS.find((entry) => 'to' in entry && entry.to === '/operating-expenses')
  assert.ok(item, 'Operating Expenses nav entry must exist')
})

test('operatingExpenseService calls migration 020 RPCs and maps responses', async () => {
  const calls: { name: string; args: Record<string, unknown> }[] = []
  const fakeClient = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args })
      if (name === 'record_operating_expense') {
        return { data: { expense_id: 'exp-1', expense_number: 'OPX-000001', replayed: false }, error: null, status: 200 }
      }
      if (name === 'record_operating_expense_payment') {
        return { data: { payment_id: 'pay-1', payment_number: 'OPY-000001', replayed: false }, error: null, status: 200 }
      }
      if (name === 'reverse_operating_expense_payment') {
        return { data: { reversal_id: 'rev-1', reversal_number: 'ORV-000001', replayed: false }, error: null, status: 200 }
      }
      if (name === 'void_operating_expense') {
        return { data: { void_number: 'OVD-000001', replayed: false }, error: null, status: 200 }
      }
      if (name === 'prepare_next_recurring_operating_expense') {
        return {
          data: {
            business_id: BIZ,
            category: 'rent_internet',
            expense_nature: 'operating',
            description: 'Shop rent',
            vendor_name: 'Landlord',
            amount: '15000.00',
            recurring_series_id: 'series-1',
            billing_frequency: 'monthly',
            next_billing_period: '2026-05-01',
            already_recorded: false,
          },
          error: null,
          status: 200,
        }
      }
      if (name === 'get_report_watermark_v3') {
        return {
          data: {
            business_id: BIZ,
            sales_seq: 10,
            staff_seq: 5,
            production_seq: 2,
            correction_seq: 1,
            operating_seq: 15,
            rules_version: 'profit-report-3-rules-1',
            timezone: 'Asia/Kolkata',
            captured_at: '2026-05-02T10:00:00+05:30',
          },
          error: null,
          status: 200,
        }
      }
      return { data: null, error: { message: 'unknown rpc' }, status: 400 }
    },
    from: (table: string) => {
      const builder = {
        select: () => builder,
        eq: () => builder,
        in: () => builder,
        order: () => builder,
        range: async (from: number) => {
          if (from > 0) return { data: [], error: null, status: 200 }
          if (table === 'business_operating_expenses') {
            return {
              data: [
                {
                  id: 'exp-1',
                  expense_number: 'OPX-000001',
                  expense_date: '2026-04-05',
                  category: 'rent_internet',
                  expense_nature: 'operating',
                  description: 'Rent',
                  vendor_name: 'Landlord',
                  amount: '15000.00',
                  receipt_ref: null,
                  notes: null,
                  is_recurring: true,
                  recurring_series_id: 'series-1',
                  billing_frequency: 'monthly',
                  billing_period: '2026-04-01',
                  ledger_seq: 1,
                },
              ],
              error: null,
              status: 200,
            }
          }
          if (table === 'v_operating_expense_balances') {
            return {
              data: [
                {
                  operating_expense_id: 'exp-1',
                  is_voided: false,
                  void_number: null,
                  voided_at: null,
                  void_date: null,
                  void_reason: null,
                  original_accrual_amount: '15000.00',
                  void_adjustment_amount: '0.00',
                  net_accrual_amount: '15000.00',
                  paid_total: '5000.00',
                  reversed_total: '0.00',
                  net_paid: '5000.00',
                  outstanding: '10000.00',
                  payment_status: 'partially_paid',
                },
              ],
              error: null,
              status: 200,
            }
          }
          if (table === 'operating_expense_payments') {
            return {
              data: [
                {
                  id: 'pay-1',
                  payment_number: 'OPY-000001',
                  operating_expense_id: 'exp-1',
                  amount: '5000.00',
                  paid_at: '2026-04-06T10:00:00Z',
                  method: 'upi',
                  transaction_ref: 'UTR-1',
                  ledger_seq: 2,
                },
              ],
              error: null,
              status: 200,
            }
          }
          return { data: [], error: null, status: 200 }
        },
      }
      return builder
    },
  } as unknown as StaffClient

  const r1 = await recordOperatingExpense(fakeClient, {
    businessId: BIZ,
    idempotencyKey: 'k1',
    expenseDate: '2026-04-05',
    category: 'rent_internet',
    amountPaise: 15000_00n,
  })
  assert.equal(r1.ok, true)

  const r2 = await recordOperatingExpensePayment(fakeClient, {
    expenseId: 'exp-1',
    idempotencyKey: 'k2',
    amountPaise: 5000_00n,
    paidAt: '2026-04-06T10:00:00Z',
    method: 'upi',
  })
  assert.equal(r2.ok, true)

  const r3 = await reverseOperatingExpensePayment(fakeClient, {
    paymentId: 'pay-1',
    idempotencyKey: 'k3',
    amountPaise: 5000_00n,
    reason: 'Wrong entry',
  })
  assert.equal(r3.ok, true)

  const r4 = await voidOperatingExpense(fakeClient, 'exp-1', 'Cancelled')
  assert.equal(r4.ok, true)

  const r5 = await prepareNextRecurringOperatingExpense(fakeClient, 'exp-1')
  assert.equal(r5.ok && r5.value.nextBillingPeriod, '2026-05-01')

  const list = await fetchOperatingExpenses(fakeClient, BIZ)
  assert.equal(list.ok && list.value.length, 1)
  assert.equal(list.ok && list.value[0].outstandingPaise, 10000_00n)

  const act = await fetchOperatingExpenseActivity(fakeClient, BIZ, 'exp-1')
  assert.equal(act.ok && act.value.payments.length, 1)

  const wm = await fetchReportWatermark(fakeClient, BIZ, true, true)
  assert.equal(wm.ok && wm.value.operatingSeq, 15)
  assert.equal(calls.some((c) => c.name === 'get_report_watermark_v3'), true)
})

test('calcOperatingProfitV3 preserves accrual period, void-period negative adjustments, CapEx separation, and watermark reproducibility', () => {
  const calcV3 = calcOperatingProfitV3

  const baseData: ReportData = {
    sales: [{ totalPaise: 100000_00n, costPaise: 60000_00n, recorded: { seq: 1, at: '2026-04-05T10:00:00+05:30' } }],
    employees: [],
    runs: [],
    lines: [],
    adjustments: [],
    salaryPayments: [],
    salaryReversals: [],
    expenses: [],
    refunds: [],
    reimbursements: [],
    reimbursementReversals: [],
    attendance: [],
    dayMarks: [],
    production: { materialsPaise: 0n, wastagePaise: 0n, extraPaise: 0n, totalPaise: 0n },
    operatingExpenses: [
      { id: 'op1', number: 'OPX-000001', expenseDate: '2026-04-05', category: 'electricity_utilities', nature: 'operating', amountPaise: 2400_00n, recorded: { seq: 10, at: '2026-04-05T10:00:00+05:30' } },
      { id: 'cap1', number: 'OPX-000002', expenseDate: '2026-04-06', category: 'appliance_equipment', nature: 'capital', amountPaise: 28000_00n, recorded: { seq: 11, at: '2026-04-06T10:00:00+05:30' } },
    ],
    operatingPayments: [
      { id: 'pay1', expenseId: 'op1', amountPaise: 2400_00n, paidAt: '2026-04-06T12:00:00+05:30', recorded: { seq: 12, at: '2026-04-06T12:00:00+05:30' } },
    ],
    operatingReversals: [
      { paymentId: 'pay1', amountPaise: 2400_00n, reversedAt: '2026-05-01T12:00:00+05:30', recorded: { seq: 14, at: '2026-05-01T12:00:00+05:30' } },
    ],
    operatingVoids: [
      { expenseId: 'op1', voidDate: '2026-05-02', recorded: { seq: 15, at: '2026-05-02T12:00:00+05:30' } },
    ],
  }

  const fig = (figs: readonly { key: string; value: bigint }[], key: string) =>
    figs.find((f) => f.key === key)?.value

  // 1. April report at pre-void cutoff (operatingSeq = 12):
  const aprPre = calcV3('net_operating_profit', baseData, { startDate: '2026-04-01', endDateExclusive: '2026-05-01' }, { kind: 'sequence', salesSeq: 1, staffSeq: 0, operatingSeq: 12 })
  assert.equal(fig(aprPre.figures, 'operating_overhead.total'), 2400_00n)
  assert.equal(fig(aprPre.figures, 'memo.capital_purchases'), 28000_00n)
  assert.equal(fig(aprPre.figures, 'profit.net_operating'), 40000_00n - 2400_00n)

  // 2. April report re-run at post-void cutoff (operatingSeq = 15): original April accrual is STILL 2400!
  const aprPost = calcV3('net_operating_profit', baseData, { startDate: '2026-04-01', endDateExclusive: '2026-05-01' }, { kind: 'sequence', salesSeq: 1, staffSeq: 0, operatingSeq: 15 })
  assert.equal(fig(aprPost.figures, 'operating_overhead.total'), 2400_00n)
  assert.equal(fig(aprPost.figures, 'profit.net_operating'), 40000_00n - 2400_00n)

  // 3. May report at post-void cutoff (operatingSeq = 15): -2400 void adjustment appears in May!
  const mayPost = calcV3('net_operating_profit', baseData, { startDate: '2026-05-01', endDateExclusive: '2026-06-01' }, { kind: 'sequence', salesSeq: 1, staffSeq: 0, operatingSeq: 15 })
  assert.equal(fig(mayPost.figures, 'operating_overhead.total'), -2400_00n)
})

test('Stage 2.1: loadLiveReport activates V3 with operatingSeq cutoff, falls back to V2 when 021 is absent, and reproduces V3 references', async () => {
  const period = monthPeriod('2026-04-01')!
  const captured = '2026-05-02T10:00:00+05:30'
  type Row = Record<string, unknown>

  const state = {
    sales: [
      { business_id: BIZ, invoice_seq: 1, total_amount: '10000.00', total_cost: '4000.00', created_at: '2026-04-05T06:00:00Z' },
    ],
    opExpenses: [
      {
        id: 'op1', business_id: BIZ, expense_number: 'OPX-000001', expense_date: '2026-04-05',
        category: 'rent_internet', expense_nature: 'operating', amount: '1200.00', ledger_seq: 1, created_at: '2026-04-05T06:00:00Z',
      },
      {
        id: 'cap1', business_id: BIZ, expense_number: 'OPX-000002', expense_date: '2026-04-06',
        category: 'appliance_equipment', expense_nature: 'capital', amount: '5000.00', ledger_seq: 2, created_at: '2026-04-06T06:00:00Z',
      },
    ] as Row[],
    opPayments: [
      {
        id: 'pay1', business_id: BIZ, operating_expense_id: 'op1', amount: '1200.00',
        paid_at: '2026-04-06T08:00:00Z', ledger_seq: 3, created_at: '2026-04-06T08:00:00Z',
      },
    ] as Row[],
    opReversals: [] as Row[],
    opVoids: [] as Row[],
  }

  const makeClient = (v3Installed: boolean) => {
    const rpcCalls: string[] = []
    const tablesQueried: string[] = []
    const client = {
      rpc: async (name: string) => {
        rpcCalls.push(name)
        if (name === 'get_report_watermark_v3') {
          if (!v3Installed) {
            return { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.get_report_watermark_v3' }, status: 404 }
          }
          const maxOpSeq = Math.max(
            0,
            ...[...state.opExpenses, ...state.opPayments, ...state.opReversals, ...state.opVoids].map((r) => Number(r.ledger_seq)),
          )
          return {
            data: {
              business_id: BIZ, sales_seq: 1, staff_seq: 0, production_seq: 0, correction_seq: 0,
              operating_seq: maxOpSeq, rules_version: 'profit-report-3-rules-1', timezone: 'Asia/Kolkata', captured_at: captured,
            },
            error: null,
            status: 200,
          }
        }
        if (name === 'get_report_watermark_v2') {
          return {
            data: {
              business_id: BIZ, sales_seq: 1, staff_seq: 0, production_seq: 0, correction_seq: 0,
              rules_version: 'profit-report-2-rules-1', timezone: 'Asia/Kolkata', captured_at: captured,
            },
            error: null,
            status: 200,
          }
        }
        if (name === 'get_report_watermark') {
          return {
            data: {
              business_id: BIZ, sales_seq: 1, staff_seq: 0,
              rules_version: 'stage10-rules-1', timezone: 'Asia/Kolkata', captured_at: captured,
            },
            error: null,
            status: 200,
          }
        }
        if (name === 'get_production_cost_breakdown') {
          return {
            data: {
              business_id: BIZ, start_date: period.startDate, end_date_exclusive: period.endDateExclusive,
              production_seq: 0, correction_seq: 0, materials_cost: 0, wastage_cost: 0, extra_cost: 0, total_cost: 0,
            },
            error: null,
            status: 200,
          }
        }
        return { data: null, error: { message: `unexpected rpc ${name}` }, status: 400 }
      },
      from: (table: string) => {
        tablesQueried.push(table)
        const tableMap: Record<string, Row[]> = {
          sales: state.sales,
          business_operating_expenses: state.opExpenses,
          operating_expense_payments: state.opPayments,
          operating_expense_payment_reversals: state.opReversals,
          operating_expense_voids: state.opVoids,
        }
        let rows = tableMap[table] ?? []
        const time = (v: unknown) => toUtcMicros(String(v)) ?? String(v)
        const query = {
          select: () => query,
          eq: () => query,
          in: () => query,
          order: () => query,
          lte: (col: string, val: number) => {
            rows = rows.filter((r) => Number(r[col]) <= val)
            return query
          },
          gte: (col: string, val: string) => {
            rows = rows.filter((r) => time(r[col]) >= time(val))
            return query
          },
          lt: (col: string, val: string) => {
            rows = rows.filter((r) => time(r[col]) < time(val))
            return query
          },
          range: async (from: number, to: number) => ({ data: rows.slice(from, to + 1), error: null, status: 200 }),
        }
        return query
      },
    } as unknown as StaffClient
    return { client, rpcCalls, tablesQueried }
  }

  // 1. V3 active when includeOperatingExpenses is true and migration 021 is installed
  const v3Env = makeClient(true)
  const v3Res = await loadLiveReport(v3Env.client, { businessId: BIZ, type: 'net_operating_profit', period, includeOperatingExpenses: true })
  assert.equal(v3Res.ok, true)
  if (!v3Res.ok) throw new Error('expected ok')
  assert.equal(v3Res.value.report.calculationVersion, 3)
  assert.equal(v3Res.value.reference?.ref_format, 3)
  const v3Ref = v3Res.value.reference as ReportReferenceV3
  assert.equal(v3Ref.operating_seq, 3)
  assert.deepEqual(v3Env.rpcCalls, ['get_report_watermark_v3', 'get_production_cost_breakdown'])
  assert.equal(v3Env.tablesQueried.includes('business_operating_expenses'), true)
  const fig = (key: string) => v3Res.value.report.figures.find((f) => f.key === key)?.value
  assert.equal(fig('profit.net_operating'), 6000_00n - 1200_00n)
  assert.equal(fig('memo.capital_purchases'), 5000_00n)
  assert.equal(fig('memo.operating_cash_paid'), 1200_00n)
  assert.equal(fig('memo.operating_outstanding'), 5000_00n)
  const scopeText = new Map(describeReport(v3Res.value, false)).get('Scope') ?? ''
  assert.match(scopeText, /business operating expenses/i)

  // 2. Reproduction remains exact after later operating events (new expense + void)
  state.opExpenses.push({
    id: 'op2', business_id: BIZ, expense_number: 'OPX-000003', expense_date: '2026-04-10',
    category: 'water_maintenance', expense_nature: 'operating', amount: '800.00', ledger_seq: 4, created_at: '2026-04-10T06:00:00Z',
  })
  state.opVoids.push({
    operating_expense_id: 'op1', business_id: BIZ, void_date: '2026-04-12', ledger_seq: 5, created_at: '2026-04-12T06:00:00Z',
  })
  const parsed = parseReference(serializeReference(v3Ref))
  assert.deepEqual(parsed, v3Ref)
  const repro = await reproduceReport(makeClient(true).client, BIZ, parsed)
  assert.equal(repro.ok && repro.value.status, 'reproduced')
  if (repro.ok && repro.value.status === 'reproduced') {
    assert.deepEqual(repro.value.report.report, v3Res.value.report)
  }

  // Ahead-of-records operating_seq is refused
  const ahead = await reproduceReport(makeClient(true).client, BIZ, { ...v3Ref, operating_seq: 99 })
  assert.equal(!ahead.ok && ahead.error.message, REPORT_MESSAGES.aheadOfRecords)

  // Recalculate preserves V3 when operating_seq is present
  const recalc = await recalculateReport(makeClient(true).client, BIZ, v3Ref)
  assert.equal(recalc.ok && recalc.value.report.calculationVersion, 3)

  // 3. Fallback to V2 when migration 021 (get_report_watermark_v3) is not installed
  const v2Fallback = makeClient(false)
  const fbRes = await loadLiveReport(v2Fallback.client, { businessId: BIZ, type: 'net_operating_profit', period, includeOperatingExpenses: true })
  assert.equal(fbRes.ok, true)
  if (fbRes.ok) {
    assert.equal(fbRes.value.report.calculationVersion, 2)
    assert.equal(fbRes.value.reference?.ref_format, 2)
  }
  assert.deepEqual(v2Fallback.rpcCalls, ['get_report_watermark_v3', 'get_report_watermark_v2', 'get_production_cost_breakdown'])
  assert.equal(v2Fallback.tablesQueried.includes('business_operating_expenses'), false)

  // 4. Reports that do not request operating expenses never call V3 or read operating tables
  const plainV2 = makeClient(true)
  const plainRes = await loadLiveReport(plainV2.client, { businessId: BIZ, type: 'net_operating_profit', period })
  assert.equal(plainRes.ok && plainRes.value.report.calculationVersion, 2)
  assert.equal(plainV2.rpcCalls.includes('get_report_watermark_v3'), false)
  assert.equal(plainV2.tablesQueried.includes('business_operating_expenses'), false)

  const staffCash = makeClient(true)
  const cashRes = await loadLiveReport(staffCash.client, { businessId: BIZ, type: 'staff_cash', period, includeOperatingExpenses: true })
  assert.equal(cashRes.ok && cashRes.value.report.calculationVersion, 1)
  assert.equal(staffCash.rpcCalls.includes('get_report_watermark_v3'), false)
  assert.equal(staffCash.tablesQueried.includes('business_operating_expenses'), false)
})

test('calcOperatingProfitV3 fails closed when cutoff.operatingSeq is missing and succeeds when supplied', () => {
  const period = monthPeriod('2026-04-01')!
  const data: ReportData = {
    sales: [{ totalPaise: 5000_00n, costPaise: 2000_00n, recorded: { seq: 1, at: '2026-04-05T10:00:00+05:30' } }],
    employees: [],
    runs: [],
    lines: [],
    adjustments: [],
    salaryPayments: [],
    salaryReversals: [],
    expenses: [],
    refunds: [],
    reimbursements: [],
    reimbursementReversals: [],
    attendance: [],
    dayMarks: [],
    production: { materialsPaise: 0n, wastagePaise: 0n, extraPaise: 0n, totalPaise: 0n },
    operatingExpenses: [
      { id: 'op1', number: 'OPX-000001', expenseDate: '2026-04-05', category: 'rent_internet', nature: 'operating', amountPaise: 1000_00n, recorded: { seq: 1, at: '2026-04-05T10:00:00+05:30' } },
    ],
    operatingPayments: [],
    operatingReversals: [],
    operatingVoids: [],
  }

  assert.throws(
    () => calcOperatingProfitV3('net_operating_profit', data, period, { kind: 'sequence', salesSeq: 1, staffSeq: 0 }),
    ReportDataError,
  )
  assert.throws(
    () => CALCULATION_VERSIONS.get(3)!('net_operating_profit', data, period, { kind: 'time', salesSeq: 1, staffSeq: 0, at: '2026-04-10T10:00:00+05:30' }),
    ReportDataError,
  )

  const zeroSeq = calcOperatingProfitV3('net_operating_profit', data, period, { kind: 'sequence', salesSeq: 1, staffSeq: 0, operatingSeq: 0 })
  assert.equal(zeroSeq.calculationVersion, 3)
  assert.equal(zeroSeq.figures.find((f) => f.key === 'operating_overhead.total')?.value, 0n)
  assert.equal(zeroSeq.figures.find((f) => f.key === 'profit.net_operating')?.value, 3000_00n)

  const withSeq = calcOperatingProfitV3('net_operating_profit', data, period, { kind: 'sequence', salesSeq: 1, staffSeq: 0, operatingSeq: 1 })
  assert.equal(withSeq.calculationVersion, 3)
  assert.equal(withSeq.figures.find((f) => f.key === 'operating_overhead.total')?.value, 1000_00n)
  assert.equal(withSeq.figures.find((f) => f.key === 'profit.net_operating')?.value, 2000_00n)
})

test('a failed load speaks about operating expenses, not staff records', async () => {
  const clientAnswering = (answer: () => Promise<unknown>) => {
    const query = { select: () => query, eq: () => query, in: () => query, order: () => query, range: answer }
    return { from: () => query } as unknown as StaffClient
  }
  const lost = clientAnswering(async () => ({ data: null, error: { message: 'Failed to fetch' }, status: 0 }))
  const unreadable = clientAnswering(async () => ({ data: [{ id: 5 }], error: null, status: 200 }))
  const expired = clientAnswering(async () => ({ data: null, error: { code: 'PGRST301', message: 'JWT expired' }, status: 401 }))

  for (const client of [lost, unreadable]) {
    for (const res of [await fetchOperatingExpenses(client, BIZ), await fetchOperatingExpenseActivity(client, BIZ, 'e1')]) {
      assert.equal(res.ok, false)
      assert.equal(!res.ok && res.error.message, 'Operating expenses could not be loaded. Check your connection and try again.')
    }
  }
  const session = await fetchOperatingExpenses(expired, BIZ)
  assert.equal(!session.ok && session.error.kind, 'session')
})
