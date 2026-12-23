// Profit Report V2 (Stage 4): version 1 unchanged, plus production cost for
// information. Version 1 itself is covered by staffReports.test.ts, the database
// side by supabase/tests/stage3c.
//   node --test tests/unit/

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import {
  loadApproximateReport, loadLiveReport, recalculateReport, REPORT_MESSAGES, reproduceReport,
} from '../../src/services/staffReportService.ts'
import type { StaffClient } from '../../src/services/staffService.ts'
import { REPORT_TYPES, type ReportReference, type ReportType, type StaffReport } from '../../src/types/staffReports.ts'
import { parseReference, serializeReference, toUtcMicros } from '../../src/utils/reportReference.ts'
import { CALCULATION_VERSIONS, monthPeriod } from '../../src/utils/staffReportCalc.ts'
import { describeReport, reportToCsv, reportToXlsx } from '../../src/utils/staffReportExport.ts'

const B = 'aaaaaaaa-0000-4000-8000-000000000001'
const FEB = monthPeriod('2027-02-01')!
const CAPTURED = '2027-04-05T14:42:33.5+05:30'
type Row = Record<string, unknown>

/** A production or a change to one, with its report number, as migration 019 keeps them. */
interface Production { seq: number; month: string; materials: number; wastage: number; extra: number }
interface Change { seq: number; of: number; materials: number | 'reversed' }

interface Shop { sales: Row[]; expenses: Row[]; productions: Production[]; changes: Change[] }
const shop = (): Shop => ({
  sales: [
    { business_id: B, invoice_seq: 1, total_amount: '1000.00', total_cost: '600.00', created_at: '2027-02-10T06:00:00Z' },
    { business_id: B, invoice_seq: 2, total_amount: '50.00', total_cost: '20.00', created_at: '2027-02-11T06:00:00Z' },
  ],
  expenses: [],
  productions: [
    { seq: 1, month: '2027-02-01', materials: 400.2555, wastage: 20, extra: 15.5 },
    { seq: 2, month: '2027-02-01', materials: 100, wastage: 0, extra: 0 },
    { seq: 3, month: '2027-01-01', materials: 999, wastage: 9, extra: 9 },
  ],
  changes: [{ seq: 1, of: 1, materials: 360.2555 }],
})

/** Answers like the database: only what is within the numbers that were asked for. */
function database(data: Shop, options: { rules?: string; breakdown?: Row; error?: Row } = {}) {
  const calls: { name: string; args: Row }[] = []
  const last = (rows: readonly { seq: number }[]) => Math.max(0, ...rows.map((r) => r.seq))
  const time = (v: unknown) => toUtcMicros(String(v)) ?? String(v)
  const watermark = {
    business_id: B, sales_seq: data.sales.length, staff_seq: 7, rules_version: 'stage10-rules-1', timezone: 'Asia/Kolkata', captured_at: CAPTURED,
  }
  const client = {
    from(table: string) {
      let rows = table === 'sales' ? data.sales : table === 'staff_expenses' ? data.expenses : []
      const query = {
        select: () => query, order: () => query, eq: () => query, in: () => query,
        lte(column: string, v: number) { rows = rows.filter((r) => (r[column] as number) <= v); return query },
        gte(column: string, v: string) { rows = rows.filter((r) => time(r[column]) >= time(v)); return query },
        lt(column: string, v: string) { rows = rows.filter((r) => time(r[column]) < time(v)); return query },
        range: (from: number, to: number) => Promise.resolve({ data: rows.slice(from, to + 1), error: null, status: 200 }),
      }
      return query
    },
    rpc(name: string, args: Row) {
      calls.push({ name, args })
      const reply = (value: unknown) => Promise.resolve({ data: value, error: null, status: 200 })
      if (name === 'get_report_watermark') return reply(watermark)
      if (name === 'get_report_watermark_v2') {
        return reply({ ...watermark, production_seq: last(data.productions), correction_seq: last(data.changes), rules_version: options.rules ?? 'profit-report-2-rules-1' })
      }
      assert.equal(name, 'get_production_cost_breakdown')
      if (options.error) return Promise.resolve({ data: null, error: options.error, status: 400 })
      const { p_production_seq: production_seq, p_correction_seq: correction_seq, p_start_date: start_date, p_end_date_exclusive: end_date_exclusive } = args
      let [materials, wastage, extra] = [0, 0, 0]
      for (const p of data.productions) {
        if (p.seq > (production_seq as number) || p.month < (start_date as string) || p.month >= (end_date_exclusive as string)) continue
        const change = data.changes.filter((c) => c.of === p.seq && c.seq <= (correction_seq as number)).at(-1)
        if (change?.materials === 'reversed') continue
        materials += change?.materials ?? p.materials
        wastage += p.wastage
        extra += p.extra
      }
      const round = (n: number) => Number(n.toFixed(5))
      return reply({
        business_id: args.p_business_id, start_date, end_date_exclusive, production_seq, correction_seq,
        materials_cost: round(materials), wastage_cost: wastage, extra_cost: extra, total_cost: round(materials + wastage + extra), ...options.breakdown,
      })
    },
  }
  return { client: client as unknown as StaffClient, calls }
}

type Outcome<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: { readonly message: string } }
const ok = <T>(result: Outcome<T>): T => (result.ok ? result.value : assert.fail(result.error.message))
const refused = (result: Outcome<unknown>, message: string) => assert.equal(result.ok ? 'a report' : result.error.message, message)
const request = (type: ReportType = 'net_operating_profit', period = FEB) => ({ businessId: B, type, period })
const live = async (data = shop(), version?: number): Promise<StaffReport> => ok(await loadLiveReport(database(data).client, request(), version))
const figure = (view: Pick<StaffReport, 'report'>, key: string) => view.report.figures.find((f) => f.key === key)?.value
const memo = (view: Pick<StaffReport, 'report'>) => ['materials', 'wastage', 'extra', 'total'].map((k) => figure(view, `memo.production_${k}`))

describe('profit report version 2', () => {
  it('adds the production cost of the period, at its corrected cost, for information only', async () => {
    const view = await live()
    assert.equal(view.report.calculationVersion, 2)
    assert.deepEqual(memo(view), [46026n, 2000n, 1550n, 49576n])
    const added = view.report.figures.filter((f) => f.key.startsWith('memo.production_'))
    assert.deepEqual(added.map((f) => f.label), [
      'Production materials (information only)', 'Production wastage (information only)',
      'Production extra cost (information only)', 'Total production cost (information only)',
    ])
  })

  it('never changes profit: every version 1 figure is the same, whatever was produced', async () => {
    const v1 = await live(shop(), 1)
    const v2 = await live()
    assert.deepEqual(v2.report.figures.slice(0, v1.report.figures.length), v1.report.figures)
    assert.equal(v2.report.figures.length, v1.report.figures.length + 4)
    assert.equal(figure(v2, 'profit.net_operating'), 43000n) // 1,050 - 620; production cost is not taken off again
    const without = await live({ ...shop(), productions: [], changes: [] })
    assert.deepEqual(memo(without), [0n, 0n, 0n, 0n])
    assert.equal(figure(without, 'profit.net_operating'), 43000n)
  })

  it('leaves out reversed productions and productions of other months', async () => {
    const data = shop()
    data.changes.push({ seq: 2, of: 1, materials: 'reversed' })
    assert.deepEqual(memo(await live(data)), [10000n, 0n, 0n, 10000n])
    const january = ok(await loadLiveReport(database(shop()).client, request('net_operating_profit', monthPeriod('2027-01-01')!)))
    assert.deepEqual(memo(january), [99900n, 900n, 900n, 101700n])
  })

  it('asks for the period and the numbers that were captured', async () => {
    const { client, calls } = database(shop())
    ok(await loadLiveReport(client, request()))
    assert.deepEqual(calls, [
      { name: 'get_report_watermark_v2', args: { p_business_id: B } },
      { name: 'get_production_cost_breakdown', args: { p_business_id: B, p_start_date: '2027-02-01', p_end_date_exclusive: '2027-03-01', p_production_seq: 3, p_correction_seq: 1 } },
    ])
    const sql = readFileSync(new URL('../../supabase/migrations/019_stage3c_profit_report_v2.sql', import.meta.url), 'utf8')
    for (const { name, args } of calls) {
      const list = new RegExp(`CREATE FUNCTION public\\.${name}\\(([\\s\\S]*?)\\)\nRETURNS`).exec(sql)?.[1] ?? assert.fail(name)
      assert.deepEqual(Object.keys(args), list.match(/p_\w+/g))
    }
  })

  it('shows no report when the answer is refused, does not add up or belongs to another question', async () => {
    for (const breakdown of [{ total_cost: 1 }, { materials_cost: null }, { wastage_cost: -1 }, { production_seq: 2 }, { business_id: 'x' }, { start_date: '2027-01-01' }]) {
      refused(await loadLiveReport(database(shop(), { breakdown }).client, request()), REPORT_MESSAGES.inconsistent)
    }
    assert.equal((await loadLiveReport(database(shop(), { error: { code: '22023', hint: 'invalid_cutoff', message: 'x' } }).client, request())).ok, false)
    for (const rules of ['stage10-rules-1', 'profit-report-2-rules-2']) {
      refused(await loadLiveReport(database(shop(), { rules }).client, request()), REPORT_MESSAGES.rules)
    }
  })
})

describe('the other reports and the past view', () => {
  it('the other seven reports stay on version 1 and never ask for production', async () => {
    const others = REPORT_TYPES.filter((type) => type !== 'net_operating_profit')
    assert.equal(others.length, 7)
    for (const type of others) {
      const { client, calls } = database(shop())
      const view = ok(await loadLiveReport(client, request(type)))
      assert.deepEqual([view.report.calculationVersion, view.reference?.ref_format, calls.map((c) => c.name)], [1, 1, ['get_report_watermark']], type)
      assert.ok(!view.report.figures.some((f) => f.key.includes('production')), type)
      assert.throws(() => CALCULATION_VERSIONS.get(2)!(type, {} as never, FEB, {} as never), type)
    }
  })

  it('a past date shows the profit report without production cost', async () => {
    const { client, calls } = database(shop())
    const view = ok(await loadApproximateReport(client, request(), '2027-03-20T12:00:00+05:30'))
    assert.equal(view.report.calculationVersion, 1)
    assert.deepEqual(memo(view), [undefined, undefined, undefined, undefined])
    assert.deepEqual(calls.map((c) => c.name), ['get_report_watermark'])
  })
})

describe('repeating a version 2 export', () => {
  /** Everything that can happen after an export. */
  const later = () => {
    const data = shop()
    data.sales.push({ business_id: B, invoice_seq: 3, total_amount: '70.00', total_cost: '10.00', created_at: '2027-02-12T06:00:00Z' })
    data.productions.push({ seq: 4, month: '2027-02-01', materials: 77, wastage: 7, extra: 7 })
    data.changes.push({ seq: 2, of: 1, materials: 1 }, { seq: 3, of: 2, materials: 'reversed' })
    return data
  }

  it('gives the same figures after later productions, corrections and reversals', async () => {
    const { reference, report } = await live()
    assert.deepEqual([reference!.ref_format, reference!.calculation_version, reference!.rules_version], [2, 2, 'profit-report-2-rules-1'])
    const result = ok(await reproduceReport(database(later()).client, B, parseReference(serializeReference(reference!))))
    assert.ok(result.status === 'reproduced')
    assert.deepEqual(result.report.report, report)
    assert.deepEqual(result.report.reference, reference)
    assert.match(result.report.label, /Reproduced exactly from reference S-2\/T-7\/P-3\/C-1$/)
    assert.notDeepEqual((await live(later())).report.figures, report.figures)
  })

  it('notices when a production figure differs', async () => {
    const { reference } = await live()
    const changed = shop()
    changed.productions[1].materials = 100.01
    const result = ok(await reproduceReport(database(changed).client, B, reference))
    assert.equal(result.status, 'different')
  })

  it('refuses a reference that is ahead of the records, incomplete or changed by hand', async () => {
    const reference = (await live()).reference!
    const attempt = (change: Row) => reproduceReport(database(shop()).client, B, { ...reference, ...change } as ReportReference)
    refused(await attempt({ production_seq: 4 }), REPORT_MESSAGES.aheadOfRecords)
    refused(await attempt({ correction_seq: 2 }), REPORT_MESSAGES.aheadOfRecords)
    refused(await attempt({ rules_version: 'stage10-rules-1' }), REPORT_MESSAGES.rules)
    const text = serializeReference(reference)
    assert.deepEqual(parseReference(text), reference)
    const bad: Row[] = [
      { ref_format: 1 }, { ref_format: 3 }, { report_type: 'staff_cash' }, { calculation_version: 1 }, { production_seq: -1 }, { correction_seq: 1.5 },
      { production_seq: '3' }, { extra: 1 }, { correction_seq: undefined }, { production_seq: undefined },
    ]
    for (const change of bad) assert.equal(parseReference(JSON.stringify({ ...reference, ...change })), null, JSON.stringify(change))
  })

  it('an unknown later version can be recalculated with version 2 at the same numbers', async () => {
    const reference = { ...(await live()).reference!, calculation_version: 9 }
    const view = ok(await recalculateReport(database(later()).client, B, reference))
    assert.equal(view.report.calculationVersion, 2)
    assert.deepEqual(memo(view), memo(await live()))
    assert.match(view.label, /Recalculated with version 2; not a reproduction$/)
  })
})

describe('version 1 exports made before version 2', () => {
  it('repeat with version 1 and the old numbers, without production cost', async () => {
    const old = await live(shop(), 1)
    assert.deepEqual([old.reference!.ref_format, old.reference!.calculation_version], [1, 1])
    const { client, calls } = database(shop())
    const result = ok(await reproduceReport(client, B, old.reference))
    assert.ok(result.status === 'reproduced')
    assert.deepEqual(result.report.report, old.report)
    assert.deepEqual(calls.map((c) => c.name), ['get_report_watermark'])
    // The information text of a version 1 export has not changed either.
    assert.equal(new Map(describeReport(old)).get('Scope'), 'Counts only expenses recorded under staff expenses. Rent, electricity, taxes and other costs are not included.')
  })

  it('a version 1 reference relabelled as version 2 is refused', async () => {
    const old = (await live(shop(), 1)).reference!
    refused(await reproduceReport(database(shop()).client, B, { ...old, calculation_version: 2 }), REPORT_MESSAGES.invalidReference)
  })
})

describe('version 2 exports', () => {
  it('carry the production figures, a clear note and the new reference', async () => {
    const view = await live()
    const block = new Map(describeReport(view))
    assert.match(block.get('Scope')!, /for information only and are not deducted again/)
    assert.match(block.get('Report reference')!, /^RI-REPORT v2 · Net operating profit · .* · Ref S-2\/T-7\/P-3\/C-1 · Calc v2 · Rules profit-report-2-rules-1 · /)
    assert.deepEqual(parseReference(block.get('Reference data')!), view.reference)
    const csv = reportToCsv(view)
    assert.ok(csv.includes('Net operating profit (INR),430.00\r\n'))
    assert.ok(csv.includes('Total production cost (information only) (INR),495.76\r\n'))
    assert.ok(reportToXlsx(view).byteLength > 0)
  })

  // Released formulas never change. If this fails, add a new version instead.
  it('version 2 always gives the same digest', async () => {
    assert.equal((await live()).reference!.result_digest.slice(0, 16), 'ea3426972b69a5f5')
  })
})
