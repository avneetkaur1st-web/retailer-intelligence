import { plural } from './plural.ts'
// Rule-based AI Market Insights engine (MI-4).
// Calculates verified facts strictly from real business data and derives
// transparent rule-based suggestions. Never invents data or calls external AI APIs.

import { OVERPASS_RELEASE } from '../marketIntelligence/overpassProvider.ts'
import { marketCategoryLabel } from '../marketIntelligence/categories.ts'
import type { MarketCategory, MarketSearchResult } from '../marketIntelligence/types.ts'
import type { SalesAnalyticsSummary, SalesRange } from '../services/salesAnalyticsService.ts'
import type { BusinessCategory } from '../types/business.ts'
import type {
  InventoryMovementRecord,
  InventoryThresholds,
  ProductRecord,
} from '../types/inventory.ts'
import type { SaleRecord } from '../types/sales.ts'
import { assessBuyerMatch } from './buyerMatching.ts'
import {
  getIstDateString,
  IST_UTC_OFFSET,
  MAX_CUSTOM_RANGE_DAYS,
  shiftIstCalendarDate,
  toIstDateString,
} from './dashboardSalesPeriod.ts'
import { computeInventoryOverviewStats } from './inventoryAnalytics.ts'
import { evaluateStockStatus } from './inventoryStatus.ts'
import { formatPaiseInr } from './money.ts'
import { dayRange } from '../services/salesAnalyticsService.ts'

export type InsightsPeriodPreset = '7d' | '30d' | '90d' | 'custom'

export const INSIGHTS_PERIOD_OPTIONS: readonly {
  readonly value: InsightsPeriodPreset
  readonly label: string
}[] = [
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: '90d', label: 'Last 90 days' },
  { value: 'custom', label: 'Custom range' },
]

export interface InsightsPeriodWindow {
  readonly preset: InsightsPeriodPreset
  readonly label: string
  readonly days: number
  readonly current: SalesRange
  readonly previous: SalesRange
  readonly fromDate: string
  readonly toDate: string
  readonly previousFromDate: string
  readonly previousToDate: string
}

export function buildInsightsPeriodWindow(
  preset: InsightsPeriodPreset,
  nowMs: number = Date.now(),
  custom?: { readonly fromDate: string; readonly toDate: string },
): InsightsPeriodWindow | { readonly error: string } {
  const today = getIstDateString(nowMs)

  if (preset === 'custom') {
    const fromDate = custom?.fromDate.trim() ?? ''
    const toDate = custom?.toDate.trim() ?? ''
    if (!fromDate || !toDate) {
      return { error: 'Choose both a start date and an end date.' }
    }
    const startRange = dayRange(fromDate, 1, IST_UTC_OFFSET)
    const endRange = dayRange(toDate, 1, IST_UTC_OFFSET)
    if (!startRange || !endRange) {
      return { error: 'Enter valid calendar dates in YYYY-MM-DD format.' }
    }
    if (fromDate > toDate) {
      return { error: 'Start date must be on or before end date.' }
    }
    const fromMs = Date.parse(`${fromDate}T00:00:00Z`)
    const toMs = Date.parse(`${toDate}T00:00:00Z`)
    const days = Math.round((toMs - fromMs) / 86_400_000) + 1
    if (days > MAX_CUSTOM_RANGE_DAYS) {
      return { error: `Choose a range of ${MAX_CUSTOM_RANGE_DAYS} days or fewer.` }
    }
    const current = dayRange(fromDate, days, IST_UTC_OFFSET)
    const previousFromDate = shiftIstCalendarDate(fromDate, -days)
    const previousToDate = shiftIstCalendarDate(fromDate, -1)
    const previous = previousFromDate ? dayRange(previousFromDate, days, IST_UTC_OFFSET) : null
    if (!current || !previous || !previousFromDate || !previousToDate) {
      return { error: 'Could not construct an equivalent comparison period.' }
    }
    return {
      preset,
      label: `${fromDate} to ${toDate} (${days} days)`,
      days,
      current,
      previous,
      fromDate,
      toDate,
      previousFromDate,
      previousToDate,
    }
  }

  const days = preset === '7d' ? 7 : preset === '30d' ? 30 : 90
  const fromDate = shiftIstCalendarDate(today, -(days - 1))
  const previousFromDate = shiftIstCalendarDate(today, -(days * 2 - 1))
  const previousToDate = shiftIstCalendarDate(today, -days)
  if (!fromDate || !previousFromDate || !previousToDate) {
    return { error: 'Could not calculate IST reporting period.' }
  }
  const current = dayRange(fromDate, days, IST_UTC_OFFSET)
  const previous = dayRange(previousFromDate, days, IST_UTC_OFFSET)
  if (!current || !previous) {
    return { error: 'Could not construct reporting range.' }
  }
  return {
    preset,
    label: `Last ${days} days (${fromDate} to ${today})`,
    days,
    current,
    previous,
    fromDate,
    toDate: today,
    previousFromDate,
    previousToDate,
  }
}

export interface DailySalesPoint {
  readonly date: string
  readonly grossPaise: bigint
  readonly collectedPaise: bigint
  readonly saleCount: number
}

export interface ProductSalesSummary {
  readonly product: ProductRecord
  readonly unitsSold: number
}

export interface CategorySalesSummary {
  readonly category: string
  readonly unitsSold: number
  readonly productCount: number
}

export interface MarketDirectorySummary {
  readonly available: true
  readonly release: string
  readonly isIncomplete: boolean
  readonly totalBusinesses: number
  readonly buyerFitCount: number
  readonly competitorCount: number
  readonly categoryCounts: readonly { readonly category: MarketCategory; readonly label: string; readonly count: number }[]
}

export interface MarketDirectoryUnavailable {
  readonly available: false
  readonly reason: 'not_connected' | 'no_location' | 'unavailable'
  readonly message: string
}

export type MarketInsightsDirectory = MarketDirectorySummary | MarketDirectoryUnavailable

export type InsightSectionCategory = 'sales' | 'inventory' | 'business' | 'market'

export interface VerifiedFact {
  readonly id: string
  readonly category: InsightSectionCategory
  readonly title: string
  readonly detail: string
  readonly period: string
  readonly source: string
  readonly completenessNote?: string
}

export interface BusinessSuggestion {
  readonly id: string
  readonly title: string
  readonly suggestion: string
  readonly evidence: string
  readonly sourceFactId: string
}

export interface MarketInsightsReport {
  readonly period: InsightsPeriodWindow
  /** Active products tagged Sample; they are included in every figure. */
  readonly sampleProductCount: number
  readonly verifiedProductCount: number
  readonly missingCostCount: number
  readonly missingCostSalesCount: number
  readonly salesAvailable: boolean
  readonly previousSalesAvailable: boolean
  readonly movementsAvailable: boolean
  readonly movementsCapped: boolean
  readonly grossSalesPaise: bigint | null
  readonly collectedSalesPaise: bigint | null
  readonly unpaidKhataPaise: bigint | null
  readonly grossProfitPaise: bigint | null
  readonly costDataMissing: boolean
  readonly saleCount: number
  readonly previousSaleCount: number | null
  readonly revenueDeltaPaise: bigint | null
  readonly dailyTrend: readonly DailySalesPoint[]
  readonly bestSellingProducts: readonly ProductSalesSummary[]
  readonly categorySales: readonly CategorySalesSummary[]
  readonly fastMovingProducts: readonly ProductSalesSummary[]
  readonly slowMovingProducts: readonly ProductRecord[]
  readonly noRecentSalesProducts: readonly ProductRecord[]
  readonly lowStockProducts: readonly ProductRecord[]
  readonly verifiedInventoryCostValue: number | null
  readonly verifiedInventoryRetailValue: number | null
  readonly marketDirectory: MarketInsightsDirectory
  readonly verifiedFacts: readonly VerifiedFact[]
  readonly suggestions: readonly BusinessSuggestion[]
}

export interface BuildMarketInsightsInput {
  readonly period: InsightsPeriodWindow
  readonly currentSales: SalesAnalyticsSummary | null
  readonly currentSalesRows: readonly SaleRecord[]
  readonly currentSalesComplete: boolean
  readonly previousSales: SalesAnalyticsSummary | null
  readonly previousSalesComplete: boolean
  readonly products: readonly ProductRecord[]
  readonly thresholds: InventoryThresholds
  readonly saleMovements: readonly InventoryMovementRecord[]
  readonly movementsAvailable?: boolean
  readonly movementsCapped?: boolean
  readonly ownKind: BusinessCategory | undefined
  readonly marketResult: MarketSearchResult | null
  readonly hasLocation: boolean
}

function formatRupeesFromPaise(paise: bigint): string {
  return formatPaiseInr(paise)
}

function buildDailyTrend(rows: readonly SaleRecord[]): DailySalesPoint[] {
  const byDay = new Map<string, { gross: bigint; collected: bigint; count: number }>()
  for (const row of rows) {
    const ms = Date.parse(row.createdAt)
    const day = Number.isFinite(ms) ? toIstDateString(ms) : null
    if (!day) continue
    const prev = byDay.get(day) ?? { gross: 0n, collected: 0n, count: 0 }
    byDay.set(day, {
      gross: prev.gross + row.totalPaise,
      collected: prev.collected + row.amountPaidPaise,
      count: prev.count + 1,
    })
  }
  return [...byDay.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, data]) => ({
      date,
      grossPaise: data.gross,
      collectedPaise: data.collected,
      saleCount: data.count,
    }))
}

function summarizeMarketDirectory(
  marketResult: MarketSearchResult | null,
  hasLocation: boolean,
  ownKind: BusinessCategory | undefined,
): MarketInsightsDirectory {
  if (!hasLocation) {
    return {
      available: false,
      reason: 'no_location',
      message: 'Confirm your shop location on Potential Buyers or Potential Competitors to summarize nearby public listings.',
    }
  }
  if (!marketResult) {
    return {
      available: false,
      reason: 'unavailable',
      message: 'Public market directory data has not been loaded yet.',
    }
  }
  if (marketResult.status === 'unavailable') {
    return {
      available: false,
      reason: marketResult.reason === 'not_connected' ? 'not_connected' : 'unavailable',
      message:
        marketResult.reason === 'not_connected'
          ? 'Market data is not available yet because no public dataset host is connected.'
          : 'Public market directory data is currently unavailable.',
    }
  }

  const counts = new Map<MarketCategory, number>()
  let buyerFitCount = 0
  let competitorCount = 0

  for (const { business } of marketResult.businesses) {
    counts.set(business.category, (counts.get(business.category) ?? 0) + 1)
    if (assessBuyerMatch(ownKind, business).fit === 'possible_fit') {
      buyerFitCount += 1
    }
    if (business.category === 'shopping' && (!ownKind || business.shopKind === ownKind)) {
      competitorCount += 1
    }
  }

  const categoryCounts = [...counts.entries()]
    .map(([category, count]) => ({ category, label: marketCategoryLabel(category), count }))
    .sort((a, b) => b.count - a.count)

  return {
    available: true,
    release: marketResult.release,
    isIncomplete: marketResult.status === 'incomplete',
    totalBusinesses: marketResult.businesses.length,
    buyerFitCount,
    competitorCount,
    categoryCounts,
  }
}

/** Distance used for the directory summary. */
export const INSIGHTS_RADIUS_KM = 10

export function marketSourceLabel(release: string): string {
  return release === OVERPASS_RELEASE
    ? 'OpenStreetMap contributors (Overpass API)'
    : 'Sanitized public Overture Maps Places dataset'
}

export function buildMarketInsightsReport(input: BuildMarketInsightsInput): MarketInsightsReport {
  const {
    period,
    currentSales,
    currentSalesRows,
    currentSalesComplete,
    previousSales,
    previousSalesComplete,
    products,
    thresholds,
    saleMovements,
    movementsAvailable = true,
    movementsCapped = false,
    ownKind,
    marketResult,
    hasLocation,
  } = input

  // The same active products as Dashboard, Inventory and Co-Pilot. The Sample
  // tag is a label, not a reason to drop a product.
  const verifiedProducts = products
  const activeProducts = verifiedProducts.filter((p) => p.isActive)
  const sampleProductCount = activeProducts.filter((p) => p.isSampleData).length
  const missingCostProducts = activeProducts.filter((p) => !Number.isFinite(p.unitCost) || p.unitCost <= 0)
  const missingCostCount = missingCostProducts.length

  const salesAvailable = currentSalesComplete && currentSales !== null
  const previousSalesAvailable = previousSalesComplete && previousSales !== null

  const grossSalesPaise = salesAvailable ? currentSales.revenuePaise : null
  const collectedSalesPaise = salesAvailable ? currentSales.collectedPaise : null
  const unpaidKhataPaise = salesAvailable ? currentSales.unpaidKhataPaise : null
  const missingCostSalesCount = salesAvailable
    ? currentSalesRows.filter((row) => row.totalPaise > 0n && row.totalCostPaise <= 0n).length
    : 0
  const costDataMissing =
    salesAvailable &&
    (missingCostSalesCount > 0 || (currentSales.revenuePaise > 0n && currentSales.costPaise <= 0n))
  const grossProfitPaise =
    salesAvailable && !costDataMissing ? currentSales.grossProfitPaise : null
  const saleCount = salesAvailable ? currentSales.saleCount : 0
  const previousSaleCount = previousSalesAvailable ? previousSales.saleCount : null
  const revenueDeltaPaise =
    salesAvailable && previousSalesAvailable ? currentSales.revenuePaise - previousSales.revenuePaise : null
  const dailyTrend = salesAvailable ? buildDailyTrend(currentSalesRows) : []

  // Product-level verified sale and customer-return movements.
  const productById = new Map(activeProducts.map((p) => [p.id, p]))
  const grossSoldByProduct = new Map<string, number>()
  const returnedByProduct = new Map<string, number>()

  if (movementsAvailable) {
    for (const mv of saleMovements) {
      if (!productById.has(mv.productId)) continue
      if (mv.movementType === 'sale' && mv.quantityDelta < 0) {
        grossSoldByProduct.set(
          mv.productId,
          (grossSoldByProduct.get(mv.productId) ?? 0) + Math.abs(mv.quantityDelta),
        )
      } else if (mv.movementType === 'return' && mv.quantityDelta > 0) {
        returnedByProduct.set(
          mv.productId,
          (returnedByProduct.get(mv.productId) ?? 0) + mv.quantityDelta,
        )
      }
    }
  }

  const unitsByProduct = new Map<string, number>()
  let totalReturnedUnits = 0
  if (movementsAvailable) {
    for (const [id, grossUnits] of grossSoldByProduct.entries()) {
      const returnedUnits = returnedByProduct.get(id) ?? 0
      totalReturnedUnits += returnedUnits
      const netUnits = Math.max(0, Math.round((grossUnits - returnedUnits) * 1000) / 1000)
      if (netUnits > 0) unitsByProduct.set(id, netUnits)
    }
  }

  const productSales: ProductSalesSummary[] = [...unitsByProduct.entries()]
    .map(([id, unitsSold]) => ({ product: productById.get(id)!, unitsSold }))
    .sort((a, b) => b.unitsSold - a.unitsSold)

  const bestSellingProducts = movementsAvailable ? productSales.slice(0, 5) : []
  const fastMovingProducts =
    movementsAvailable && !movementsCapped
      ? productSales.filter((entry) => entry.unitsSold >= 5).slice(0, 5)
      : []

  const categoryAgg = new Map<string, { unitsSold: number; products: Set<string> }>()
  if (movementsAvailable && !movementsCapped) {
    for (const entry of productSales) {
      const cat = entry.product.category.trim() || 'Uncategorized'
      const prev = categoryAgg.get(cat) ?? { unitsSold: 0, products: new Set<string>() }
      prev.unitsSold += entry.unitsSold
      prev.products.add(entry.product.id)
      categoryAgg.set(cat, prev)
    }
  }
  const categorySales: CategorySalesSummary[] = [...categoryAgg.entries()]
    .map(([category, data]) => ({ category, unitsSold: data.unitsSold, productCount: data.products.size }))
    .sort((a, b) => b.unitsSold - a.unitsSold)

  const slowMovingProducts = activeProducts.filter(
    (p) =>
      p.currentStock > 0 &&
      p.agingSource === 'verified_sale' &&
      p.unsoldDays >= thresholds.deadStockMinDaysUnsold,
  )
  const noRecentSalesProducts =
    movementsAvailable && !movementsCapped
      ? activeProducts.filter((p) => p.currentStock > 0 && !grossSoldByProduct.has(p.id))
      : []
  const lowStockProducts = activeProducts.filter(
    (p) => evaluateStockStatus(p, thresholds) === 'low_stock',
  )

  const hasCostForInventory = activeProducts.length > 0 && missingCostCount < activeProducts.length
  const overview = activeProducts.length > 0 ? computeInventoryOverviewStats(verifiedProducts, thresholds) : null
  const verifiedInventoryCostValue =
    overview && hasCostForInventory ? overview.totalCostValue : null
  const verifiedInventoryRetailValue = overview ? overview.potentialRetailValue : null

  const marketDirectory = summarizeMarketDirectory(marketResult, hasLocation, ownKind)

  // Build clearly separated Verified Facts and Business Suggestions.
  const verifiedFacts: VerifiedFact[] = []
  const suggestions: BusinessSuggestion[] = []

  if (salesAvailable && grossSalesPaise !== null && collectedSalesPaise !== null && unpaidKhataPaise !== null) {
    verifiedFacts.push({
      id: 'fact-sales-totals',
      category: 'sales',
      title: 'Verified sales and collections',
      detail: `${saleCount.toLocaleString('en-IN')} verified ${saleCount === 1 ? 'sale' : 'sales'} recorded: ${formatRupeesFromPaise(grossSalesPaise)} gross billed, ${formatRupeesFromPaise(collectedSalesPaise)} collected, and ${formatRupeesFromPaise(unpaidKhataPaise)} unpaid Khata.`,
      period: period.label,
      source: 'Verified POS sales records',
    })

    if (grossProfitPaise !== null) {
      verifiedFacts.push({
        id: 'fact-gross-profit',
        category: 'business',
        title: 'Verified gross profit',
        detail: `Verified gross profit is ${formatRupeesFromPaise(grossProfitPaise)} (gross sales minus recorded cost snapshots of ${formatRupeesFromPaise(currentSales!.costPaise)}).`,
        period: period.label,
        source: 'Verified POS sales cost snapshots',
      })
    } else if (costDataMissing) {
      verifiedFacts.push({
        id: 'fact-cost-missing',
        category: 'business',
        title: 'Gross profit unavailable (incomplete cost snapshots)',
        detail:
          missingCostSalesCount > 0
            ? `${missingCostSalesCount} of ${saleCount} verified ${saleCount === 1 ? 'sale' : 'sales'} had missing or zero cost snapshots, so verified gross profit is not shown.`
            : 'Sales were recorded, but cost snapshots are zero or missing, so verified gross profit is not estimated.',
        period: period.label,
        source: 'Verified POS sales records',
        completenessNote: 'Add unit costs to products to enable verified gross profit.',
      })
    }

    if (previousSalesAvailable && revenueDeltaPaise !== null && previousSaleCount !== null) {
      const direction = revenueDeltaPaise > 0n ? 'higher than' : revenueDeltaPaise < 0n ? 'lower than' : 'the same as'
      const absDelta = revenueDeltaPaise < 0n ? -revenueDeltaPaise : revenueDeltaPaise
      verifiedFacts.push({
        id: 'fact-period-comparison',
        category: 'sales',
        title: 'Equivalent-period comparison',
        detail:
          revenueDeltaPaise === 0n
            ? `Gross billed sales (${formatRupeesFromPaise(grossSalesPaise)}) matched the previous ${period.days}-day period.`
            : `Gross billed sales were ${formatRupeesFromPaise(absDelta)} ${direction} the previous ${period.days}-day period (${plural(previousSaleCount, 'sale')}).`,
        period: `${period.fromDate}–${period.toDate} vs ${period.previousFromDate}–${period.previousToDate}`,
        source: 'Verified POS sales records',
      })

      if (revenueDeltaPaise < 0n && saleCount > 0) {
        suggestions.push({
          id: 'sug-review-decline',
          title: 'Review items behind lower period sales',
          suggestion: `Compare top-selling and slow-moving products from ${period.fromDate} to ${period.toDate} to see whether stockouts or lower demand caused the ${formatRupeesFromPaise(absDelta)} drop.`,
          evidence: `Gross sales were ${formatRupeesFromPaise(absDelta)} lower than the previous ${period.days}-day period.`,
          sourceFactId: 'fact-period-comparison',
        })
      }
    }

    if (unpaidKhataPaise > 0n) {
      suggestions.push({
        id: 'sug-khata-followup',
        title: 'Review unpaid Khata balances',
        suggestion: 'Check outstanding credit invoices and follow up on overdue Khata collections to improve net cash collected.',
        evidence: `${formatRupeesFromPaise(unpaidKhataPaise)} of gross billed sales in this period remains unpaid Khata.`,
        sourceFactId: 'fact-sales-totals',
      })
    }
  }

  if (bestSellingProducts.length > 0 && movementsAvailable) {
    const top = bestSellingProducts[0]!
    const notes: string[] = []
    if (totalReturnedUnits > 0) {
      notes.push('Customer return movements in this period were subtracted from gross units sold.')
    }
    if (movementsCapped) {
      notes.push('Incomplete: movement history was capped at 500 recent entries.')
    }
    verifiedFacts.push({
      id: 'fact-best-sellers',
      category: 'sales',
      title: movementsCapped ? 'Top-selling products (incomplete movement sample)' : 'Top-selling verified products',
      detail: `${top.product.productName} led net unit sales with ${top.unitsSold.toLocaleString('en-IN')} ${top.product.unitLabel} sold${bestSellingProducts.length > 1 ? ` across ${bestSellingProducts.length} top products` : ''}.`,
      period: period.label,
      source: 'Verified sale and customer-return stock movements',
      completenessNote: notes.length ? notes.join(' ') : undefined,
    })
  }

  if (activeProducts.length > 0) {
    if (lowStockProducts.length > 0) {
      verifiedFacts.push({
        id: 'fact-low-stock',
        category: 'inventory',
        title: 'Low-stock products',
        detail: `${lowStockProducts.length} active ${lowStockProducts.length === 1 ? 'product is' : 'products are'} at or below reorder threshold (e.g. ${lowStockProducts.slice(0, 3).map((p) => p.productName).join(', ')}).`,
        period: 'Current inventory snapshot',
        source: 'Verified inventory catalog',
      })

      suggestions.push({
        id: 'sug-low-stock-reorder',
        title: 'Review reorder quantities for low-stock items',
        suggestion: `Check current stock and reorder thresholds for ${lowStockProducts.slice(0, 3).map((p) => p.productName).join(', ')}.`,
        evidence: `${lowStockProducts.length} active ${lowStockProducts.length === 1 ? 'product is' : 'products are'} currently at or below reorder threshold.`,
        sourceFactId: 'fact-low-stock',
      })
    }

    if (slowMovingProducts.length > 0) {
      verifiedFacts.push({
        id: 'fact-slow-moving',
        category: 'inventory',
        title: 'Slow-moving products (verified sale aging)',
        detail: `${slowMovingProducts.length} active ${slowMovingProducts.length === 1 ? 'product has' : 'products have'} not sold in ${thresholds.deadStockMinDaysUnsold}+ days based on verified POS sales.`,
        period: `As of ${period.toDate}`,
        source: 'Verified inventory & POS sale aging',
      })

      suggestions.push({
        id: 'sug-slow-moving',
        title: 'Review pricing or reorder quantities for slow-moving stock',
        suggestion: `Consider reducing future reorders or running clearance offers for ${slowMovingProducts.slice(0, 3).map((p) => p.productName).join(', ')}.`,
        evidence: `${slowMovingProducts.length} ${slowMovingProducts.length === 1 ? 'item has' : 'items have'} had no verified POS sales for ${thresholds.deadStockMinDaysUnsold}+ days.`,
        sourceFactId: 'fact-slow-moving',
      })
    }

    if (missingCostCount > 0) {
      verifiedFacts.push({
        id: 'fact-missing-unit-cost',
        category: 'inventory',
        title: 'Products with missing unit cost',
        detail: `${missingCostCount} active ${missingCostCount === 1 ? 'product has' : 'products have'} missing or zero unit cost, so exact inventory cost valuation is incomplete.`,
        period: 'Current inventory snapshot',
        source: 'Verified inventory catalog',
        completenessNote: 'Missing unit costs are not treated as zero profit cost.',
      })
    }
  }

  if (marketDirectory.available) {
    verifiedFacts.push({
      id: 'fact-market-directory',
      category: 'market',
      title: 'Nearby public business directory summary',
      detail: `${marketDirectory.isIncomplete ? 'At least ' : ''}${marketDirectory.totalBusinesses.toLocaleString('en-IN')} listed businesses within ${INSIGHTS_RADIUS_KM} km of your shop (${plural(marketDirectory.buyerFitCount, 'possible buyer fit')}, ${plural(marketDirectory.competitorCount, 'same-category shop')}). Directory counts do not measure demand, revenue, or footfall.`,
      period: marketDirectory.release === OVERPASS_RELEASE ? 'Current public listings' : `Dataset release ${marketDirectory.release}`,
      source: marketSourceLabel(marketDirectory.release),
      completenessNote: marketDirectory.isIncomplete
        ? 'The listing is capped or partly unavailable, so these counts are minimums.'
        : undefined,
    })
  }

  return {
    period,
    sampleProductCount,
    verifiedProductCount: activeProducts.length,
    missingCostCount,
    missingCostSalesCount,
    salesAvailable,
    previousSalesAvailable,
    movementsAvailable,
    movementsCapped,
    grossSalesPaise,
    collectedSalesPaise,
    unpaidKhataPaise,
    grossProfitPaise,
    costDataMissing,
    saleCount,
    previousSaleCount,
    revenueDeltaPaise,
    dailyTrend,
    bestSellingProducts,
    categorySales,
    fastMovingProducts,
    slowMovingProducts,
    noRecentSalesProducts,
    lowStockProducts,
    verifiedInventoryCostValue,
    verifiedInventoryRetailValue,
    marketDirectory,
    verifiedFacts,
    suggestions,
  }
}
