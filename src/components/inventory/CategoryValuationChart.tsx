import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import type { CategoryInventoryBreakdown } from '../../types/inventory.ts'
import { formatInr } from '../../utils/formatCurrency.ts'
import { Badge } from '../ui/Badge.tsx'

export interface CategoryValuationChartProps {
  readonly categories: readonly CategoryInventoryBreakdown[]
}

interface CategoryChartDatum {
  readonly shortLabel: string
  readonly category: string
  readonly totalCostValue: number
  readonly potentialRetailValue: number
  readonly unrealizedProfit: number
  readonly skuCount: number
  readonly deadStockCostValue: number
}

function truncateCategoryLabel(label: string): string {
  if (label.length <= 14) return label
  return `${label.slice(0, 13)}…`
}

function formatCompactInrAxis(value: number): string {
  if (value >= 100000) {
    return `₹${(value / 100000).toFixed(1)}L`
  }
  if (value >= 1000) {
    return `₹${Math.round(value / 1000)}k`
  }
  return `₹${Math.round(value)}`
}

interface CustomTooltipProps {
  active?: boolean
  payload?: readonly { payload?: CategoryChartDatum }[]
}

function CategoryChartTooltip({ active, payload }: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) return null
  const datum = payload[0]?.payload
  if (!datum) return null

  return (
    <div className="rounded-md bg-surface-container border border-outline-variant p-gutter-sm flex flex-col gap-gutter-xs max-w-xs">
      <p className="font-title text-title-md text-on-surface">
        {datum.category}
      </p>
      <p className="font-label text-label-sm text-on-surface-variant tabular-nums">
        {datum.skuCount} active {datum.skuCount === 1 ? 'SKU' : 'SKUs'}
      </p>
      <div className="flex items-center justify-between gap-gutter-md font-label text-label-sm tabular-nums">
        <span className="text-on-surface-variant flex items-center gap-gutter-xs">
          <span className="w-2.5 h-2.5 rounded-sm bg-accent inline-block" />
          At Cost
        </span>
        <span className="text-accent">{formatInr(datum.totalCostValue)}</span>
      </div>
      <div className="flex items-center justify-between gap-gutter-md font-label text-label-sm tabular-nums">
        <span className="text-on-surface-variant flex items-center gap-gutter-xs">
          <span className="w-2.5 h-2.5 rounded-sm bg-electric-blue inline-block" />
          Potential Retail
        </span>
        <span className="text-electric-blue">
          {formatInr(datum.potentialRetailValue)}
        </span>
      </div>
      <div className="flex items-center justify-between gap-gutter-md font-label text-label-sm tabular-nums pt-gutter-xs border-t border-outline-variant">
        <span className="text-on-surface-variant">Unrealized Profit</span>
        <span
          className={
            datum.unrealizedProfit < 0 ? 'text-error' : 'text-success'
          }
        >
          {formatInr(datum.unrealizedProfit)}
        </span>
      </div>
    </div>
  )
}

export function CategoryValuationChart({
  categories,
}: CategoryValuationChartProps) {
  if (categories.length === 0) {
    return (
      <div className="rounded-md bg-surface-container-low border border-outline-variant p-gutter-lg text-center">
        <p className="font-body text-body-md text-on-surface-variant">
          No active SKU categories available for valuation breakdown yet.
        </p>
      </div>
    )
  }

  const chartData: CategoryChartDatum[] = categories.slice(0, 6).map((cat) => ({
    shortLabel: truncateCategoryLabel(cat.category),
    category: cat.category,
    totalCostValue: cat.totalCostValue,
    potentialRetailValue: cat.potentialRetailValue,
    unrealizedProfit: cat.potentialUnrealizedGrossProfit,
    skuCount: cat.skuCount,
    deadStockCostValue: cat.deadStockCostValue,
  }))

  return (
    <div className="flex flex-col gap-gutter-md">
      <div className="rounded-md bg-surface-container-low border border-outline-variant p-gutter-md">
        <div
          role="img"
          aria-label="Category inventory cost valuation versus potential retail value"
          className="w-full h-56 min-w-0"
        >
          <ResponsiveContainer width="100%" height={224} minWidth={0}>
            <BarChart
              data={chartData}
              margin={{ top: 10, right: 12, left: 0, bottom: 0 }}
            >
              <CartesianGrid
                stroke="var(--color-outline-variant)"
                strokeDasharray="4 4"
                vertical={false}
              />
              <XAxis
                dataKey="shortLabel"
                tick={{
                  fill: 'var(--color-on-surface-variant)',
                  fontSize: 11,
                  fontFamily: 'var(--font-body)',
                }}
                axisLine={{ stroke: 'var(--color-outline-variant)' }}
                tickLine={false}
                interval={0}
              />
              <YAxis
                tickFormatter={formatCompactInrAxis}
                tick={{
                  fill: 'var(--color-on-surface-variant)',
                  fontSize: 11,
                  fontFamily: 'var(--font-body)',
                }}
                axisLine={false}
                tickLine={false}
                width={52}
              />
              <Tooltip
                cursor={{ fill: 'var(--color-surface-container-high)', opacity: 0.45 }}
                content={(tooltipProps) => (
                  <CategoryChartTooltip
                    active={tooltipProps.active}
                    payload={
                      tooltipProps.payload as
                        | readonly { payload?: CategoryChartDatum }[]
                        | undefined
                    }
                  />
                )}
              />
              <Bar
                dataKey="totalCostValue"
                name="At Cost"
                fill="var(--color-primary)"
                radius={[4, 4, 0, 0]}
                maxBarSize={32}
                isAnimationActive={false}
              />
              <Bar
                dataKey="potentialRetailValue"
                name="Potential Retail"
                fill="var(--color-accent)"
                radius={[4, 4, 0, 0]}
                maxBarSize={32}
                isAnimationActive={false}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="flex flex-wrap items-center gap-gutter-lg pt-gutter-sm border-t border-outline-variant mt-gutter-sm">
          <div className="flex items-center gap-gutter-xs">
            <span className="w-3 h-3 rounded-sm bg-primary" aria-hidden="true" />
            <span className="font-label text-label-sm text-on-surface-variant">
              Stock Value (at Cost)
            </span>
          </div>
          <div className="flex items-center gap-gutter-xs">
            <span
              className="w-3 h-3 rounded-sm bg-accent"
              aria-hidden="true"
            />
            <span className="font-label text-label-sm text-on-surface-variant">
              Potential Retail Value (Not Actual Sales)
            </span>
          </div>
        </div>
      </div>

      {/* Category Health & Capital Breakdown */}
      <div className="divide-y divide-outline-variant rounded-md bg-surface-container-low border border-outline-variant">
        {categories.map((cat) => (
          <div
            key={cat.category}
            className="px-gutter-md py-gutter-sm flex flex-wrap items-center justify-between gap-gutter-sm"
          >
            <div className="min-w-0">
              <p className="font-title text-title-md text-on-surface">
                {cat.category}
              </p>
              <p className="font-label text-label-sm text-on-surface-variant tabular-nums">
                {cat.skuCount} {cat.skuCount === 1 ? 'SKU' : 'SKUs'}, Cost{' '}
                {formatInr(cat.totalCostValue)}, Unrealized profit{' '}
                {formatInr(cat.potentialUnrealizedGrossProfit)}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-gutter-xs">
              {cat.healthyCount > 0 ? (
                <Badge variant="success">{cat.healthyCount} Healthy</Badge>
              ) : null}
              {cat.lowStockCount > 0 ? (
                <Badge variant="warning">{cat.lowStockCount} Low</Badge>
              ) : null}
              {cat.deadStockCount > 0 ? (
                <Badge variant="error">{cat.deadStockCount} Dead</Badge>
              ) : null}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
