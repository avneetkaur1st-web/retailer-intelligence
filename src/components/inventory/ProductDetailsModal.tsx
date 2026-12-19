import {
  AlertTriangle,
  Archive,
  ArrowUpDown,
  CheckCircle2,
  ClipboardList,
  Pencil,
  RotateCcw,
  Sparkles,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type {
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
  getEffectiveReorderThreshold,
} from '../../utils/inventoryStatus.ts'
import { Badge } from '../ui/Badge.tsx'
import { Button } from '../ui/Button.tsx'
import { Modal } from '../ui/Modal.tsx'
import { StatusBanner } from '../ui/StatusBanner.tsx'

export interface ProductDetailsModalProps {
  item: ProductRecord | null
  thresholds: InventoryThresholds
  activeReorders: readonly ReorderQueueItemRecord[]
  onQueueReorder: (item: ProductRecord) => Promise<{ error: string | null }>
  onOpenReorderQueue: (item: ProductRecord) => void
  onEditProduct: (item: ProductRecord) => void
  onAdjustStock: (item: ProductRecord) => void
  onToggleActive: (
    item: ProductRecord,
    nextActive: boolean,
  ) => Promise<{ error: string | null }>
  onClose: () => void
}

function formatAgingCaption(item: ProductRecord): string {
  if (item.agingSource === 'verified_sale') {
    return `${item.unsoldDays} days since last verified sale`
  }
  if (item.agingSource === 'imported_estimate') {
    return `${item.unsoldDays} days (estimated from spreadsheet/sample import)`
  }
  return `${item.unsoldDays} days since stock added (no sales history yet)`
}

export function ProductDetailsModal({
  item,
  thresholds,
  activeReorders,
  onQueueReorder,
  onOpenReorderQueue,
  onEditProduct,
  onAdjustStock,
  onToggleActive,
  onClose,
}: ProductDetailsModalProps) {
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

  if (!item) {
    return (
      <Modal isOpen={false} onClose={onClose} title="Product Details">
        <div />
      </Modal>
    )
  }

  const status = evaluateStockStatus(item, thresholds)
  const reorderThreshold = getEffectiveReorderThreshold(item, thresholds)
  const marginPercent = calculateProfitMarginPercent(
    item.unitCost,
    item.sellingPrice,
  )
  const profitPerUnit = item.sellingPrice - item.unitCost
  const totalCostValue = item.currentStock * item.unitCost
  const queuedEntry = activeReorders.find((r) => r.status === 'queued')
  const orderedCount = activeReorders.filter((r) => r.status === 'ordered').length
  const isBusy = isToggling || isQueueing

  const handleQueueClick = async () => {
    if (isBusy) return
    setIsQueueing(true)
    setActionError(null)
    try {
      const res = await onQueueReorder(item)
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

  const statusBadge = !item.isActive ? (
    <Badge variant="neutral">Archived SKU</Badge>
  ) : status === 'dead_stock' ? (
    <Badge variant="error">Dead Stock • {item.unsoldDays}d</Badge>
  ) : status === 'low_stock' ? (
    <Badge variant="warning">Low Stock</Badge>
  ) : (
    <Badge variant="success">Healthy</Badge>
  )

  const defaultDeadStockTip = `${item.productName} has ${item.currentStock} ${item.unitLabel} aged ${item.unsoldDays} days (${formatInr(totalCostValue)} cost locked). Consider bundling or markdown clearance to free working capital.`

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
    <Modal
      isOpen={Boolean(item)}
      onClose={onClose}
      eyebrow={item.sku}
      title={item.productName}
      subtitle={
        <span className="inline-flex flex-wrap items-center gap-gutter-xs">
          <span>{item.category}</span>
          {item.isSampleData ? (
            <Badge variant="neutral">Sample Data</Badge>
          ) : null}
        </span>
      }
      size="lg"
      borderTone="highlighted"
      closeLabel="Close product details"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-gutter-sm w-full">
          <div className="flex flex-wrap items-center gap-gutter-sm">
            <Button
              variant="secondary"
              size="md"
              leftIcon={<Pencil className="w-4 h-4" />}
              disabled={isBusy}
              onClick={() => onEditProduct(item)}
            >
              Edit Details
            </Button>
            <Button
              variant="primary"
              size="md"
              leftIcon={<ArrowUpDown className="w-4 h-4" />}
              disabled={isBusy}
              onClick={() => onAdjustStock(item)}
            >
              Adjust Stock
            </Button>
            {activeReorders.length > 0 ? (
              <Button
                variant="secondary"
                size="md"
                leftIcon={<ClipboardList className="w-4 h-4" />}
                disabled={isBusy}
                onClick={() => onOpenReorderQueue(item)}
              >
                Manage Orders ({activeReorders.length})
              </Button>
            ) : null}
            {item.isActive && !queuedEntry ? (
              <Button
                variant="secondary"
                size="md"
                isLoading={isQueueing}
                loadingText="Queueing..."
                disabled={isBusy}
                onClick={() => {
                  void handleQueueClick()
                }}
              >
                Queue Reorder
              </Button>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-gutter-sm">
            <Button
              variant={item.isActive ? 'danger-outline' : 'secondary'}
              size="md"
              isLoading={isToggling}
              loadingText={item.isActive ? 'Archiving...' : 'Reactivating...'}
              disabled={isBusy}
              leftIcon={
                item.isActive ? (
                  <Archive className="w-4 h-4" />
                ) : (
                  <RotateCcw className="w-4 h-4" />
                )
              }
              onClick={() => {
                void handleToggleActiveClick()
              }}
            >
              {item.isActive ? 'Archive SKU' : 'Reactivate SKU'}
            </Button>
            <Button
              variant="secondary"
              size="md"
              disabled={isBusy}
              onClick={onClose}
            >
              Close
            </Button>
          </div>
        </div>
      }
    >
      {actionError ? <StatusBanner tone="error" description={actionError} /> : null}

      <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
        <span className="font-label text-label-sm text-on-surface-variant">
          Current Status (Dead Stock priority ≥ {thresholds.deadStockMinDaysUnsold}d)
        </span>
        {statusBadge}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-gutter-sm rounded-md bg-surface-container-low border border-outline-variant p-gutter-md">
        <div>
          <span className="font-label text-label-sm text-on-surface-variant block">
            Current Stock
          </span>
          <span className="font-title text-title-md text-on-surface tabular-nums">
            {item.currentStock} {item.unitLabel}
          </span>
        </div>
        <div>
          <span className="font-label text-label-sm text-on-surface-variant block">
            Reorder Threshold
          </span>
          <span className="font-title text-title-md text-on-surface tabular-nums">
            {reorderThreshold} {item.unitLabel}
          </span>
        </div>
        <div>
          <span className="font-label text-label-sm text-on-surface-variant block">
            Inventory Aging
          </span>
          <span
            className={`font-title text-title-md tabular-nums ${
              item.unsoldDays >= thresholds.deadStockMinDaysUnsold
                ? 'text-error'
                : 'text-on-surface'
            }`}
          >
            {item.unsoldDays} days
          </span>
        </div>
        <div>
          <span className="font-label text-label-sm text-on-surface-variant block">
            Unit Cost
          </span>
          <span className="font-title text-title-md text-on-surface tabular-nums">
            {formatInr(item.unitCost)}
          </span>
        </div>
        <div>
          <span className="font-label text-label-sm text-on-surface-variant block">
            Selling Price
          </span>
          <span className="font-title text-title-md text-on-surface tabular-nums">
            {formatInr(item.sellingPrice)}
          </span>
        </div>
        <div>
          <span className="font-label text-label-sm text-on-surface-variant block">
            Profit Margin
          </span>
          <span
            className={`font-title text-title-md tabular-nums ${
              profitPerUnit < 0 ? 'text-error' : 'text-success'
            }`}
          >
            {formatMarginPercent(marginPercent)} ({formatInr(profitPerUnit)}/u)
          </span>
        </div>
      </div>

      <div className="rounded bg-surface-container-low border border-outline-variant px-gutter-md py-gutter-sm flex flex-wrap items-center justify-between gap-gutter-sm">
        <span className="font-label text-label-sm text-on-surface-variant">
          Inventory Value (at Cost) • {formatAgingCaption(item)}
        </span>
        <span className="font-title text-title-md text-accent tabular-nums">
          {formatInr(totalCostValue)}
        </span>
      </div>

      {activeReorders.length > 0 ? (
        <div className="rounded bg-surface-container-low border border-outline-variant px-gutter-md py-gutter-sm flex flex-wrap items-center justify-between gap-gutter-sm">
          <div className="flex flex-wrap items-center gap-gutter-xs">
            <span className="font-label text-label-sm text-on-surface">
              Active Reorders:
            </span>
            {queuedEntry ? (
              <Badge variant="warning">
                1 Queued
                {queuedEntry.suggestedQuantity !== null
                  ? ` (${queuedEntry.suggestedQuantity} ${item.unitLabel})`
                  : ''}
              </Badge>
            ) : null}
            {orderedCount > 0 ? (
              <Badge variant="accent">{orderedCount} Ordered</Badge>
            ) : null}
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onOpenReorderQueue(item)}
          >
            Open Queue
          </Button>
        </div>
      ) : null}

      {!item.isActive ? (
        <StatusBanner
          tone="info"
          icon={<Archive className="w-4 h-4 text-accent" />}
          title="Archived SKU"
          description="This product is archived from active alerts while retaining full stock movement history. You can reactivate it at any time."
        />
      ) : status === 'dead_stock' ? (
        <StatusBanner
          tone="ai"
          icon={<Sparkles className="w-4 h-4 text-accent" />}
          title="Dead-Stock Recovery Suggestion"
          description={item.recoveryTip ?? defaultDeadStockTip}
        />
      ) : status === 'low_stock' ? (
        <StatusBanner
          tone="warning"
          icon={<AlertTriangle className="w-4 h-4 text-warning" />}
          title="Low-Stock Alert"
          description={`Stock (${item.currentStock} ${item.unitLabel}) is at or below the reorder threshold (${reorderThreshold} ${item.unitLabel}). Queueing saves a persistent reorder entry in Supabase.`}
        />
      ) : (
        <StatusBanner
          tone="success"
          icon={<CheckCircle2 className="w-4 h-4 text-success" />}
          title="Healthy Stock Status"
          description={`Stock is above the ${reorderThreshold} ${item.unitLabel} reorder threshold (${formatAgingCaption(item)}).`}
        />
      )}
    </Modal>
  )
}
