// Reads what one Co-Pilot question needs: the verified totals of a period and,
// for rankings, that period's sale lines. Read-only; every query is filtered by
// business_id on top of row-level security. No customer field is returned to the
// Co-Pilot, and database error text is never passed on.

import { dayRange, loadSalesAnalytics, type SalesAnalyticsClient } from './salesAnalyticsService.ts'
import type { CopilotPeriodSales, CopilotProductSales } from '../types/copilot.ts'
import { IST_UTC_OFFSET } from '../utils/dashboardSalesPeriod.ts'
import { parseMoneyToPaise, parseQuantityToMilli } from '../utils/money.ts'

export const SALE_LINE_PAGE_SIZE = 1000
export const SALE_LINE_ROW_CAP = 20_000
const LINE_COLUMNS = 'id, product_id, product_name_snapshot, unit_label_snapshot, quantity, line_total, line_cost'

interface LineQuery extends PromiseLike<{ readonly data: unknown; readonly error: unknown }> {
  eq(column: string, value: string): LineQuery
  gte(column: string, value: string): LineQuery
  lt(column: string, value: string): LineQuery
  order(column: string, options: { ascending: boolean }): LineQuery
  range(from: number, to: number): LineQuery
}

export interface SaleLineClient {
  from(table: 'sale_items'): { select(columns: string): LineQuery }
}

/** Units sold per product, most first. null when not every line could be read. */
export async function loadProductSales(
  client: SaleLineClient,
  businessId: string,
  from: string,
  to: string,
): Promise<readonly CopilotProductSales[] | null> {
  const totals = new Map<
    string,
    { name: string; unit: string; milli: bigint; revenue: bigint | null; cost: bigint | null }
  >()
  const money = (value: unknown) => {
    if (typeof value !== 'string' && typeof value !== 'number') return null
    const parsed = parseMoneyToPaise(value)
    return parsed.ok ? parsed.value : null
  }
  const add = (a: bigint | null, b: bigint | null) => (a === null || b === null ? null : a + b)
  for (let offset = 0; offset < SALE_LINE_ROW_CAP; offset += SALE_LINE_PAGE_SIZE) {
    let response: { readonly data: unknown; readonly error: unknown }
    try {
      response = await client
        .from('sale_items')
        .select(LINE_COLUMNS)
        .eq('business_id', businessId)
        .gte('created_at', from)
        .lt('created_at', to)
        .order('id', { ascending: true })
        .range(offset, offset + SALE_LINE_PAGE_SIZE - 1)
    } catch {
      return null
    }
    if (response.error || !Array.isArray(response.data)) return null
    for (const row of response.data as Record<string, unknown>[]) {
      const quantity = parseQuantityToMilli(row.quantity as string | number)
      if (!quantity.ok || typeof row.product_id !== 'string') return null
      const current = totals.get(row.product_id)
      if (current) {
        current.milli += quantity.value
        current.revenue = add(current.revenue, money(row.line_total))
        current.cost = add(current.cost, money(row.line_cost))
      } else {
        totals.set(row.product_id, {
          name: String(row.product_name_snapshot ?? ''),
          unit: String(row.unit_label_snapshot ?? ''),
          milli: quantity.value,
          revenue: money(row.line_total),
          cost: money(row.line_cost),
        })
      }
    }
    if (response.data.length < SALE_LINE_PAGE_SIZE) {
      return [...totals.entries()]
        .sort(([, a], [, b]) => (a.milli === b.milli ? a.name.localeCompare(b.name) : a.milli > b.milli ? -1 : 1))
        .map(([productId, item]) => ({
          productId,
          productName: item.name,
          unitLabel: item.unit,
          quantityMilli: item.milli,
          revenuePaise: item.revenue,
          costPaise: item.cost,
        }))
    }
  }
  return null
}

export async function loadCopilotPeriodSales(
  client: SalesAnalyticsClient | null,
  businessId: string,
  fromDate: string,
  toDate: string,
  withProducts: boolean,
): Promise<CopilotPeriodSales> {
  const unavailable = (error: string): CopilotPeriodSales => ({ fromDate, toDate, status: 'unavailable', error })
  const days = (Date.parse(`${toDate}T00:00:00Z`) - Date.parse(`${fromDate}T00:00:00Z`)) / 86_400_000 + 1
  const range = dayRange(fromDate, days, IST_UTC_OFFSET)
  if (!client || !range) return unavailable('Sales cannot be loaded right now.')

  const result = await loadSalesAnalytics(client, businessId, range)
  if (result.status !== 'complete') {
    return unavailable(result.error ?? 'Sales totals could not be loaded.')
  }
  let products: readonly CopilotProductSales[] | null = null
  if (withProducts) {
    products = await loadProductSales(client as unknown as SaleLineClient, businessId, range.from, range.to)
    if (products === null) return unavailable('Some sale lines could not be loaded, so no ranking is shown.')
  }
  const { summary } = result
  return {
    fromDate,
    toDate,
    status: 'ready',
    saleCount: summary.saleCount,
    totalRevenuePaise: summary.revenuePaise,
    paidAmountPaise: summary.collectedPaise,
    creditAmountPaise: summary.unpaidKhataPaise,
    grossProfitPaise: summary.grossProfitPaise,
    products,
  }
}
