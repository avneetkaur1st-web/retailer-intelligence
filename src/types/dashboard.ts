import type { KpiTone } from '../components/shared/KpiCard.tsx'

export type SalesRange = '6M' | '30D' | '7D'

export type SalesCurrencyUnit = 'lakhs' | 'thousands'

export type DashboardKpiIconKey = 'revenue' | 'profit' | 'orders' | 'inventory'

export interface DashboardKpiItem {
  id: string
  label: string
  value: string
  delta: string
  deltaTone: KpiTone
  iconKey: DashboardKpiIconKey
  iconTone: KpiTone
}

export interface SalesDataPoint {
  label: string
  actual?: number
  forecast?: number
}

export interface SalesSeriesConfig {
  range: SalesRange
  subtitle: string
  ariaLabel: string
  unit: SalesCurrencyUnit
  yDomain: readonly [number, number]
  yTicks: readonly number[]
  data: readonly SalesDataPoint[]
}

export interface DeadStockHighlight {
  id: string
  productName: string
  unitsLabel: string
  unsoldDays: number
  lockedAmount: string
  aiTip: string
}

export interface AiInsightItem {
  id: string
  category: string
  tone: 'accent' | 'success' | 'warning'
  summary: string
}

export interface LowStockAlertItem {
  sku: string
  productName: string
  stockCoverLabel: string
}
