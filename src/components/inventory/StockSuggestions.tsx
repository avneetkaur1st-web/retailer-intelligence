import { useState } from 'react'
import type { ProductMlPrediction } from '../../ml/mlInference.ts'
import { buildPurchaseDecisionGuidance } from '../../ml/mlInventoryIntelligence.ts'
import type {
  CategoryInventoryBreakdown,
  DeadStockProductSummary,
  InventoryInsightRecord,
  InventoryOverviewStats,
  InventoryThresholds,
  ProductRecord,
  SmartReorderRecommendation,
} from '../../types/inventory.ts'
import { formatInr } from '../../utils/formatCurrency.ts'
import { Panel } from '../shared/Panel.tsx'
import { Badge } from '../ui/Badge.tsx'
import { Button } from '../ui/Button.tsx'
import { agingText, categoryEarnings } from './stockDisplay.ts'
import { unitFor } from '../../utils/plural.ts'

export interface StockSuggestionsProps {
  readonly overview: InventoryOverviewStats
  readonly categories: readonly CategoryInventoryBreakdown[]
  readonly recommendations: readonly SmartReorderRecommendation[]
  readonly topDeadStock: readonly DeadStockProductSummary[]
  readonly insights: readonly InventoryInsightRecord[]
  readonly thresholds: InventoryThresholds
  readonly queueingProductId: string | null
  readonly onQueueReorder: (
    item: ProductRecord,
    suggestedQuantityOverride?: number,
  ) => Promise<{ error: string | null }>
  readonly onInspectProduct: (item: ProductRecord) => void
  readonly onOpenReorderQueue: (focusProduct: ProductRecord | null) => void
  /** Off for trading shops: they have no raw materials or products they make. */
  readonly hasManufacturing: boolean
  /** Optional Dead-Stock v2 ML predictions for non-blocking purchase decision support. */
  readonly mlPredictionsByProductId?: ReadonlyMap<string, ProductMlPrediction>
}

const SHOWN = 6
const NAME_BUTTON =
  'text-left font-title text-title-sm break-words rounded cursor-pointer hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-chocolate'
const OUTLINE_BUTTON = 'border-chocolate! hover:bg-chocolate/10! disabled:bg-transparent!'

/** What to buy, clear and check. Everything here comes from the shop's own records. */
export function StockSuggestions({
  overview,
  categories,
  recommendations,
  topDeadStock,
  insights,
  thresholds,
  queueingProductId,
  onQueueReorder,
  onInspectProduct,
  onOpenReorderQueue,
  hasManufacturing,
  mlPredictionsByProductId,
}: StockSuggestionsProps) {
  const [showsAll, setShowsAll] = useState(false)

  const reorderTotal = recommendations.reduce((sum, rec) => sum + rec.estimatedCost, 0)
  const shown = showsAll ? recommendations : recommendations.slice(0, SHOWN)
  const earnings = categoryEarnings(categories)
  const bestEarning = Math.max(1, earnings[0]?.perHundred ?? 0)

  const profit = overview.potentialUnrealizedGrossProfit
  const paid = overview.potentialRetailValue - profit
  const paidShare =
    overview.potentialRetailValue > 0
      ? Math.min(100, (paid / overview.potentialRetailValue) * 100)
      : 0

  return (
    <div className="flex flex-col gap-gutter-md">
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] gap-gutter-md">
        <section
          aria-label="Buy these first"
          className="min-w-0 rounded-xl bg-apricot text-chocolate p-gutter-md sm:p-gutter-lg flex flex-col items-start gap-gutter-md"
        >
          <header className="w-full flex flex-wrap items-start justify-between gap-gutter-sm">
            <div className="min-w-0">
              <h2 className="font-headline text-headline-sm font-extrabold">Buy these first</h2>
              <p className="font-body text-body-md">
                {recommendations.length === 0
                  ? 'Nothing to buy right now.'
                  : `${recommendations.length} ${recommendations.length === 1 ? 'product needs' : 'products need'} more stock.`}
              </p>
            </div>
            {recommendations.length > 0 ? (
              <p className="font-headline text-headline-lg-mobile sm:text-headline-lg tabular-nums">
                {formatInr(reorderTotal)}
              </p>
            ) : null}
          </header>

          {recommendations.length === 0 ? (
            <p className="font-body text-body-md">
              Everything you buy in is above its reorder level, already on your
              order list, or covered by an order on its way.{' '}
              {hasManufacturing
                ? 'Products you make yourself and products that are not selling are left out.'
                : 'Products that are not selling are left out.'}
            </p>
          ) : (
            <ul className="w-full border-y border-chocolate/35 divide-y divide-chocolate/35">
              {shown.map((rec) => {
                const mlPred = mlPredictionsByProductId?.get(rec.product.id)
                const purchaseGuidance = mlPredictionsByProductId
                  ? buildPurchaseDecisionGuidance(mlPred)
                  : null
                return (
                <li
                  key={rec.product.id}
                  className="py-3 grid grid-cols-1 min-[440px]:grid-cols-[minmax(0,1fr)_auto] items-center gap-gutter-sm"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-gutter-xs">
                      <button
                        type="button"
                        onClick={() => onInspectProduct(rec.product)}
                        className={NAME_BUTTON}
                      >
                        {rec.product.productName}
                      </button>
                      {purchaseGuidance?.available ? (
                        <>
                          <Badge
                            variant={
                              purchaseGuidance.cautionLevel === 'high'
                                ? 'error'
                                : purchaseGuidance.cautionLevel === 'medium'
                                  ? 'warning'
                                  : 'success'
                            }
                          >
                            ML: {purchaseGuidance.headline}
                          </Badge>
                          {purchaseGuidance.shortHistoryBadge ? (
                            <Badge variant="neutral">
                              {purchaseGuidance.shortHistoryBadge}
                            </Badge>
                          ) : null}
                        </>
                      ) : purchaseGuidance ? (
                        <Badge variant="neutral">ML risk unavailable</Badge>
                      ) : null}
                    </div>
                    <p className="font-label text-label-lg tabular-nums">
                      {rec.urgency === 'out_of_stock'
                        ? 'Out of stock'
                        : `${rec.currentStock} ${unitFor(rec.currentStock, rec.product.unitLabel)} left`}
                      , buy {rec.suggestedQuantity} for {formatInr(rec.estimatedCost)}
                      {purchaseGuidance?.predictedWeeklyDemand !== null &&
                      purchaseGuidance?.predictedWeeklyDemand !== undefined
                        ? ` • ML forecast: ${purchaseGuidance.predictedWeeklyDemand} ${rec.product.unitLabel}/wk`
                        : ''}
                    </p>
                    <p className="font-body text-body-sm break-words">
                      {rec.orderedCount > 0
                        ? `${rec.orderedQuantity} ${unitFor(rec.orderedQuantity, rec.product.unitLabel)} already ordered. `
                        : ''}
                      {rec.calculationBasis}
                    </p>
                    {purchaseGuidance &&
                    (purchaseGuidance.cautionLevel === 'high' ||
                      purchaseGuidance.cautionLevel === 'medium') ? (
                      <p className="mt-1 font-label text-label-sm break-words">
                        <strong>Purchase caution:</strong>{' '}
                        {purchaseGuidance.detail}
                        {purchaseGuidance.historyCaveat
                          ? ` (${purchaseGuidance.historyCaveat})`
                          : ''}
                      </p>
                    ) : null}
                  </div>
                  <Button writeAction
                    variant="dark"
                    size="sm"
                    className="justify-self-start"
                    isLoading={queueingProductId === rec.product.id}
                    loadingText="Adding…"
                    aria-label={`Add ${rec.suggestedQuantity} of ${rec.product.productName} to the order list`}
                    onClick={() => {
                      void onQueueReorder(rec.product, rec.suggestedQuantity)
                    }}
                  >
                    Add {rec.suggestedQuantity} to list
                  </Button>
                </li>
                )
              })}
            </ul>
          )}

          <div className="flex flex-wrap gap-gutter-sm">
            {recommendations.length > SHOWN ? (
              <Button
                variant="secondary"
                className={OUTLINE_BUTTON}
                aria-expanded={showsAll}
                onClick={() => setShowsAll((previous) => !previous)}
              >
                {showsAll ? 'Show fewer' : `Show all ${recommendations.length}`}
              </Button>
            ) : null}
            <Button
              variant="secondary"
              className={OUTLINE_BUTTON}
              onClick={() => onOpenReorderQueue(null)}
            >
              Open order list
            </Button>
          </div>
        </section>

        <section
          aria-label="Clear these out"
          className="min-w-0 rounded-xl bg-golden text-chocolate p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md"
        >
          <header className="flex flex-wrap items-start justify-between gap-gutter-sm">
            <div className="min-w-0">
              <h2 className="font-headline text-headline-sm font-extrabold">Clear these out</h2>
              <p className="font-body text-body-md">
                No sale in {thresholds.deadStockMinDaysUnsold} days or more.
              </p>
            </div>
            {overview.deadStockCount > 0 ? (
              <p className="font-headline text-headline-lg-mobile sm:text-headline-lg tabular-nums">
                {formatInr(overview.deadStockValue)}
              </p>
            ) : null}
          </header>
          {topDeadStock.length === 0 ? (
            <p className="font-body text-body-md">
              Nothing to clear. No product has waited that long.
            </p>
          ) : (
            <>
              <ul className="border-y border-chocolate/35 divide-y divide-chocolate/35">
                {topDeadStock.map(({ product, lockedCostValue }) => (
                  <li
                    key={product.id}
                    className="py-3 flex items-start justify-between gap-gutter-md"
                  >
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => onInspectProduct(product)}
                        className={NAME_BUTTON}
                      >
                        {product.productName}
                      </button>
                      <p className="font-body text-body-sm break-words">
                        {product.currentStock} {unitFor(product.currentStock, product.unitLabel)} left, {agingText(product)}
                      </p>
                    </div>
                    <span className="shrink-0 font-title text-title-md font-extrabold tabular-nums">
                      {formatInr(lockedCostValue)}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="font-body text-body-sm">
                {overview.deadStockCount > topDeadStock.length
                  ? `These ${topDeadStock.length} hold the most money, of ${overview.deadStockCount} ${overview.deadStockCount === 1 ? 'product' : 'products'}. `
                  : ''}
                Amounts are what you paid. At today’s prices this stock would sell
                for {formatInr(overview.deadStockRetailValue)}.
              </p>
            </>
          )}
        </section>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] gap-gutter-md">
        <Panel title="What earns the most on each ₹100 sold">
          {earnings.length === 0 ? (
            <p className="pt-gutter-sm font-body text-body-md text-on-surface-variant">
              Nothing in stock has a selling price yet.
            </p>
          ) : (
            <ul className="pt-gutter-md flex flex-col gap-gutter-md">
              {earnings.map(({ category, perHundred }) => (
                <li
                  key={category}
                  className="grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_4.5rem] items-center gap-x-gutter-md gap-y-gutter-xs font-body text-body-md text-on-surface"
                >
                  <span className="min-w-0 break-words">{category}</span>
                  <span
                    aria-hidden="true"
                    className="col-span-2 row-start-2 sm:col-span-1 sm:col-start-2 sm:row-start-1"
                  >
                    <span
                      className="block h-5 rounded-r bg-orange"
                      style={{ width: `${Math.max(0, (perHundred / bestEarning) * 100)}%` }}
                    />
                  </span>
                  <span
                    className={`sm:col-start-3 text-right font-title text-title-md font-extrabold tabular-nums ${perHundred < 0 ? 'text-error' : ''}`}
                  >
                    {formatInr(Math.round(perHundred * 10) / 10)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="If you sold all of it">
          {overview.potentialRetailValue <= 0 ? (
            <p className="pt-gutter-sm font-body text-body-md text-on-surface-variant">
              Nothing in stock has a selling price yet.
            </p>
          ) : (
            <div className="pt-gutter-md flex flex-col gap-gutter-md">
              <div aria-hidden="true" className="h-12 rounded-lg overflow-hidden flex gap-0.5">
                <span
                  className="bg-surface-container-highest"
                  style={{ width: `${paidShare}%` }}
                />
                <span className="flex-1 bg-pink" />
              </div>
              <dl className="flex flex-wrap justify-between gap-gutter-md">
                <div>
                  <dt className="font-body text-body-sm text-on-surface-variant">You paid</dt>
                  <dd className="font-headline text-headline-sm text-on-surface tabular-nums">
                    {formatInr(paid)}
                  </dd>
                </div>
                <div className="text-right">
                  <dt className="font-body text-body-sm text-on-surface-variant">
                    {profit < 0 ? 'You would lose' : 'You could earn'}
                  </dt>
                  <dd
                    className={`font-headline text-headline-sm tabular-nums ${profit < 0 ? 'text-error' : 'text-on-surface'}`}
                  >
                    {formatInr(Math.abs(profit))}
                  </dd>
                </div>
              </dl>
              <p className="font-body text-body-md text-on-surface-variant">
                At today’s prices this stock would sell for{' '}
                {formatInr(overview.potentialRetailValue)}. It is not profit until it
                sells.
                {hasManufacturing
                  ? ' Raw materials and other items you do not sell are left out.'
                  : null}
              </p>
            </div>
          )}
        </Panel>
      </div>

      {insights.length > 0 ? (
        <Panel title="Also worth checking">
          <ul className="divide-y divide-outline-variant">
            {insights.map((insight) => (
              <li
                key={insight.id}
                className="py-3 last:pb-0 grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_auto] gap-x-gutter-lg gap-y-gutter-xs"
              >
                <div className="min-w-0">
                  <h3 className="font-title text-title-sm text-on-surface break-words">
                    {insight.title}
                  </h3>
                  <p className="font-body text-body-md text-on-surface-variant break-words">
                    {insight.summary}
                  </p>
                </div>
                <p
                  className={`font-label text-label-lg sm:text-right tabular-nums ${insight.tone === 'error' ? 'text-error' : 'text-on-surface'}`}
                >
                  {insight.metricLabel}
                </p>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      <p className="font-body text-body-sm text-on-surface-variant">
        Worked out from your stock records using fixed rules. No sales forecast is used.
      </p>
    </div>
  )
}
