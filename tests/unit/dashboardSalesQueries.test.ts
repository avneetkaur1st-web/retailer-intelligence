// RI-022: the dashboard reads the sales of a period once. Three checks: what the
// rendered sales section asks for, that nothing else on the dashboard reads
// sales, and what one read actually sends. Made-up data only; no network.

import '../fixtures/tsxLoader.ts'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { describe, it } from 'node:test'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'

const BUSINESS = 'b0b0b0b0-0000-4000-8000-000000000001'

// The dashboard section gets a stand-in for the sales hook that records each call.
const SPY = `data:text/javascript,${encodeURIComponent(`
export function useSalesAnalytics(businessId, range) {
  globalThis.__salesReads.push({ businessId, range })
  return { status: 'loading', businessId, range, rangeProblems: [], summary: null, rows: [], asOf: null,
    incompleteReason: null, loadedCount: 0, message: null, refresh: async () => {} }
}`)}`
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith('/hooks/useSalesAnalytics.ts') && context.parentURL?.endsWith('DashboardLiveSalesSection.tsx')) {
      return { url: SPY, shortCircuit: true }
    }
    // No database client in tests.
    if (specifier.endsWith('/lib/supabase.ts')) {
      return { url: 'data:text/javascript,export const supabase = null', shortCircuit: true }
    }
    return nextResolve(specifier, context)
  },
})

const { DashboardLiveSalesSection } = await import('../../src/components/dashboard/DashboardLiveSalesSection.tsx')
const { createSalesAnalyticsController } = await import('../../src/hooks/useSalesAnalytics.ts')

describe('RI-022 dashboard sales queries', () => {
  it('asks for sales exactly once when the sales section renders', () => {
    const reads: unknown[] = []
    ;(globalThis as unknown as { __salesReads: unknown[] }).__salesReads = reads
    renderToStaticMarkup(
      h(MemoryRouter, null, h(DashboardLiveSalesSection, {
        businessId: BUSINESS, analyticsDeps: { client: null },
        lowStockPanel: null, stockValueTile: null, stockReminders: [],
      })),
    )
    assert.equal(reads.length, 1)
  })

  it('has one sales reader on the whole dashboard', () => {
    const folder = 'src/components/dashboard'
    const files = [
      'src/pages/RetailerDashboardPage.tsx',
      ...readdirSync(new URL(`../../${folder}/`, import.meta.url)).map((name) => `${folder}/${name}`),
    ]
    const readers = files.flatMap((path) =>
      [...readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8').matchAll(
        /\b(?:useSalesAnalytics|useSalesHistory|loadSalesAnalytics|fetchSalesPage|createSalesAnalyticsController)\(|from\('(?:sales|sale_items)'\)/g,
      )].map(([call]) => `${path}: ${call}`),
    )
    assert.deepEqual(readers, ['src/components/dashboard/DashboardLiveSalesSection.tsx: useSalesAnalytics('])
  })

  it('sends one read per period, without customer details, however often it is asked again', async () => {
    const requests: string[] = []
    const client = {
      from: (table: string) => {
        const query: Record<string, unknown> = {}
        let kind = ''
        query.select = (columns: string, options?: { head?: boolean }) => {
          kind = options?.head ? `count ${table}` : `rows ${table} ${columns}`
          return query
        }
        for (const name of ['eq', 'gte', 'lt', 'or', 'order', 'limit', 'ilike']) query[name] = () => query
        query.then = (resolve: (value: unknown) => void) => {
          requests.push(kind)
          resolve({ data: [], error: null, count: 0 })
        }
        return query
      },
    }
    const range = { from: '2026-11-30T18:30:00.000Z', to: '2026-12-27T18:30:00.000Z' }
    const controller = createSalesAnalyticsController({ client: client as never }, BUSINESS, range)
    const settled = () => new Promise((resolve) => setImmediate(resolve))
    // The order in which the hook's effects run on first render, then a re-render.
    for (let render = 0; render < 2; render += 1) {
      controller.setBusiness(BUSINESS)
      controller.setRange({ ...range })
    }
    await settled()
    assert.equal(controller.getSnapshot().status, 'empty')
    assert.equal(requests.length, 3, requests.join('\n'))
    assert.deepEqual(requests.filter((r) => r.startsWith('count')), ['count sales', 'count sales'])
    const [rows] = requests.filter((r) => r.startsWith('rows'))
    assert.match(rows, /^rows sales id, /)
    assert.doesNotMatch(rows, /customer|note/)
  })
})
