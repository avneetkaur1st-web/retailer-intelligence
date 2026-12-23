import {
  Activity,
  AlertTriangle,
  ArchiveX,
  ArrowRight,
  Banknote,
  Check,
  Database,
  Loader2,
  Package,
  PackageSearch,
  RefreshCw,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react'
import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import type {
  DeadStockProductSummary,
  FullMovementType,
  InventoryInsightRecord,
  InventoryMovementRecord,
  InventoryMovementSummary,
  InventoryOverviewStats,
  InventoryThresholds,
  ProductRecord,
  ReorderQueueItemRecord,
  RuleInsightTone,
  SmartReorderRecommendation,
} from '../../types/inventory.ts'
import { formatInr, formatMarginPercent } from '../../utils/formatCurrency.ts'
import { remainingReorderQuantity } from '../../utils/inventoryAnalytics.ts'
import {
  evaluateStockStatus,
  getEffectiveReorderThreshold,
} from '../../utils/inventoryStatus.ts'
import { KpiCard } from '../shared/KpiCard.tsx'
import { Badge, type BadgeVariant } from '../ui/Badge.tsx'
import { Button } from '../ui/Button.tsx'
import { getButtonClasses } from '../ui/buttonStyles.ts'
import { StatusBanner } from '../ui/StatusBanner.tsx'

export interface DashboardLiveInventorySectionProps {
  readonly storeName: string
  readonly products: readonly ProductRecord[]
  readonly reorderItems: readonly ReorderQueueItemRecord[]
  readonly movements: readonly InventoryMovementRecord[]
  readonly thresholds: InventoryThresholds
  readonly overview: InventoryOverviewStats
  readonly recommendations: readonly SmartReorderRecommendation[]
  readonly topDeadStock: readonly DeadStockProductSummary[]
  readonly insights: readonly InventoryInsightRecord[]
  readonly movementSummary: InventoryMovementSummary
  readonly isInventoryLoading: boolean
  readonly inventoryError: string | null
  readonly isMovementsLoading: boolean
  readonly movementsError: string | null
  readonly onRetryInventory: () => Promise<void>
  readonly onRetryMovements: () => Promise<void>
  readonly queueingProductId: string | null
  readonly reorderFeedback: {
    readonly tone: 'success' | 'info' | 'error'
    readonly text: string
  } | null
  readonly onDismissReorderFeedback: () => void
  readonly onQueueReorder: (
    item: ProductRecord,
    suggestedQuantityOverride?: number,
  ) => Promise<{ error: string | null }>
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

function formatAgingSourceLabel(source: ProductRecord['agingSource']): string {
  if (source === 'verified_sale') return 'Verified Sale'
  if (source === 'imported_estimate') return 'Imported Estimate'
  return 'Stock Baseline'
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

export function DashboardLiveInventorySection({
  storeName,
  products,
  reorderItems,
  movements,
  thresholds,
  overview,
  recommendations,
  topDeadStock,
  insights,
  movementSummary,
  isInventoryLoading,
  inventoryError,
  isMovementsLoading,
  movementsError,
  onRetryInventory,
  onRetryMovements,
  queueingProductId,
  reorderFeedback,
  onDismissReorderFeedback,
  onQueueReorder,
}: DashboardLiveInventorySectionProps) {
  const productById = useMemo(() => {
    const map = new Map<string, ProductRecord>()
    for (const product of products) {
      map.set(product.id, product)
    }
    return map
  }, [products])

  const recommendationByProductId = useMemo(() => {
    const map = new Map<string, SmartReorderRecommendation>()
    for (const rec of recommendations) {
      map.set(rec.product.id, rec)
    }
    return map
  }, [recommendations])

  const activeReordersByProductId = useMemo(() => {
    const map = new Map<
      string,
      {
        queuedEntry?: ReorderQueueItemRecord
        orderedCount: number
        orderedQuantity: number
      }
    >()

    for (const entry of reorderItems) {
      if (entry.status !== 'queued' && entry.status !== 'ordered') continue
      const current = map.get(entry.productId) ?? {
        orderedCount: 0,
        orderedQuantity: 0,
      }
      if (entry.status === 'queued') {
        current.queuedEntry = entry
      } else {
        current.orderedCount += 1
        current.orderedQuantity += Math.max(0, remainingReorderQuantity(entry) ?? 0)
      }
      map.set(entry.productId, current)
    }

    return map
  }, [reorderItems])

  const lowStockProducts = useMemo(() => {
    return products
      .filter(
        (item) =>
          item.isActive &&
          evaluateStockStatus(item, thresholds) === 'low_stock',
      )
      .sort((a, b) => {
        const deficitA =
          getEffectiveReorderThreshold(a, thresholds) - a.currentStock
        const deficitB =
          getEffectiveReorderThreshold(b, thresholds) - b.currentStock
        return deficitB - deficitA || a.productName.localeCompare(b.productName)
      })
  }, [products, thresholds])

  const recentMovements = useMemo(() => movements.slice(0, 5), [movements])

  return (
    <section
      aria-label="Live Store Inventory Intelligence"
      className="flex flex-col gap-gutter-lg"
    >
      <StatusBanner
        tone="info"
        icon={<Database className="w-4 h-4 text-accent" />}
        description={`Live Inventory Intelligence for ${storeName} — valuation, stock health, threshold reorder alerts, rule-based diagnostics, and audited movements come directly from Supabase PostgreSQL.`}
        badge={<Badge variant="success">Supabase Live</Badge>}
        actions={
          <Link
            to="/inventory"
            className={getButtonClasses({ variant: 'secondary', size: 'sm' })}
          >
            Open Inventory Ledger
          </Link>
        }
      />

      {/* Live Inventory KPI Strip */}
      <section
        aria-label="Live Inventory Key Performance Indicators"
        className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-gutter-md items-stretch"
      >
        <KpiCard
          label="Inventory Cost Value"
          value={formatInr(overview.totalCostValue)}
          delta={`${overview.totalSkus.toLocaleString('en-IN')} active SKUs`}
          deltaTone="accent"
          icon={<Banknote className="w-5 h-5" />}
          iconTone="accent"
          isLoading={isInventoryLoading}
        />
        <KpiCard
          label="Potential Retail Value"
          value={formatInr(overview.potentialRetailValue)}
          delta="Not actual sales"
          deltaTone="default"
          icon={<TrendingUp className="w-5 h-5" />}
          iconTone="electric-blue"
          isLoading={isInventoryLoading}
        />
        <KpiCard
          label="Low-Stock SKUs"
          value={overview.lowStockCount.toLocaleString('en-IN')}
          valueTone="warning"
          delta={`≤ ${thresholds.defaultReorderThreshold} default`}
          deltaTone="warning"
          icon={<AlertTriangle className="w-5 h-5" />}
          iconTone="warning"
          isLoading={isInventoryLoading}
        />
        <KpiCard
          label="Dead-Stock SKUs"
          value={overview.deadStockCount.toLocaleString('en-IN')}
          valueTone="error"
          delta={`${formatInr(overview.deadStockValue)} • ${thresholds.deadStockMinDaysUnsold}d+`}
          deltaTone="error"
          icon={<ArchiveX className="w-5 h-5" />}
          iconTone="error"
          isLoading={isInventoryLoading}
        />
      </section>

      {!isInventoryLoading && !inventoryError && products.length > 0 ? (
        <div className="rounded-md bg-surface-container border border-outline-variant px-gutter-md py-gutter-sm flex flex-wrap items-center justify-between gap-gutter-sm">
          <div className="flex flex-wrap items-center gap-gutter-sm">
            <Badge variant="neutral">Stock Valuation Context</Badge>
            <span className="font-body text-body-md text-on-surface-variant tabular-nums">
              Potential Unrealized Gross Profit:{' '}
              <span
                className={
                  overview.potentialUnrealizedGrossProfit < 0
                    ? 'text-error font-title text-title-md'
                    : 'text-success font-title text-title-md'
                }
              >
                {formatInr(overview.potentialUnrealizedGrossProfit)}
              </span>{' '}
              ({formatMarginPercent(overview.weightedMarginPercent)} weighted
              margin •{' '}
              <span className="text-on-surface">not realized sales profit</span>)
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-gutter-xs">
            <Badge variant="success">{overview.healthyCount} Healthy</Badge>
            <Badge variant="warning">{overview.lowStockCount} Low</Badge>
            <Badge variant="error">{overview.deadStockCount} Dead</Badge>
          </div>
        </div>
      ) : null}

      {isInventoryLoading ? (
        <section
          role="status"
          aria-live="polite"
          className="rounded-md bg-surface-container border border-outline-variant p-gutter-xl flex items-center justify-center gap-gutter-sm text-on-surface-variant"
        >
          <Loader2
            className="w-5 h-5 animate-spin text-accent shrink-0"
            aria-hidden="true"
          />
          <span className="font-label text-label-lg">
            Loading live inventory intelligence from Supabase...
          </span>
        </section>
      ) : inventoryError ? (
        <StatusBanner
          tone="error"
          description={inventoryError}
          actions={
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<RefreshCw className="w-4 h-4" />}
              onClick={() => {
                void onRetryInventory()
              }}
            >
              Retry Load
            </Button>
          }
        />
      ) : products.length === 0 ? (
        <section className="rounded-md bg-surface-container border border-outline-variant p-gutter-xl flex flex-col items-center justify-center text-center gap-gutter-md">
          <div className="w-12 h-12 rounded-full bg-surface-container-low border border-outline-variant flex items-center justify-center text-accent">
            <PackageSearch className="w-6 h-6" aria-hidden="true" />
          </div>
          <div className="flex flex-col gap-gutter-xs max-w-lg">
            <h2 className="font-title text-title-lg text-on-surface">
              No live products in {storeName} yet
            </h2>
            <p className="font-body text-body-md text-on-surface-variant">
              Add your first SKU, upload a Tally/Marg spreadsheet, or load
              illustrative sample store data in Inventory Management to populate
              live stock intelligence.
            </p>
          </div>
          <Link
            to="/inventory"
            className={getButtonClasses({ variant: 'primary', size: 'md' })}
          >
            Go to Inventory Management
          </Link>
        </section>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-gutter-lg items-start">
          {/* Left 7 Cols: Dead-Stock Intelligence + Movement Audit Intelligence */}
          <div className="xl:col-span-7 min-w-0 flex flex-col gap-gutter-lg">
            {/* Dead-Stock Intelligence */}
            <section className="rounded-md bg-surface-container border border-outline-variant p-gutter-lg flex flex-col gap-gutter-md">
              <header className="flex flex-wrap items-start justify-between gap-gutter-sm">
                <div className="min-w-0">
                  <h2 className="font-title text-title-lg text-on-surface flex items-center gap-gutter-xs">
                    <ArchiveX
                      className="w-5 h-5 text-error shrink-0"
                      aria-hidden="true"
                    />
                    Dead-Stock Intelligence ({thresholds.deadStockMinDaysUnsold}d+)
                  </h2>
                  <p className="font-body text-body-md text-on-surface-variant">
                    {overview.deadStockCount > 0
                      ? `${formatInr(overview.deadStockValue)} cost capital locked (${formatInr(overview.deadStockRetailValue)} potential retail) across ${overview.deadStockCount} active ${overview.deadStockCount === 1 ? 'SKU' : 'SKUs'}`
                      : `No active SKUs currently exceed the ${thresholds.deadStockMinDaysUnsold}-day aging threshold.`}
                  </p>
                </div>
                <Link
                  to="/inventory"
                  className="inline-flex items-center gap-gutter-xs text-accent font-label text-label-lg hover:underline shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded"
                >
                  <span>View All Inventory</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </Link>
              </header>

              <div className="rounded bg-surface-container-low border border-outline-variant p-gutter-sm flex flex-col gap-gutter-xs">
                <span className="font-label text-label-sm text-on-surface">
                  Aging Source Transparency ({overview.deadStockCount} Dead /{' '}
                  {overview.totalSkus} Active SKUs)
                </span>
                <div className="flex flex-wrap gap-gutter-xs">
                  <Badge variant="neutral">
                    Verified Sales:{' '}
                    {overview.agingBreakdown.deadStockVerifiedSaleCount}/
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
              </div>

              {topDeadStock.length > 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md items-stretch">
                  {topDeadStock.map(
                    ({ product, lockedCostValue, unrealizedRetailValue }) => (
                      <article
                        key={product.id}
                        className="rounded-md bg-surface-container-low border border-outline-variant p-gutter-md flex flex-col justify-between gap-gutter-sm"
                      >
                        <div className="flex items-start justify-between gap-gutter-sm">
                          <div className="min-w-0">
                            <h3 className="font-title text-title-md text-on-surface">
                              {product.productName}
                            </h3>
                            <p className="font-label text-label-sm text-on-surface-variant tabular-nums">
                              {product.currentStock} {product.unitLabel} •{' '}
                              {product.unsoldDays}d (
                              {formatAgingSourceLabel(product.agingSource)})
                            </p>
                          </div>
                          <Badge variant="error">
                            {formatInr(lockedCostValue)}
                          </Badge>
                        </div>
                        <p className="font-body text-body-md text-on-surface-variant">
                          {product.recoveryTip
                            ? product.recoveryTip
                            : `Cost locked ${formatInr(lockedCostValue)} (retail ${formatInr(unrealizedRetailValue)}). Review bundle or clearance pricing in Inventory.`}
                        </p>
                      </article>
                    ),
                  )}
                </div>
              ) : null}
            </section>

            {/* Stock Movement Audit Intelligence */}
            <section className="rounded-md bg-surface-container border border-outline-variant p-gutter-lg flex flex-col gap-gutter-md">
              <header className="flex flex-wrap items-center justify-between gap-gutter-sm">
                <div className="min-w-0">
                  <h2 className="font-title text-title-lg text-on-surface flex items-center gap-gutter-xs">
                    <Activity
                      className="w-5 h-5 text-accent shrink-0"
                      aria-hidden="true"
                    />
                    Stock Movement Summary
                  </h2>
                  <p className="font-label text-label-sm text-on-surface-variant">
                    Live read-only audit records from Supabase
                    inventory_movements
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
                  Refresh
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
                    Loading recent inventory movements...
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
                  No stock movements recorded yet. Imports, adjustments, and
                  reorder receipts appear here automatically.
                </p>
              ) : (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-gutter-sm">
                    <div className="rounded bg-surface-container-low border border-outline-variant p-gutter-sm">
                      <span className="font-label text-label-sm text-on-surface-variant block">
                        Events
                      </span>
                      <span className="font-title text-title-md text-on-surface tabular-nums">
                        {movementSummary.totalMovements.toLocaleString('en-IN')}
                      </span>
                    </div>
                    <div className="rounded bg-surface-container-low border border-outline-variant p-gutter-sm">
                      <span className="font-label text-label-sm text-on-surface-variant block">
                        Restocks
                      </span>
                      <span className="font-title text-title-md text-success tabular-nums">
                        {movementSummary.restockCount} (+
                        {movementSummary.restockUnits})
                      </span>
                    </div>
                    <div className="rounded bg-surface-container-low border border-outline-variant p-gutter-sm">
                      <span className="font-label text-label-sm text-on-surface-variant block">
                        Adjustments & Imports
                      </span>
                      <span className="font-title text-title-md text-on-surface tabular-nums">
                        {movementSummary.manualAdjustmentCount +
                          movementSummary.importEventCount}
                      </span>
                    </div>
                    {movementSummary.shrinkageCount > 0 ? (
                      <div className="rounded bg-surface-container-low border border-error/40 p-gutter-sm">
                        <span className="font-label text-label-sm text-error block">
                          Shrinkage
                        </span>
                        <span className="font-title text-title-md text-error tabular-nums">
                          {movementSummary.shrinkageCount} (-
                          {movementSummary.shrinkageUnits})
                        </span>
                      </div>
                    ) : (
                      <div className="rounded bg-surface-container-low border border-outline-variant p-gutter-sm">
                        <span className="font-label text-label-sm text-on-surface-variant block">
                          Returns
                        </span>
                        <span className="font-title text-title-md text-on-surface tabular-nums">
                          {movementSummary.returnCount} (+
                          {movementSummary.returnUnits})
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="divide-y divide-outline-variant rounded border border-outline-variant bg-surface-container-low">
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

          {/* Right 5 Cols: Rule-Based Business Insights + Low-Stock Intelligence */}
          <div className="xl:col-span-5 min-w-0 flex flex-col gap-gutter-lg">
            {/* Rule-Based Business Insights */}
            <section className="rounded-md bg-surface-container border border-outline-variant p-gutter-lg flex flex-col gap-gutter-md">
              <header className="flex flex-wrap items-center justify-between gap-gutter-sm">
                <div className="min-w-0 flex items-center gap-gutter-sm">
                  <ShieldAlert
                    className="w-5 h-5 text-warning shrink-0"
                    aria-hidden="true"
                  />
                  <h2 className="font-title text-title-lg text-on-surface">
                    Rule-Based Business Insights
                  </h2>
                </div>
                <Badge variant="neutral">Deterministic • Non-AI</Badge>
              </header>
              <p className="font-label text-label-sm text-on-surface-variant">
                Generated strictly from live inventory rules (thresholds, aging,
                margins, open orders, and recorded movements) — not AI
                predictions or sales forecasts.
              </p>

              {insights.length === 0 ? (
                <div className="rounded-md bg-surface-container-low border border-outline-variant p-gutter-md">
                  <p className="font-body text-body-md text-on-surface-variant">
                    No uncovered low-stock deficits, dead-stock capital locks,
                    negative-margin SKUs, or shrinkage events flagged right now.
                  </p>
                </div>
              ) : (
                <div className="flex flex-col gap-gutter-sm">
                  {insights.map((insight) => (
                    <article
                      key={insight.id}
                      className="rounded-md bg-surface-container-low border border-outline-variant p-gutter-md flex flex-col gap-gutter-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-gutter-xs">
                        <span className="font-label text-label-sm text-on-surface-variant">
                          {insight.categoryLabel}
                        </span>
                        <Badge variant={INSIGHT_TONE_BADGE[insight.tone]}>
                          {insight.metricLabel}
                        </Badge>
                      </div>
                      <h3 className="font-title text-title-md text-on-surface">
                        {insight.title}
                      </h3>
                      <p className="font-body text-body-md text-on-surface-variant">
                        {insight.summary}
                      </p>
                    </article>
                  ))}
                </div>
              )}

              <div className="pt-gutter-xs border-t border-outline-variant flex items-center justify-between gap-gutter-sm">
                <span className="font-label text-label-sm text-on-surface-variant">
                  Need conversational Q&amp;A?
                </span>
                <Link
                  to="/copilot"
                  className="font-label text-label-sm text-accent hover:underline shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded"
                >
                  Open Simulated Co-Pilot
                </Link>
              </div>
            </section>

            {/* Low-Stock Intelligence & Persistent Reorders */}
            <section className="rounded-md bg-surface-container border border-outline-variant p-gutter-lg flex flex-col gap-gutter-md">
              <header className="flex items-start justify-between gap-gutter-sm">
                <div className="min-w-0">
                  <h2 className="font-title text-title-lg text-on-surface flex items-center gap-gutter-xs">
                    <Package
                      className="w-5 h-5 text-warning shrink-0"
                      aria-hidden="true"
                    />
                    Low-Stock Intelligence
                  </h2>
                  <p className="font-label text-label-sm text-on-surface-variant">
                    Synced with Supabase reorder queue (threshold-based targets)
                  </p>
                </div>
                <Badge variant={lowStockProducts.length > 0 ? 'warning' : 'success'}>
                  {lowStockProducts.length} SKUs
                </Badge>
              </header>

              {reorderFeedback ? (
                <StatusBanner
                  tone={reorderFeedback.tone}
                  announce
                  description={reorderFeedback.text}
                  actions={
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={onDismissReorderFeedback}
                    >
                      Dismiss
                    </Button>
                  }
                />
              ) : null}

              {lowStockProducts.length === 0 ? (
                <div className="rounded-md bg-surface-container-low border border-outline-variant p-gutter-md">
                  <p className="font-body text-body-md text-on-surface-variant">
                    All active non-dead-stock SKUs are above their reorder
                    thresholds.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-outline-variant">
                  {lowStockProducts.map((item) => {
                    const threshold = getEffectiveReorderThreshold(
                      item,
                      thresholds,
                    )
                    const thresholdDeficit = Math.max(
                      0,
                      threshold - item.currentStock,
                    )
                    const activeReorders = activeReordersByProductId.get(item.id)
                    const queuedEntry = activeReorders?.queuedEntry
                    const orderedCount = activeReorders?.orderedCount ?? 0
                    const orderedQuantity = activeReorders?.orderedQuantity ?? 0
                    const rec = recommendationByProductId.get(item.id)

                    return (
                      <div
                        key={item.id}
                        className="py-gutter-sm flex flex-wrap items-center justify-between gap-gutter-sm"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="font-body text-body-md text-on-surface">
                            {item.productName}
                          </p>
                          <p className="font-label text-label-sm text-warning tabular-nums">
                            {item.currentStock} {item.unitLabel} on hand •
                            Threshold {threshold} •{' '}
                            {item.currentStock <= 0
                              ? 'Out of stock'
                              : thresholdDeficit > 0
                                ? `${thresholdDeficit} below threshold`
                                : 'At threshold'}
                          </p>
                          {orderedCount > 0 ? (
                            <p className="font-label text-label-sm text-accent tabular-nums">
                              {orderedQuantity} {item.unitLabel} ordered ({orderedCount})
                            </p>
                          ) : null}
                        </div>

                        <div className="flex items-center gap-gutter-xs shrink-0">
                          {queuedEntry ? (
                            <Badge
                              variant="success"
                              icon={<Check className="w-3.5 h-3.5" />}
                              ariaLabel={`${item.productName} queued in Supabase reorder queue`}
                            >
                              Queued
                            </Badge>
                          ) : rec ? (
                            <Button
                              variant="secondary"
                              size="sm"
                              isLoading={queueingProductId === item.id}
                              loadingText="Queueing..."
                              onClick={() => {
                                void onQueueReorder(item, rec.suggestedQuantity)
                              }}
                              aria-label={`Queue reorder for ${item.productName}`}
                            >
                              Reorder ({rec.suggestedQuantity})
                            </Button>
                          ) : orderedCount > 0 ? (
                            <Badge variant="accent">Covered by Order</Badge>
                          ) : (
                            <Link
                              to="/inventory"
                              className={getButtonClasses({
                                variant: 'secondary',
                                size: 'sm',
                              })}
                            >
                              Review
                            </Link>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}

              <div className="pt-gutter-xs border-t border-outline-variant flex items-center justify-between gap-gutter-sm">
                <span className="font-label text-label-sm text-on-surface-variant">
                  Manage ordered shipments &amp; restock receipts
                </span>
                <Link
                  to="/inventory"
                  className="font-label text-label-sm text-accent hover:underline shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded"
                >
                  Open Reorder Queue
                </Link>
              </div>
            </section>
          </div>
        </div>
      )}
    </section>
  )
}
