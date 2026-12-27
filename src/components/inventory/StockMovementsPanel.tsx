import { useMemo } from 'react'
import type {
  InventoryMovementRecord,
  InventoryMovementSummary,
  ProductRecord,
} from '../../types/inventory.ts'
import { formatInr } from '../../utils/formatCurrency.ts'
import { Panel, PANEL_LINK_CLASSES } from '../shared/Panel.tsx'
import { Button } from '../ui/Button.tsx'
import { StatusBanner } from '../ui/StatusBanner.tsx'
import { formatMovementTime, MOVEMENT_LABELS, signedQuantity } from './stockDisplay.ts'
import { unitFor } from '../../utils/plural.ts'

export interface StockMovementsPanelProps {
  readonly movements: readonly InventoryMovementRecord[]
  readonly summary: InventoryMovementSummary
  readonly products: readonly ProductRecord[]
  readonly isLoading: boolean
  readonly error: string | null
  readonly onReload: () => Promise<void>
}

const SHOWN = 8

/** What went in and out of stock. Read only. */
export function StockMovementsPanel({
  movements,
  summary,
  products,
  isLoading,
  error,
  onReload,
}: StockMovementsPanelProps) {
  const productById = useMemo(
    () => new Map(products.map((product) => [product.id, product])),
    [products],
  )

  const figures = [
    ['Movements', summary.totalMovements.toLocaleString('en-IN'), null],
    ['Received', `+${summary.restockUnits}`, `${summary.restockCount} times`],
    [
      'Adjusted or imported',
      String(summary.manualAdjustmentCount + summary.importEventCount),
      null,
    ],
    summary.shrinkageCount > 0
      ? [
          'Damaged or lost',
          `-${summary.shrinkageUnits}`,
          `${formatInr(summary.shrinkageCostImpact)} at cost`,
        ]
      : ['Returned', `+${summary.returnUnits}`, `${summary.returnCount} times`],
  ] as const

  return (
    <Panel
      title="Stock movements"
      description="Every change to your stock, newest first. The totals cover the latest 200 records at most."
      action={
        <button
          type="button"
          disabled={isLoading}
          onClick={() => {
            void onReload()
          }}
          className={`${PANEL_LINK_CLASSES} cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed`}
        >
          Refresh
        </button>
      }
    >
      {isLoading ? (
        <p
          role="status"
          aria-live="polite"
          className="pt-gutter-md font-body text-body-md text-on-surface-variant"
        >
          Loading stock movements…
        </p>
      ) : error ? (
        <StatusBanner
          tone="error"
          className="mt-gutter-md"
          description={error}
          actions={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                void onReload()
              }}
            >
              Try Again
            </Button>
          }
        />
      ) : summary.totalMovements === 0 ? (
        <p className="pt-gutter-md font-body text-body-md text-on-surface-variant">
          Nothing has moved yet. Imports, adjustments, sales and deliveries will
          appear here.
        </p>
      ) : (
        <>
          <dl className="py-gutter-md grid grid-cols-2 lg:grid-cols-4 gap-gutter-md">
            {figures.map(([label, value, note]) => (
              <div key={label} className="min-w-0">
                <dt className="font-body text-body-sm text-on-surface-variant">
                  {label}
                </dt>
                <dd className="font-headline text-headline-sm text-on-surface tabular-nums break-words">
                  {value}
                </dd>
                {note ? (
                  <dd className="font-body text-body-sm text-on-surface-variant tabular-nums">
                    {note}
                  </dd>
                ) : null}
              </div>
            ))}
          </dl>
          <ul className="border-t border-outline-variant divide-y divide-outline-variant">
            {movements.slice(0, SHOWN).map((movement) => {
              const product = productById.get(movement.productId)
              return (
                <li
                  key={movement.id}
                  className="py-3 last:pb-0 grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_8rem] gap-x-gutter-md gap-y-gutter-xs"
                >
                  <div className="min-w-0">
                    <p className="font-title text-title-sm text-on-surface break-words">
                      {product?.productName ?? 'Unknown product'}
                    </p>
                    <p className="font-body text-body-sm text-on-surface-variant">
                      {MOVEMENT_LABELS[movement.movementType]}
                    </p>
                  </div>
                  <div className="col-span-2 row-start-2 sm:col-span-1 sm:col-start-2 sm:row-start-1 min-w-0 font-body text-body-sm text-on-surface-variant">
                    <p>{formatMovementTime(movement.createdAt)}</p>
                    {movement.note ? <p className="break-words">{movement.note}</p> : null}
                  </div>
                  <div className="sm:col-start-3 text-right tabular-nums">
                    <p
                      className={`font-title text-title-md font-extrabold ${movement.quantityDelta < 0 ? 'text-error' : 'text-success'}`}
                    >
                      {signedQuantity(movement.quantityDelta)}{' '}
                      <span className="font-body text-body-sm font-normal">
                        {unitFor(movement.quantityDelta, product?.unitLabel ?? 'units')}
                      </span>
                    </p>
                    <p className="font-body text-body-sm text-on-surface-variant">
                      {movement.stockBefore} → {movement.stockAfter}
                    </p>
                  </div>
                </li>
              )
            })}
          </ul>
        </>
      )}
    </Panel>
  )
}
