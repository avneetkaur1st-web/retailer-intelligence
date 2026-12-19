import {
  AlertTriangle,
  Calendar,
  Clock,
  CreditCard,
  IndianRupee,
  ReceiptText,
  RefreshCw,
  ShieldAlert,
  ShoppingBag,
  TrendingUp,
  Wallet,
} from 'lucide-react'
import { useId, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  useSalesAnalytics,
  type SalesAnalyticsDeps,
} from '../../hooks/useSalesAnalytics.ts'
import { supabase } from '../../lib/supabase.ts'
import { asSalesAnalyticsClient } from '../../services/salesAnalyticsService.ts'
import {
  DASHBOARD_SALES_PERIOD_OPTIONS,
  DEFAULT_DASHBOARD_SALES_PRESET,
  getIstDateString,
  getPresetCalendarBounds,
  getPresetSalesRange,
  MAX_CUSTOM_RANGE_DAYS,
  validateCustomDateRange,
  type DashboardSalesFixedPreset,
  type DashboardSalesPeriodPreset,
} from '../../utils/dashboardSalesPeriod.ts'
import { KpiCard } from '../shared/KpiCard.tsx'
import { Badge } from '../ui/Badge.tsx'
import { Button } from '../ui/Button.tsx'
import { getButtonClasses } from '../ui/buttonStyles.ts'
import { SegmentedToggle } from '../ui/SegmentedToggle.tsx'
import { StatusBanner } from '../ui/StatusBanner.tsx'
import {
  buildPaymentBreakdownRows,
  buildPaymentStatusRows,
  buildSalesKpiModels,
  formatAnalyticsPeriodLabel,
  formatAsOfTimestamp,
  normalizeDashboardBusinessId,
  resolveSalesAnalyticsDisplayState,
  type SalesKpiModel,
} from './dashboardLiveSalesHelpers.ts'

export interface DashboardLiveSalesSectionProps {
  readonly businessId: string | null
  readonly storeName?: string
  readonly analyticsDeps?: SalesAnalyticsDeps
}

interface DashboardLiveSalesContentProps {
  readonly businessId: string | null
  readonly storeName?: string
  readonly analyticsDeps: SalesAnalyticsDeps
}

const DEFAULT_FIXED_PRESET: DashboardSalesFixedPreset =
  DEFAULT_DASHBOARD_SALES_PRESET === 'custom' ? '30d' : DEFAULT_DASHBOARD_SALES_PRESET

const DATE_INPUT_CLASSES =
  'h-9 rounded bg-surface-container-low border border-outline-variant px-gutter-sm font-body text-body-sm text-on-surface focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-colors duration-state-change ease-state-change'

const KPI_ICONS: Readonly<Record<SalesKpiModel['id'], ReactNode>> = {
  revenue: <IndianRupee className="w-5 h-5" />,
  collected: <Wallet className="w-5 h-5" />,
  khata: <Clock className="w-5 h-5" />,
  profit: <TrendingUp className="w-5 h-5" />,
}

export function DashboardLiveSalesSection({
  businessId,
  storeName,
  analyticsDeps,
}: DashboardLiveSalesSectionProps) {
  const normalizedBusinessId = normalizeDashboardBusinessId(businessId)
  const [defaultDeps] = useState<SalesAnalyticsDeps>(() => ({
    client: asSalesAnalyticsClient(supabase),
  }))
  const resolvedDeps = analyticsDeps ?? defaultDeps

  return (
    <DashboardLiveSalesContent
      key={normalizedBusinessId ?? 'none'}
      businessId={normalizedBusinessId}
      storeName={storeName}
      analyticsDeps={resolvedDeps}
    />
  )
}

function DashboardLiveSalesContent({
  businessId,
  storeName,
  analyticsDeps,
}: DashboardLiveSalesContentProps) {
  const fromDateId = useId()
  const toDateId = useId()

  const [istToday, setIstToday] = useState<string>(() => getIstDateString())
  const [preset, setPreset] = useState<DashboardSalesPeriodPreset>(
    DEFAULT_DASHBOARD_SALES_PRESET,
  )
  const [customFromDate, setCustomFromDate] = useState<string>(
    () => getPresetCalendarBounds(DEFAULT_FIXED_PRESET, getIstDateString())?.fromDate ?? istToday,
  )
  const [customToDate, setCustomToDate] = useState<string>(() => istToday)

  const presetBounds = useMemo(() => {
    if (preset === 'custom') return null
    return getPresetCalendarBounds(preset, istToday)
  }, [preset, istToday])

  const presetRange = useMemo(() => {
    if (preset === 'custom') return null
    return getPresetSalesRange(preset, istToday)
  }, [preset, istToday])

  const customValidation = useMemo(
    () => validateCustomDateRange(customFromDate, customToDate),
    [customFromDate, customToDate],
  )

  const expectedRange =
    preset === 'custom'
      ? customValidation.ok
        ? customValidation.range
        : null
      : presetRange

  const customRangeError =
    preset === 'custom' && !customValidation.ok ? customValidation.message : null

  const activeBounds =
    preset === 'custom'
      ? customValidation.ok
        ? { fromDate: customFromDate.trim(), toDate: customToDate.trim() }
        : null
      : presetBounds

  const periodLabel = formatAnalyticsPeriodLabel(
    preset,
    activeBounds,
    preset === 'custom' && customValidation.ok ? customValidation.days : undefined,
  )

  const analytics = useSalesAnalytics(businessId, expectedRange, analyticsDeps)

  const display = resolveSalesAnalyticsDisplayState({
    businessId,
    expectedRange,
    customRangeError,
    snapshot: analytics,
  })

  const asOfLabel = formatAsOfTimestamp(display.asOf)

  function handlePresetChange(nextPreset: DashboardSalesPeriodPreset) {
    const freshIstToday = getIstDateString()
    setIstToday(freshIstToday)

    if (nextPreset === 'custom') {
      const seedPreset: DashboardSalesFixedPreset =
        preset === 'custom' ? DEFAULT_FIXED_PRESET : preset
      const seedBounds = getPresetCalendarBounds(seedPreset, freshIstToday)
      if (seedBounds !== null) {
        setCustomFromDate(seedBounds.fromDate)
        setCustomToDate(seedBounds.toDate)
      }
    }

    setPreset(nextPreset)
  }

  function handleRefresh() {
    const freshIstToday = getIstDateString()
    if (freshIstToday !== istToday && preset !== 'custom') {
      setIstToday(freshIstToday)
      return
    }
    void analytics.refresh()
  }

  const kpis =
    display.status === 'loaded' && display.summary !== null
      ? buildSalesKpiModels(display.summary)
      : []
  const paymentRows =
    display.status === 'loaded' && display.summary !== null
      ? buildPaymentBreakdownRows(display.summary)
      : []
  const statusRows =
    display.status === 'loaded' && display.summary !== null
      ? buildPaymentStatusRows(display.summary)
      : []

  const storeSuffix = storeName ? ` for ${storeName}` : ''

  return (
    <section
      aria-label="Live Sales & POS Analytics"
      className="flex flex-col gap-gutter-lg"
    >
      {/* Header & Period Controls */}
      <div className="rounded-md bg-surface-container border border-outline-variant p-gutter-md flex flex-col gap-gutter-md">
        <div className="flex flex-wrap items-start justify-between gap-gutter-md">
          <div className="flex flex-col gap-gutter-xs min-w-0">
            <div className="flex flex-wrap items-center gap-gutter-sm">
              <h2 className="font-title text-title-lg text-on-surface">
                Live Sales &amp; POS Analytics{storeSuffix}
              </h2>
              <Badge
                variant={
                  display.status === 'loaded' || display.status === 'empty'
                    ? 'success'
                    : display.status === 'incomplete' || display.status === 'invalid_range'
                      ? 'warning'
                      : display.status === 'error'
                        ? 'error'
                        : 'neutral'
                }
              >
                {display.status === 'loaded' || display.status === 'empty'
                  ? 'Verified POS'
                  : display.status === 'loading'
                    ? 'Verifying'
                    : display.status === 'incomplete'
                      ? 'Incomplete'
                      : display.status === 'invalid_range'
                        ? 'Check Dates'
                        : display.status === 'error'
                          ? 'Unavailable'
                          : 'Not Active'}
              </Badge>
            </div>

            <div className="flex flex-wrap items-center gap-x-gutter-md gap-y-gutter-xs font-body text-body-sm text-on-surface-variant">
              <span className="inline-flex items-center gap-gutter-xs">
                <Calendar className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{periodLabel}</span>
              </span>
              {asOfLabel ? (
                <span className="inline-flex items-center gap-gutter-xs">
                  <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>As of {asOfLabel}</span>
                </span>
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-gutter-sm">
            <SegmentedToggle
              options={DASHBOARD_SALES_PERIOD_OPTIONS}
              value={preset}
              onChange={handlePresetChange}
              ariaLabel="Sales analytics reporting period"
            />
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
              isLoading={display.status === 'loading'}
              loadingText="Refreshing"
              disabled={!display.canRetry}
              onClick={handleRefresh}
            >
              Refresh
            </Button>
            <Link
              to="/pos"
              className={getButtonClasses({ variant: 'primary', size: 'sm' })}
            >
              Open POS
            </Link>
            <Link
              to="/sales"
              className={getButtonClasses({ variant: 'secondary', size: 'sm' })}
            >
              Sales History
            </Link>
          </div>
        </div>

        {/* Custom IST Date Inputs */}
        {preset === 'custom' ? (
          <div className="pt-gutter-sm border-t border-outline-variant flex flex-wrap items-end justify-between gap-gutter-md">
            <div className="flex flex-wrap items-end gap-gutter-md">
              <div className="flex flex-col gap-gutter-xs">
                <label
                  htmlFor={fromDateId}
                  className="font-label text-label-sm text-on-surface-variant"
                >
                  Start Date (IST)
                </label>
                <input
                  id={fromDateId}
                  type="date"
                  value={customFromDate}
                  onChange={(event) => setCustomFromDate(event.target.value)}
                  aria-invalid={!customValidation.ok}
                  className={DATE_INPUT_CLASSES}
                />
              </div>

              <div className="flex flex-col gap-gutter-xs">
                <label
                  htmlFor={toDateId}
                  className="font-label text-label-sm text-on-surface-variant"
                >
                  End Date (IST)
                </label>
                <input
                  id={toDateId}
                  type="date"
                  value={customToDate}
                  onChange={(event) => setCustomToDate(event.target.value)}
                  aria-invalid={!customValidation.ok}
                  className={DATE_INPUT_CLASSES}
                />
              </div>
            </div>

            <p className="font-body text-body-sm text-on-surface-variant">
              Inclusive IST (+05:30) calendar dates • Up to {MAX_CUSTOM_RANGE_DAYS} days
            </p>
          </div>
        ) : null}
      </div>

      {/* State Bodies — all 7 statuses handled explicitly; totals shown ONLY on 'loaded' */}
      {display.status === 'unavailable' ? (
        <StatusBanner
          tone="warning"
          icon={<ShieldAlert className="w-4 h-4 text-warning" />}
          title="Sales analytics unavailable"
          description={display.message}
        />
      ) : null}

      {display.status === 'invalid_range' ? (
        <StatusBanner
          tone="warning"
          icon={<AlertTriangle className="w-4 h-4 text-warning" />}
          title="Choose a valid reporting period"
          description={display.message}
          actions={
            preset === 'custom' ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => handlePresetChange(DEFAULT_DASHBOARD_SALES_PRESET)}
              >
                Reset to 30D
              </Button>
            ) : undefined
          }
        />
      ) : null}

      {display.status === 'loading' ? (
        <div className="flex flex-col gap-gutter-md">
          <div
            role="status"
            aria-live="polite"
            className="sr-only"
          >
            {display.message}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-gutter-md items-stretch">
            <KpiCard label="Billed Sales Revenue" value="—" isLoading />
            <KpiCard label="Collected Cash & Digital" value="—" isLoading />
            <KpiCard label="Unpaid Credit (Khata)" value="—" isLoading />
            <KpiCard label="Verified Gross Profit" value="—" isLoading />
          </div>
        </div>
      ) : null}

      {display.status === 'empty' ? (
        <div className="rounded-md bg-surface-container border border-outline-variant p-gutter-xl text-center flex flex-col items-center gap-gutter-sm">
          <ReceiptText
            className="w-8 h-8 text-on-surface-variant"
            aria-hidden="true"
          />
          <p className="font-title text-title-md text-on-surface">
            No verified sales in this period
          </p>
          <p className="font-body text-body-md text-on-surface-variant max-w-lg">
            {display.message} Record a sale at the POS counter or choose a wider date range.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-gutter-sm pt-gutter-xs">
            <Link
              to="/pos"
              className={getButtonClasses({ variant: 'primary', size: 'sm' })}
            >
              Open POS Checkout
            </Link>
            <Link
              to="/sales"
              className={getButtonClasses({ variant: 'secondary', size: 'sm' })}
            >
              View Sales History
            </Link>
          </div>
        </div>
      ) : null}

      {display.status === 'incomplete' ? (
        <StatusBanner
          tone="warning"
          announce
          icon={<AlertTriangle className="w-4 h-4 text-warning" />}
          title="Sales totals incomplete"
          description={display.message}
          badge={
            display.loadedCount > 0 ? (
              <Badge variant="warning">
                {display.loadedCount.toLocaleString('en-IN')} read
              </Badge>
            ) : undefined
          }
          actions={
            <div className="flex flex-wrap items-center gap-gutter-sm">
              <Button variant="secondary" size="sm" onClick={handleRefresh}>
                Retry
              </Button>
              <Link
                to="/sales"
                className={getButtonClasses({ variant: 'secondary', size: 'sm' })}
              >
                Open Sales History
              </Link>
            </div>
          }
        />
      ) : null}

      {display.status === 'error' ? (
        <StatusBanner
          tone="error"
          icon={<ShieldAlert className="w-4 h-4 text-error" />}
          title="Could not load sales totals"
          description={display.message}
          actions={
            <Button variant="secondary" size="sm" onClick={handleRefresh}>
              Retry
            </Button>
          }
        />
      ) : null}

      {display.status === 'loaded' && display.summary !== null ? (
        <div className="flex flex-col gap-gutter-lg">
          {/* 4 Verified KPIs */}
          <section
            aria-label="Verified Sales Key Performance Indicators"
            className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-gutter-md items-stretch"
          >
            {kpis.map((kpi) => (
              <KpiCard
                key={kpi.id}
                label={kpi.label}
                value={kpi.value}
                delta={kpi.delta}
                valueTone={kpi.valueTone}
                deltaTone={kpi.deltaTone}
                icon={KPI_ICONS[kpi.id]}
                iconTone={kpi.iconTone}
              />
            ))}
          </section>

          {/* Payment Method & Payment Status Breakdowns */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-gutter-md items-stretch">
            <section
              aria-label="Payment Method Breakdown"
              className="rounded-md bg-surface-container border border-outline-variant p-gutter-lg flex flex-col gap-gutter-md"
            >
              <header className="flex items-center justify-between gap-gutter-sm">
                <div className="flex items-center gap-gutter-sm">
                  <CreditCard
                    className="w-4 h-4 text-accent shrink-0"
                    aria-hidden="true"
                  />
                  <h3 className="font-title text-title-md text-on-surface">
                    Payment Method Breakdown
                  </h3>
                </div>
                <span className="font-label text-label-sm text-on-surface-variant">
                  Share of billed sales
                </span>
              </header>

              <ul className="flex flex-col gap-gutter-sm">
                {paymentRows.map((row) => (
                  <li
                    key={row.method}
                    className="rounded bg-surface-container-low border border-outline-variant px-gutter-md py-gutter-sm flex flex-wrap items-center justify-between gap-gutter-sm"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-gutter-xs">
                        <span className="font-label text-label-lg text-on-surface">
                          {row.label}
                        </span>
                        <Badge variant={row.isCredit && row.count > 0 ? 'warning' : 'neutral'}>
                          {row.countLabel}
                        </Badge>
                      </div>
                      <p className="font-body text-body-sm text-on-surface-variant">
                        {row.isCredit
                          ? `Collected at counter: ${row.paidFormatted}`
                          : `Collected: ${row.paidFormatted}`}
                      </p>
                    </div>

                    <div className="text-right tabular-nums shrink-0">
                      <p className="font-title text-title-sm text-on-surface">
                        {row.totalFormatted}
                      </p>
                      <p className="font-label text-label-sm text-on-surface-variant">
                        {row.shareLabel}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            </section>

            <section
              aria-label="Payment Status Summary"
              className="rounded-md bg-surface-container border border-outline-variant p-gutter-lg flex flex-col justify-between gap-gutter-md"
            >
              <div className="flex flex-col gap-gutter-md">
                <header className="flex items-center justify-between gap-gutter-sm">
                  <div className="flex items-center gap-gutter-sm">
                    <ShoppingBag
                      className="w-4 h-4 text-accent shrink-0"
                      aria-hidden="true"
                    />
                    <h3 className="font-title text-title-md text-on-surface">
                      Paid vs. Unpaid Credit (Khata)
                    </h3>
                  </div>
                  <span className="font-label text-label-sm text-on-surface-variant">
                    Snapshot summary
                  </span>
                </header>

                <ul className="flex flex-col gap-gutter-sm">
                  {statusRows.map((row) => (
                    <li
                      key={row.status}
                      className="rounded bg-surface-container-low border border-outline-variant px-gutter-md py-gutter-sm flex flex-wrap items-center justify-between gap-gutter-sm"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-gutter-xs">
                          <span className="font-label text-label-lg text-on-surface">
                            {row.label}
                          </span>
                          <Badge
                            variant={
                              row.status === 'unpaid' && row.count > 0
                                ? 'warning'
                                : row.status === 'paid' && row.count > 0
                                  ? 'success'
                                  : 'neutral'
                            }
                          >
                            {row.countLabel}
                          </Badge>
                        </div>
                        <p className="font-body text-body-sm text-on-surface-variant tabular-nums">
                          {row.secondaryLabel}: {row.secondaryFormatted}
                        </p>
                      </div>

                      <div className="text-right tabular-nums shrink-0">
                        <p className="font-title text-title-sm text-on-surface">
                          {row.billedFormatted}
                        </p>
                        <p className="font-label text-label-sm text-on-surface-variant">
                          {row.shareLabel}
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>

              <p className="font-body text-body-sm text-on-surface-variant pt-gutter-sm border-t border-outline-variant">
                Totals cover only committed POS sales in this period. Unpaid Credit (Khata) is excluded from Collected Cash &amp; Digital, and gross profit uses recorded sale-time unit costs.
              </p>
            </section>
          </div>
        </div>
      ) : null}
    </section>
  )
}
