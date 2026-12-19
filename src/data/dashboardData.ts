import type { SegmentedOption } from '../components/ui/SegmentedToggle.tsx'
import type {
  AiInsightItem,
  DashboardKpiItem,
  DeadStockHighlight,
  LowStockAlertItem,
  SalesRange,
  SalesSeriesConfig,
} from '../types/dashboard.ts'

/**
 * Fictional illustrative demo dataset for "Shree Ganesh Supermart" (Pune, MH).
 * All revenue, profit, forecast, supplier price, and AI figures below are
 * sample frontend demo data and do not represent live POS or real market feeds.
 */

export const DASHBOARD_DEMO_NOTICE =
  'Illustrative Demo Data — Revenue, AI forecasts, market trends, and supplier alerts shown for Shree Ganesh Supermart are fictional sample figures.'

export const DASHBOARD_KPIS: readonly DashboardKpiItem[] = [
  {
    id: 'monthly-revenue',
    label: 'Monthly Revenue',
    value: '₹14,82,400',
    delta: '+18.4%',
    deltaTone: 'success',
    iconKey: 'revenue',
    iconTone: 'accent',
  },
  {
    id: 'net-profit',
    label: 'Net Profit',
    value: '₹3,18,720',
    delta: '21.5% margin',
    deltaTone: 'success',
    iconKey: 'profit',
    iconTone: 'success',
  },
  {
    id: 'total-orders',
    label: 'Total Orders',
    value: '4,290',
    delta: '+11.2%',
    deltaTone: 'success',
    iconKey: 'orders',
    iconTone: 'electric-blue',
  },
  {
    id: 'inventory-value',
    label: 'Inventory Value',
    value: '₹28,45,000',
    delta: '1,420 SKUs',
    deltaTone: 'default',
    iconKey: 'inventory',
    iconTone: 'warning',
  },
]

export const SALES_RANGE_OPTIONS: readonly SegmentedOption<SalesRange>[] = [
  { value: '6M', label: '6M' },
  { value: '30D', label: '30D' },
  { value: '7D', label: '7D' },
]

export const SALES_SERIES_BY_RANGE: Record<SalesRange, SalesSeriesConfig> = {
  '6M': {
    range: '6M',
    subtitle: 'Actual POS revenue vs. AI seasonal forecast (₹ Lakhs • Demo data)',
    ariaLabel: 'Sales performance over 6 months from July to December (demo data)',
    unit: 'lakhs',
    yDomain: [4, 16],
    yTicks: [4, 8, 12, 16],
    data: [
      { label: 'Jul', actual: 6.8 },
      { label: 'Aug', actual: 8.1 },
      { label: 'Sep', actual: 9.6 },
      { label: 'Oct', actual: 11.9, forecast: 11.9 },
      { label: 'Nov', actual: 13.2, forecast: 13.8 },
      { label: 'Dec', actual: 14.82, forecast: 15.6 },
    ],
  },
  '30D': {
    range: '30D',
    subtitle: 'Weekly POS revenue vs. AI 30-day forecast (₹ Lakhs • Demo data)',
    ariaLabel: 'Weekly sales performance over 30 days (demo data)',
    unit: 'lakhs',
    yDomain: [2.5, 5],
    yTicks: [2.5, 3.5, 4.5, 5],
    data: [
      { label: 'Wk 1', actual: 3.15 },
      { label: 'Wk 2', actual: 3.48 },
      { label: 'Wk 3', actual: 3.92, forecast: 3.92 },
      { label: 'Wk 4', actual: 4.27, forecast: 4.45 },
      { label: 'Next Wk', forecast: 4.68 },
    ],
  },
  '7D': {
    range: '7D',
    subtitle: 'Daily POS revenue vs. AI 7-day forecast (₹ Thousands • Demo data)',
    ariaLabel: 'Daily sales performance over 7 days (demo data)',
    unit: 'thousands',
    yDomain: [30, 75],
    yTicks: [30, 45, 60, 75],
    data: [
      { label: 'Mon', actual: 41.2 },
      { label: 'Tue', actual: 39.8 },
      { label: 'Wed', actual: 44.5 },
      { label: 'Thu', actual: 47.0, forecast: 47.0 },
      { label: 'Fri', actual: 58.4, forecast: 56.2 },
      { label: 'Sat', actual: 66.8, forecast: 64.5 },
      { label: 'Sun', actual: 64.1, forecast: 67.0 },
    ],
  },
}

export const DEAD_STOCK_SUMMARY_TEXT =
  '₹1,42,800 capital locked in 18 SKUs with zero movement over 60+ days (demo figures)'

export const DEAD_STOCK_HIGHLIGHTS: readonly DeadStockHighlight[] = [
  {
    id: 'ds-mithai',
    productName: "Haldiram's Royal Mithai 1kg",
    unitsLabel: '64 units',
    unsoldDays: 92,
    lockedAmount: '₹48,600',
    aiTip:
      'Demo AI Tip: Bundle with ₹500+ grocery bills at 15% off to recover ~₹41,300 within 10 days.',
  },
  {
    id: 'ds-honey',
    productName: 'Patanjali Honey Twin Pack 500g',
    unitsLabel: '82 units',
    unsoldDays: 74,
    lockedAmount: '₹34,440',
    aiTip:
      'Demo AI Tip: Move to checkout counter end-cap or return 40 units to distributor under credit note.',
  },
]

export const AI_BUSINESS_INSIGHTS: readonly AiInsightItem[] = [
  {
    id: 'insight-margin',
    category: 'Margin Opportunity (Demo)',
    tone: 'accent',
    summary:
      'Dairy & Cold Beverages grew +34% on Fri–Sun. Increasing chilled stock by 25% could add ~₹28,000 weekly profit.',
  },
  {
    id: 'insight-cashflow',
    category: 'Cashflow Signal (Demo)',
    tone: 'success',
    summary:
      'UPI share reached 68% of orders. Instant settlement reduced the sample working capital cycle by 3.2 days.',
  },
  {
    id: 'insight-supplier',
    category: 'Supplier Alert (Demo)',
    tone: 'warning',
    summary:
      'Illustrative mandi trend: edible oil wholesale rate dipped 4.1% in Pune. Evaluate locking 15-day inventory.',
  },
]

export const LOW_STOCK_TOTAL_BADGE = '54 SKUs'

export const LOW_STOCK_ALERTS: readonly LowStockAlertItem[] = [
  {
    sku: 'SKU-FMCG-104',
    productName: 'Fortune Sunlite Oil 1L',
    stockCoverLabel: '14 units left • 2 days cover',
  },
  {
    sku: 'SKU-DRY-208',
    productName: 'Amul Pasteurised Butter 500g',
    stockCoverLabel: '9 units left • 1 day cover',
  },
  {
    sku: 'SKU-FMCG-012',
    productName: 'Aashirvaad Shudh Atta 10kg',
    stockCoverLabel: '11 bags left • 2 days cover',
  },
  {
    sku: 'SKU-HOM-302',
    productName: 'Surf Excel Matic Top Load 2kg',
    stockCoverLabel: '7 packs left • 3 days cover',
  },
]
