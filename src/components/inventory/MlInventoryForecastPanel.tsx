import { plural } from '../../utils/plural.ts'
import {
  AlertTriangle,
  Brain,
  ChevronDown,
  ChevronUp,
  Loader2,
  RefreshCw,
  Tag,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import type {
  DeadStockRiskTier,
  ProductMlPrediction,
  TrainedModelsBundle,
} from '../../ml/mlInference.ts'
import {
  buildSmartClearanceRecommendations,
  computeInventoryRiskSummary,
  ML_UI_RISK_BANDS_NOTE,
} from '../../ml/mlInventoryIntelligence.ts'
import trainedModelsRaw from '../../ml/models/trainedModels.json'
import type { ProductRecord } from '../../types/inventory.ts'
import { formatInr } from '../../utils/formatCurrency.ts'
import { Badge, type BadgeVariant } from '../ui/Badge.tsx'
import { Button } from '../ui/Button.tsx'
import { StatusBanner } from '../ui/StatusBanner.tsx'
import { agingText } from './stockDisplay.ts'

const TRAINED_MODELS = trainedModelsRaw as unknown as TrainedModelsBundle

export interface MlInventoryForecastPanelProps {
  readonly activeProducts: readonly ProductRecord[]
  readonly predictions: readonly ProductMlPrediction[]
  readonly isMovementsLoading?: boolean
  readonly movementsError?: string | null
  readonly onRetryMovements?: () => Promise<void>
  readonly onInspectProduct: (item: ProductRecord) => void
}

const RISK_BADGE: Record<
  DeadStockRiskTier,
  { readonly label: string; readonly variant: BadgeVariant }
> = {
  high: { label: 'High dead-stock risk', variant: 'error' },
  medium: { label: 'Moderate risk', variant: 'warning' },
  low: { label: 'Low risk', variant: 'success' },
}

const INITIAL_SHOWN = 6
const INITIAL_CLEARANCE_SHOWN = 5

export function MlInventoryForecastPanel({
  activeProducts,
  predictions,
  isMovementsLoading = false,
  movementsError = null,
  onRetryMovements,
  onInspectProduct,
}: MlInventoryForecastPanelProps) {
  const [showAllForecasts, setShowAllForecasts] = useState(false)
  const [showAllClearance, setShowAllClearance] = useState(false)
  const [showModelCard, setShowModelCard] = useState(false)

  const riskSummary = useMemo(
    () => computeInventoryRiskSummary(activeProducts, predictions),
    [activeProducts, predictions],
  )

  const clearanceRecommendations = useMemo(
    () => buildSmartClearanceRecommendations(predictions),
    [predictions],
  )

  const totalWeeklyUnits = useMemo(
    () =>
      Math.round(
        predictions.reduce((sum, p) => sum + p.predictedWeeklyDemand, 0) * 10,
      ) / 10,
    [predictions],
  )

  const shownForecasts = showAllForecasts
    ? predictions
    : predictions.slice(0, INITIAL_SHOWN)
  const shownClearance = showAllClearance
    ? clearanceRecommendations
    : clearanceRecommendations.slice(0, INITIAL_CLEARANCE_SHOWN)

  const demandMetrics = TRAINED_MODELS.demand_model.test_metrics
  const deadStockMetrics = TRAINED_MODELS.dead_stock_model.test_metrics
  const decisionThreshold = TRAINED_MODELS.dead_stock_model.decision_threshold ?? 0.33

  return (
    <section
      aria-label="ML inventory risk summary, smart clearance, and demand forecast"
      className="rounded-xl bg-surface-container border border-outline-variant p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md"
    >
      <header className="flex flex-wrap items-start justify-between gap-gutter-sm">
        <div className="min-w-0 flex flex-col gap-gutter-xs">
          <div className="flex flex-wrap items-center gap-gutter-xs">
            <Brain
              className="w-5 h-5 text-accent shrink-0"
              aria-hidden="true"
            />
            <h2 className="font-headline text-headline-sm font-extrabold text-on-surface">
              Inventory Risk Summary &amp; ML Intelligence
            </h2>
            <Badge variant="accent">ML Model Prediction</Badge>
          </div>
          <p className="font-body text-body-sm text-on-surface-variant">
            Powered by the currency-invariant v4 LightGBM classifier (threshold{' '}
            {decisionThreshold.toFixed(2)}) and{' '}
            {TRAINED_MODELS.demand_model.features?.length ??
              TRAINED_MODELS.features.length}
            -feature demand model with P20–P80 ranges, trained on{' '}
            {TRAINED_MODELS.dataset.name}. Separate from rule-based checks above.
          </p>
        </div>

        <Button
          variant="secondary"
          size="sm"
          leftIcon={
            showModelCard ? (
              <ChevronUp className="w-4 h-4" />
            ) : (
              <ChevronDown className="w-4 h-4" />
            )
          }
          onClick={() => setShowModelCard((prev) => !prev)}
          aria-expanded={showModelCard}
        >
          {showModelCard ? 'Hide model metrics' : 'Model metrics'}
        </Button>
      </header>

      {movementsError ? (
        <StatusBanner
          tone="warning"
          description={`Movement history could not be loaded (${movementsError}). Risk scores currently rely on product aging and price only.`}
          actions={
            onRetryMovements ? (
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
                onClick={() => {
                  void onRetryMovements()
                }}
              >
                Retry movements
              </Button>
            ) : undefined
          }
        />
      ) : null}

      {isMovementsLoading && predictions.length === 0 ? (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-gutter-sm rounded-lg bg-surface-container-low border border-outline-variant p-gutter-md text-on-surface-variant"
        >
          <Loader2
            className="w-4 h-4 animate-spin text-accent shrink-0"
            aria-hidden="true"
          />
          <span className="font-label text-label-sm">
            Loading sales movements for ML risk evaluation…
          </span>
        </div>
      ) : predictions.length === 0 ? (
        <div className="rounded-lg bg-surface-container-low border border-outline-variant p-gutter-md">
          <p className="font-body text-body-md text-on-surface-variant">
            No active sellable products are currently available for ML evaluation
            {riskSummary.unavailableCount > 0
              ? ` (${riskSummary.unavailableCount} non-POS or raw-material items excluded).`
              : '.'}
          </p>
        </div>
      ) : (
        <>
          {/* Feature 3: Inventory Risk Summary & Distribution */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-gutter-sm">
            <div className="rounded-lg bg-surface-container-low border border-outline-variant p-gutter-sm">
              <span className="font-label text-label-sm text-on-surface-variant block">
                Products evaluated
              </span>
              <span className="font-title text-title-md text-on-surface tabular-nums">
                {riskSummary.evaluatedCount.toLocaleString('en-IN')}
                {riskSummary.totalActiveProducts > riskSummary.evaluatedCount
                  ? ` of ${riskSummary.totalActiveProducts.toLocaleString('en-IN')}`
                  : ''}
              </span>
              {riskSummary.unavailableCount > 0 ? (
                <span className="font-label text-label-sm text-on-surface-variant block">
                  {riskSummary.unavailableCount} non-POS unavailable
                </span>
              ) : null}
            </div>

            <div className="rounded-lg bg-surface-container-low border border-outline-variant p-gutter-sm">
              <span className="font-label text-label-sm text-on-surface-variant block">
                High dead-stock risk (≥{Math.round(decisionThreshold * 100)}%)
              </span>
              <span
                className={`font-title text-title-md tabular-nums ${
                  riskSummary.highRiskCount > 0 ? 'text-error' : 'text-success'
                }`}
              >
                {plural(riskSummary.highRiskCount, 'SKU')} ({riskSummary.highRiskPct}%)
              </span>
            </div>

            <div className="rounded-lg bg-surface-container-low border border-outline-variant p-gutter-sm">
              <span className="font-label text-label-sm text-on-surface-variant block">
                High-risk stock value (at cost)
              </span>
              <span
                className={`font-title text-title-md tabular-nums ${
                  riskSummary.highRiskInventoryCostValue > 0
                    ? 'text-error'
                    : 'text-on-surface'
                }`}
              >
                {formatInr(riskSummary.highRiskInventoryCostValue)}
              </span>
              <span className="font-label text-label-sm text-on-surface-variant block tabular-nums">
                {riskSummary.highRiskValueSharePct !== null
                  ? `${riskSummary.highRiskValueSharePct}% of evaluated stock cost`
                  : 'Actual on-hand qty × unit cost'}
                {riskSummary.highRiskMissingValuationCount > 0
                  ? ` • ${riskSummary.highRiskMissingValuationCount} missing cost`
                  : ''}
              </span>
            </div>

            <div className="rounded-lg bg-surface-container-low border border-outline-variant p-gutter-sm">
              <span className="font-label text-label-sm text-on-surface-variant block">
                Forecasted 7-day demand
              </span>
              <span className="font-title text-title-md text-on-surface tabular-nums">
                {totalWeeklyUnits.toLocaleString('en-IN')} units
              </span>
              <span className="font-label text-label-sm text-on-surface-variant block">
                {TRAINED_MODELS.demand_model.features?.length ??
                  TRAINED_MODELS.features.length}
                -feature LightGBM demand model
              </span>
            </div>
          </div>

          {/* Risk Distribution Bar */}
          <div className="rounded-lg bg-surface-container-low border border-outline-variant p-gutter-sm flex flex-col gap-gutter-xs">
            <div className="flex flex-wrap items-center justify-between gap-gutter-xs">
              <span className="font-title text-title-sm text-on-surface">
                Risk Distribution Across Evaluated SKUs
              </span>
              <div className="flex flex-wrap items-center gap-gutter-xs">
                <Badge variant="error">
                  High: {riskSummary.highRiskCount} ({riskSummary.highRiskPct}%)
                </Badge>
                <Badge variant="warning">
                  Moderate: {riskSummary.mediumRiskCount} (
                  {riskSummary.mediumRiskPct}%)
                </Badge>
                <Badge variant="success">
                  Low: {riskSummary.lowRiskCount} ({riskSummary.lowRiskPct}%)
                </Badge>
              </div>
            </div>

            <div
              className="w-full h-3 rounded-full bg-surface-container overflow-hidden flex"
              role="img"
              aria-label={`ML risk distribution: ${riskSummary.highRiskCount} high risk, ${riskSummary.mediumRiskCount} moderate risk, ${riskSummary.lowRiskCount} low risk`}
            >
              {riskSummary.highRiskCount > 0 ? (
                <div
                  className="h-full bg-error"
                  style={{
                    width: `${(riskSummary.highRiskCount / riskSummary.evaluatedCount) * 100}%`,
                  }}
                />
              ) : null}
              {riskSummary.mediumRiskCount > 0 ? (
                <div
                  className="h-full bg-warning"
                  style={{
                    width: `${(riskSummary.mediumRiskCount / riskSummary.evaluatedCount) * 100}%`,
                  }}
                />
              ) : null}
              {riskSummary.lowRiskCount > 0 ? (
                <div
                  className="h-full bg-success"
                  style={{
                    width: `${(riskSummary.lowRiskCount / riskSummary.evaluatedCount) * 100}%`,
                  }}
                />
              ) : null}
            </div>

            <p className="font-label text-label-sm text-on-surface-variant">
              {ML_UI_RISK_BANDS_NOTE}
              {riskSummary.limitedHistoryCount > 0
                ? ` ${riskSummary.limitedHistoryCount} SKU${riskSummary.limitedHistoryCount === 1 ? ' has' : 's have'} limited POS sales history.`
                : ''}
              {riskSummary.truncatedHistoryCount > 0
                ? ` ${riskSummary.truncatedHistoryCount} SKU${riskSummary.truncatedHistoryCount === 1 ? ' uses' : 's use'} a truncated movement window (200-movement cap).`
                : ''}
            </p>
          </div>

          {showModelCard ? (
            <div className="rounded-lg bg-surface-container-low border border-outline-variant p-gutter-sm text-body-sm font-body text-on-surface-variant flex flex-col gap-gutter-xs">
              <p className="font-label text-label-sm text-on-surface">
                Trained on{' '}
                {TRAINED_MODELS.dataset.cleaned_transactions.toLocaleString(
                  'en-IN',
                )}{' '}
                real transactions (
                {TRAINED_MODELS.dataset.eligible_skus.toLocaleString('en-IN')}{' '}
                SKUs, {TRAINED_MODELS.dataset.date_range[0]} to{' '}
                {TRAINED_MODELS.dataset.date_range[1]})
              </p>
              <p className="tabular-nums">
                <strong>
                  Demand model ({TRAINED_MODELS.demand_model.model_name},{' '}
                  {TRAINED_MODELS.demand_model.features?.length ??
                    TRAINED_MODELS.features.length}{' '}
                  features
                  {TRAINED_MODELS.currency_invariant
                    ? ', currency-invariant'
                    : ''}
                  ):
                </strong>{' '}
                Test MAE {demandMetrics.mae} units/wk • RMSE{' '}
                {demandMetrics.rmse} • WAPE {demandMetrics.wape_pct}% • sMAPE{' '}
                {demandMetrics.smape_pct}% • MAPE (non-zero){' '}
                {demandMetrics.mape_nonzero_pct}%
                {TRAINED_MODELS.demand_model.type === 'lgbm_regressor' &&
                TRAINED_MODELS.demand_model.interval_metrics
                  ? ` • P20–P80 coverage ${TRAINED_MODELS.demand_model.interval_metrics.empirical_coverage_pct}%`
                  : ''}
              </p>
              <p className="tabular-nums">
                <strong>
                  Dead-stock classifier (
                  {TRAINED_MODELS.dead_stock_model.model_name},{' '}
                  {TRAINED_MODELS.dead_stock_model.features?.length ??
                    TRAINED_MODELS.features.length}{' '}
                  features, threshold {decisionThreshold.toFixed(2)}):
                </strong>{' '}
                Test Accuracy {(deadStockMetrics.accuracy * 100).toFixed(1)}% •
                Precision {(deadStockMetrics.precision * 100).toFixed(1)}% •
                Recall {(deadStockMetrics.recall * 100).toFixed(1)}% • F1{' '}
                {(deadStockMetrics.f1 * 100).toFixed(1)}%
                {typeof deadStockMetrics.roc_auc === 'number'
                  ? ` • ROC-AUC ${deadStockMetrics.roc_auc.toFixed(4)}`
                  : ''}
                {typeof deadStockMetrics.pr_auc === 'number'
                  ? ` • PR-AUC ${deadStockMetrics.pr_auc.toFixed(4)}`
                  : ''}
              </p>
              <p>
                Inventory values are calculated strictly from actual on-hand
                quantities and recorded unit costs, never from predicted sales.
                Historical price change defaults to 0 when past selling-price
                snapshots are unavailable.
              </p>
            </div>
          ) : null}

          {/* Feature 1: Smart Clearance Recommendations */}
          <div
            aria-label="Smart clearance recommendations"
            className="rounded-lg bg-surface-container-low border border-outline-variant p-gutter-md flex flex-col gap-gutter-sm"
          >
            <header className="flex flex-wrap items-start justify-between gap-gutter-sm">
              <div className="min-w-0">
                <h3 className="font-title text-title-md text-on-surface flex items-center gap-gutter-xs">
                  <Tag
                    className="w-4 h-4 text-error shrink-0"
                    aria-hidden="true"
                  />
                  Smart Clearance Recommendations
                </h3>
                <p className="font-body text-body-sm text-on-surface-variant">
                  In-stock products flagged as high dead-stock risk (≥
                  {Math.round(decisionThreshold * 100)}%) for promotion,
                  discount, or liquidation review.
                </p>
              </div>
              <Badge
                variant={
                  clearanceRecommendations.length > 0 ? 'error' : 'success'
                }
              >
                {clearanceRecommendations.length}{' '}
                {clearanceRecommendations.length === 1 ? 'SKU' : 'SKUs'} to
                review
              </Badge>
            </header>

            {clearanceRecommendations.length === 0 ? (
              <p className="font-body text-body-sm text-on-surface-variant">
                No in-stock products currently exceed the{' '}
                {Math.round(decisionThreshold * 100)}% dead-stock risk
                threshold.
              </p>
            ) : (
              <>
                <div className="divide-y divide-outline-variant rounded-lg border border-outline-variant bg-surface-container">
                  {shownClearance.map((rec) => {
                    const probPct = Math.round(
                      rec.prediction.deadStockProbability * 100,
                    )
                    return (
                      <div
                        key={rec.product.id}
                        className="p-gutter-sm flex flex-wrap items-start justify-between gap-gutter-sm"
                      >
                        <div className="min-w-0 flex-1 flex flex-col gap-gutter-xs">
                          <div className="flex flex-wrap items-center gap-gutter-xs">
                            <button
                              type="button"
                              onClick={() => onInspectProduct(rec.product)}
                              className="text-left font-title text-title-sm text-on-surface hover:text-accent cursor-pointer"
                            >
                              {rec.product.productName}
                            </button>
                            <Badge variant="error">
                              Dead-stock risk: {probPct}%
                            </Badge>
                            {rec.inventoryCostValue !== null ? (
                              <Badge variant="neutral">
                                {formatInr(rec.inventoryCostValue)} at cost
                              </Badge>
                            ) : (
                              <Badge variant="neutral">Cost not set</Badge>
                            )}
                          </div>
                          <p className="font-label text-label-sm text-on-surface-variant tabular-nums">
                            On hand: {rec.product.currentStock}{' '}
                            {rec.product.unitLabel} • {agingText(rec.product)} • Forecast:{' '}
                            {rec.prediction.predictedWeeklyDemand}{' '}
                            {rec.product.unitLabel}/wk (range{' '}
                            {rec.prediction.predictedWeeklyDemandLow}–
                            {rec.prediction.predictedWeeklyDemandHigh})
                          </p>
                          {rec.prediction.riskReasons.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5">
                              {rec.prediction.riskReasons.map((reason) => (
                                <Badge key={reason} variant="neutral">
                                  {reason}
                                </Badge>
                              ))}
                            </div>
                          ) : null}
                          <p className="font-body text-body-sm text-on-surface">
                            {rec.recommendationText}
                          </p>
                          {rec.historyCaveat ? (
                            <p className="font-label text-label-sm text-on-surface-variant flex items-center gap-1">
                              <AlertTriangle
                                className="w-3.5 h-3.5 text-warning shrink-0"
                                aria-hidden="true"
                              />
                              {rec.historyCaveat}
                            </p>
                          ) : null}
                        </div>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => onInspectProduct(rec.product)}
                        >
                          Review SKU
                        </Button>
                      </div>
                    )
                  })}
                </div>
                {clearanceRecommendations.length > INITIAL_CLEARANCE_SHOWN ? (
                  <div>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setShowAllClearance((prev) => !prev)}
                    >
                      {showAllClearance
                        ? 'Show fewer clearance items'
                        : `Show all ${clearanceRecommendations.length} clearance candidates`}
                    </Button>
                  </div>
                ) : null}
              </>
            )}
          </div>

          {/* All SKU Forecasts */}
          <div className="flex flex-col gap-gutter-xs">
            <h3 className="font-title text-title-sm text-on-surface">
              SKU Demand Forecasts &amp; Risk Scores
            </h3>
            <div className="divide-y divide-outline-variant rounded-lg border border-outline-variant bg-surface-container-low">
              {shownForecasts.map((item) => {
                const risk = RISK_BADGE[item.deadStockRiskTier]
                const probPct = Math.round(item.deadStockProbability * 100)
                return (
                  <div
                    key={item.product.id}
                    className="p-gutter-sm flex flex-wrap items-center justify-between gap-gutter-sm"
                  >
                    <div className="min-w-0 flex-1 flex flex-col gap-gutter-xs">
                      <div className="flex flex-wrap items-center gap-gutter-xs">
                        <button
                          type="button"
                          onClick={() => onInspectProduct(item.product)}
                          className="text-left font-title text-title-sm text-on-surface hover:text-accent cursor-pointer"
                        >
                          {item.product.productName}
                        </button>
                        {item.isLikelyStockout ? (
                          <Badge variant="warning">
                            Out of stock (not dead stock)
                          </Badge>
                        ) : (
                          <Badge variant={risk.variant}>
                            {risk.label} ({probPct}%)
                          </Badge>
                        )}
                        {!item.hasVerifiedSalesHistory ? (
                          <Badge variant="neutral">Limited POS history</Badge>
                        ) : item.isHistoryTruncated ? (
                          <Badge variant="neutral">
                            {item.observedHistoryWeeks}w window
                          </Badge>
                        ) : null}
                      </div>
                      <p className="font-label text-label-sm text-on-surface-variant tabular-nums">
                        On hand: {item.product.currentStock}{' '}
                        {item.product.unitLabel} • Forecast:{' '}
                        <span className="text-on-surface">
                          {item.predictedWeeklyDemand} {item.product.unitLabel}
                          /wk
                        </span>{' '}
                        (range {item.predictedWeeklyDemandLow}–
                        {item.predictedWeeklyDemandHigh} •{' '}
                        {item.predicted4WeekDemand}/4wk)
                        {item.estimatedDaysOfCover !== null
                          ? ` • Est. cover: ~${item.estimatedDaysOfCover}d`
                          : ''}
                      </p>
                      {item.riskReasons.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5">
                          {item.riskReasons.map((reason) => (
                            <Badge key={reason} variant="neutral">
                              {reason}
                            </Badge>
                          ))}
                        </div>
                      ) : null}
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => onInspectProduct(item.product)}
                    >
                      Inspect
                    </Button>
                  </div>
                )
              })}
            </div>

            {predictions.length > INITIAL_SHOWN ? (
              <div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setShowAllForecasts((prev) => !prev)}
                >
                  {showAllForecasts
                    ? 'Show fewer'
                    : `Show all ${predictions.length} ML forecasts`}
                </Button>
              </div>
            ) : null}
          </div>
        </>
      )}
    </section>
  )
}
