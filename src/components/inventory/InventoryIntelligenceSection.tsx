import {
  Activity,
  AlertTriangle,
  ArchiveX,
  BarChart3,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Loader2,
  PackageCheck,
  RefreshCw,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import type {
  CategoryInventoryBreakdown,
  DeadStockProductSummary,
  FullMovementType,
  InventoryInsightRecord,
  InventoryMovementRecord,
  InventoryMovementSummary,
  InventoryOverviewStats,
  InventoryThresholds,
  ProductRecord,
  RuleInsightTone,
  SmartReorderRecommendation,
} from '../../types/inventory.ts'
import { formatInr, formatMarginPercent } from '../../utils/formatCurrency.ts'
import { KpiCard } from '../shared/KpiCard.tsx'
import { Badge, type BadgeVariant } from '../ui/Badge.tsx'
import { Button } from '../ui/Button.tsx'
import { StatusBanner } from '../ui/StatusBanner.tsx'
import { CategoryValuationChart } from './CategoryValuationChart.tsx'

export interface InventoryIntelligenceSectionProps {
  readonly overview: InventoryOverviewStats
  readonly categories: readonly CategoryInventoryBreakdown[]
  readonly recommendations: readonly SmartReorderRecommendation[]
  readonly topDeadStock: readonly DeadStockProductSummary[]
  readonly insights: readonly InventoryInsightRecord[]
  readonly movementSummary: InventoryMovementSummary
  readonly movements: readonly InventoryMovementRecord[]
  readonly products: readonly ProductRecord[]
  readonly thresholds: InventoryThresholds
  readonly isMovementsLoading: boolean
  readonly movementsError: string | null
  readonly onRetryMovements: () => Promise<void>
  readonly queueingProductId: string | null
  readonly onQueueReorder: (
    item: ProductRecord,
    suggestedQuantityOverride?: number,
  ) => Promise<{ error: string | null }>
  readonly onInspectProduct: (item: ProductRecord) => void
  readonly onOpenReorderQueue: (focusProduct: ProductRecord | null) => void
}

const INSIGHT_TONE_BADGE: Record<RuleInsightTone, BadgeVariant> = {
  accent: 'accent',
  success: 'success',
  warning: 'warning',
  error: 'error',
}

// Movement types added by migrations 016 to 018 (recipes, production, wastage and corrections).
type ProductionMovementType =
  | 'production_output'
  | 'production_consumption'
  | 'production_wastage'
  | 'production_correction'
  | 'production_reversal'

const MOVEMENT_TYPE_META: Record<
  FullMovementType | ProductionMovementType,
  { readonly label: string; readonly variant: BadgeVariant }
> = {
  initial_import: { label: 'Initial Import', variant: 'neutral' },
  import_overwrite: { label: 'Import Overwrite', variant: 'neutral' },
  restock: { label: 'Restock', variant: 'success' },
  manual_adjustment: { label: 'Adjustment', variant: 'accent' },
  sale: { label: 'Sale', variant: 'accent' },
  return: { label: 'Return', variant: 'success' },
  shrinkage: { label: 'Shrinkage', variant: 'error' },
  production_output: { label: 'Produced', variant: 'success' },
  production_consumption: { label: 'Used in Production', variant: 'accent' },
  production_wastage: { label: 'Wasted in Production', variant: 'warning' },
  production_correction: { label: 'Production Correction', variant: 'neutral' },
  production_reversal: { label: 'Production Reversal', variant: 'neutral' },
}

function formatShortTimestamp(isoString: string): string {
  const date = new Date(isoString)
  if (Number.isNaN(date.getTime())) return isoString
  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function formatAgingSourceLabel(source: ProductRecord['agingSource']): string {
  if (source === 'verified_sale') return 'Verified Sale'
  if (source === 'imported_estimate') return 'Imported Estimate'
  return 'Stock Baseline'
}

export function InventoryIntelligenceSection({
  overview,
  categories,
  recommendations,
  topDeadStock,
  insights,
  movementSummary,
  movements,
  products,
  thresholds,
  isMovementsLoading,
  movementsError,
  onRetryMovements,
  queueingProductId,
  onQueueReorder,
  onInspectProduct,
  onOpenReorderQueue,
}: InventoryIntelligenceSectionProps) {
  const [isExpanded, setIsExpanded] = useState(true)

  const productById = useMemo(() => {
    const map = new Map<string, ProductRecord>()
    for (const item of products) {
      map.set(item.id, item)
    }
    return map
  }, [products])

  const healthTotal = Math.max(1, overview.totalSkus)
  const healthyPct = Math.round((overview.healthyCount / healthTotal) * 100)
  const lowPct = Math.round((overview.lowStockCount / healthTotal) * 100)
  const deadPct = Math.max(0, 100 - healthyPct - lowPct)

  const recentMovements = useMemo(() => movements.slice(0, 8), [movements])

  return (
    <section
      aria-label="Inventory Intelligence"
      className="rounded-md bg-surface-container border border-outline-variant p-gutter-lg flex flex-col gap-gutter-lg"
    >
      {/* Section Header */}
      <header className="flex flex-wrap items-start justify-between gap-gutter-md">
        <div className="min-w-0 flex flex-col gap-gutter-xs">
          <div className="flex flex-wrap items-center gap-gutter-sm">
            <h2 className="font-title text-title-lg text-on-surface">
              Inventory Intelligence
            </h2>
            <Badge variant="accent">Rule-Based Live Analytics</Badge>
          </div>
          <p className="font-body text-body-md text-on-surface-variant">
            Deterministic stock valuation, category health, threshold reorder
            deficits, aging-source tracking, and audited stock movements. No
            sales velocity or AI forecasts are simulated here.
          </p>
        </div>

        <Button
          variant="secondary"
          size="sm"
          leftIcon={
            isExpanded ? (
              <ChevronUp className="w-4 h-4" />
            ) : (
              <ChevronDown className="w-4 h-4" />
            )
          }
          onClick={() => setIsExpanded((prev) => !prev)}
          aria-expanded={isExpanded}
        >
          {isExpanded ? 'Hide Intelligence' : 'Show Intelligence'}
        </Button>
      </header>

      {!isExpanded ? null : (
        <div className="flex flex-col gap-gutter-lg">
          {/* 1. Valuation & Margin Metrics */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-gutter-md items-stretch">
            <KpiCard
              density="compact"
              surfaceTone="low"
              label="Inventory Cost Value"
              value={formatInr(overview.totalCostValue)}
              delta={`${overview.totalUnits.toLocaleString('en-IN')} units across ${overview.totalSkus} SKUs`}
              deltaTone="default"
              icon={<BarChart3 className="w-4 h-4" />}
              iconTone="accent"
            />
            <KpiCard
              density="compact"
              surfaceTone="low"
              label="Potential Retail Value"
              value={formatInr(overview.potentialRetailValue)}
              delta="If sold at current MRP/price"
              deltaTone="default"
              icon={<TrendingUp className="w-4 h-4" />}
              iconTone="electric-blue"
            />
            <KpiCard
              density="compact"
              surfaceTone="low"
              label="Potential Gross Profit (Unrealized)"
              value={formatInr(overview.potentialUnrealizedGrossProfit)}
              valueTone={
                overview.potentialUnrealizedGrossProfit < 0
                  ? 'error'
                  : 'success'
              }
              delta="Unrealized, Not actual profit"
              deltaTone="default"
              icon={<ShieldCheck className="w-4 h-4" />}
              iconTone={
                overview.potentialUnrealizedGrossProfit < 0
                  ? 'error'
                  : 'success'
              }
            />
            <KpiCard
              density="compact"
              surfaceTone="low"
              label="Unit Margin Mix"
              value={formatMarginPercent(overview.weightedMarginPercent)}
              delta={`SKU avg ${formatMarginPercent(overview.averageMarginPercent)}`}
              deltaTone="default"
              icon={<PackageCheck className="w-4 h-4" />}
              iconTone="accent"
            />
          </div>

          {/* 2. Stock Health Breakdown Bar */}
          <div className="rounded-md bg-surface-container-low border border-outline-variant p-gutter-md flex flex-col gap-gutter-sm">
            <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
              <span className="font-title text-title-md text-on-surface">
                Active Stock Health Breakdown
              </span>
              <div className="flex flex-wrap items-center gap-gutter-xs">
                <Badge variant="success">
                  {overview.healthyCount} Healthy ({overview.totalSkus > 0 ? healthyPct : 0}%)
                </Badge>
                <Badge variant="warning">
                  {overview.lowStockCount} Low Stock ({overview.totalSkus > 0 ? lowPct : 0}%)
                </Badge>
                <Badge variant="error">
                  {overview.deadStockCount} Dead Stock ({overview.totalSkus > 0 ? deadPct : 0}%)
                </Badge>
              </div>
            </div>

            {overview.totalSkus > 0 ? (
              <div
                className="w-full h-3 rounded-full bg-surface-container overflow-hidden flex"
                role="img"
                aria-label={`Stock health: ${overview.healthyCount} healthy, ${overview.lowStockCount} low stock, ${overview.deadStockCount} dead stock`}
              >
                {overview.healthyCount > 0 ? (
                  <div
                    className="h-full bg-success"
                    style={{
                      width: `${(overview.healthyCount / overview.totalSkus) * 100}%`,
                    }}
                  />
                ) : null}
                {overview.lowStockCount > 0 ? (
                  <div
                    className="h-full bg-warning"
                    style={{
                      width: `${(overview.lowStockCount / overview.totalSkus) * 100}%`,
                    }}
                  />
                ) : null}
                {overview.deadStockCount > 0 ? (
                  <div
                    className="h-full bg-error"
                    style={{
                      width: `${(overview.deadStockCount / overview.totalSkus) * 100}%`,
                    }}
                  />
                ) : null}
              </div>
            ) : (
              <p className="font-body text-body-md text-on-surface-variant">
                No active SKUs to evaluate stock health yet.
              </p>
            )}
          </div>

          {/* 3 & 5. Category Intelligence + Dead-Stock Intelligence */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-gutter-lg items-start">
            <section
              aria-label="Category Intelligence"
              className="xl:col-span-7 min-w-0 flex flex-col gap-gutter-sm"
            >
              <div className="flex flex-wrap items-center justify-between gap-gutter-xs">
                <h3 className="font-title text-title-md text-on-surface">
                  Category Valuation & Health
                </h3>
                <span className="font-label text-label-sm text-on-surface-variant tabular-nums">
                  {categories.length}{' '}
                  {categories.length === 1 ? 'category' : 'categories'}
                </span>
              </div>
              <CategoryValuationChart categories={categories} />
            </section>

            <section
              aria-label="Dead-Stock Intelligence"
              className="xl:col-span-5 min-w-0 rounded-md bg-surface-container-low border border-outline-variant p-gutter-md flex flex-col gap-gutter-md"
            >
              <header className="flex items-start justify-between gap-gutter-sm">
                <div className="min-w-0">
                  <h3 className="font-title text-title-md text-on-surface flex items-center gap-gutter-xs">
                    <ArchiveX
                      className="w-4 h-4 text-error shrink-0"
                      aria-hidden="true"
                    />
                    Dead-Stock Intelligence ({thresholds.deadStockMinDaysUnsold}d+)
                  </h3>
                  <p className="font-label text-label-sm text-on-surface-variant">
                    Capital locked at cost & aging data transparency
                  </p>
                </div>
                <Badge variant={overview.deadStockCount > 0 ? 'error' : 'success'}>
                  {formatInr(overview.deadStockValue)}
                </Badge>
              </header>

              <div className="grid grid-cols-2 gap-gutter-sm">
                <div className="rounded bg-surface-container border border-outline-variant p-gutter-sm">
                  <span className="font-label text-label-sm text-on-surface-variant block">
                    Locked Cost Capital
                  </span>
                  <span className="font-title text-title-md text-error tabular-nums">
                    {formatInr(overview.deadStockValue)}
                  </span>
                </div>
                <div className="rounded bg-surface-container border border-outline-variant p-gutter-sm">
                  <span className="font-label text-label-sm text-on-surface-variant block">
                    Unrealized Retail Value
                  </span>
                  <span className="font-title text-title-md text-on-surface tabular-nums">
                    {formatInr(overview.deadStockRetailValue)}
                  </span>
                </div>
              </div>

              <div className="rounded bg-surface-container border border-outline-variant p-gutter-sm flex flex-col gap-gutter-xs">
                <span className="font-label text-label-sm text-on-surface">
                  Aging Source Breakdown ({overview.deadStockCount} Dead SKUs /{' '}
                  {overview.totalSkus} Active)
                </span>
                <div className="flex flex-wrap gap-gutter-xs">
                  <Badge variant="neutral">
                    Verified Sales: {overview.agingBreakdown.deadStockVerifiedSaleCount}/
                    {overview.agingBreakdown.verifiedSaleCount}
                  </Badge>
                  <Badge variant="neutral">
                    Imported Estimate:{' '}
                    {overview.agingBreakdown.deadStockImportedEstimateCount}/
                    {overview.agingBreakdown.importedEstimateCount}
                  </Badge>
                  <Badge variant="neutral">
                    Stock Baseline:{' '}
                    {overview.agingBreakdown.deadStockStockBaselineCount}/
                    {overview.agingBreakdown.stockBaselineCount}
                  </Badge>
                </div>
                {overview.agingBreakdown.verifiedSaleCount === 0 &&
                overview.totalSkus > 0 ? (
                  <p className="font-label text-label-sm text-on-surface-variant">
                    Aging uses imported unsold-days estimates or stock-added
                    timestamps; verified POS sales timestamps are not active yet.
                  </p>
                ) : null}
              </div>

              {topDeadStock.length === 0 ? (
                <p className="font-body text-body-md text-on-surface-variant">
                  No active SKUs currently exceed the{' '}
                  {thresholds.deadStockMinDaysUnsold}-day aging threshold.
                </p>
              ) : (
                <div className="divide-y divide-outline-variant rounded border border-outline-variant bg-surface-container">
                  {topDeadStock.map(({ product, lockedCostValue }) => (
                    <div
                      key={product.id}
                      className="p-gutter-sm flex items-center justify-between gap-gutter-sm"
                    >
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => onInspectProduct(product)}
                          className="text-left font-body text-body-md text-on-surface hover:text-accent transition-colors truncate block max-w-full cursor-pointer"
                        >
                          {product.productName}
                        </button>
                        <p className="font-label text-label-sm text-on-surface-variant tabular-nums">
                          {product.currentStock} {product.unitLabel},{' '}
                          {product.unsoldDays}d ({formatAgingSourceLabel(product.agingSource)})
                        </p>
                      </div>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => onInspectProduct(product)}
                      >
                        {formatInr(lockedCostValue)}
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* 4 & 6. Smart Reorder Recommendations + Rule-Based Insights */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-gutter-lg items-start">
            <section
              aria-label="Smart Reorder Recommendations"
              className="xl:col-span-7 min-w-0 rounded-md bg-surface-container-low border border-outline-variant p-gutter-md flex flex-col gap-gutter-md"
            >
              <header className="flex flex-wrap items-start justify-between gap-gutter-sm">
                <div className="min-w-0">
                  <h3 className="font-title text-title-md text-on-surface flex items-center gap-gutter-xs">
                    <ClipboardList
                      className="w-4 h-4 text-accent shrink-0"
                      aria-hidden="true"
                    />
                    Threshold Reorder Recommendations
                  </h3>
                  <p className="font-label text-label-sm text-on-surface-variant">
                    Target = threshold × {thresholds.healthyBarMaxMultiplier}x
                    healthy multiplier minus stock & incoming ordered qty.
                    Threshold-based only (no sales velocity).
                  </p>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => onOpenReorderQueue(null)}
                >
                  Open Reorder Queue
                </Button>
              </header>

              {recommendations.length === 0 ? (
                <div className="rounded bg-surface-container border border-outline-variant p-gutter-md">
                  <p className="font-body text-body-md text-on-surface-variant">
                    No uncovered low-stock deficits right now. Active low-stock
                    SKUs are either already queued, covered up to target by
                    incoming ordered shipments, or excluded (archived / dead
                    stock).
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-outline-variant rounded border border-outline-variant bg-surface-container">
                  {recommendations.slice(0, 6).map((rec) => (
                    <div
                      key={rec.product.id}
                      className="p-gutter-sm flex flex-wrap items-center justify-between gap-gutter-sm"
                    >
                      <div className="min-w-0 flex-1 flex flex-col gap-gutter-xs">
                        <div className="flex flex-wrap items-center gap-gutter-xs">
                          <button
                            type="button"
                            onClick={() => onInspectProduct(rec.product)}
                            className="text-left font-title text-title-md text-on-surface hover:text-accent cursor-pointer"
                          >
                            {rec.product.productName}
                          </button>
                          <Badge
                            variant={
                              rec.urgency === 'out_of_stock'
                                ? 'error'
                                : 'warning'
                            }
                          >
                            {rec.urgency === 'out_of_stock'
                              ? 'Out of Stock'
                              : rec.urgency === 'critical'
                                ? 'Below Threshold'
                                : 'Replenish Target'}
                          </Badge>
                          {rec.orderedCount > 0 ? (
                            <Badge variant="accent">
                              {rec.orderedQuantity} {rec.product.unitLabel} ordered
                              ({rec.orderedCount})
                            </Badge>
                          ) : null}
                        </div>

                        <div className="flex flex-wrap gap-x-gutter-md gap-y-gutter-xs font-label text-label-sm text-on-surface-variant tabular-nums">
                          <span>
                            On hand: {rec.currentStock} {rec.product.unitLabel}
                          </span>
                          <span>Threshold: {rec.reorderThreshold}</span>
                          <span>
                            Suggest:{' '}
                            <span className="text-on-surface">
                              {rec.suggestedQuantity} {rec.product.unitLabel}
                            </span>{' '}
                            (est. {formatInr(rec.estimatedCost)})
                          </span>
                        </div>
                        <p className="font-label text-label-sm text-on-surface-variant">
                          {rec.calculationBasis}
                        </p>
                      </div>

                      <Button
                        variant="secondary"
                        size="sm"
                        isLoading={queueingProductId === rec.product.id}
                        loadingText="Queueing…"
                        onClick={() => {
                          void onQueueReorder(rec.product, rec.suggestedQuantity)
                        }}
                      >
                        Queue {rec.suggestedQuantity}
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section
              aria-label="Rule-Based Business Insights"
              className="xl:col-span-5 min-w-0 rounded-md bg-surface-container-low border border-outline-variant p-gutter-md flex flex-col gap-gutter-md"
            >
              <header className="flex flex-wrap items-center justify-between gap-gutter-sm">
                <h3 className="font-title text-title-md text-on-surface flex items-center gap-gutter-xs">
                  <AlertTriangle
                    className="w-4 h-4 text-warning shrink-0"
                    aria-hidden="true"
                  />
                  Rule-Based Insights
                </h3>
                <Badge variant="neutral">Deterministic, Non-AI</Badge>
              </header>

              {insights.length === 0 ? (
                <p className="font-body text-body-md text-on-surface-variant">
                  No threshold deficits, dead-stock capital locks, negative
                  margins, or open order alerts triggered for active SKUs.
                </p>
              ) : (
                <div className="flex flex-col gap-gutter-sm">
                  {insights.map((insight) => (
                    <article
                      key={insight.id}
                      className="rounded bg-surface-container border border-outline-variant p-gutter-sm flex flex-col gap-gutter-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-gutter-xs">
                        <span className="font-label text-label-sm text-on-surface-variant">
                          {insight.categoryLabel}
                        </span>
                        <Badge variant={INSIGHT_TONE_BADGE[insight.tone]}>
                          {insight.metricLabel}
                        </Badge>
                      </div>
                      <h4 className="font-title text-title-md text-on-surface">
                        {insight.title}
                      </h4>
                      <p className="font-body text-body-md text-on-surface-variant">
                        {insight.summary}
                      </p>
                    </article>
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* 7. Movement Intelligence (useBusinessMovements) */}
          <section
            aria-label="Stock Movement Intelligence"
            className="rounded-md bg-surface-container-low border border-outline-variant p-gutter-md flex flex-col gap-gutter-md"
          >
            <header className="flex flex-wrap items-center justify-between gap-gutter-sm">
              <div className="min-w-0">
                <h3 className="font-title text-title-md text-on-surface flex items-center gap-gutter-xs">
                  <Activity
                    className="w-4 h-4 text-accent shrink-0"
                    aria-hidden="true"
                  />
                  Stock Movement Audit Intelligence
                </h3>
                <p className="font-label text-label-sm text-on-surface-variant">
                  Read-only audit stream from Supabase inventory_movements
                  (latest up to 200 records)
                </p>
              </div>
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
                disabled={isMovementsLoading}
                onClick={() => {
                  void onRetryMovements()
                }}
              >
                Refresh Movements
              </Button>
            </header>

            {isMovementsLoading ? (
              <div
                role="status"
                aria-live="polite"
                className="flex items-center gap-gutter-sm py-gutter-md text-on-surface-variant"
              >
                <Loader2
                  className="w-4 h-4 animate-spin text-accent shrink-0"
                  aria-hidden="true"
                />
                <span className="font-label text-label-sm">
                  Loading stock movement history…
                </span>
              </div>
            ) : movementsError ? (
              <StatusBanner
                tone="error"
                description={movementsError}
                actions={
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      void onRetryMovements()
                    }}
                  >
                    Retry
                  </Button>
                }
              />
            ) : movementSummary.totalMovements === 0 ? (
              <p className="font-body text-body-md text-on-surface-variant">
                No inventory movements recorded for this store yet. Imports,
                stock adjustments, and reorder receipts will appear here
                automatically.
              </p>
            ) : (
              <>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-gutter-sm">
                  <div className="rounded bg-surface-container border border-outline-variant p-gutter-sm">
                    <span className="font-label text-label-sm text-on-surface-variant block">
                      Audited Events
                    </span>
                    <span className="font-title text-title-md text-on-surface tabular-nums">
                      {movementSummary.totalMovements.toLocaleString('en-IN')}
                    </span>
                  </div>
                  <div className="rounded bg-surface-container border border-outline-variant p-gutter-sm">
                    <span className="font-label text-label-sm text-on-surface-variant block">
                      Restocks & Receives
                    </span>
                    <span className="font-title text-title-md text-success tabular-nums">
                      {movementSummary.restockCount} (+
                      {movementSummary.restockUnits})
                    </span>
                  </div>
                  <div className="rounded bg-surface-container border border-outline-variant p-gutter-sm">
                    <span className="font-label text-label-sm text-on-surface-variant block">
                      Adjustments & Imports
                    </span>
                    <span className="font-title text-title-md text-on-surface tabular-nums">
                      {movementSummary.manualAdjustmentCount +
                        movementSummary.importEventCount}
                    </span>
                  </div>
                  {movementSummary.shrinkageCount > 0 ? (
                    <div className="rounded bg-surface-container border border-error/40 p-gutter-sm">
                      <span className="font-label text-label-sm text-error block">
                        Recorded Shrinkage
                      </span>
                      <span className="font-title text-title-md text-error tabular-nums">
                        {movementSummary.shrinkageCount} (-
                        {movementSummary.shrinkageUnits} units,{' '}
                        {formatInr(movementSummary.shrinkageCostImpact)})
                      </span>
                    </div>
                  ) : (
                    <div className="rounded bg-surface-container border border-outline-variant p-gutter-sm">
                      <span className="font-label text-label-sm text-on-surface-variant block">
                        Customer Returns
                      </span>
                      <span className="font-title text-title-md text-on-surface tabular-nums">
                        {movementSummary.returnCount} (+
                        {movementSummary.returnUnits})
                      </span>
                    </div>
                  )}
                </div>

                <div className="divide-y divide-outline-variant rounded border border-outline-variant bg-surface-container">
                  {recentMovements.map((mv) => {
                    const product = productById.get(mv.productId)
                    const meta = MOVEMENT_TYPE_META[mv.movementType]
                    const deltaPrefix = mv.quantityDelta > 0 ? '+' : ''
                    return (
                      <div
                        key={mv.id}
                        className="px-gutter-sm py-gutter-xs flex flex-wrap items-center justify-between gap-gutter-sm"
                      >
                        <div className="min-w-0 flex flex-wrap items-center gap-gutter-xs">
                          <Badge variant={meta.variant}>{meta.label}</Badge>
                          <span className="font-body text-body-md text-on-surface">
                            {product ? product.productName : 'Product SKU'}
                          </span>
                          {mv.note ? (
                            <span className="font-label text-label-sm text-on-surface-variant truncate max-w-xs">
                             , {mv.note}
                            </span>
                          ) : null}
                        </div>
                        <div className="flex items-center gap-gutter-sm font-label text-label-sm tabular-nums shrink-0">
                          <span
                            className={
                              mv.quantityDelta < 0
                                ? 'text-error'
                                : 'text-success'
                            }
                          >
                            {deltaPrefix}
                            {mv.quantityDelta} {product?.unitLabel ?? 'units'}
                          </span>
                          <span className="text-on-surface-variant">
                            {mv.stockBefore} → {mv.stockAfter}
                          </span>
                          <span className="text-on-surface-variant">
                            {formatShortTimestamp(mv.createdAt)}
                          </span>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </>
            )}
          </section>
        </div>
      )}
    </section>
  )
}
