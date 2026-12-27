import { useEffect, useId, useRef, useState } from 'react'
import type { ProductUpdateResult } from '../../services/inventoryService.ts'
import type { ProductFormInput, ProductRecord } from '../../types/inventory.ts'
import { MAX_COST_REASON_LENGTH } from '../../utils/costChangeReason.ts'
import {
  isUnitCostChange,
  validateProductForm,
  type ValidatedProductCreatePayload,
  type ValidatedProductUpdatePayload,
} from '../../utils/productValidation.ts'
import { createRequestKeys } from '../../utils/requestKey.ts'
import { useTouched } from '../../hooks/useTouched.ts'
import { productFieldErrors, type ProductField } from '../../utils/formFieldErrors.ts'
import { Button } from '../ui/Button.tsx'
import { Modal } from '../ui/Modal.tsx'
import { StatusBanner } from '../ui/StatusBanner.tsx'

export interface ProductFormModalProps {
  isOpen: boolean
  editingProduct: ProductRecord | null
  existingCategories: readonly string[]
  businessModel?: 'trading' | 'manufacturing'
  onClose: () => void
  onCreateProduct: (
    payload: ValidatedProductCreatePayload,
    requestKey: string,
  ) => Promise<{ error: string | null }>
  onUpdateProduct: (
    productId: string,
    payload: ValidatedProductUpdatePayload,
    requestKey: string,
  ) => Promise<ProductUpdateResult>
}

interface ProductFormBodyProps {
  editingProduct: ProductRecord | null
  existingCategories: readonly string[]
  businessModel?: 'trading' | 'manufacturing'
  onClose: () => void
  onCreateProduct: ProductFormModalProps['onCreateProduct']
  onUpdateProduct: ProductFormModalProps['onUpdateProduct']
}

function buildInitialFormState(
  editingProduct: ProductRecord | null,
): ProductFormInput {
  if (!editingProduct) {
    return {
      sku: '',
      productClassification: 'trading_product',
      productName: '',
      category: '',
      unitLabel: 'units',
      unitCost: '',
      sellingPrice: '',
      initialStock: '0',
      reorderThreshold: '',
      recoveryTip: '',
      costChangeReason: '',
    }
  }

  return {
    sku: editingProduct.sku,
    productClassification: editingProduct.productClassification ?? 'trading_product',
    productName: editingProduct.productName,
    category: editingProduct.category,
    unitLabel: editingProduct.unitLabel,
    unitCost: String(editingProduct.unitCost),
    sellingPrice: String(editingProduct.sellingPrice),
    initialStock: String(editingProduct.currentStock),
    reorderThreshold:
      editingProduct.reorderThreshold !== undefined
        ? String(editingProduct.reorderThreshold)
        : '',
    recoveryTip: editingProduct.recoveryTip ?? '',
    costChangeReason: '',
  }
}

const INPUT_CLASSES =
  'w-full h-10 rounded bg-surface-container-low border border-outline-variant px-gutter-md text-body-md text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-colors duration-state-change ease-state-change disabled:opacity-50 disabled:cursor-not-allowed'

function ProductFormBody({
  editingProduct,
  existingCategories,
  businessModel,
  onClose,
  onCreateProduct,
  onUpdateProduct,
}: ProductFormBodyProps) {
  const isEditMode = editingProduct !== null

  const skuId = useId()
  const nameId = useId()
  const categoryId = useId()
  const categoryListId = useId()
  const unitId = useId()
  const costId = useId()
  const priceId = useId()
  const stockId = useId()
  const thresholdId = useId()
  const tipId = useId()
  const reasonId = useId()

  const [form, setForm] = useState<ProductFormInput>(() =>
    buildInitialFormState(editingProduct),
  )
  // The cost in the database as far as this form knows; null when unknown.
  const [savedUnitCost, setSavedUnitCost] = useState<number | null>(
    editingProduct?.unitCost ?? null,
  )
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

  const needsCostReason =
    isEditMode && isUnitCostChange(form.unitCost, savedUnitCost)

  const { touch, shown } = useTouched()
  const fieldErrors = productFieldErrors(form, isEditMode ? 'edit' : 'create', savedUnitCost)
  const invalidCount = Object.keys(fieldErrors).length
  const fieldError = (field: ProductField) => {
    const message = shown(fieldErrors, field)
    return message ? <p className="font-body text-body-sm text-error">{message}</p> : null
  }

  const updateField = <K extends keyof ProductFormInput>(
    field: K,
    value: ProductFormInput[K],
  ) => {
    setForm((prev) => ({ ...prev, [field]: value }))
  }

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (isSubmittingRef.current) return

    if (isEditMode && editingProduct) {
      if (needsCostReason && (form.productClassification !== (editingProduct.productClassification ?? 'trading_product') || form.unitLabel !== editingProduct.unitLabel)) {
        setFormError('Save the classification or stock unit before changing the cost.')
        return
      }
      const validation = validateProductForm(form, 'edit', savedUnitCost)
      if (validation.error !== null) {
        setFormError(validation.error)
        return
      }

      isSubmittingRef.current = true
      setIsSubmitting(true)
      setFormError(null)

      try {
        const { costChange } = validation.data
        const res = await onUpdateProduct(
          editingProduct.id,
          {
            ...validation.data,
            productClassification: form.productClassification !== (editingProduct.productClassification ?? 'trading_product')
              || form.unitLabel !== editingProduct.unitLabel ? validation.data.productClassification : undefined,
          },
          requestKeys.keyFor(costChange),
        )
        if (!isMountedRef.current) return
        // Keeps a retry correct after only part of the save went through.
        if (costChange && res.costState === 'saved') {
          requestKeys.clear()
          setSavedUnitCost(costChange.unitCost)
        } else if (res.costState === 'unconfirmed') {
          setSavedUnitCost(null)
        }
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
      return
    }

    const validation = validateProductForm(form, 'create')
    if (validation.error !== null) {
      setFormError(validation.error)
      return
    }

    isSubmittingRef.current = true
    setIsSubmitting(true)
    setFormError(null)

    try {
      const res = await onCreateProduct(
        validation.data,
        requestKeys.keyFor(validation.data),
      )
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
      id="product-form"
      onSubmit={(e) => {
        void handleSubmit(e)
      }}
      noValidate
      className="flex flex-col gap-gutter-md"
    >
      {isEditMode && editingProduct ? (
        <StatusBanner
          tone="info"
          description="The SKU cannot change. To change the stock, use Adjust stock, so the reason is kept."
        />
      ) : null}

      {formError ? <StatusBanner tone="error" description={formError} /> : null}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
        <div className="flex flex-col gap-gutter-xs">
          <label
            htmlFor={skuId}
            className="font-label text-label-sm text-on-surface"
          >
            SKU
          </label>
          <input
            id={skuId}
            type="text"
            required
            maxLength={64}
            value={form.sku}
            onChange={(e) => updateField('sku', e.target.value)}
            onBlur={() => touch('sku')}
            aria-invalid={shown(fieldErrors, 'sku') ? true : undefined}
            disabled={isEditMode || isSubmitting}
            readOnly={isEditMode}
            placeholder="e.g., SKU-FMCG-105"
            className={`${INPUT_CLASSES} font-mono uppercase`}
          />
          {fieldError('sku')}
        </div>

        <div className="flex flex-col gap-gutter-xs">
          <label
            htmlFor={categoryId}
            className="font-label text-label-sm text-on-surface"
          >
            Category
          </label>
          <input
            id={categoryId}
            type="text"
            required
            maxLength={80}
            list={categoryListId}
            value={form.category}
            onChange={(e) => updateField('category', e.target.value)}
            onBlur={() => touch('category')}
            aria-invalid={shown(fieldErrors, 'category') ? true : undefined}
            disabled={isSubmitting}
            placeholder="e.g., Staples & Oils"
            className={INPUT_CLASSES}
          />
          {fieldError('category')}
          <label className="flex flex-col gap-gutter-xs font-label text-label-sm text-on-surface">
            Kind of product
            <select className={INPUT_CLASSES} value={form.productClassification} disabled={isSubmitting}
              onChange={(e) => {
                const value = e.target.value as NonNullable<ProductFormInput['productClassification']>
                updateField('productClassification', value)
                if (value === 'raw_material') updateField('sellingPrice', '0')
              }}>
              <option value="trading_product">Trading product</option>
              {businessModel === 'manufacturing' && <>
                <option value="raw_material">Raw material (not sellable)</option>
                <option value="finished_good">Finished goods</option>
              </>}
            </select>
          </label>
          <datalist id="stage3b-stock-units">{['units', 'kg', 'g', 'L', 'mL', 'm', 'cm', 'mm'].map(unit => <option key={unit} value={unit} />)}</datalist>
          <datalist id={categoryListId}>
            {existingCategories.map((cat) => (
              <option key={cat} value={cat} />
            ))}
          </datalist>
        </div>
      </div>

      <div className="flex flex-col gap-gutter-xs">
        <label
          htmlFor={nameId}
          className="font-label text-label-sm text-on-surface"
        >
          Product name
        </label>
        <input
          id={nameId}
          type="text"
          required
          maxLength={200}
          value={form.productName}
          onChange={(e) => updateField('productName', e.target.value)}
            onBlur={() => touch('productName')}
            aria-invalid={shown(fieldErrors, 'productName') ? true : undefined}
          disabled={isSubmitting}
          placeholder="e.g., Fortune Sunlite Refined Oil 1L"
          className={INPUT_CLASSES}
        />
          {fieldError('productName')}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-md">
        <div className="flex flex-col gap-gutter-xs">
          <label
            htmlFor={costId}
            className="font-label text-label-sm text-on-surface"
          >
            Costs you (₹)
          </label>
          <input
            id={costId}
            type="number"
            step="0.01"
            min="0"
            required
            value={form.unitCost}
            onChange={(e) => updateField('unitCost', e.target.value)}
            onBlur={() => touch('unitCost')}
            aria-invalid={shown(fieldErrors, 'unitCost') ? true : undefined}
            disabled={isSubmitting}
            placeholder="0.00"
            className={INPUT_CLASSES}
          />
          {fieldError('unitCost')}
        </div>

        <div className="flex flex-col gap-gutter-xs">
          <label
            htmlFor={priceId}
            className="font-label text-label-sm text-on-surface"
          >
            Sells for (₹)
          </label>
          <input
            id={priceId}
            type="number"
            step="0.01"
            min="0"
            required
            value={form.sellingPrice}
            readOnly={form.productClassification === 'raw_material'}
            onChange={(e) => updateField('sellingPrice', e.target.value)}
            onBlur={() => touch('sellingPrice')}
            aria-invalid={shown(fieldErrors, 'sellingPrice') ? true : undefined}
            disabled={isSubmitting}
            placeholder="0.00"
            className={INPUT_CLASSES}
          />
          {fieldError('sellingPrice')}
        </div>

        <div className="flex flex-col gap-gutter-xs">
          <label
            htmlFor={unitId}
            className="font-label text-label-sm text-on-surface"
          >
            Unit
          </label>
          <input
            id={unitId}
            list="stage3b-stock-units"
            type="text"
            maxLength={32}
            value={form.unitLabel}
            onChange={(e) => updateField('unitLabel', e.target.value)}
            onBlur={() => touch('unitLabel')}
            aria-invalid={shown(fieldErrors, 'unitLabel') ? true : undefined}
            disabled={isSubmitting}
            placeholder="units, kg, packs"
            className={INPUT_CLASSES}
          />
          {fieldError('unitLabel')}
        </div>
      </div>

      {needsCostReason ? (
        <div className="flex flex-col gap-gutter-xs">
          <label
            htmlFor={reasonId}
            className="font-label text-label-sm text-on-surface"
          >
            Why did the cost change?
          </label>
          <input
            id={reasonId}
            type="text"
            required
            maxLength={MAX_COST_REASON_LENGTH}
            value={form.costChangeReason}
            onChange={(e) => updateField('costChangeReason', e.target.value)}
            onBlur={() => touch('costChangeReason')}
            aria-invalid={shown(fieldErrors, 'costChangeReason') ? true : undefined}
            disabled={isSubmitting}
            placeholder="e.g., Supplier raised the price"
            className={INPUT_CLASSES}
          />
          {fieldError('costChangeReason')}
        </div>
      ) : null}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
        <div className="flex flex-col gap-gutter-xs">
          <label
            htmlFor={stockId}
            className="font-label text-label-sm text-on-surface"
          >
            {isEditMode
              ? 'Stock now (cannot change here)'
              : 'Stock now (up to 3 decimals)'}
          </label>
          <input
            id={stockId}
            type="number"
            step="0.001"
            min="0"
            required
            value={form.initialStock}
            onChange={(e) => updateField('initialStock', e.target.value)}
            onBlur={() => touch('initialStock')}
            aria-invalid={shown(fieldErrors, 'initialStock') ? true : undefined}
            disabled={isEditMode || isSubmitting}
            readOnly={isEditMode}
            placeholder="0"
            className={INPUT_CLASSES}
          />
          {fieldError('initialStock')}
        </div>

        <div className="flex flex-col gap-gutter-xs">
          <label
            htmlFor={thresholdId}
            className="font-label text-label-sm text-on-surface"
          >
            Reorder level (optional)
          </label>
          <input
            id={thresholdId}
            type="number"
            step="1"
            min="0"
            max="100000"
            value={form.reorderThreshold}
            onChange={(e) => updateField('reorderThreshold', e.target.value)}
            onBlur={() => touch('reorderThreshold')}
            aria-invalid={shown(fieldErrors, 'reorderThreshold') ? true : undefined}
            disabled={isSubmitting}
            placeholder="Use store default"
            className={INPUT_CLASSES}
          />
          {fieldError('reorderThreshold')}
        </div>
      </div>

      <div className="flex flex-col gap-gutter-xs">
        <label
          htmlFor={tipId}
          className="font-label text-label-sm text-on-surface"
        >
          Tip for clearing slow stock (optional)
        </label>
        <input
          id={tipId}
          type="text"
          maxLength={500}
          value={form.recoveryTip}
          onChange={(e) => updateField('recoveryTip', e.target.value)}
          disabled={isSubmitting}
          placeholder="e.g., Bundle with tea"
          className={INPUT_CLASSES}
        />
      </div>

      {invalidCount > 0 ? (
        <p role="status" className="font-body text-body-sm text-on-surface-variant">
          To save, fill in SKU, category, product name, cost, price and stock with valid values.
        </p>
      ) : null}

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
          disabled={invalidCount > 0}
          isLoading={isSubmitting}
          loadingText={isEditMode ? 'Saving…' : 'Adding…'}
        >
          {isEditMode ? 'Save details' : 'Add product'}
        </Button>
      </div>
    </form>
  )
}

export function ProductFormModal({
  isOpen,
  editingProduct,
  existingCategories,
  businessModel,
  onClose,
  onCreateProduct,
  onUpdateProduct,
}: ProductFormModalProps) {
  const isEditMode = editingProduct !== null

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      eyebrow={isEditMode ? editingProduct.productName : undefined}
      title={isEditMode ? 'Edit details' : 'Add product'}
      size="lg"
      borderTone="highlighted"
      closeLabel={isEditMode ? 'Close edit product dialog' : 'Close add product dialog'}
    >
      {isOpen ? (
        <ProductFormBody
          key={editingProduct ? editingProduct.id : 'create-new'}
          editingProduct={editingProduct}
          existingCategories={existingCategories}
          businessModel={businessModel}
          onClose={onClose}
          onCreateProduct={onCreateProduct}
          onUpdateProduct={onUpdateProduct}
        />
      ) : (
        <div />
      )}
    </Modal>
  )
}
