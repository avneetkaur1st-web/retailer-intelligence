import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  ClipboardList,
  Loader2,
  PackageCheck,
  Pencil,
  RefreshCw,
  Send,
  XCircle,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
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
    reorderId: string
    receivedQuantity: number
    note: string | null
  }) => Promise<{ result: ReceiveReorderRpcResult | null; error: string | null }>
  onReactivateProduct: (
    product: ProductRecord,
  ) => Promise<{ error: string | null }>
  onClose: () => void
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
}: ReorderQueueModalProps) {
  const [filter, setFilter] = useState<ReorderQueueFilter>('active')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editQty, setEditQty] = useState('')
  const [editNote, setEditNote] = useState('')

  const [receivingId, setReceivingId] = useState<string | null>(null)
  const [receiveQty, setReceiveQty] = useState('')
  const [receiveNote, setReceiveNote] = useState('')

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
    setReceiveQty(
      item.suggestedQuantity !== null ? String(item.suggestedQuantity) : '',
    )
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
      const res = await onReceiveReorder({
        reorderId: item.id,
        receivedQuantity: validation.receivedQuantity,
        note: validation.note,
      })
      if (!isMountedRef.current) return
      if (res.error) {
        setActionFeedback({ tone: 'error', text: res.error })
        return
      }
      setReceivingId(null)
      setActionFeedback({
        tone: 'success',
        text: res.result
          ? `Received ${validation.receivedQuantity} ${item.product?.unitLabel ?? 'units'} for ${item.product?.productName ?? 'SKU'} (stock updated ${res.result.stockBefore} → ${res.result.stockAfter}).`
          : `Marked ${item.product?.productName ?? 'SKU'} as Received.`,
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
      eyebrow={focusProduct ? focusProduct.sku : 'SUPABASE REORDER QUEUE'}
      title={
        focusProduct
          ? `Reorder Entries • ${focusProduct.productName}`
          : 'Persistent Reorder Queue'
      }
      subtitle="Track queued restocks, active supplier orders, and atomic receipt restocking via Supabase."
      icon={<ClipboardList className="w-5 h-5" />}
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
              Show All Store Reorders
            </Button>
          ) : (
            <span className="font-label text-label-sm text-on-surface-variant">
              Multiple ordered shipments per SKU are supported; received &amp;
              cancelled records are immutable.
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
            Loading reorder queue from Supabase...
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
            No {filter === 'history' ? 'completed or cancelled' : filter} reorder
            entries
          </p>
          <p className="font-body text-body-md text-on-surface-variant">
            {filter === 'active'
              ? 'Use the Reorder action on any low-stock product to queue a restock.'
              : 'Switch status tabs above to view other reorder stages.'}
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

            return (
              <article
                key={item.id}
                className="rounded-md bg-surface-container-low border border-outline-variant p-gutter-md flex flex-col gap-gutter-sm"
              >
                <div className="flex flex-wrap items-start justify-between gap-gutter-sm">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-gutter-xs">
                      <span className="font-mono text-mono-md text-accent">
                        {product?.sku ?? 'MISSING SKU'}
                      </span>
                      <Badge variant={badge.variant}>{badge.label}</Badge>
                      {isArchivedProduct ? (
                        <Badge variant="neutral">Archived SKU</Badge>
                      ) : null}
                    </div>
                    <h4 className="font-title text-title-md text-on-surface mt-gutter-xs">
                      {product?.productName ?? 'Unavailable product'}
                    </h4>
                    <p className="font-label text-label-sm text-on-surface-variant mt-gutter-xs tabular-nums">
                      Current stock:{' '}
                      {product
                        ? `${product.currentStock} ${product.unitLabel}`
                        : '—'}{' '}
                      • Suggested qty:{' '}
                      {item.suggestedQuantity !== null
                        ? `${item.suggestedQuantity} ${product?.unitLabel ?? 'units'}`
                        : 'Not set'}{' '}
                      • Updated {formatTimestamp(item.updatedAt)}
                    </p>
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
                    description="This SKU is currently archived. Ordering and stock receipt are disabled until you reactivate the SKU or cancel this reorder."
                    actions={
                      product ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={busyRowId !== null}
                          isLoading={isRowBusy}
                          onClick={() => {
                            void handleReactivate(product, item.id)
                          }}
                        >
                          Reactivate SKU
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
                          Suggested Quantity (optional, max 3 decimals)
                        </span>
                        <input
                          type="number"
                          step="0.001"
                          min="0.001"
                          value={editQty}
                          disabled={isRowBusy}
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
                      <Button
                        variant="primary"
                        size="sm"
                        isLoading={isRowBusy}
                        loadingText="Saving..."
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
                      Confirm Received Stock (calls atomic receive_reorder_item
                      RPC + restock movement)
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
                      <label className="flex flex-col gap-gutter-xs">
                        <span className="font-label text-label-sm text-on-surface">
                          Received Quantity ({product?.unitLabel ?? 'units'})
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
                    <div className="flex flex-wrap justify-end gap-gutter-xs">
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={isRowBusy}
                        onClick={() => setReceivingId(null)}
                      >
                        Cancel
                      </Button>
                      <Button
                        variant="primary"
                        size="sm"
                        isLoading={isRowBusy}
                        loadingText="Receiving & restocking..."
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
                    <Button
                      variant="secondary"
                      size="sm"
                      leftIcon={<Pencil className="w-3.5 h-3.5" />}
                      disabled={busyRowId !== null}
                      onClick={() => startEditing(item)}
                    >
                      Edit Qty / Note
                    </Button>

                    {item.status === 'queued' ? (
                      <Button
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
                      <Button
                        variant="primary"
                        size="sm"
                        leftIcon={<PackageCheck className="w-3.5 h-3.5" />}
                        disabled={busyRowId !== null || isArchivedProduct}
                        onClick={() => startReceiving(item)}
                      >
                        Receive &amp; Restock
                      </Button>
                    )}

                    <Button
                      variant="danger-outline"
                      size="sm"
                      leftIcon={<XCircle className="w-3.5 h-3.5" />}
                      disabled={busyRowId !== null}
                      isLoading={isRowBusy}
                      onClick={() => {
                        void handleTransition(item, 'cancelled')
                      }}
                    >
                      Cancel Reorder
                    </Button>
                  </div>
                ) : !isEditable ? (
                  <div className="flex items-center justify-end gap-gutter-xs pt-gutter-xs border-t border-outline-variant font-label text-label-sm text-on-surface-variant">
                    <Archive className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      Terminal status ({item.status}) — immutable audit record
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
