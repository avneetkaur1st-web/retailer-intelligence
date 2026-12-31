import { Check, RefreshCw } from 'lucide-react'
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
import { Panel, PANEL_LINK_CLASSES } from '../shared/Panel.tsx'
import { Badge, type BadgeVariant } from '../ui/Badge.tsx'
import { Button } from '../ui/Button.tsx'
import { getButtonClasses } from '../ui/buttonStyles.ts'
import { StatusBanner } from '../ui/StatusBanner.tsx'
import { unitFor } from '../../utils/plural.ts'

export interface DashboardLowStockPanelProps {
  readonly storeName: string
  readonly products: readonly ProductRecord[]
  readonly reorderItems: readonly ReorderQueueItemRecord[]
  readonly thresholds: InventoryThresholds
  readonly recommendations: readonly SmartReorderRecommendation[]
  readonly isInventoryLoading: boolean
  readonly inventoryError: string | null
  readonly onRetryInventory: () => Promise<void>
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

export interface DashboardLiveInventorySectionProps {
  readonly products: readonly ProductRecord[]
  readonly movements: readonly InventoryMovementRecord[]
  readonly thresholds: InventoryThresholds
  readonly overview: InventoryOverviewStats
  readonly topDeadStock: readonly DeadStockProductSummary[]
  readonly insights: readonly InventoryInsightRecord[]
  readonly movementSummary: InventoryMovementSummary
  readonly isMovementsLoading: boolean
  readonly movementsError: string | null
  readonly onRetryMovements: () => Promise<void>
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
  { readonly label: string }
> = {
  initial_import: { label: 'Initial Import' },
  import_overwrite: { label: 'Import Overwrite' },
  restock: { label: 'Restock' },
  manual_adjustment: { label: 'Adjustment' },
  sale: { label: 'Sale' },
  return: { label: 'Return' },
  shrinkage: { label: 'Shrinkage' },
  production_output: { label: 'Produced' },
  production_consumption: { label: 'Used in Production' },
  production_wastage: { label: 'Wasted in Production' },
  production_correction: { label: 'Production Correction' },
  production_reversal: { label: 'Production Reversal' },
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
    timeZone: 'Asia/Kolkata',
  })
}

/** Products at or below their reorder level, with the reorder action. */
export function DashboardLowStockPanel({
  storeName,
  products,
  reorderItems,
  thresholds,
  recommendations,
  isInventoryLoading,
  inventoryError,
  onRetryInventory,
  queueingProductId,
  reorderFeedback,
  onDismissReorderFeedback,
  onQueueReorder,
}: DashboardLowStockPanelProps) {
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

  if (isInventoryLoading) {
    return (
      <Panel title="Running low">
        <p
          role="status"
          aria-live="polite"
          className="pt-gutter-sm font-body text-body-md text-on-surface-variant"
        >
          Loading your stock…
        </p>
      </Panel>
    )
  }

  if (inventoryError) {
    return (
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
    )
  }

  if (products.length === 0) {
    return (
      <Panel title={`No live products in ${storeName} yet`}>
        <div className="pt-gutter-sm flex flex-col items-start gap-gutter-md">
          <p className="font-body text-body-md text-on-surface-variant">
            Add your first product, upload a Tally or Marg spreadsheet, or load
            illustrative sample store data in Inventory Management.
          </p>
          <Link
            to="/inventory"
            className={getButtonClasses({ variant: 'primary', size: 'md' })}
          >
            Go to Inventory Management
          </Link>
        </div>
      </Panel>
    )
  }

  return (
    <Panel
      title={
        lowStockProducts.length === 0
          ? 'Nothing is running low'
          : `${lowStockProducts.length} running low`
      }
      action={
        <Link to="/inventory" className={PANEL_LINK_CLASSES}>
          Open Reorder Queue
        </Link>
      }
    >
      {reorderFeedback ? (
        <StatusBanner
          tone={reorderFeedback.tone}
          announce
          description={reorderFeedback.text}
          className="mt-gutter-sm"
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
        <p className="pt-gutter-sm font-body text-body-md text-on-surface-variant">
          All active products that are still selling are above their reorder level.
        </p>
      ) : (
        <ul
          aria-label="Products running low"
          tabIndex={0}
          className="divide-y divide-outline-variant max-h-[24rem] overflow-y-auto rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          {lowStockProducts.map((item) => {
            const threshold = getEffectiveReorderThreshold(item, thresholds)
            const activeReorders = activeReordersByProductId.get(item.id)
            const queuedEntry = activeReorders?.queuedEntry
            const orderedCount = activeReorders?.orderedCount ?? 0
            const orderedQuantity = activeReorders?.orderedQuantity ?? 0
            const rec = recommendationByProductId.get(item.id)
            const isOut = item.currentStock <= 0
            // The mark in the middle of the bar is the reorder level.
            const fill =
              threshold > 0
                ? Math.min(100, Math.max(0, (item.currentStock / threshold) * 50))
                : 0

            return (
              <li
                key={item.id}
                className="py-gutter-sm grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_auto] items-center gap-x-gutter-md gap-y-gutter-xs"
              >
                <div className="min-w-0">
                  <p className="font-body text-body-md text-on-surface break-words">
                    {item.productName}
                  </p>
                  {orderedCount > 0 ? (
                    <p className="font-body text-body-sm text-accent tabular-nums">
                      {orderedQuantity} {unitFor(orderedQuantity, item.unitLabel)} ordered ({orderedCount})
                    </p>
                  ) : null}
                </div>

                <div className="col-start-1 row-start-2 sm:col-start-2 sm:row-start-1 min-w-0 flex flex-col gap-gutter-xs">
                  <div
                    aria-hidden="true"
                    className="relative h-2 rounded-full bg-surface-container-highest"
                  >
                    <div
                      className="h-full rounded-full bg-error"
                      style={{ width: `${fill}%` }}
                    />
                    <span className="absolute -inset-y-1 left-1/2 w-0.5 bg-chocolate" />
                  </div>
                  <p className="font-body text-body-sm text-on-surface-variant tabular-nums">
                    <span className="font-bold text-on-surface">
                      {isOut ? 'Out of stock' : `${item.currentStock} ${unitFor(item.currentStock, item.unitLabel)} left`}
                    </span>
                    , reorder at {threshold}
                  </p>
                </div>

                <div className="col-start-2 row-span-2 sm:col-start-3 sm:row-span-1 justify-self-end">
                  {queuedEntry ? (
                    <Badge
                      variant="success"
                      icon={<Check className="w-3.5 h-3.5" />}
                      ariaLabel={`${item.productName} is in the reorder queue`}
                    >
                      Queued
                    </Badge>
                  ) : rec ? (
                    <Button writeAction
                      variant="secondary"
                      size="sm"
                      isLoading={queueingProductId === item.id}
                      loadingText="Queueing…"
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
              </li>
            )
          })}
        </ul>
      )}
    </Panel>
  )
}

/** Stock figures, slow stock, recent movements and rule-based checks. */
export function DashboardLiveInventorySection({
  products,
  movements,
  thresholds,
  overview,
  topDeadStock,
  insights,
  movementSummary,
  isMovementsLoading,
  movementsError,
  onRetryMovements,
}: DashboardLiveInventorySectionProps) {
  const productById = useMemo(() => {
    const map = new Map<string, ProductRecord>()
    for (const product of products) {
      map.set(product.id, product)
    }
    return map
  }, [products])

  const recentMovements = useMemo(() => movements.slice(0, 5), [movements])

  const stockFigures = [
    {
      label: 'Potential Retail Value',
      note: 'Not actual sales',
      value: formatInr(overview.potentialRetailValue),
    },
    {
      label: 'Potential Unrealized Gross Profit',
      note: `${formatMarginPercent(overview.weightedMarginPercent)} weighted margin, not realized sales profit`,
      value: formatInr(overview.potentialUnrealizedGrossProfit),
      tone: overview.potentialUnrealizedGrossProfit < 0 ? 'text-error' : undefined,
    },
    {
      label: 'Healthy products',
      note: `Of ${overview.totalSkus.toLocaleString('en-IN')} active products`,
      value: overview.healthyCount.toLocaleString('en-IN'),
    },
    {
      label: 'Low-stock products',
      note: `Usual reorder level is ${thresholds.defaultReorderThreshold}`,
      value: overview.lowStockCount.toLocaleString('en-IN'),
    },
    {
      label: 'Dead-stock products',
      note: `${formatInr(overview.deadStockValue)} at cost, unsold for ${thresholds.deadStockMinDaysUnsold} days or more`,
      value: overview.deadStockCount.toLocaleString('en-IN'),
    },
  ]

  const movementFigures = [
    {
      label: 'Events',
      value: movementSummary.totalMovements.toLocaleString('en-IN'),
    },
    {
      label: 'Restocks',
      value: `${movementSummary.restockCount} (+${movementSummary.restockUnits})`,
    },
    {
      label: 'Adjustments and imports',
      value: String(
        movementSummary.manualAdjustmentCount + movementSummary.importEventCount,
      ),
    },
    movementSummary.shrinkageCount > 0
      ? {
          label: 'Shrinkage',
          value: `${movementSummary.shrinkageCount} (-${movementSummary.shrinkageUnits})`,
          tone: 'text-error',
        }
      : {
          label: 'Returns',
          value: `${movementSummary.returnCount} (+${movementSummary.returnUnits})`,
        },
  ]

  return (
    <section
      aria-label="Stock"
      className="grid grid-cols-1 xl:grid-cols-2 gap-gutter-md items-start"
    >
      <div className="min-w-0 flex flex-col gap-gutter-md">
        <Panel
          title="Your stock"
          action={
            <Link to="/inventory" className={PANEL_LINK_CLASSES}>
              View All Inventory
            </Link>
          }
        >
          <ul className="divide-y divide-outline-variant">
            {stockFigures.map((figure) => (
              <li
                key={figure.label}
                className="py-gutter-sm last:pb-0 flex items-center justify-between gap-gutter-md"
              >
                <div className="min-w-0">
                  <p className="font-label text-label-lg text-on-surface">
                    {figure.label}
                  </p>
                  <p className="font-body text-body-sm text-on-surface-variant tabular-nums">
                    {figure.note}
                  </p>
                </div>
                <p
                  className={`shrink-0 font-title text-title-md tabular-nums ${figure.tone ?? 'text-on-surface'}`}
                >
                  {figure.value}
                </p>
              </li>
            ))}
          </ul>
        </Panel>

        <Panel
          title={`Unsold for ${thresholds.deadStockMinDaysUnsold} days or more`}
          description={
            overview.deadStockCount > 0
              ? `${formatInr(overview.deadStockValue)} at cost (${formatInr(overview.deadStockRetailValue)} potential retail) across ${overview.deadStockCount} active ${overview.deadStockCount === 1 ? 'product' : 'products'}.`
              : 'No active products have been unsold for that long.'
          }
        >
          {topDeadStock.length > 0 ? (
            <ul className="divide-y divide-outline-variant border-b border-outline-variant">
              {topDeadStock.map(
                ({ product, lockedCostValue, unrealizedRetailValue }) => (
                  <li key={product.id} className="py-gutter-sm">
                    <div className="flex items-baseline justify-between gap-gutter-md">
                      <p className="min-w-0 font-title text-title-md text-on-surface break-words">
                        {product.productName}
                      </p>
                      <p className="shrink-0 font-title text-title-md text-on-surface tabular-nums">
                        {formatInr(lockedCostValue)}
                      </p>
                    </div>
                    <p className="font-body text-body-sm text-on-surface-variant tabular-nums">
                      {product.currentStock} {unitFor(product.currentStock, product.unitLabel)},{' '}
                      {product.unsoldDays} days (
                      {formatAgingSourceLabel(product.agingSource)})
                    </p>
                    <p className="font-body text-body-md text-on-surface-variant">
                      {product.recoveryTip
                        ? product.recoveryTip
                        : `Cost locked ${formatInr(lockedCostValue)} (retail ${formatInr(unrealizedRetailValue)}). Review bundle or clearance pricing in Inventory.`}
                    </p>
                  </li>
                ),
              )}
            </ul>
          ) : null}
          <p className="pt-gutter-sm font-body text-body-sm text-on-surface-variant tabular-nums">
            Where the ages come from ({overview.deadStockCount} dead of{' '}
            {overview.totalSkus} active): Verified Sales{' '}
            {overview.agingBreakdown.deadStockVerifiedSaleCount}/
            {overview.agingBreakdown.verifiedSaleCount}, Imported Estimate{' '}
            {overview.agingBreakdown.deadStockImportedEstimateCount}/
            {overview.agingBreakdown.importedEstimateCount}, Stock Baseline{' '}
            {overview.agingBreakdown.deadStockStockBaselineCount}/
            {overview.agingBreakdown.stockBaselineCount}.
          </p>
        </Panel>
      </div>

      <div className="min-w-0 flex flex-col gap-gutter-md">
        <Panel
          title="Recent stock movements"
          action={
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
          }
        >
          {isMovementsLoading ? (
            <p
              role="status"
              aria-live="polite"
              className="pt-gutter-sm font-body text-body-md text-on-surface-variant"
            >
              Loading recent stock movements…
            </p>
          ) : movementsError ? (
            <StatusBanner
              tone="error"
              description={movementsError}
              className="mt-gutter-sm"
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
            <p className="pt-gutter-sm font-body text-body-md text-on-surface-variant">
              No stock movements recorded yet. Imports, adjustments, and reorder
              receipts appear here automatically.
            </p>
          ) : (
            <>
              <dl className="py-gutter-md grid grid-cols-2 sm:grid-cols-4 gap-gutter-md border-b border-outline-variant">
                {movementFigures.map((figure) => (
                  <div key={figure.label} className="min-w-0 flex flex-col justify-between">
                    <dt className="font-body text-body-sm text-on-surface-variant">
                      {figure.label}
                    </dt>
                    <dd
                      className={`font-title text-title-md tabular-nums ${figure.tone ?? 'text-on-surface'}`}
                    >
                      {figure.value}
                    </dd>
                  </div>
                ))}
              </dl>

              <ul className="divide-y divide-outline-variant">
                {recentMovements.map((mv) => {
                  const product = productById.get(mv.productId)
                  const meta = MOVEMENT_TYPE_META[mv.movementType]
                  const deltaPrefix = mv.quantityDelta > 0 ? '+' : ''
                  return (
                    <li
                      key={mv.id}
                      className="py-gutter-sm last:pb-0 flex items-start justify-between gap-gutter-md"
                    >
                      <div className="min-w-0">
                        <p className="font-body text-body-md text-on-surface break-words">
                          {product ? product.productName : 'Product SKU'}
                        </p>
                        <p className="font-body text-body-sm text-on-surface-variant">
                          {meta.label}, {formatShortTimestamp(mv.createdAt)}
                        </p>
                      </div>
                      <div className="shrink-0 text-right tabular-nums">
                        <p
                          className={`font-title text-title-sm ${
                            mv.quantityDelta < 0 ? 'text-error' : 'text-success'
                          }`}
                        >
                          {deltaPrefix}
                          {mv.quantityDelta} {unitFor(mv.quantityDelta, product?.unitLabel ?? 'units')}
                        </p>
                        <p className="font-body text-body-sm text-on-surface-variant">
                          {mv.stockBefore} → {mv.stockAfter}
                        </p>
                      </div>
                    </li>
                  )
                })}
              </ul>
            </>
          )}
        </Panel>

        <Panel
          title="Worth checking"
          description="Found by fixed rules on your live stock (reorder levels, age, margins, open orders and recorded movements). Reorder quantities also use a sales forecast where there is enough sales history."
          action={
            <Link to="/copilot" className={PANEL_LINK_CLASSES}>
              Open AI Co-Pilot
            </Link>
          }
        >
          {insights.length === 0 ? (
            <p className="pt-gutter-sm font-body text-body-md text-on-surface-variant">
              No uncovered low stock, dead stock, negative margins or shrinkage
              found right now.
            </p>
          ) : (
            <ul className="divide-y divide-outline-variant">
              {insights.map((insight) => (
                <li
                  key={insight.id}
                  className="py-gutter-sm last:pb-0 flex flex-col gap-gutter-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-gutter-xs">
                    <h3 className="font-title text-title-md text-on-surface">
                      {insight.title}
                    </h3>
                    <Badge variant={INSIGHT_TONE_BADGE[insight.tone]}>
                      {insight.metricLabel}
                    </Badge>
                  </div>
                  <p className="font-body text-body-md text-on-surface-variant">
                    {insight.summary}
                  </p>
                  <p className="font-body text-body-sm text-on-surface-variant">
                    {insight.categoryLabel}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </section>
  )
}
