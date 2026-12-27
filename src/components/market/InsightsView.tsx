import { plural } from '../../utils/plural.ts'
import { Loader2 } from 'lucide-react'
import { CAPPED_MESSAGE } from '../../marketIntelligence/messages.ts'
import { INSIGHTS_RADIUS_KM, marketSourceLabel } from '../../utils/marketInsights.ts'
import {
  INSIGHTS_PERIOD_OPTIONS,
  type DailySalesPoint,
  type InsightsPeriodPreset,
  type MarketInsightsReport,
} from '../../utils/marketInsights.ts'
import { formatInr } from '../../utils/formatCurrency.ts'
import { formatPaiseInr } from '../../utils/money.ts'
import { Badge } from '../ui/Badge.tsx'
import { Button } from '../ui/Button.tsx'
import { StatusBanner } from '../ui/StatusBanner.tsx'
import { MarketIntelligenceTabs } from './MarketIntelligenceTabs.tsx'

export interface InsightsViewProps {
  readonly preset: InsightsPeriodPreset
  readonly customFromDate: string
  readonly customToDate: string
  readonly customError: string | null
  readonly isLoading: boolean
  readonly salesError: string | null
  readonly previousSalesError?: string | null
  readonly inventoryError: string | null
  readonly movementsError?: string | null
  readonly report: MarketInsightsReport | null
  readonly hideTabs?: boolean
  readonly onPresetChange: (preset: InsightsPeriodPreset) => void
  readonly onCustomFromChange: (value: string) => void
  readonly onCustomToChange: (value: string) => void
  readonly onRetry: () => void
}

function formatRupees(paise: bigint | null): string {
  return paise === null ? 'Unavailable' : formatPaiseInr(paise)
}

function SalesTrendBars({ points }: { readonly points: readonly DailySalesPoint[] }) {
  if (!points.length) return null
  const maxPaise = points.reduce((max, p) => (p.grossPaise > max ? p.grossPaise : max), 1n)
  const visible = points.slice(-14)

  return (
    <section
      aria-label="Verified daily sales trend"
      className="rounded-xl bg-surface-container p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-gutter-sm">
        <h3 className="font-title text-title-md text-on-surface">Daily verified sales trend</h3>
        <span className="font-body text-body-sm text-on-surface-variant">
          IST calendar days (last {visible.length} active {visible.length === 1 ? 'day' : 'days'})
        </span>
      </div>
      <div className="grid gap-gutter-xs" style={{ gridTemplateColumns: `repeat(${visible.length}, minmax(0, 1fr))` }}>
        {visible.map((point) => {
          const pct = Number((point.grossPaise * 100n) / maxPaise)
          const heightPct = Math.max(8, Math.min(100, pct))
          return (
            <div key={point.date} className="flex flex-col items-center gap-1 min-w-0">
              <div className="w-full h-24 flex items-end justify-center rounded bg-surface-container-low px-0.5 pt-1">
                <div
                  className="w-full max-w-6 rounded-t bg-accent"
                  style={{ height: `${heightPct}%` }}
                  title={`${point.date}: ${formatPaiseInr(point.grossPaise)} (${plural(point.saleCount, 'sale')})`}
                />
              </div>
              <span className="font-label text-[11px] text-on-surface-variant truncate w-full text-center tabular-nums">
                {point.date.slice(5)}
              </span>
            </div>
          )
        })}
      </div>
    </section>
  )
}

export function InsightsView({
  preset,
  customFromDate,
  customToDate,
  customError,
  isLoading,
  salesError,
  previousSalesError = null,
  inventoryError,
  movementsError = null,
  report,
  hideTabs = false,
  onPresetChange,
  onCustomFromChange,
  onCustomToChange,
  onRetry,
}: InsightsViewProps) {
  return (
    <div className="mi-glow-panel rounded-2xl border border-outline-variant/70 bg-surface-container-low/40 p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md sm:gap-gutter-lg min-w-0">
      <header className="flex flex-col gap-gutter-md">
        {hideTabs ? null : <MarketIntelligenceTabs active="insights" />}
        <div>
          <h2 className="font-headline text-headline-lg-mobile sm:text-headline-lg font-extrabold text-on-surface mi-headline-sweep">
            AI Market Insights
          </h2>
          <p className="mt-gutter-xs font-body text-body-md text-on-surface-variant">
            Initial insights are calculated directly from your verified business data and use transparent rule-based suggestions. No external AI API is connected.
          </p>
        </div>
      </header>

      <section
        aria-label="Reporting period"
        className="rounded-xl bg-surface-container p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md"
      >
        <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
          <div className="flex flex-col gap-gutter-xs max-w-full">
            <span className="font-label text-label-sm text-on-surface-variant">Reporting period (IST)</span>
            <div role="group" aria-label="Reporting period" className="flex flex-wrap gap-gutter-xs">
              {INSIGHTS_PERIOD_OPTIONS.map((option) => {
                const isSelected = option.value === preset
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => onPresetChange(option.value)}
                    className={`min-h-9 px-gutter-sm py-gutter-xs rounded-full border font-label text-label-sm cursor-pointer transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                      isSelected
                        ? 'bg-primary border-primary text-on-primary'
                        : 'bg-surface-container-low border-outline-variant text-on-surface-variant hover:text-on-surface hover:border-accent/60'
                    }`}
                  >
                    {option.label}
                  </button>
                )
              })}
            </div>
          </div>
          <Button variant="secondary" size="sm" onClick={onRetry} disabled={isLoading}>
            Refresh insights
          </Button>
        </div>

        {preset === 'custom' ? (
          <div className="flex flex-wrap items-end gap-gutter-md">
            <label className="flex flex-col gap-gutter-xs font-label text-label-sm text-on-surface-variant">
              From date
              <input
                type="date"
                value={customFromDate}
                onChange={(e) => onCustomFromChange(e.target.value)}
                className="h-10 rounded bg-surface-container-low border border-outline-variant px-gutter-sm text-body-md text-on-surface"
              />
            </label>
            <label className="flex flex-col gap-gutter-xs font-label text-label-sm text-on-surface-variant">
              To date
              <input
                type="date"
                value={customToDate}
                onChange={(e) => onCustomToChange(e.target.value)}
                className="h-10 rounded bg-surface-container-low border border-outline-variant px-gutter-sm text-body-md text-on-surface"
              />
            </label>
          </div>
        ) : null}

        {customError ? <StatusBanner tone="warning" description={customError} /> : null}
      </section>

      {isLoading ? (
        <p
          role="status"
          className="rounded-xl bg-surface-container p-gutter-lg flex items-center gap-gutter-sm font-body text-body-md text-on-surface-variant"
        >
          <Loader2 className="w-5 h-5 animate-spin text-accent shrink-0" aria-hidden="true" />
          Calculating verified insights…
        </p>
      ) : null}

      {salesError ? (
        <StatusBanner
          tone="warning"
          title="Sales data incomplete or unavailable"
          description={salesError}
          actions={
            <Button variant="secondary" size="sm" onClick={onRetry}>
              Try again
            </Button>
          }
        />
      ) : null}

      {inventoryError ? (
        <StatusBanner tone="warning" title="Inventory data unavailable" description={inventoryError} />
      ) : null}

      {movementsError ? (
        <StatusBanner
          tone="warning"
          title="Product movement data unavailable"
          description={movementsError}
          actions={
            <Button variant="secondary" size="sm" onClick={onRetry}>
              Try again
            </Button>
          }
        />
      ) : null}

      {previousSalesError && report?.salesAvailable ? (
        <StatusBanner
          tone="info"
          title="Previous-period comparison omitted"
          description="Previous-period sales data was incomplete or unavailable, so period-over-period comparisons are omitted while current-period totals remain shown."
        />
      ) : null}

      {report ? (
        <>
          {report.movementsCapped ? (
            <StatusBanner
              tone="warning"
              title="Product movement history is incomplete"
              description="More than 500 sale or return movements occurred in this period. Category-level and no-recent-sales product conclusions are suppressed, and top-selling figures reflect only the most recent 500 entries."
            />
          ) : null}

          {report.sampleProductCount > 0 ? (
            <StatusBanner
              tone="info"
              description={`${report.sampleProductCount} ${report.sampleProductCount === 1 ? 'product tagged Sample is' : 'products tagged Sample are'} included, as in Inventory and the Dashboard.`}
            />
          ) : null}

          <section aria-label="Verified business metrics" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-gutter-md">
            <div className="rounded-xl bg-surface-container p-gutter-md flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">Gross billed sales</span>
              <span className="font-headline text-headline-sm font-extrabold text-on-surface tabular-nums">
                {formatRupees(report.grossSalesPaise)}
              </span>
              <span className="font-body text-body-sm text-on-surface-variant">
                {report.salesAvailable
                  ? `${report.saleCount.toLocaleString('en-IN')} verified ${report.saleCount === 1 ? 'sale' : 'sales'}`
                  : 'Sales totals unavailable'}
              </span>
            </div>

            <div className="rounded-xl bg-surface-container p-gutter-md flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">Collected sales</span>
              <span className="font-headline text-headline-sm font-extrabold text-on-surface tabular-nums">
                {formatRupees(report.collectedSalesPaise)}
              </span>
              <span className="font-body text-body-sm text-on-surface-variant">
                {report.unpaidKhataPaise !== null
                  ? `Unpaid Khata: ${formatPaiseInr(report.unpaidKhataPaise)}`
                  : 'Collection breakdown unavailable'}
              </span>
            </div>

            <div className="rounded-xl bg-surface-container p-gutter-md flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">Verified gross profit</span>
              <span className="font-headline text-headline-sm font-extrabold text-on-surface tabular-nums">
                {report.costDataMissing ? 'Cost missing' : formatRupees(report.grossProfitPaise)}
              </span>
              <span className="font-body text-body-sm text-on-surface-variant">
                {report.costDataMissing
                  ? 'Not estimated without cost snapshots'
                  : 'Based on recorded line cost snapshots'}
              </span>
            </div>

            <div className="rounded-xl bg-surface-container p-gutter-md flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">Verified active products</span>
              <span className="font-headline text-headline-sm font-extrabold text-on-surface tabular-nums">
                {report.verifiedProductCount.toLocaleString('en-IN')}
              </span>
              <span className="font-body text-body-sm text-on-surface-variant">
                {report.verifiedInventoryCostValue !== null
                  ? `Cost value: ${formatInr(report.verifiedInventoryCostValue)}`
                  : report.verifiedProductCount === 0
                    ? 'No verified inventory records'
                    : 'Unit cost incomplete'}
              </span>
            </div>
          </section>

          {report.salesAvailable && report.saleCount === 0 ? (
            <StatusBanner
              tone="info"
              title="No verified sales in this period"
              description={`No verified POS sales were recorded between ${report.period.fromDate} and ${report.period.toDate}.`}
            />
          ) : null}

          <SalesTrendBars points={report.dailyTrend} />

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-gutter-lg items-start">
            <section
              aria-label="Verified facts"
              className="rounded-xl bg-surface-container p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md"
            >
              <div className="flex items-center justify-between gap-gutter-sm">
                <h3 className="font-title text-title-md text-on-surface">Verified facts</h3>
                <Badge variant="neutral">Calculated from records</Badge>
              </div>
              {report.verifiedFacts.length ? (
                <ul className="divide-y divide-outline-variant">
                  {report.verifiedFacts.map((fact) => (
                    <li key={fact.id} className="py-gutter-sm first:pt-0 last:pb-0 flex flex-col gap-1">
                      <div className="flex flex-wrap items-center justify-between gap-gutter-xs">
                        <h4 className="font-title text-title-sm text-on-surface">{fact.title}</h4>
                        <span className="font-label text-label-sm text-on-surface-variant">{fact.period}</span>
                      </div>
                      <p className="font-body text-body-md text-on-surface">{fact.detail}</p>
                      <p className="font-body text-body-sm text-on-surface-variant">
                        Source: {fact.source}
                        {fact.completenessNote ? ` — ${fact.completenessNote}` : ''}
                      </p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="font-body text-body-md text-on-surface-variant">
                  No verified sales or inventory facts are available for this period yet.
                </p>
              )}
            </section>

            <section
              aria-label="Business suggestions"
              className="rounded-xl bg-surface-container p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md"
            >
              <div className="flex items-center justify-between gap-gutter-sm">
                <h3 className="font-title text-title-md text-on-surface">Business suggestions</h3>
                <Badge variant="warning">Rule-based suggestions</Badge>
              </div>
              {report.suggestions.length ? (
                <ul className="divide-y divide-outline-variant">
                  {report.suggestions.map((item) => (
                    <li key={item.id} className="py-gutter-sm first:pt-0 last:pb-0 flex flex-col gap-1">
                      <h4 className="font-title text-title-sm text-on-surface">{item.title}</h4>
                      <p className="font-body text-body-md text-on-surface">{item.suggestion}</p>
                      <p className="font-body text-body-sm text-on-surface-variant">
                        Evidence: {item.evidence}
                      </p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="font-body text-body-md text-on-surface-variant">
                  Insufficient verified data to make rule-based suggestions for this period.
                </p>
              )}
            </section>
          </div>

          <section
            aria-label="Public market directory context"
            className="rounded-xl bg-surface-container p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-sm"
          >
            <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
              <h3 className="font-title text-title-md text-on-surface">Public market directory context</h3>
              <Badge variant={report.marketDirectory.available ? 'accent' : 'neutral'}>
                {report.marketDirectory.available
                  ? marketSourceLabel(report.marketDirectory.release)
                  : 'Market data unavailable'}
              </Badge>
            </div>
            {report.marketDirectory.available ? (
              <>
                <p className="font-body text-body-md text-on-surface">
                  {report.marketDirectory.isIncomplete ? 'At least ' : ''}
                  {report.marketDirectory.totalBusinesses.toLocaleString('en-IN')} listed businesses within {INSIGHTS_RADIUS_KM} km of your shop (
                  {plural(report.marketDirectory.buyerFitCount, 'possible buyer fit')},{' '}
                  {plural(report.marketDirectory.competitorCount, 'same-category shop')}).
                </p>
                {report.marketDirectory.isIncomplete ? (
                  <StatusBanner tone="warning" description={CAPPED_MESSAGE} />
                ) : null}
                <p className="font-body text-body-sm text-on-surface-variant">
                  Directory counts reflect public listings only — they do not show competitor revenue, pricing, market share, customer counts, or footfall.
                </p>
                {report.marketDirectory.categoryCounts.length ? (
                  <div className="flex flex-wrap gap-gutter-xs pt-1">
                    {report.marketDirectory.categoryCounts.slice(0, 6).map((cat) => (
                      <Badge key={cat.category} variant="neutral">
                        {cat.label}: {cat.count}
                      </Badge>
                    ))}
                  </div>
                ) : null}
              </>
            ) : (
              <p className="font-body text-body-md text-on-surface-variant">{report.marketDirectory.message}</p>
            )}
          </section>
        </>
      ) : null}
    </div>
  )
}
