import type { StockStatus } from '../../types/inventory.ts'
import { stockLevelPercent } from './stockDisplay.ts'

export interface StockLevelBarProps {
  readonly currentStock: number
  readonly reorderLevel: number
  readonly status: StockStatus
  readonly className?: string
}

/** Stock against the reorder level, which is the notch in the middle. Decorative: the numbers are always written beside it. */
export function StockLevelBar({
  currentStock,
  reorderLevel,
  status,
  className = '',
}: StockLevelBarProps) {
  return (
    <div
      aria-hidden="true"
      className={`relative h-2.5 rounded-full bg-surface-container-highest ${className}`.trim()}
    >
      <div
        className={`h-full rounded-full ${status === 'low_stock' ? 'bg-error' : 'bg-orange'}`}
        style={{ width: `${stockLevelPercent(currentStock, reorderLevel)}%` }}
      />
      <span className="absolute -inset-y-1 left-1/2 w-0.5 bg-chocolate" />
    </div>
  )
}
