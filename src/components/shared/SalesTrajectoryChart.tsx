import { useId } from 'react'
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import type { SalesCurrencyUnit, SalesSeriesConfig } from '../../types/dashboard.ts'

export interface SalesTrajectoryChartProps {
  series: SalesSeriesConfig
  className?: string
}

function formatAxisCurrency(value: number, unit: SalesCurrencyUnit): string {
  if (unit === 'thousands') {
    return `₹${value}k`
  }
  return `₹${value}L`
}

function formatTooltipCurrency(value: number, unit: SalesCurrencyUnit): string {
  if (unit === 'thousands') {
    return `₹${Math.round(value * 1000).toLocaleString('en-IN')}`
  }
  return `₹${Number(value.toFixed(2))}L`
}

interface CustomTooltipPayloadItem {
  dataKey?: unknown
  name?: string | number
  value?: unknown
  color?: string
}

interface CustomTooltipProps {
  active?: boolean
  label?: string | number
  payload?: readonly CustomTooltipPayloadItem[]
  unit: SalesCurrencyUnit
}

function SalesChartTooltip({ active, label, payload, unit }: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) return null

  return (
    <div className="rounded-md bg-surface-container border border-outline-variant p-gutter-sm flex flex-col gap-gutter-xs">
      <p className="font-label text-label-sm text-on-surface">{label}</p>
      {payload.map((entry) => {
        const numericValue = typeof entry.value === 'number' ? entry.value : Number(entry.value)
        if (Number.isNaN(numericValue)) return null
        const isForecast = entry.dataKey === 'forecast'
        return (
          <div
            key={String(entry.dataKey)}
            className="flex items-center justify-between gap-gutter-md font-label text-label-sm tabular-nums"
          >
            <span className="flex items-center gap-gutter-xs text-on-surface-variant">
              <span
                className={`w-2.5 h-1 rounded-full ${
                  isForecast ? 'bg-accent' : 'bg-primary'
                }`}
              />
              {isForecast ? 'AI Forecast' : 'Actual Revenue'}
            </span>
            <span className={isForecast ? 'text-accent' : 'text-primary'}>
              {formatTooltipCurrency(numericValue, unit)}
            </span>
          </div>
        )
      })}
    </div>
  )
}

export function SalesTrajectoryChart({
  series,
  className = '',
}: SalesTrajectoryChartProps) {
  const gradientId = useId().replace(/:/g, '')

  return (
    <div
      className={`rounded-md bg-surface-container-low border border-outline-variant p-gutter-md ${className}`.trim()}
    >
      <div
        role="img"
        aria-label={series.ariaLabel}
        className="w-full h-56 min-w-0"
      >
        <ResponsiveContainer width="100%" height={224} minWidth={0}>
          <ComposedChart
            data={[...series.data]}
            margin={{ top: 10, right: 12, left: 0, bottom: 0 }}
          >
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--color-primary)" stopOpacity={0.25} />
                <stop offset="100%" stopColor="var(--color-primary)" stopOpacity={0} />
              </linearGradient>
            </defs>

            <CartesianGrid
              stroke="var(--color-outline-variant)"
              strokeDasharray="4 4"
              vertical={false}
            />

            <XAxis
              dataKey="label"
              tick={{ fill: 'var(--color-on-surface-variant)', fontSize: 11, fontFamily: 'var(--font-body)' }}
              axisLine={{ stroke: 'var(--color-outline-variant)' }}
              tickLine={false}
              dy={6}
            />

            <YAxis
              domain={[series.yDomain[0], series.yDomain[1]]}
              ticks={[...series.yTicks]}
              tickFormatter={(value: number) => formatAxisCurrency(value, series.unit)}
              tick={{ fill: 'var(--color-on-surface-variant)', fontSize: 11, fontFamily: 'var(--font-body)' }}
              axisLine={false}
              tickLine={false}
              width={48}
            />

            <Tooltip
              cursor={{ stroke: 'var(--color-outline)', strokeDasharray: '4 4' }}
              content={(tooltipProps) => (
                <SalesChartTooltip
                  active={tooltipProps.active}
                  label={tooltipProps.label}
                  payload={tooltipProps.payload}
                  unit={series.unit}
                />
              )}
            />

            <Area
              type="monotone"
              dataKey="actual"
              name="Actual Revenue"
              stroke="var(--color-primary)"
              strokeWidth={3}
              fill={`url(#${gradientId})`}
              dot={{ r: 3.5, fill: 'var(--color-primary)', strokeWidth: 0 }}
              activeDot={{ r: 5, fill: 'var(--color-primary)', stroke: 'var(--color-surface-container)', strokeWidth: 2 }}
              isAnimationActive={false}
            />

            <Line
              type="monotone"
              dataKey="forecast"
              name="AI Forecast"
              stroke="var(--color-accent)"
              strokeWidth={2}
              strokeDasharray="6 4"
              dot={{ r: 3, fill: 'var(--color-accent)', strokeWidth: 0 }}
              activeDot={{ r: 5, fill: 'var(--color-accent)', stroke: 'var(--color-surface-container)', strokeWidth: 2 }}
              connectNulls={false}
              isAnimationActive={false}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>

      <div className="flex flex-wrap items-center gap-gutter-lg pt-gutter-sm border-t border-outline-variant mt-gutter-sm">
        <div className="flex items-center gap-gutter-xs">
          <span className="w-3 h-1 rounded-full bg-primary" aria-hidden="true" />
          <span className="font-label text-label-sm text-on-surface-variant">
            Actual Revenue
          </span>
        </div>
        <div className="flex items-center gap-gutter-xs">
          <span className="w-3 h-1 rounded-full bg-accent" aria-hidden="true" />
          <span className="font-label text-label-sm text-on-surface-variant">
            AI Forecast
          </span>
        </div>
      </div>
    </div>
  )
}
