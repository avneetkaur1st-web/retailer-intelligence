import { ArrowUpDown } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import type {
  ProductRecord,
  StockAdjustmentInput,
  StockMovementType,
} from '../../types/inventory.ts'
import {
  STOCK_MOVEMENT_OPTIONS,
  validateStockAdjustment,
} from '../../utils/productValidation.ts'
import { createRequestKeys } from '../../utils/requestKey.ts'
import { Button } from '../ui/Button.tsx'
import { Modal } from '../ui/Modal.tsx'
import { SelectInput } from '../ui/SelectInput.tsx'
import { StatusBanner } from '../ui/StatusBanner.tsx'

export interface StockAdjustmentModalProps {
  product: ProductRecord | null
  onClose: () => void
  onSubmitAdjustment: (params: {
    productId: string
    quantityDelta: number
    movementType: StockMovementType
    note: string | null
    requestKey: string
  }) => Promise<{ error: string | null }>
}

interface StockAdjustmentBodyProps {
  product: ProductRecord
  onClose: () => void
  onSubmitAdjustment: StockAdjustmentModalProps['onSubmitAdjustment']
}

const INPUT_CLASSES =
  'w-full h-10 rounded bg-surface-container-low border border-outline-variant px-gutter-md text-body-md text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-colors duration-state-change ease-state-change disabled:opacity-50 disabled:cursor-not-allowed'

function StockAdjustmentBody({
  product,
  onClose,
  onSubmitAdjustment,
}: StockAdjustmentBodyProps) {
  const qtyId = useId()
  const noteId = useId()

  const [input, setInput] = useState<StockAdjustmentInput>({
    movementType: 'restock',
    quantity: '',
    note: '',
  })
  const [requestKeys] = useState(() => createRequestKeys())
  const [formError, setFormError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  const isSubmittingRef = useRef(false)
  const isMountedRef = useRef(true)

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
    }
  }, [])

  const parsedPreview = validateStockAdjustment(input, product.currentStock)
  const previewStock =
    parsedPreview.error === null
      ? Number((product.currentStock + parsedPreview.delta).toFixed(3))
      : null

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (isSubmittingRef.current) return

    const validation = validateStockAdjustment(input, product.currentStock)
    if (validation.error !== null) {
      setFormError(validation.error)
      return
    }

    isSubmittingRef.current = true
    setIsSubmitting(true)
    setFormError(null)

    try {
      const details = {
        productId: product.id,
        quantityDelta: validation.delta,
        movementType: input.movementType,
        note: validation.note,
      }
      const res = await onSubmitAdjustment({
        ...details,
        requestKey: requestKeys.keyFor(details),
      })
      if (!isMountedRef.current) return
      if (res.error) {
        setFormError(res.error)
        return
      }
      onClose()
    } finally {
      isSubmittingRef.current = false
      if (isMountedRef.current) {
        setIsSubmitting(false)
      }
    }
  }

  return (
    <form
      onSubmit={(e) => {
        void handleSubmit(e)
      }}
      noValidate
      className="flex flex-col gap-gutter-md"
    >
      <StatusBanner
        tone="info"
        description="Stock adjustments run through the atomic Supabase stock RPC and automatically append an immutable audit record to inventory_movements."
      />

      {formError ? <StatusBanner tone="error" description={formError} /> : null}

      <div className="rounded-md bg-surface-container-low border border-outline-variant p-gutter-md flex flex-wrap items-center justify-between gap-gutter-sm">
        <div>
          <span className="font-label text-label-sm text-on-surface-variant block">
            Current Stock
          </span>
          <span className="font-title text-title-md text-on-surface tabular-nums">
            {product.currentStock} {product.unitLabel}
          </span>
        </div>
        {previewStock !== null ? (
          <div className="text-right">
            <span className="font-label text-label-sm text-on-surface-variant block">
              Resulting Stock
            </span>
            <span className="font-title text-title-md text-accent tabular-nums">
              {previewStock} {product.unitLabel}
            </span>
          </div>
        ) : null}
      </div>

      <SelectInput
        label="Adjustment Type"
        layout="stacked"
        options={STOCK_MOVEMENT_OPTIONS}
        value={input.movementType}
        onChange={(movementType) =>
          setInput((prev) => ({ ...prev, movementType }))
        }
        disabled={isSubmitting}
      />

      <div className="flex flex-col gap-gutter-xs">
        <label
          htmlFor={qtyId}
          className="font-label text-label-sm text-on-surface"
        >
          {input.movementType === 'manual_adjustment'
            ? 'Signed Quantity Delta (e.g., +5 or -3)'
            : input.movementType === 'shrinkage'
              ? 'Units to Remove (up to 3 decimals)'
              : 'Units to Add (up to 3 decimals)'}
        </label>
        <input
          id={qtyId}
          type="number"
          step="0.001"
          required
          value={input.quantity}
          onChange={(e) =>
            setInput((prev) => ({ ...prev, quantity: e.target.value }))
          }
          disabled={isSubmitting}
          placeholder={
            input.movementType === 'manual_adjustment' ? 'e.g., -2 or 10' : 'e.g., 15'
          }
          className={INPUT_CLASSES}
        />
      </div>

      <div className="flex flex-col gap-gutter-xs">
        <label
          htmlFor={noteId}
          className="font-label text-label-sm text-on-surface"
        >
          Audit Note (optional)
        </label>
        <input
          id={noteId}
          type="text"
          maxLength={500}
          value={input.note}
          onChange={(e) =>
            setInput((prev) => ({ ...prev, note: e.target.value }))
          }
          disabled={isSubmitting}
          placeholder="e.g., Supplier invoice #408 restock or damaged expiry count"
          className={INPUT_CLASSES}
        />
      </div>

      <div className="flex flex-wrap items-center justify-end gap-gutter-sm pt-gutter-sm border-t border-outline-variant">
        <Button
          type="button"
          variant="secondary"
          size="md"
          disabled={isSubmitting}
          onClick={onClose}
        >
          Cancel
        </Button>
        <Button
          type="submit"
          variant="primary"
          size="md"
          isLoading={isSubmitting}
          loadingText="Recording adjustment..."
          leftIcon={<ArrowUpDown className="w-4 h-4" />}
        >
          Apply Stock Adjustment
        </Button>
      </div>
    </form>
  )
}

export function StockAdjustmentModal({
  product,
  onClose,
  onSubmitAdjustment,
}: StockAdjustmentModalProps) {
  return (
    <Modal
      isOpen={Boolean(product)}
      onClose={onClose}
      eyebrow={product?.sku}
      title={product ? `Adjust Stock • ${product.productName}` : 'Adjust Stock'}
      subtitle={product?.category}
      size="md"
      borderTone="highlighted"
      closeLabel="Close adjust stock dialog"
    >
      {product ? (
        <StockAdjustmentBody
          key={product.id}
          product={product}
          onClose={onClose}
          onSubmitAdjustment={onSubmitAdjustment}
        />
      ) : (
        <div />
      )}
    </Modal>
  )
}
