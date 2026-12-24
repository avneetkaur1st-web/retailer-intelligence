import { Plus, Trash2 } from 'lucide-react'
import { useRef, useState } from 'react'
import { useStaffSubmit } from '../../hooks/useStaffSubmit.ts'
import { saveRecipe } from '../../services/productionService.ts'
import type { StaffClient } from '../../services/staffService.ts'
import type { ProductRecord } from '../../types/inventory.ts'
import type { Recipe } from '../../types/production.ts'
import { checkRecipe, formatQuantity, MAX_RECIPE_MATERIALS, recipeLines, type FormErrors, type RecipeLineForm } from '../../utils/production.ts'
import type { ActionDialogProps } from '../staff/StaffActionDialogs.tsx'
import { StaffForm, TextField } from '../staff/StaffFormFields.tsx'
import { SelectField } from '../staff/StaffPageParts.tsx'
import { Button } from '../ui/Button.tsx'
import { Modal } from '../ui/Modal.tsx'

interface RecipeDialogProps extends ActionDialogProps {
  client: StaffClient | null
  products: readonly ProductRecord[]
  /** The version being changed; null for the first recipe of a product. */
  recipe: Recipe | null
  /** Finished goods that can be chosen for a first recipe. */
  finishedGoods: readonly ProductRecord[]
}

export function RecipeDialog({ client, products, recipe, finishedGoods, onClose, onSaved, onStale }: RecipeDialogProps) {
  const [productId, setProductId] = useState(recipe?.productId ?? '')
  const [output, setOutput] = useState(recipe ? formatQuantity(recipe.outputMilli) : '')
  const [lines, setLines] = useState<readonly RecipeLineForm[]>(() => recipeLines(recipe))
  const [errors, setErrors] = useState<FormErrors>({})
  const message = useRef('')
  const { submit, error, isSubmitting } = useStaffSubmit(() => onSaved(message.current), onStale)

  const byId = new Map(products.map((p) => [p.id, p]))
  const product = byId.get(productId)
  const materials = products.filter((p) => p.isActive && p.productClassification === 'raw_material')
  const materialIds = new Set(materials.map((p) => p.id))
  const title = recipe ? 'Change recipe' : 'Add recipe'
  const close = () => {
    if (!isSubmitting) onClose()
  }
  const change = (id: number, values: Partial<RecipeLineForm>) =>
    setLines((previous) => previous.map((line) => (line.id === id ? { ...line, ...values } : line)))

  const onSubmit = () => {
    const checked = checkRecipe({ productId, output, lines }, materialIds)
    setErrors(checked.ok ? {} : checked.errors)
    if (!checked.ok) return
    void submit(async () => {
      const result = await saveRecipe(client, checked.value)
      if (result.ok) {
        const name = product?.productName ?? 'this product'
        message.current = result.value.unchanged
          ? `Nothing changed: version ${result.value.version} is still the recipe for ${name}.`
          : `The recipe for ${name} was saved as version ${result.value.version}.`
      }
      return result
    })
  }

  return (
    <Modal isOpen onClose={close} size="xl" eyebrow={recipe ? `${product?.productName ?? 'Product'}, now version ${recipe.version}` : undefined} title={title} closeLabel={`Close ${title}`}>
      <StaffForm submitLabel="Save recipe" error={error} isSubmitting={isSubmitting} onCancel={close} onSubmit={onSubmit}>
        {recipe ? (
          <p className="font-body text-body-md text-on-surface">Saving makes a new version. Earlier productions keep the version they used.</p>
        ) : null}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
          {recipe ? null : (
            <SelectField
              label="Finished good" value={productId} onChange={setProductId} error={errors.product} disabled={isSubmitting}
              options={[{ value: '', label: 'Choose…' }, ...finishedGoods.map((p) => ({ value: p.id, label: p.productName }))]}
            />
          )}
          <TextField
            label={`Quantity made${product ? ` (${product.unitLabel})` : ''}`} inputMode="decimal" value={output} onChange={setOutput}
            error={errors.output} help="The materials below make this quantity." disabled={isSubmitting} autoComplete="off"
          />
        </div>
        <fieldset className="flex flex-col gap-gutter-md min-w-0">
          <legend className="font-title text-title-md text-on-surface pb-gutter-sm">Materials</legend>
          {lines.map((line, i) => {
            const material = byId.get(line.productId)
            const unit = line.unit ?? material?.unitLabel
            return (
              <div key={line.id} className="rounded-xl bg-peach p-gutter-md grid grid-cols-1 sm:grid-cols-[1fr_10rem_auto] gap-gutter-sm items-start">
                <SelectField
                  label={`Material ${i + 1}`} value={line.productId} error={errors[`material-${line.id}`]} disabled={isSubmitting}
                  // Another material starts again in its own stock unit.
                  onChange={(value) => change(line.id, { productId: value, unit: null })}
                  options={[
                    { value: '', label: 'Choose…' },
                    ...(line.productId !== '' && !materialIds.has(line.productId)
                      ? [{ value: line.productId, label: `${material?.productName ?? 'Unknown material'} (not available)` }]
                      : []),
                    ...materials.map((p) => ({ value: p.id, label: p.productName })),
                  ]}
                />
                <TextField
                  label={`Quantity${unit ? ` (${unit})` : ''}`} inputMode="decimal" value={line.quantity} error={errors[`quantity-${line.id}`]}
                  onChange={(value) => change(line.id, { quantity: value })} disabled={isSubmitting} autoComplete="off"
                />
                <Button
                  variant="secondary" size="sm" className="sm:mt-6" aria-label={`Remove material ${i + 1}`} disabled={isSubmitting || lines.length === 1}
                  leftIcon={<Trash2 className="w-4 h-4" />} onClick={() => setLines((previous) => previous.filter((l) => l.id !== line.id))}
                >
                  Remove
                </Button>
              </div>
            )
          })}
          {errors.lines ? <p className="font-body text-body-sm text-error">{errors.lines}</p> : null}
          <div>
            <Button
              variant="secondary" size="sm" leftIcon={<Plus className="w-4 h-4" />} disabled={isSubmitting || lines.length >= MAX_RECIPE_MATERIALS}
              onClick={() => setLines((previous) => [...previous, { id: Math.max(0, ...previous.map((l) => l.id)) + 1, productId: '', quantity: '', unit: null }])}
            >
              Add material
            </Button>
          </div>
        </fieldset>
      </StaffForm>
    </Modal>
  )
}
