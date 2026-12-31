import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Loader2,
  PackageCheck,
  Pencil,
  RefreshCw,
  Send,
  XCircle,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ProductMlPrediction } from '../../ml/mlInference.ts'
import { buildPurchaseDecisionGuidance } from '../../ml/mlInventoryIntelligence.ts'
import type {
  ProductRecord,
  ReceiveReorderRpcResult,
  ReorderQueueFilter,
  ReorderQueueProductView,
  ReorderStatus,
} from '../../types/inventory.ts'
import {
  MAX_REORDER_NOTE_LENGTH,
  validateReceiveReorderInputs,
  validateReorderEditInputs,
} from '../../utils/productValidation.ts'
import { remainingReorderQuantity } from '../../utils/inventoryAnalytics.ts'
import { createRequestKeys } from '../../utils/requestKey.ts'
import { ReceiptPurchaseFields } from './ReceiptPurchaseFields.tsx'
import { validPurchaseCost } from '../../utils/productValidation.ts'
import { Badge, type BadgeVariant } from '../ui/Badge.tsx'
import { Button } from '../ui/Button.tsx'
import { FilterPills, type FilterOption } from '../ui/FilterPills.tsx'
import { Modal } from '../ui/Modal.tsx'
import { StatusBanner } from '../ui/StatusBanner.tsx'

export interface ReorderQueueModalProps {
  isOpen: boolean
  focusProduct: ProductRecord | null
  reorderViews: readonly ReorderQueueProductView[]
  isLoading: boolean
  error: string | null
  onClearFocusProduct: () => void
  onRetryLoad: () => Promise<void>
  onUpdateReorder: (params: {
    reorderId: string
    expectedStatus: 'queued' | 'ordered'
    suggestedQuantity: number | null
    note: string | null
  }) => Promise<{ error: string | null; isConflict?: boolean }>
  onTransitionStatus: (params: {
    reorderId: string
    expectedStatus: 'queued' | 'ordered'
    nextStatus: 'ordered' | 'cancelled'
  }) => Promise<{ error: string | null; isConflict?: boolean }>
  onReceiveReorder: (params: {
    requestKey: string
    reorderId: string
    receivedQuantity: number
    purchaseUnitId?: string | null
    purchaseUnitCost?: number
    note: string | null
  }) => Promise<{ result: ReceiveReorderRpcResult | null; error: string | null }>
  onReactivateProduct: (
    product: ProductRecord,
  ) => Promise<{ error: string | null }>
  onClose: () => void
  /** Optional Dead-Stock v2 ML predictions for non-blocking purchase decision support. */
  mlPredictionsByProductId?: ReadonlyMap<string, ProductMlPrediction>
}

const STATUS_BADGE_MAP: Record<
  ReorderStatus,
  { label: string; variant: BadgeVariant }
> = {
  queued: { label: 'Queued', variant: 'warning' },
  ordered: { label: 'Ordered', variant: 'accent' },
  received: { label: 'Received', variant: 'success' },
  cancelled: { label: 'Cancelled', variant: 'neutral' },
}

const INPUT_CLASSES =
  'w-full h-9 rounded bg-surface-container border border-outline-variant px-gutter-sm text-body-md text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-colors duration-state-change ease-state-change disabled:opacity-50'

function formatTimestamp(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  })
}

export function ReorderQueueModal({
  isOpen,
  focusProduct,
  reorderViews,
  isLoading,
  error,
  onClearFocusProduct,
  onRetryLoad,
  onUpdateReorder,
  onTransitionStatus,
  onReceiveReorder,
  onReactivateProduct,
  onClose,
  mlPredictionsByProductId,
}: ReorderQueueModalProps) {
  const [filter, setFilter] = useState<ReorderQueueFilter>('active')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editQty, setEditQty] = useState('')
  const [editNote, setEditNote] = useState('')

  const [receivingId, setReceivingId] = useState<string | null>(null)
  const [receiveQty, setReceiveQty] = useState('')
  const [receiveCost, setReceiveCost] = useState('')
  const [receiveUnitId, setReceiveUnitId] = useState<string | null>(null)
  const [receiveNote, setReceiveNote] = useState('')
  const [receiptKeys] = useState(() => createRequestKeys())

  const [busyRowId, setBusyRowId] = useState<string | null>(null)
  const [actionFeedback, setActionFeedback] = useState<{
    tone: 'success' | 'error' | 'info'
    text: string
  } | null>(null)

  const busyRef = useRef(false)
  const isMountedRef = useRef(true)

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
    }
  }, [])

  const scopedViews = useMemo(
    () =>
      focusProduct
        ? reorderViews.filter((item) => item.productId === focusProduct.id)
        : reorderViews,
    [reorderViews, focusProduct],
  )

  const counts = useMemo(() => {
    let queued = 0
    let ordered = 0
    let received = 0
    let cancelled = 0
    for (const item of scopedViews) {
      if (item.status === 'queued') queued += 1
      else if (item.status === 'ordered') ordered += 1
      else if (item.status === 'received') received += 1
      else cancelled += 1
    }
    return {
      active: queued + ordered,
      queued,
      ordered,
      history: received + cancelled,
    }
  }, [scopedViews])

  const filterOptions: readonly FilterOption<ReorderQueueFilter>[] = useMemo(
    () => [
      { value: 'active', label: 'Active', count: counts.active },
      { value: 'queued', label: 'Queued', count: counts.queued },
      { value: 'ordered', label: 'Ordered', count: counts.ordered },
      { value: 'history', label: 'History', count: counts.history },
    ],
    [counts],
  )

  const visibleItems = useMemo(() => {
    return scopedViews.filter((item) => {
      if (filter === 'active') {
        return item.status === 'queued' || item.status === 'ordered'
      }
      if (filter === 'history') {
        return item.status === 'received' || item.status === 'cancelled'
      }
      return item.status === filter
    })
  }, [scopedViews, filter])

  const handleCloseModal = () => {
    if (busyRef.current) return
    setEditingId(null)
    setReceivingId(null)
    setActionFeedback(null)
    onClose()
  }

  const startEditing = (item: ReorderQueueProductView) => {
    setReceivingId(null)
    setActionFeedback(null)
    setEditingId(item.id)
    setEditQty(
      item.suggestedQuantity !== null ? String(item.suggestedQuantity) : '',
    )
    setEditNote(item.note ?? '')
  }

  const startReceiving = (item: ReorderQueueProductView) => {
    setEditingId(null)
    setActionFeedback(null)
    setReceivingId(item.id)
    setReceiveQty(String(remainingReorderQuantity(item) ?? ''))
    setReceiveCost('')
    setReceiveUnitId(null)
    setReceiveNote(item.note ?? '')
  }

  const handleSaveEdit = async (item: ReorderQueueProductView) => {
    if (
      busyRef.current ||
      (item.status !== 'queued' && item.status !== 'ordered')
    ) {
      return
    }
    const validation = validateReorderEditInputs({
      suggestedQuantity: editQty,
      note: editNote,
    })
    if (validation.error !== null) {
      setActionFeedback({ tone: 'error', text: validation.error })
      return
    }

    busyRef.current = true
    setBusyRowId(item.id)
    setActionFeedback(null)

    try {
      const res = await onUpdateReorder({
        reorderId: item.id,
        expectedStatus: item.status,
        suggestedQuantity: validation.suggestedQuantity,
        note: validation.note,
      })
      if (!isMountedRef.current) return
      if (res.error) {
        setActionFeedback({ tone: 'error', text: res.error })
        if (res.isConflict) setEditingId(null)
        return
      }
      setEditingId(null)
      setActionFeedback({
        tone: 'success',
        text: `Updated reorder details for ${item.product?.productName ?? 'SKU'}.`,
      })
    } finally {
      busyRef.current = false
      if (isMountedRef.current) setBusyRowId(null)
    }
  }

  const handleTransition = async (
    item: ReorderQueueProductView,
    nextStatus: 'ordered' | 'cancelled',
  ) => {
    if (
      busyRef.current ||
      (item.status !== 'queued' && item.status !== 'ordered')
    ) {
      return
    }

    busyRef.current = true
    setBusyRowId(item.id)
    setActionFeedback(null)

    try {
      const res = await onTransitionStatus({
        reorderId: item.id,
        expectedStatus: item.status,
        nextStatus,
      })
      if (!isMountedRef.current) return
      if (res.error) {
        setActionFeedback({ tone: 'error', text: res.error })
        return
      }
      if (editingId === item.id) setEditingId(null)
      if (receivingId === item.id) setReceivingId(null)
      setActionFeedback({
        tone: nextStatus === 'ordered' ? 'success' : 'info',
        text:
          nextStatus === 'ordered'
            ? `Marked ${item.product?.productName ?? 'SKU'} as Ordered.`
            : `Cancelled reorder entry for ${item.product?.productName ?? 'SKU'}.`,
      })
    } finally {
      busyRef.current = false
      if (isMountedRef.current) setBusyRowId(null)
    }
  }

  const handleConfirmReceive = async (item: ReorderQueueProductView) => {
    if (busyRef.current || item.status !== 'ordered') return
    if (!validPurchaseCost(receiveCost)) {
      setActionFeedback({ tone: 'error', text: 'Enter the purchase price per selected unit (zero is allowed).' })
      return
    }

    const validation = validateReceiveReorderInputs({
      receivedQuantity: receiveQty,
      note: receiveNote,
    })
    if (validation.error !== null) {
      setActionFeedback({ tone: 'error', text: validation.error })
      return
    }

    busyRef.current = true
    setBusyRowId(item.id)
    setActionFeedback(null)

    try {
      const details = {
        reorderId: item.id,
        receivedQuantity: validation.receivedQuantity,
        purchaseUnitId: receiveUnitId,
        purchaseUnitCost: Number(receiveCost),
        note: validation.note,
      }
      const { result, error: receiveError } = await onReceiveReorder({
        ...details,
        requestKey: receiptKeys.keyFor(details),
      })
      // Saved: an equal delivery later is a new receipt, so it needs a new key.
      if (result) receiptKeys.clear()
      if (!isMountedRef.current) return
      if (!result) {
        setActionFeedback({
          tone: 'error',
          text: receiveError ?? 'The receipt was not saved.',
        })
        return
      }
      setReceivingId(null)
      const unit = item.product?.unitLabel ?? 'units'
      const name = item.product?.productName ?? 'SKU'
      const saved = result.replayed
        ? `This receipt of ${result.quantity} ${unit} for ${name} was already saved. Nothing was added again.`
        : `Received ${result.quantity} ${unit} for ${name} (stock updated ${result.stockBefore} → ${result.stockAfter}).`
      const rest =
        result.status === 'ordered'
          ? ` ${result.remainingQuantity} ${unit} still expected.`
          : ''
      setActionFeedback({
        tone: receiveError ? 'error' : 'success',
        text: `${saved}${rest}${receiveError ? ` The list could not be refreshed: ${receiveError}` : ''}`,
      })
    } finally {
      busyRef.current = false
      if (isMountedRef.current) setBusyRowId(null)
    }
  }

  const handleReactivate = async (product: ProductRecord, rowId: string) => {
    if (busyRef.current) return
    busyRef.current = true
    setBusyRowId(rowId)
    setActionFeedback(null)

    try {
      const res = await onReactivateProduct(product)
      if (!isMountedRef.current) return
      if (res.error) {
        setActionFeedback({ tone: 'error', text: res.error })
        return
      }
      setActionFeedback({
        tone: 'success',
        text: `Reactivated ${product.sku} (${product.productName}). You can now place or receive orders.`,
      })
    } finally {
      busyRef.current = false
      if (isMountedRef.current) setBusyRowId(null)
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleCloseModal}
      eyebrow={focusProduct ? focusProduct.sku : undefined}
      title={
        focusProduct
          ? `Orders for ${focusProduct.productName}`
          : 'Order list'
      }
      subtitle="What to buy, what is on its way, and what has arrived."
      size="xl"
      borderTone="highlighted"
      closeLabel="Close reorder queue"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-gutter-sm w-full">
          {focusProduct ? (
            <Button
              variant="secondary"
              size="md"
              disabled={busyRowId !== null}
              onClick={onClearFocusProduct}
            >
              Show all orders
            </Button>
          ) : (
            <span className="font-label text-label-sm text-on-surface-variant">
              Received and cancelled orders are kept and cannot be changed.
            </span>
          )}
          <Button
            variant="secondary"
            size="md"
            disabled={busyRowId !== null}
            onClick={handleCloseModal}
          >
            Close
          </Button>
        </div>
      }
    >
      {actionFeedback ? (
        <StatusBanner
          tone={actionFeedback.tone}
          announce
          description={actionFeedback.text}
        />
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
        <FilterPills
          ariaLabel="Filter reorder queue by status"
          options={filterOptions}
          value={filter}
          onChange={setFilter}
          inactiveSurface="low"
        />
        <Button
          variant="secondary"
          size="sm"
          leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
          disabled={isLoading || busyRowId !== null}
          onClick={() => {
            void onRetryLoad()
          }}
        >
          Refresh
        </Button>
      </div>

      {isLoading ? (
        <div
          role="status"
          aria-live="polite"
          className="rounded-md bg-surface-container-low border border-outline-variant p-gutter-lg flex items-center justify-center gap-gutter-sm text-on-surface-variant"
        >
          <Loader2
            className="w-5 h-5 animate-spin text-accent shrink-0"
            aria-hidden="true"
          />
          <span className="font-label text-label-md">
            Loading your orders…
          </span>
        </div>
      ) : error ? (
        <StatusBanner
          tone="error"
          description={error}
          actions={
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
              onClick={() => {
                void onRetryLoad()
              }}
            >
              Retry
            </Button>
          }
        />
      ) : visibleItems.length === 0 ? (
        <div className="rounded-md bg-surface-container-low border border-outline-variant p-gutter-lg text-center flex flex-col items-center gap-gutter-xs">
          <CheckCircle2
            className="w-6 h-6 text-on-surface-variant"
            aria-hidden="true"
          />
          <p className="font-title text-title-md text-on-surface">
            No {filter === 'history' ? 'finished' : filter} orders
          </p>
          <p className="font-body text-body-md text-on-surface-variant">
            {filter === 'active'
              ? 'Use Reorder on a product to add it here.'
              : 'Choose another status above.'}
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-gutter-sm max-h-[55vh] overflow-y-auto pr-1">
          {visibleItems.map((item) => {
            const badge = STATUS_BADGE_MAP[item.status]
            const product = item.product
            const isArchivedProduct = product ? !product.isActive : true
            const isEditable =
              item.status === 'queued' || item.status === 'ordered'
            const isRowBusy = busyRowId === item.id
            const isRowEditing = editingId === item.id
            const isRowReceiving = receivingId === item.id
            const purchaseGuidance =
              isEditable && mlPredictionsByProductId
                ? buildPurchaseDecisionGuidance(
                    mlPredictionsByProductId.get(item.productId),
                  )
                : null

            return (
              <article
                key={item.id}
                className="rounded-xl bg-peach p-gutter-md flex flex-col gap-gutter-sm"
              >
                <div className="flex flex-wrap items-start justify-between gap-gutter-sm">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-gutter-xs">
                      <span className="font-mono text-mono-md text-accent">
                        {product?.sku ?? 'No SKU'}
                      </span>
                      <Badge variant={badge.variant}>{badge.label}</Badge>
                      {purchaseGuidance?.available ? (
                        <>
                          <Badge
                            variant={
                              purchaseGuidance.cautionLevel === 'high'
                                ? 'error'
                                : purchaseGuidance.cautionLevel === 'medium'
                                  ? 'warning'
                                  : 'success'
                            }
                          >
                            ML: {purchaseGuidance.headline}
                          </Badge>
                          {purchaseGuidance.shortHistoryBadge ? (
                            <Badge variant="neutral">
                              {purchaseGuidance.shortHistoryBadge}
                            </Badge>
                          ) : null}
                        </>
                      ) : purchaseGuidance ? (
                        <Badge variant="neutral">ML risk unavailable</Badge>
                      ) : null}
                      {isArchivedProduct ? (
                        <Badge variant="neutral">Archived</Badge>
                      ) : null}
                    </div>
                    {purchaseGuidance &&
                    (purchaseGuidance.cautionLevel === 'high' ||
                      purchaseGuidance.cautionLevel === 'medium') ? (
                      <div className="mt-gutter-xs rounded bg-surface-container/80 border border-outline-variant px-gutter-sm py-gutter-xs flex items-start gap-gutter-xs">
                        <AlertTriangle
                          className={`w-4 h-4 shrink-0 mt-0.5 ${
                            purchaseGuidance.cautionLevel === 'high'
                              ? 'text-error'
                              : 'text-warning'
                          }`}
                          aria-hidden="true"
                        />
                        <p className="font-body text-body-sm text-on-surface">
                          <strong>Purchase decision support:</strong>{' '}
                          {purchaseGuidance.detail}
                          {purchaseGuidance.predictedWeeklyDemand !== null
                            ? ` Forecast: ${purchaseGuidance.predictedWeeklyDemand} ${product?.unitLabel ?? 'units'}/wk.`
                            : ''}
                          {purchaseGuidance.historyCaveat
                            ? ` (${purchaseGuidance.historyCaveat})`
                            : ''}
                        </p>
                      </div>
                    ) : null}
                    <h4 className="font-title text-title-md text-on-surface mt-gutter-xs">
                      {product?.productName ?? 'Unavailable product'}
                    </h4>
                    <div className="mt-gutter-xs flex flex-wrap gap-x-gutter-md gap-y-gutter-xs font-label text-label-sm text-on-surface-variant tabular-nums">
                      <span>
                        Current stock:{' '}
                        {product ? `${product.currentStock} ${product.unitLabel}` : '—'}
                      </span>
                      <span>
                        Suggested qty:{' '}
                        {item.suggestedQuantity !== null
                          ? `${item.suggestedQuantity} ${product?.unitLabel ?? 'units'}`
                          : 'Not set'}
                      </span>
                      {item.receivedQuantityKnown === false ? <span>Historical receipt quantity unknown</span> : item.receivedQuantity > 0 ? (
                        <span>
                          Received: {item.receivedQuantity} {product?.unitLabel ?? 'units'}
                        </span>
                      ) : null}
                      <span>Updated {formatTimestamp(item.updatedAt)}</span>
                    </div>
                    {item.note && !isRowEditing && !isRowReceiving ? (
                      <p className="font-body text-body-md text-on-surface-variant mt-gutter-xs break-words">
                        Note: {item.note}
                      </p>
                    ) : null}
                  </div>
                </div>

                {isArchivedProduct && isEditable ? (
                  <StatusBanner
                    tone="warning"
                    icon={<AlertTriangle className="w-4 h-4 text-warning" />}
                    description="This product is archived. Reactivate it to order or receive stock, or cancel this order."
                    actions={
                      product ? (
                        <Button writeAction
                          variant="secondary"
                          size="sm"
                          disabled={busyRowId !== null}
                          isLoading={isRowBusy}
                          onClick={() => {
                            void handleReactivate(product, item.id)
                          }}
                        >
                          Reactivate
                        </Button>
                      ) : null
                    }
                  />
                ) : null}

                {isRowEditing ? (
                  <div className="rounded bg-surface-container border border-outline-variant p-gutter-sm flex flex-col gap-gutter-sm">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
                      <label className="flex flex-col gap-gutter-xs">
                        <span className="font-label text-label-sm text-on-surface">
                          {item.receivedQuantity > 0
                            ? 'Quantity (fixed after the first delivery)'
                            : 'Suggested Quantity (optional, max 3 decimals)'}
                        </span>
                        <input
                          type="number"
                          step="0.001"
                          min="0.001"
                          value={editQty}
                          disabled={isRowBusy || item.receivedQuantity > 0}
                          onChange={(e) => setEditQty(e.target.value)}
                          placeholder="e.g., 25"
                          className={INPUT_CLASSES}
                        />
                      </label>
                      <label className="flex flex-col gap-gutter-xs">
                        <span className="font-label text-label-sm text-on-surface">
                          Supplier / Order Note ({editNote.length}/
                          {MAX_REORDER_NOTE_LENGTH})
                        </span>
                        <input
                          type="text"
                          maxLength={MAX_REORDER_NOTE_LENGTH}
                          value={editNote}
                          disabled={isRowBusy}
                          onChange={(e) => setEditNote(e.target.value)}
                          placeholder="Optional supplier or PO reference"
                          className={INPUT_CLASSES}
                        />
                      </label>
                    </div>
                    <div className="flex flex-wrap justify-end gap-gutter-xs">
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={isRowBusy}
                        onClick={() => setEditingId(null)}
                      >
                        Cancel Edit
                      </Button>
                      <Button writeAction
                        variant="primary"
                        size="sm"
                        isLoading={isRowBusy}
                        loadingText="Saving…"
                        onClick={() => {
                          void handleSaveEdit(item)
                        }}
                      >
                        Save Details
                      </Button>
                    </div>
                  </div>
                ) : null}

                {isRowReceiving ? (
                  <div className="rounded bg-surface-container border border-accent/40 p-gutter-sm flex flex-col gap-gutter-sm">
                    <p className="font-label text-label-sm text-accent">
                      Confirm Received Stock. If only part of the order arrived,
                      enter that quantity; the reorder stays open for the rest.
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
                      <label className="flex flex-col gap-gutter-xs">
                        <span className="font-label text-label-sm text-on-surface">
                          Received quantity (selected purchase unit)
                        </span>
                        <input
                          type="number"
                          step="0.001"
                          min="0.001"
                          required
                          value={receiveQty}
                          disabled={isRowBusy}
                          onChange={(e) => setReceiveQty(e.target.value)}
                          placeholder="Required > 0"
                          className={INPUT_CLASSES}
                        />
                      </label>
                      <label className="flex flex-col gap-gutter-xs">
                        <span className="font-label text-label-sm text-on-surface">
                          Receiving Note ({receiveNote.length}/
                          {MAX_REORDER_NOTE_LENGTH})
                        </span>
                        <input
                          type="text"
                          maxLength={MAX_REORDER_NOTE_LENGTH}
                          value={receiveNote}
                          disabled={isRowBusy}
                          onChange={(e) => setReceiveNote(e.target.value)}
                          placeholder="Invoice / delivery note (optional)"
                          className={INPUT_CLASSES}
                        />
                      </label>
                    </div>
                    {product && <ReceiptPurchaseFields key={product.id} product={product} cost={receiveCost} setCost={setReceiveCost}
                      unitId={receiveUnitId} setUnitId={setReceiveUnitId} disabled={isRowBusy} />}
                    <div className="flex flex-wrap justify-end gap-gutter-xs">
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={isRowBusy}
                        onClick={() => setReceivingId(null)}
                      >
                        Cancel
                      </Button>
                      <Button writeAction
                        variant="primary"
                        size="sm"
                        isLoading={isRowBusy}
                        loadingText="Receiving & restocking…"
                        leftIcon={<PackageCheck className="w-3.5 h-3.5" />}
                        onClick={() => {
                          void handleConfirmReceive(item)
                        }}
                      >
                        Confirm Receipt &amp; Restock
                      </Button>
                    </div>
                  </div>
                ) : null}

                {isEditable && !isRowEditing && !isRowReceiving ? (
                  <div className="flex flex-wrap items-center justify-end gap-gutter-xs pt-gutter-xs border-t border-outline-variant">
                    <Button writeAction
                      variant="secondary"
                      size="sm"
                      leftIcon={<Pencil className="w-3.5 h-3.5" />}
                      disabled={busyRowId !== null}
                      onClick={() => startEditing(item)}
                    >
                      Edit Qty / Note
                    </Button>

                    {item.status === 'queued' ? (
                      <Button writeAction
                        variant="primary"
                        size="sm"
                        leftIcon={<Send className="w-3.5 h-3.5" />}
                        disabled={busyRowId !== null || isArchivedProduct}
                        isLoading={isRowBusy}
                        onClick={() => {
                          void handleTransition(item, 'ordered')
                        }}
                      >
                        Mark Ordered
                      </Button>
                    ) : (
                      <Button writeAction
                        variant="primary"
                        size="sm"
                        leftIcon={<PackageCheck className="w-3.5 h-3.5" />}
                        disabled={busyRowId !== null || isArchivedProduct}
                        onClick={() => startReceiving(item)}
                      >
                        Receive &amp; Restock
                      </Button>
                    )}

                    <Button writeAction
                      variant="danger-outline"
                      size="sm"
                      leftIcon={<XCircle className="w-3.5 h-3.5" />}
                      disabled={busyRowId !== null}
                      isLoading={isRowBusy}
                      onClick={() => {
                        void handleTransition(item, 'cancelled')
                      }}
                    >
                      {item.receivedQuantity > 0
                        ? 'Cancel Remaining'
                        : 'Cancel Reorder'}
                    </Button>
                  </div>
                ) : !isEditable ? (
                  <div className="flex items-center justify-end gap-gutter-xs pt-gutter-xs border-t border-outline-variant font-label text-label-sm text-on-surface-variant">
                    <Archive className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      Finished ({item.status}), kept as a record
                    </span>
                  </div>
                ) : null}
              </article>
            )
          })}
        </div>
      )}
    </Modal>
  )
}
