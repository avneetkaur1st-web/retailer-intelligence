import { useRef, useState } from 'react'
import { useStaffSubmit } from '../../hooks/useStaffSubmit.ts'
import { recordProduction } from '../../services/productionService.ts'
import type { StaffClient } from '../../services/staffService.ts'
import type { ProductRecord } from '../../types/inventory.ts'
import type { Recipe } from '../../types/production.ts'
import { formatPaiseInr } from '../../utils/money.ts'
import {
  checkProduction,
  checkQuantity,
  costToPaise,
  expectedUse,
  formatQuantity,
  MAX_TEXT_LENGTH,
  type FormErrors,
  type MaterialUseForm,
} from '../../utils/production.ts'
import type { ActionDialogProps } from '../staff/StaffActionDialogs.tsx'
import { StaffForm, TextField } from '../staff/StaffFormFields.tsx'
import { SelectField } from '../staff/StaffPageParts.tsx'
import { Modal } from '../ui/Modal.tsx'

interface RecordProductionDialogProps extends ActionDialogProps {
  client: StaffClient | null
  products: readonly ProductRecord[]
  /** The current recipe of each finished good that can be produced. */
  recipes: readonly Recipe[]
  initialProductId: string
}

type Uses = Readonly<Record<string, MaterialUseForm>>

export function RecordProductionDialog({ client, products, recipes, initialProductId, onClose, onSaved, onStale }: RecordProductionDialogProps) {
  const [productId, setProductId] = useState(initialProductId)
  const [quantity, setQuantity] = useState('')
  const [extraCost, setExtraCost] = useState('')
  const [note, setNote] = useState('')
  // Typed amounts belong to one recipe and quantity. After a change of either,
  // the amounts of the recipe are filled in again.
  const [typed, setTyped] = useState<{ readonly basis: string; readonly use: Uses }>({ basis: '', use: {} })
  const [errors, setErrors] = useState<FormErrors>({})
  const message = useRef('')
  const { submit, error, isSubmitting } = useStaffSubmit(() => onSaved(message.current), onStale)

  const byId = new Map(products.map((p) => [p.id, p]))
  const recipe = recipes.find((r) => r.productId === productId)
  const made = checkQuantity(quantity)
  const basis = `${recipe?.id}/${made.ok ? made.value : ''}`
  const use: Uses = typed.basis === basis ? typed.use : {}
  const change = (materialId: string, values: MaterialUseForm) => setTyped({ basis, use: { ...use, [materialId]: { ...use[materialId], ...values } } })
  const close = () => {
    if (!isSubmitting) onClose()
  }

  const onSubmit = () => {
    if (!recipe) {
      setErrors({ product: 'Choose what was made.' })
      return
    }
    const checked = checkProduction(recipe, { quantity, extraCost, note, use })
    setErrors(checked.ok ? {} : checked.errors)
    if (!checked.ok) return
    void submit(async (key) => {
      const result = await recordProduction(client, key, checked.value)
      if (result.ok) {
        message.current = `Recorded ${formatQuantity(checked.value.quantityMilli)} ${recipe.unit} of ${byId.get(productId)?.productName ?? 'the product'}. Total cost ${formatPaiseInr(costToPaise(result.value.totalCost), { fixedDecimals: true })}.`
      }
      return result
    })
  }

  return (
    <Modal isOpen onClose={close} size="xl" title="Record Production" closeLabel="Close Record Production">
      <StaffForm submitLabel="Record Production" error={error} isSubmitting={isSubmitting} onCancel={close} onSubmit={onSubmit}>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
          <SelectField
            label="Recipe" value={productId} onChange={setProductId} error={errors.product} disabled={isSubmitting}
            options={[
              { value: '', label: 'Choose…' },
              ...recipes.map((r) => ({ value: r.productId, label: `${byId.get(r.productId)?.productName ?? 'Unknown product'} (version ${r.version})` })),
            ]}
          />
          <TextField
            label={`Quantity made${recipe ? ` (${recipe.unit})` : ''}`} inputMode="decimal" value={quantity} onChange={setQuantity}
            error={errors.quantity} disabled={isSubmitting} autoComplete="off"
          />
        </div>
        {recipe ? (
          <fieldset className="flex flex-col gap-gutter-md min-w-0">
            <legend className="font-title text-title-md text-on-surface pb-gutter-xs">Materials</legend>
            <p className="font-body text-body-sm text-on-surface-variant">
              Actual use is filled in from the recipe. Change it if more or less was used. Add wastage separately: it comes on top of actual use.
            </p>
            {recipe.materials.map((material) => {
              const id = material.productId
              const product = byId.get(id)
              const name = product?.productName ?? 'Unknown material'
              const expected = made.ok ? formatQuantity(expectedUse(recipe, material, made.value)) : null
              return (
                <div key={id} role="group" aria-label={name} className="rounded-md border border-outline-variant p-gutter-md flex flex-col gap-gutter-sm">
                  <div>
                    <p className="font-body text-body-md text-on-surface break-words">{name}</p>
                    <p className="font-body text-body-sm text-on-surface-variant">
                      {expected === null ? 'Enter the quantity made first.' : `Recipe amount: ${expected} ${material.stockUnit}.`}
                      {product ? ` In stock: ${product.currentStock} ${product.unitLabel}.` : ''}
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-md">
                    <TextField
                      label={`Actual use (${material.stockUnit})`} inputMode="decimal" value={use[id]?.actual ?? expected ?? ''}
                      onChange={(value) => change(id, { actual: value })} error={errors[`actual-${id}`]} disabled={isSubmitting || expected === null} autoComplete="off"
                    />
                    <TextField
                      label={`Wasted (${material.stockUnit}, optional)`} inputMode="decimal" value={use[id]?.wasted ?? ''}
                      onChange={(value) => change(id, { wasted: value })} error={errors[`wasted-${id}`]} disabled={isSubmitting || expected === null} autoComplete="off"
                    />
                    <TextField
                      label="Reason for wastage" value={use[id]?.reason ?? ''} maxLength={MAX_TEXT_LENGTH}
                      onChange={(value) => change(id, { reason: value })} error={errors[`reason-${id}`]} disabled={isSubmitting || expected === null}
                    />
                  </div>
                </div>
              )
            })}
          </fieldset>
        ) : null}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
          <TextField
            label="Extra cost (₹, optional)" inputMode="decimal" value={extraCost} onChange={setExtraCost} error={errors.extraCost}
            help="For example packing or fuel for this production." disabled={isSubmitting} autoComplete="off"
          />
          <TextField label="Note (optional)" value={note} onChange={setNote} error={errors.note} maxLength={MAX_TEXT_LENGTH} disabled={isSubmitting} />
        </div>
      </StaffForm>
    </Modal>
  )
}
