import { Banknote, Package, Sparkles } from 'lucide-react'
import {
  DASHBOARD_KPIS,
  DEAD_STOCK_SUMMARY_TEXT,
  SALES_SERIES_BY_RANGE,
} from '../../data/dashboardData.ts'
import { KpiCard } from '../shared/KpiCard.tsx'
import { SalesTrajectoryChart } from '../shared/SalesTrajectoryChart.tsx'
import { Badge } from '../ui/Badge.tsx'

export function HeroDashboardPreview() {
  const revenueKpi = DASHBOARD_KPIS[0]
  const sixMonthSeries = SALES_SERIES_BY_RANGE['6M']

  return (
    <div
      aria-label="Interactive frontend demo preview of Retailer Dashboard"
      className="rounded-lg bg-surface-container/90 backdrop-blur-md border border-outline-variant p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md"
    >
      {/* Window Bar */}
      <div className="flex flex-wrap items-center justify-between gap-gutter-sm pb-gutter-sm border-b border-outline-variant">
        <div className="flex items-center gap-gutter-sm min-w-0">
          <Badge variant="dot" dotTone="accent" dotSize="md" />
          <div className="min-w-0">
            <p className="font-title text-title-md text-on-surface truncate">
              Shree Ganesh Supermart • Pune
            </p>
            <p className="font-label text-label-sm text-on-surface-variant">
              Sample Store Workspace (Demo Preview)
            </p>
          </div>
        </div>
        <Badge variant="neutral">Sample Demo Data</Badge>
      </div>

      {/* 2 Mini KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
        <KpiCard
          label={revenueKpi.label}
          value={revenueKpi.value}
          delta={revenueKpi.delta}
          deltaTone="success"
          icon={<Banknote className="w-4 h-4" />}
          iconTone="accent"
          density="compact"
          surfaceTone="low"
        />
        <KpiCard
          label="Dead Stock Highlight"
          value="₹1,42,800"
          delta="18 SKUs (Demo)"
          deltaTone="warning"
          valueTone="warning"
          icon={<Package className="w-4 h-4" />}
          iconTone="warning"
          density="compact"
          surfaceTone="low"
        />
      </div>

      {/* Reused Sales Trajectory Chart */}
      <div className="flex flex-col gap-gutter-xs">
        <div className="flex flex-wrap items-center justify-between gap-gutter-xs">
          <span className="font-label text-label-sm text-on-surface-variant">
            {sixMonthSeries.subtitle}
          </span>
        </div>
        <SalesTrajectoryChart series={sixMonthSeries} />
      </div>

      {/* Simulated AI Co-Pilot Callout */}
      <div className="rounded-md bg-primary-container/50 border border-electric-blue/30 p-gutter-md flex items-start gap-gutter-sm">
        <Sparkles
          className="w-4 h-4 text-accent shrink-0 mt-0.5"
          aria-hidden="true"
        />
        <div className="min-w-0 flex flex-col gap-gutter-xs">
          <div className="flex flex-wrap items-center gap-gutter-xs">
            <span className="font-label text-label-sm text-accent">
              SIMULATED AI CO-PILOT PREVIEW
            </span>
          </div>
          <p className="font-body text-body-md text-on-surface text-xs leading-relaxed">
            {DEAD_STOCK_SUMMARY_TEXT}. Review bundle recovery suggestions inside the interactive AI Co-Pilot demo.
          </p>
        </div>
      </div>
    </div>
  )
}
