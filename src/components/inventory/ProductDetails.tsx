import { useEffect, useRef, useState, type ReactNode } from 'react'
import type {
  InventoryMovementRecord,
  InventoryThresholds,
  ProductRecord,
  ReorderQueueItemRecord,
} from '../../types/inventory.ts'
import {
  calculateProfitMarginPercent,
  formatInr,
  formatMarginPercent,
} from '../../utils/formatCurrency.ts'
import {
  evaluateStockStatus,
  getDefaultReorderQuantity,
  getEffectiveReorderThreshold,
} from '../../utils/inventoryStatus.ts'
import { Button } from '../ui/Button.tsx'
import { StatusBanner } from '../ui/StatusBanner.tsx'
import {
  agingText,
  CLASSIFICATION_LABELS,
  formatMovementTime,
  MOVEMENT_LABELS,
  signedQuantity,
  stockLevelPercent,
} from './stockDisplay.ts'

export interface ProductDetailsProps {
  readonly item: ProductRecord
  readonly thresholds: InventoryThresholds
  readonly activeReorders: readonly ReorderQueueItemRecord[]
  /** The movements already loaded for the shop, newest first. */
  readonly movements: readonly InventoryMovementRecord[]
  readonly isMovementsLoading: boolean
  readonly movementsError: string | null
  /** Suggested order quantity by product id, for products on the suggestion list. */
  readonly reorderQuantities?: ReadonlyMap<string, number>
  readonly onQueueReorder: (item: ProductRecord, quantity?: number) => Promise<{ error: string | null }>
  readonly onOpenReorderQueue: (item: ProductRecord) => void
  readonly onEditProduct: (item: ProductRecord) => void
  readonly onAdjustStock: (item: ProductRecord) => void
  readonly onReceiveStock: (item: ProductRecord) => void
  readonly onToggleActive: (
    item: ProductRecord,
    nextActive: boolean,
  ) => Promise<{ error: string | null }>
  readonly onClose: () => void
  /** Shown beside the product name, such as a close button. */
  readonly action?: ReactNode
}

const OUTLINE_BUTTON =
  'border-chocolate! hover:bg-chocolate/10! disabled:bg-transparent!'

/** Half circle: the notch at the top is the reorder level. */
function StockDial({
  percent,
  amount,
}: {
  readonly percent: number
  readonly amount: string
}) {
  const arc = 'M -100 0 A 100 100 0 0 1 100 0'
  return (
    <svg viewBox="-120 -128 240 136" aria-hidden="true" className="block w-full max-w-64 mx-auto">
      <path d={arc} fill="none" strokeWidth="26" className="stroke-chocolate/30" />
      {percent > 0 ? (
        <path
          d={arc}
          fill="none"
          strokeWidth="26"
          pathLength={100}
          strokeDasharray={`${percent} 100`}
          className="stroke-chocolate"
        />
      ) : null}
      <line y1="-124" y2="-82" strokeWidth="4" className="stroke-chocolate" />
      <text
        y="0"
        textAnchor="middle"
        fontSize={Math.min(72, Math.floor(230 / Math.max(1, amount.length)))}
        className="fill-chocolate font-headline font-extrabold"
      >
        {amount}
      </text>
    </svg>
  )
}

/** One product: its stock, prices, latest movements and every action for it. */
export function ProductDetails({
  item,
  thresholds,
  activeReorders,
  movements,
  isMovementsLoading,
  movementsError,
  onQueueReorder,
  onOpenReorderQueue,
  onEditProduct,
  onAdjustStock,
  onReceiveStock,
  onToggleActive,
  onClose,
  action,
  reorderQuantities,
}: ProductDetailsProps) {
  const [isToggling, setIsToggling] = useState(false)
  const [isQueueing, setIsQueueing] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const isMountedRef = useRef(true)

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
    }
  }, [])

  const status = evaluateStockStatus(item, thresholds)
  const reorderLevel = getEffectiveReorderThreshold(item, thresholds)
  const reorderQuantity = reorderQuantities?.get(item.id) ?? getDefaultReorderQuantity(item, thresholds)
  const isSold = item.posEligible !== false
  const margin = calculateProfitMarginPercent(item.unitCost, item.sellingPrice)
  const profitPerUnit = item.sellingPrice - item.unitCost
  const totalCostValue = item.currentStock * item.unitCost
  const queuedEntry = activeReorders.find((entry) => entry.status === 'queued')
  const orderedCount = activeReorders.filter((entry) => entry.status === 'ordered').length
  const isBusy = isToggling || isQueueing
  const productMovements = movements
    .filter((movement) => movement.productId === item.id)
    .slice(0, 5)

  const handleQueueClick = async () => {
    if (isBusy) return
    setIsQueueing(true)
    setActionError(null)
    try {
      const res = await onQueueReorder(item, reorderQuantity)
      if (!isMountedRef.current) return
      if (res.error) {
        setActionError(res.error)
      }
    } finally {
      if (isMountedRef.current) {
        setIsQueueing(false)
      }
    }
  }

  const handleToggleActiveClick = async () => {
    if (isToggling) return
    setIsToggling(true)
    setActionError(null)
    try {
      const res = await onToggleActive(item, !item.isActive)
      if (!isMountedRef.current) return
      if (res.error) {
        setActionError(res.error)
        return
      }
      onClose()
    } finally {
      if (isMountedRef.current) {
        setIsToggling(false)
      }
    }
  }

  return (
    <div className="min-w-0 rounded-xl bg-apricot text-chocolate p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md">
      <div>
        <div className="flex items-start justify-between gap-gutter-sm">
          <h2 className="min-w-0 font-headline text-headline-sm sm:text-[26px] font-extrabold break-words">
            {item.productName}
          </h2>
          {action}
        </div>
        <p className="font-mono text-mono-md break-all">{item.sku}</p>
        <p className="font-body text-body-md break-words">
          {item.category}, {CLASSIFICATION_LABELS[item.productClassification ?? 'trading_product'].toLowerCase()}
          {item.isSampleData ? ', sample data' : ''}
        </p>
      </div>

      {actionError ? (
        <StatusBanner
          tone="error"
          className="bg-error-container!"
          description={actionError}
        />
      ) : null}

      <div>
        <StockDial
          percent={stockLevelPercent(item.currentStock, reorderLevel)}
          amount={String(item.currentStock)}
        />
        <p className="pt-gutter-sm text-center font-label text-label-lg">
          {item.unitLabel} left. Reorder at {reorderLevel}.
        </p>
        <p className="text-center font-body text-body-md">
          {!item.isActive
            ? 'Archived. Its history is kept.'
            : status === 'dead_stock'
              ? 'Not selling'
              : status === 'low_stock'
                ? 'Running low'
                : 'Healthy stock'}
        </p>
      </div>

      {item.isActive && status === 'dead_stock' ? (
        <div className="rounded-lg bg-golden p-gutter-md font-body text-body-md">
          <p className="font-label text-label-lg">{agingText(item)}</p>
          <p className="break-words">
            {item.recoveryTip ??
              `${formatInr(totalCostValue)} is tied up in this product. A bundle or a lower price may help clear it.`}
          </p>
        </div>
      ) : null}

      <div className="flex flex-col gap-gutter-sm">
        {item.isActive && !queuedEntry ? (
          <Button writeAction
            variant="dark"
            fullWidth
            className="whitespace-normal!"
            isLoading={isQueueing}
            loadingText="Adding…"
            disabled={isBusy}
            onClick={() => {
              void handleQueueClick()
            }}
          >
            Reorder {reorderQuantity}
            {item.unitCost > 0
              ? `, about ${formatInr(reorderQuantity * item.unitCost)}`
              : ''}
          </Button>
        ) : null}
        {activeReorders.length > 0 ? (
          <Button
            variant="secondary"
            fullWidth
            className={OUTLINE_BUTTON}
            disabled={isBusy}
            onClick={() => onOpenReorderQueue(item)}
          >
            {[
              queuedEntry
                ? `On the order list${queuedEntry.suggestedQuantity !== null ? ` (${queuedEntry.suggestedQuantity})` : ''}`
                : null,
              orderedCount > 0 ? `Ordered (${orderedCount})` : null,
            ]
              .filter((part) => part !== null)
              .join(', ')}
          </Button>
        ) : null}
        <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-gutter-sm">
          <Button writeAction
            variant="secondary"
            className={`${OUTLINE_BUTTON} px-gutter-sm!`}
            disabled={isBusy}
            onClick={() => onAdjustStock(item)}
          >
            Adjust stock
          </Button>
          <Button writeAction
            variant="secondary"
            className={`${OUTLINE_BUTTON} px-gutter-sm!`}
            disabled={isBusy || !item.isActive}
            onClick={() => onReceiveStock(item)}
          >
            Receive stock
          </Button>
        </div>
      </div>

      <dl className="flex flex-wrap justify-between gap-x-gutter-md gap-y-gutter-sm">
        {[
          ['Sells for', isSold ? formatInr(item.sellingPrice) : 'Not sold'],
          ['Costs', formatInr(item.unitCost)],
          ['Margin', isSold ? formatMarginPercent(margin) : 'Not sold'],
        ].map(([label, value]) => (
          <div key={label}>
            <dt className="font-body text-body-sm">{label}</dt>
            <dd className="font-title text-title-lg font-extrabold tabular-nums whitespace-nowrap">
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <p className="font-body text-body-sm">
        {isSold
          ? profitPerUnit < 0
            ? `Sells ${formatInr(-profitPerUnit)} below cost. `
            : `Earns ${formatInr(profitPerUnit)} on each. `
          : ''}
        Stock is worth {formatInr(totalCostValue)} at cost. {agingText(item)}.
      </p>

      <section aria-label={`What moved for ${item.productName}`}>
        <h3 className="pb-gutter-xs border-b border-chocolate/35 font-title text-title-md font-extrabold">
          What moved
        </h3>
        {isMovementsLoading ? (
          <p role="status" className="pt-gutter-sm font-body text-body-md">
            Loading movements…
          </p>
        ) : movementsError ? (
          <p role="alert" className="pt-gutter-sm font-body text-body-md">
            {movementsError}
          </p>
        ) : productMovements.length === 0 ? (
          <p className="pt-gutter-sm font-body text-body-md">
            No movement in the shop’s latest records.
          </p>
        ) : (
          <ul className="divide-y divide-chocolate/35">
            {productMovements.map((movement) => (
              <li
                key={movement.id}
                className="py-gutter-sm flex items-start justify-between gap-gutter-md font-body text-body-md"
              >
                <span className="min-w-0">
                  <span className="block font-label text-label-lg">
                    {MOVEMENT_LABELS[movement.movementType]}
                  </span>
                  <span className="block text-body-sm break-words">
                    {movement.note ? `${movement.note}. ` : ''}
                    {formatMovementTime(movement.createdAt)}
                  </span>
                </span>
                <span className="shrink-0 font-title text-title-md font-extrabold tabular-nums">
                  {signedQuantity(movement.quantityDelta)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="pt-gutter-md border-t border-chocolate/35 grid grid-cols-1 min-[360px]:grid-cols-2 gap-gutter-sm">
        <Button writeAction
          variant="secondary"
          className={`${OUTLINE_BUTTON} px-gutter-sm!`}
          disabled={isBusy}
          onClick={() => onEditProduct(item)}
        >
          Edit details
        </Button>
        <Button writeAction
          variant="secondary"
          className={`${OUTLINE_BUTTON} px-gutter-sm!`}
          isLoading={isToggling}
          loadingText={item.isActive ? 'Archiving…' : 'Restoring…'}
          disabled={isBusy}
          onClick={() => {
            void handleToggleActiveClick()
          }}
        >
          {item.isActive ? 'Archive' : 'Reactivate'}
        </Button>
      </div>
    </div>
  )
}
