import { AlertTriangle, RefreshCw, ShieldAlert } from 'lucide-react'
import { useId, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  useSalesAnalytics,
  type SalesAnalyticsDeps,
} from '../../hooks/useSalesAnalytics.ts'
import { supabase } from '../../lib/supabase.ts'
import { asSalesAnalyticsClient, dayRange } from '../../services/salesAnalyticsService.ts'
import {
  DASHBOARD_SALES_PERIOD_OPTIONS,
  DEFAULT_DASHBOARD_SALES_PRESET,
  getIstDateString,
  getPresetCalendarBounds,
  getPresetSalesRange,
  IST_UTC_OFFSET,
  MAX_CUSTOM_RANGE_DAYS,
  shiftIstCalendarDate,
  validateCustomDateRange,
  type DashboardSalesFixedPreset,
  type DashboardSalesPeriodPreset,
} from '../../utils/dashboardSalesPeriod.ts'
import { formatPaiseInr } from '../../utils/money.ts'
import { SalesDial } from '../landing/SalesDial.tsx'
import { Panel, PANEL_LINK_CLASSES } from '../shared/Panel.tsx'
import { Button } from '../ui/Button.tsx'
import { getButtonClasses } from '../ui/buttonStyles.ts'
import { SegmentedToggle } from '../ui/SegmentedToggle.tsx'
import { StatusBanner } from '../ui/StatusBanner.tsx'
import { DailySalesBars } from './DailySalesBars.tsx'
import { FigureTile } from './FigureTile.tsx'
import {
  buildHourlyDial,
  formatHour,
  groupSalesByDay,
  groupSalesByHour,
} from './dashboardCharts.ts'
import {
  buildPaymentBreakdownRows,
  buildPaymentStatusRows,
  buildSalesKpiModels,
  formatAnalyticsPeriodLabel,
  formatAsOfTimestamp,
  normalizeDashboardBusinessId,
  resolveSalesAnalyticsDisplayState,
} from './dashboardLiveSalesHelpers.ts'

export interface DashboardLiveSalesSectionProps {
  readonly businessId: string | null
  readonly analyticsDeps?: SalesAnalyticsDeps
  /** Stock panels shown beside the sales chart. */
  readonly lowStockPanel: ReactNode
  readonly stockValueTile: ReactNode
  /** Stock lines for "Before you lock up". */
  readonly stockReminders: readonly DashboardReminder[]
}

export interface DashboardReminder {
  readonly id: string
  readonly text: string
  readonly actionLabel: string
  readonly to: string
}

interface DashboardLiveSalesContentProps
  extends Omit<DashboardLiveSalesSectionProps, 'analyticsDeps'> {
  readonly analyticsDeps: SalesAnalyticsDeps
}

const RECENT_DAYS = 14

const DEFAULT_FIXED_PRESET: DashboardSalesFixedPreset =
  DEFAULT_DASHBOARD_SALES_PRESET === 'custom' ? '30d' : DEFAULT_DASHBOARD_SALES_PRESET

const DATE_INPUT_CLASSES =
  'h-9 rounded bg-surface-container-low border border-outline-variant px-gutter-sm font-body text-body-sm text-on-surface focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-colors duration-state-change ease-state-change'

export function DashboardLiveSalesSection({
  businessId,
  analyticsDeps,
  ...stockPanels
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
      analyticsDeps={resolvedDeps}
      {...stockPanels}
    />
  )
}

function DashboardLiveSalesContent({
  businessId,
  analyticsDeps,
  lowStockPanel,
  stockValueTile,
  stockReminders,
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

  // The 14-day chart always ends today, whatever period is chosen above it.
  const recentRange = useMemo(
    () =>
      dayRange(
        shiftIstCalendarDate(istToday, 1 - RECENT_DAYS) ?? '',
        RECENT_DAYS,
        IST_UTC_OFFSET,
      ),
    [istToday],
  )
  const recent = useSalesAnalytics(businessId, recentRange, analyticsDeps)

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
    void recent.refresh()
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

  const isLoaded = display.status === 'loaded' && display.summary !== null
  const isComplete = isLoaded || display.status === 'empty'
  const dialRows = isLoaded ? analytics.rows : null
  const hours = useMemo(() => groupSalesByHour(dialRows ?? []), [dialRows])
  const dial = useMemo(() => buildHourlyDial(hours), [hours])
  const recentDays = useMemo(
    () => groupSalesByDay(recent.rows, istToday, RECENT_DAYS),
    [recent.rows, istToday],
  )

  const profit = kpis.find((kpi) => kpi.id === 'profit')
  const unpaid = isLoaded ? display.summary.byStatus.unpaid : null
  const reminders: readonly DashboardReminder[] = [
    ...stockReminders,
    ...(isLoaded && display.summary.unpaidKhataPaise > 0n && unpaid
      ? [
          {
            id: 'khata',
            text: `${formatPaiseInr(display.summary.unpaidKhataPaise)} is unpaid on khata from ${unpaid.count.toLocaleString('en-IN')} ${unpaid.count === 1 ? 'bill' : 'bills'}`,
            actionLabel: 'See bills',
            to: '/sales',
          },
        ]
      : []),
  ]

  const billCount = isLoaded ? display.summary.saleCount : 0
  const centreValue = isLoaded ? formatPaiseInr(display.summary.revenuePaise) : '₹0'
  const centreLabel = `${billCount.toLocaleString('en-IN')} ${billCount === 1 ? 'bill' : 'bills'}`

  return (
    <section aria-label="Sales" className="flex flex-col gap-gutter-md sm:gap-gutter-lg">
      <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
        <SegmentedToggle
          options={DASHBOARD_SALES_PERIOD_OPTIONS}
          value={preset}
          onChange={handlePresetChange}
          ariaLabel="Sales analytics reporting period"
          className="max-w-full overflow-x-auto"
        />
        <div className="flex flex-wrap items-center gap-gutter-sm">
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
            to="/sales"
            className={getButtonClasses({ variant: 'secondary', size: 'sm' })}
          >
            Sales History
          </Link>
          <Link
            to="/pos"
            className={getButtonClasses({ variant: 'primary', size: 'sm' })}
          >
            Open POS
          </Link>
        </div>
      </div>

      {preset === 'custom' ? (
        <div className="flex flex-wrap items-end gap-gutter-md rounded-xl bg-surface-container p-gutter-md">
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

          <p className="font-body text-body-sm text-on-surface-variant sm:pb-2">
            Both days are included. Up to {MAX_CUSTOM_RANGE_DAYS} days.
          </p>
        </div>
      ) : null}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-gutter-lg items-start">
        {/* Sales for the chosen period. Totals show only after a complete read. */}
        <div className="min-w-0 flex flex-col items-center gap-gutter-md text-center">
          <p className="font-body text-body-md text-on-surface-variant">
            {periodLabel}
          </p>

          {display.status === 'loading' ? (
            <div className="w-full max-w-[600px] aspect-square rounded-full bg-surface-container flex items-center justify-center">
              <p
                role="status"
                aria-live="polite"
                className="max-w-56 font-body text-body-md text-on-surface-variant"
              >
                {display.message}
              </p>
            </div>
          ) : null}

          {isComplete ? (
            <>
              <div className="w-full max-w-[600px]">
                <SalesDial
                  points={dial.points}
                  centreValue={centreValue}
                  centreLabel={centreLabel}
                  ariaLabel={`Sales by hour of the day. ${centreValue} from ${centreLabel}. ${
                    dial.bestHour === null
                      ? 'No sales to show.'
                      : dial.points
                          .filter((point) => point.value > 0)
                          .map((point) => point.title)
                          .join('; ')
                  }`}
                />
              </div>
              <div className="flex flex-col gap-gutter-xs">
                <p className="font-title text-headline-sm text-on-surface">
                  {dial.bestHour === null
                    ? 'No bills in this period'
                    : `Busiest from ${formatHour(dial.bestHour)} to ${formatHour(dial.bestHour + 1)}, ${formatPaiseInr(hours[dial.bestHour].totalPaise)}`}
                </p>
                <p className="font-body text-body-md text-on-surface-variant">
                  {dial.bestHour === null
                    ? 'Record a sale at the counter, or choose a longer period.'
                    : `Each bar is one hour of the day, from ${formatHour(dial.firstHour)} to ${formatHour(dial.endHour)}${
                        activeBounds !== null && activeBounds.fromDate !== activeBounds.toDate
                          ? ', added up over the period'
                          : ''
                      }.`}
                </p>
                {asOfLabel ? (
                  <p className="font-body text-body-sm text-on-surface-variant">
                    As of {asOfLabel}
                  </p>
                ) : null}
              </div>
            </>
          ) : null}

          <div className="w-full text-left empty:hidden">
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

            {display.status === 'incomplete' ? (
              <StatusBanner
                tone="warning"
                announce
                icon={<AlertTriangle className="w-4 h-4 text-warning" />}
                title="Sales totals incomplete"
                description={display.message}
                actions={
                  <>
                    <Button variant="secondary" size="sm" onClick={handleRefresh}>
                      Retry
                    </Button>
                    <Link
                      to="/sales"
                      className={getButtonClasses({ variant: 'secondary', size: 'sm' })}
                    >
                      Open Sales History
                    </Link>
                  </>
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
          </div>
        </div>

        <div className="min-w-0 flex flex-col gap-gutter-md">
          {lowStockPanel}

          <div className="grid grid-cols-1 min-[440px]:grid-cols-2 gap-gutter-md">
            <FigureTile
              tone="pink"
              label="Gross profit"
              value={profit?.value ?? (display.status === 'empty' ? '₹0' : '—')}
              note={profit?.delta ?? (display.status === 'empty' ? 'No sales in this period' : 'Shown when sales have loaded')}
            />
            {stockValueTile}
          </div>

          <Panel title="Before you lock up">
            {reminders.length > 0 ? (
              <ul className="divide-y divide-outline-variant">
                {reminders.map((reminder) => (
                  <li
                    key={reminder.id}
                    className="py-gutter-sm last:pb-0 flex flex-wrap items-center justify-between gap-x-gutter-md gap-y-gutter-xs"
                  >
                    <span className="font-body text-body-md text-on-surface">
                      {reminder.text}
                    </span>
                    <Link to={reminder.to} className={PANEL_LINK_CLASSES}>
                      {reminder.actionLabel}
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="pt-gutter-sm font-body text-body-md text-on-surface-variant">
                {isComplete
                  ? 'Nothing is waiting for you.'
                  : 'Reminders appear when sales have loaded.'}
              </p>
            )}
          </Panel>

          <Panel title={`Last ${RECENT_DAYS} days`}>
            {recent.status === 'loaded' || recent.status === 'empty' ? (
              <DailySalesBars days={recentDays} />
            ) : (
              <div className="pt-gutter-sm flex flex-wrap items-center justify-between gap-gutter-sm">
                <p className="font-body text-body-md text-on-surface-variant">
                  {recent.status === 'loading'
                    ? 'Loading daily sales…'
                    : (recent.message ?? 'Daily sales could not be loaded.')}
                </p>
                {recent.status === 'error' || recent.status === 'incomplete' ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      void recent.refresh()
                    }}
                  >
                    Retry
                  </Button>
                ) : null}
              </div>
            )}
          </Panel>
        </div>
      </div>

      {isLoaded ? (
        <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-gutter-md items-start">
          <Panel title="Money in this period" className="md:col-span-2 2xl:col-span-1">
            <ul className="divide-y divide-outline-variant">
              {kpis.map((kpi) => (
                <SalesFigureRow
                  key={kpi.id}
                  label={kpi.label}
                  note={kpi.delta}
                  value={kpi.value}
                  tone={kpi.valueTone === 'error' ? 'text-error' : undefined}
                />
              ))}
            </ul>
          </Panel>

          <Panel title="How customers paid">
            <ul className="divide-y divide-outline-variant">
              {paymentRows.map((row) => (
                <SalesFigureRow
                  key={row.method}
                  label={row.label}
                  note={`${row.countLabel}, ${row.isCredit ? 'collected at counter' : 'collected'} ${row.paidFormatted}`}
                  value={row.totalFormatted}
                  share={row.shareLabel}
                />
              ))}
            </ul>
          </Panel>

          <Panel title="Paid and unpaid">
            <ul className="divide-y divide-outline-variant">
              {statusRows.map((row) => (
                <SalesFigureRow
                  key={row.status}
                  label={row.label}
                  note={`${row.countLabel}, ${row.secondaryLabel.toLowerCase()} ${row.secondaryFormatted}`}
                  value={row.billedFormatted}
                  share={row.shareLabel}
                />
              ))}
            </ul>
            <p className="pt-gutter-sm border-t border-outline-variant font-body text-body-sm text-on-surface-variant">
              Totals cover only committed POS sales in this period. Unpaid Credit (Khata) is excluded from Collected Cash &amp; Digital, and gross profit uses recorded sale-time unit costs.
            </p>
          </Panel>
        </div>
      ) : null}
    </section>
  )
}

function SalesFigureRow({
  label,
  note,
  value,
  share,
  tone = 'text-on-surface',
}: {
  readonly label: string
  readonly note: string
  readonly value: string
  readonly share?: string
  readonly tone?: string
}) {
  return (
    <li className="py-gutter-sm flex items-center justify-between gap-gutter-md">
      <div className="min-w-0">
        <p className="font-label text-label-lg text-on-surface">{label}</p>
        <p className="font-body text-body-sm text-on-surface-variant tabular-nums">
          {note}
        </p>
      </div>
      <div className="shrink-0 text-right tabular-nums">
        <p className={`font-title text-title-md ${tone}`}>{value}</p>
        {share ? (
          <p className="font-body text-body-sm text-on-surface-variant">{share}</p>
        ) : null}
      </div>
    </li>
  )
}
