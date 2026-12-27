// Follow-up to the pre-merge audit of the Co-Pilot fixes: date ranges, two-period
// questions, weeks of a month, margin questions and single-product questions.
// Made-up data only; no network. "Today" is Sunday 27 December 2026.

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { COPILOT_SUGGESTED_QUESTIONS } from '../../src/data/copilotData.ts'
import { loadCopilotPeriodSales } from '../../src/services/copilotSalesService.ts'
import type { CopilotLiveContext, CopilotPeriodSales, CopilotProductSales } from '../../src/types/copilot.ts'
import type { ProductRecord } from '../../src/types/inventory.ts'
import { parseCopilotPeriod } from '../../src/utils/copilotIntent.ts'
import { generateCopilotReply } from '../../src/utils/copilotEngine.ts'
import { planCopilotQuestion } from '../../src/utils/copilotSubject.ts'

const BUSINESS = 'b0b0b0b0-0000-4000-8000-000000000001'
const TODAY = '2026-12-27'

const product = (id: string, productName: string, unitCost: number, sellingPrice: number, over: object = {}) =>
  ({
    id, businessId: BUSINESS, sku: `SKU-${id}`, productName, category: 'Grocery', unitLabel: 'units',
    currentStock: 50, unitCost, sellingPrice, reorderThreshold: 10, unsoldDays: 1, importedUnsoldDays: null,
    isActive: true, isSampleData: false, ...over,
  }) as ProductRecord

const PRODUCTS = [
  product('maggi', 'Maggi Noodles 70g', 10, 14),
  product('basmati', 'Basmati Rice', 100, 110),
  product('brown', 'Brown Rice', 80, 120),
  product('sugar', 'Sugar', 40, 50, { currentStock: 2 }),
]

const context = (over: Partial<CopilotLiveContext> = {}): CopilotLiveContext => ({
  businessId: BUSINESS, storeName: 'Test Store', products: PRODUCTS,
  thresholds: { defaultReorderThreshold: 10, deadStockMinDaysUnsold: 60, healthyBarMaxMultiplier: 4 },
  todaySalesStatus: 'unavailable', todaySales: null, todayIst: TODAY, ...over,
})

const sales = (fromDate: string, toDate: string, rupees: number, products: CopilotProductSales[] | null = null): CopilotPeriodSales => ({
  fromDate, toDate, status: 'ready', saleCount: 3, totalRevenuePaise: BigInt(rupees * 100),
  paidAmountPaise: BigInt(rupees * 100), creditAmountPaise: 0n, grossProfitPaise: BigInt(rupees * 20), products,
})

const sold = (id: string, name: string, units: number, revenue: number, cost: number): CopilotProductSales => ({
  productId: id, productName: name, unitLabel: 'units', quantityMilli: BigInt(units * 1000),
  revenuePaise: BigInt(revenue * 100), costPaise: BigInt(cost * 100),
})

const ask = (question: string, over: Partial<CopilotLiveContext> = {}) =>
  generateCopilotReply(question, question.match(/[\u0900-\u097F]/) ? 'hi' : 'en', context(over))
const everything = (reply: ReturnType<typeof ask>) => JSON.stringify([reply.text, reply.bullets, reply.metrics])

const dates = (question: string) => {
  const parsed = parseCopilotPeriod(question, TODAY)
  if (parsed.kind === 'range') return [`${parsed.period.fromDate}..${parsed.period.toDate}`]
  if (parsed.kind === 'multi') return parsed.periods.map((p) => `${p.fromDate}..${p.toDate}`)
  return parsed.kind === 'invalid' ? parsed.reason : parsed.kind
}

describe('date ranges', () => {
  it('reads both ends when the month or year is written once', () => {
    for (const question of [
      'Sales from 1 to 15 December', 'Sales 1-15 December', 'December 1 to 15 sales', 'Sales December 1-15',
      'Sales between 1 and 15 December', 'Sales from 1st to 15th December 2026', '1 से 15 दिसंबर की बिक्री',
      'Sales 1/12 to 15/12', 'Sales 2026-12-01 to 2026-12-15', 'Sales from 15 to 1 December',
    ]) assert.deepEqual(dates(question), ['2026-12-01..2026-12-15'], question)
  })

  it('reads ranges across months, years and up to today', () => {
    assert.deepEqual(dates('Sales from 25 November to 5 December'), ['2026-11-25..2026-12-05'])
    assert.deepEqual(dates('Sales from 25 Nov 2025 to 5 January 2026'), ['2025-11-25..2026-01-05'])
    assert.deepEqual(dates('Sales from 1 December to today'), ['2026-12-01..2026-12-27'])
    assert.deepEqual(dates('Sales since last month'), ['2026-11-01..2026-12-27'])
  })

  it('refuses rather than answering part of what was asked', () => {
    assert.equal(dates('Sales from 25 December to 31 December'), 'future')
    assert.equal(dates('Sales 1 and 15 December'), 'multiple')
    assert.equal(dates('Did I sell more on Monday or Tuesday?'), 'multiple')
    assert.equal(dates('Sales today, yesterday and last month'), 'multiple')
    assert.equal(dates('Sales last month and this year'), 'unsupported')
    const reply = ask('Sales 1 and 15 December', { periodSales: sales('2026-12-15', '2026-12-15', 500) })
    assert.match(reply.text, /have not shown any figures/)
    assert.equal(reply.metrics, undefined)
  })

  it('does not fall back to another period when it cannot read the one asked for', () => {
    for (const question of [
      'Sales from 1 to 15', 'Sales in 2025', 'sales in the first 10 days of December', 'sales after 15 December',
    ]) assert.equal(dates(question), 'unsupported', question)
  })

  it('reads a week of a month as days of that month', () => {
    for (const question of ['Sales in the first week of December', 'December first week sales', 'दिसंबर के पहले हफ्ते की बिक्री']) {
      assert.deepEqual(dates(question), ['2026-12-01..2026-12-07'], question)
    }
    assert.deepEqual(dates('Sales in the last week of November'), ['2026-11-24..2026-11-30'])
    assert.deepEqual(dates('Sales last week'), ['2026-12-14..2026-12-20'], 'the previous calendar week is unchanged')
  })
})

describe('two periods', () => {
  it('reports today and yesterday, each and together', () => {
    const plan = planCopilotQuestion('Sales today and yesterday', PRODUCTS, TODAY)
    assert.deepEqual(plan.periods.map((p) => p.fromDate), ['2026-12-27', '2026-12-26'])
    for (const question of ['Sales today and yesterday', 'आज और कल की बिक्री']) {
      const reply = ask(question, {
        periodSales: sales(TODAY, TODAY, 500), comparisonSales: sales('2026-12-26', '2026-12-26', 300),
      })
      assert.match(reply.bullets?.[0] ?? '', /₹500/, question)
      assert.match(reply.bullets?.[1] ?? '', /₹300/, question)
      assert.match(reply.bullets?.[2] ?? '', /₹800/, question)
    }
  })

  it('compares this month with the previous one and says the lengths differ', () => {
    const reply = ask('Compare this month with last month', {
      periodSales: sales('2026-12-01', TODAY, 900), comparisonSales: sales('2026-11-01', '2026-11-30', 1000),
    })
    assert.match(reply.text, /this month .*₹100.* lower than last month/)
    assert.match(everything(reply), /27 days and the second 30/)
  })

  it('shows no comparison when either period could not be read', () => {
    const reply = ask('Sales today and yesterday', { periodSales: sales(TODAY, TODAY, 500) })
    assert.doesNotMatch(everything(reply), /₹/)
  })
})

describe('margin questions', () => {
  it('does not mistake low margin for low stock', () => {
    for (const question of ['Which products have low margin?', 'Which items have the lowest margin?', 'low margin products']) {
      const reply = ask(question)
      assert.match(reply.text, /lowest-margin/, question)
      assert.match(reply.bullets?.[0] ?? '', /^1\. Basmati Rice/, question)
    }
    assert.match(ask('highest margin products').bullets?.[0] ?? '', /^1\. Brown Rice/)
    for (const question of ['Which products are running low?', 'What should I reorder this week?', 'low stock of high margin items']) {
      assert.match(ask(question).text, /reorder threshold/, question)
    }
  })

  it('gives only the named product’s margin', () => {
    const reply = ask('What is the margin on Basmati Rice?')
    assert.match(reply.text, /Basmati Rice has a .* margin/)
    assert.doesNotMatch(everything(reply), /Brown Rice|Maggi|Sugar/)
    assert.deepEqual(planCopilotQuestion('What is the margin on Basmati Rice?', PRODUCTS, TODAY).periods, [])
  })
})

describe('product sales questions', () => {
  const lines = [sold('maggi', 'Maggi Noodles 70g', 4, 56, 40), sold('sugar', 'Sugar', 9, 450, 360)]

  it('reads the sale lines and reports only that product, end to end', async () => {
    const plan = planCopilotQuestion('How many Maggi did I sell yesterday?', PRODUCTS, TODAY)
    assert.equal(plan.withProducts, true)
    const rows = [
      { id: '1', product_id: 'maggi', product_name_snapshot: 'Maggi Noodles 70g', unit_label_snapshot: 'units', quantity: '4', line_total: '56.00', line_cost: '40.00' },
      { id: '2', product_id: 'sugar', product_name_snapshot: 'Sugar', unit_label_snapshot: 'units', quantity: '9', line_total: '450.00', line_cost: '360.00' },
    ]
    const client = {
      from: (table: string) => {
        const query: Record<string, unknown> = {}
        let head = false
        query.select = (_columns: string, options?: { head?: boolean }) => ((head = Boolean(options?.head)), query)
        for (const name of ['eq', 'gte', 'lt', 'or', 'order', 'limit', 'ilike', 'range']) query[name] = () => query
        query.then = (resolve: (value: unknown) => void) =>
          resolve({ error: null, count: 0, data: head || table === 'sales' ? [] : rows })
        return query
      },
    }
    const [period] = plan.periods
    const loaded = await loadCopilotPeriodSales(client as never, BUSINESS, period.fromDate, period.toDate, true)
    const reply = ask('How many Maggi did I sell yesterday?', { periodSales: loaded })
    assert.match(reply.bullets?.[0] ?? '', /4 units sold, ₹56(\.00)? revenue, ₹16(\.00)? gross profit/)
    assert.doesNotMatch(everything(reply), /Sugar|450/)
  })

  it('gives a product’s realised profit for the dates named', () => {
    const reply = ask('What profit did Sugar make this month?', { periodSales: sales('2026-12-01', TODAY, 999, lines) })
    assert.match(reply.bullets?.[0] ?? '', /₹90(\.00)? gross profit/)
    assert.doesNotMatch(everything(reply), /999|Maggi/)
  })

  it('says none sold instead of showing the shop total', () => {
    const reply = ask('Basmati Rice sales yesterday', { periodSales: sales('2026-12-26', '2026-12-26', 999, lines) })
    assert.match(reply.bullets?.[0] ?? '', /none sold/)
    assert.doesNotMatch(everything(reply), /999/)
  })

  it('never widens an unknown or unclear filter to the whole shop', () => {
    const loaded = { periodSales: sales(TODAY, TODAY, 999) }
    for (const question of ['How much Pepsi did I sell today?', 'How much did I sell to Ramesh today?', 'cash sales today', 'How many Maggi did I sell to Ramesh today?', 'sales without Maggi today', 'sales above 500 today']) {
      const reply = ask(question, loaded)
      assert.match(reply.text, /not shown whole-shop figures/, question)
      assert.doesNotMatch(everything(reply), /999/, question)
      assert.deepEqual(planCopilotQuestion(question, PRODUCTS, TODAY).periods, [], question)
    }
    const rice = ask('How much rice did I sell today?', loaded)
    assert.match(rice.text, /More than one product/)
    assert.equal(rice.bullets?.length, 2)
    assert.match(ask('How much Maggi did I sell today?', { ...loaded, products: null }).text, /inventory has not loaded/)
  })
})

describe('questions that already worked', () => {
  it('still understands every suggested question in both languages', () => {
    for (const { textEn, textHi } of COPILOT_SUGGESTED_QUESTIONS) {
      for (const question of [textEn, textHi]) {
        const plan = planCopilotQuestion(question, PRODUCTS, TODAY)
        assert.notEqual(plan.intent, 'unsupported', question)
        assert.equal(plan.subject.kind, 'store', question)
        assert.notEqual(plan.period.kind, 'invalid', question)
      }
    }
  })

  it('still answers ordinary shop-wide phrasings', () => {
    for (const question of [
      'How much did I sell today?', 'What did I sell yesterday?', 'What were my total sales for last month?',
      'How much revenue did we make this week?', 'Can you tell me how much I sold today please', 'What is my profit this month?',
      'Sales last 7 days', 'what’s today’s total sales', 'आज कितना मुनाफा हुआ', 'आज मेरी कितनी बिक्री हुई?', 'कल कितनी बिक्री हुई?',
    ]) {
      const plan = planCopilotQuestion(question, PRODUCTS, TODAY)
      assert.equal(plan.subject.kind, 'store', question)
      assert.equal(plan.periods.length, 1, question)
    }
    for (const question of ['How can I increase sales?', 'Which product sold least this week?']) {
      assert.equal(planCopilotQuestion(question, PRODUCTS, TODAY).intent, 'unsupported', question)
    }
  })
})
