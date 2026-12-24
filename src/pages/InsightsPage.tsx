import { useMemo, useState } from 'react'
import { InsightsView } from '../components/market/InsightsView.tsx'
import { MarketIntelligenceTabs } from '../components/market/MarketIntelligenceTabs.tsx'
import { useMarketInsights } from '../hooks/useMarketInsights.ts'
import { useMarketLocation } from '../hooks/useMarketLocation.ts'
import { useNow } from '../hooks/useNow.ts'
import { marketProvider } from '../lib/marketProvider.ts'
import { getIstDateString, shiftIstCalendarDate } from '../utils/dashboardSalesPeriod.ts'
import { buildInsightsPeriodWindow, type InsightsPeriodPreset } from '../utils/marketInsights.ts'

export function InsightsPage() {
  const nowMs = useNow()
  const today = getIstDateString(nowMs)
  const [preset, setPreset] = useState<InsightsPeriodPreset>('30d')
  const [customFromDate, setCustomFromDate] = useState(() => shiftIstCalendarDate(today, -29) ?? today)
  const [customToDate, setCustomToDate] = useState(today)

  const periodResult = useMemo(
    () =>
      buildInsightsPeriodWindow(
        preset,
        nowMs,
        preset === 'custom' ? { fromDate: customFromDate, toDate: customToDate } : undefined,
      ),
    [preset, nowMs, customFromDate, customToDate],
  )

  const period = 'error' in periodResult ? null : periodResult
  const customError = 'error' in periodResult ? periodResult.error : null
  const { location } = useMarketLocation()

  const { report, isLoading, salesSnapshot, previousSalesSnapshot, inventoryError, movementsError, refresh } =
    useMarketInsights(period, marketProvider, location)

  const salesError =
    salesSnapshot.status === 'incomplete' ||
    salesSnapshot.status === 'error' ||
    salesSnapshot.status === 'unavailable'
      ? salesSnapshot.message
      : null

  const previousSalesError =
    previousSalesSnapshot.status === 'incomplete' ||
    previousSalesSnapshot.status === 'error' ||
    previousSalesSnapshot.status === 'unavailable'
      ? previousSalesSnapshot.message
      : null

  return (
    <div className="flex flex-col gap-gutter-md sm:gap-gutter-lg min-w-0">
      <MarketIntelligenceTabs active="insights" />
      <InsightsView
        preset={preset}
        customFromDate={customFromDate}
        customToDate={customToDate}
        customError={customError}
        isLoading={isLoading}
        salesError={salesError}
        previousSalesError={previousSalesError}
        inventoryError={inventoryError}
        movementsError={movementsError}
        report={report}
        hideTabs
        onPresetChange={setPreset}
        onCustomFromChange={setCustomFromDate}
        onCustomToChange={setCustomToDate}
        onRetry={refresh}
      />
    </div>
  )
}
