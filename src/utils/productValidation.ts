import type { SelectOption } from '../components/ui/SelectInput.tsx'
import type { FilterOption } from '../components/ui/FilterPills.tsx'
import type {
  ProductFormInput,
  ProductVisibilityFilter,
  StockAdjustmentInput,
  StockMovementType,
} from '../types/inventory.ts'
import {
  MAX_COST_REASON_LENGTH,
  MIN_COST_REASON_LENGTH,
  normalizeCostChangeReason,
} from './costChangeReason.ts'

export const MAX_CURRENCY_VALUE = 999999999.99
export const MAX_STOCK_VALUE = 999999999.999
export const MAX_REORDER_NOTE_LENGTH = 300

export const PRODUCT_VISIBILITY_OPTIONS: readonly FilterOption<ProductVisibilityFilter>[] =
  [
    { value: 'active', label: 'Active' },
    { value: 'inactive', label: 'Archived' },
    { value: 'all', label: 'All' },
  ]

export const STOCK_MOVEMENT_OPTIONS: readonly SelectOption<StockMovementType>[] =
  [
    { value: 'restock', label: 'Restock (Add Stock)' },
    { value: 'return', label: 'Customer Return (Add Stock)' },
    { value: 'shrinkage', label: 'Damage / Shrinkage (Remove Stock)' },
    {
      value: 'manual_adjustment',
      label: 'Manual Audit Adjustment (+/-)',
    },
  ]

export function hasMaxDecimalPlaces(
  value: number,
  maxDecimals: number,
): boolean {
  if (!Number.isFinite(value)) return false
  const str = value.toString().toLowerCase()
  if (str.includes('e')) {
    const [coeff, expPart] = str.split('e')
    const exp = Number.parseInt(expPart, 10)
    const fracLen = (coeff.split('.')[1] ?? '').length
    return Math.max(0, fracLen - exp) <= maxDecimals
  }
  const frac = str.split('.')[1]
  return !frac || frac.length <= maxDecimals
}

export interface ValidatedProductCreatePayload {
  productClassification?: import('../types/inventory.ts').ProductClassification
  sku: string
  productName: string
  category: string
  unitLabel: string
  unitCost: number
  sellingPrice: number
  initialStock: number
  reorderThreshold?: number
  recoveryTip?: string
}

export interface UnitCostChange {
  readonly unitCost: number
  readonly reason: string
}

export interface ValidatedProductUpdatePayload {
  productClassification?: import('../types/inventory.ts').ProductClassification
  productName: string
  category: string
  unitLabel: string
  sellingPrice: number
  reorderThreshold: number | null
  recoveryTip: string | null
  /** Null when the unit cost stays the same. */
  costChange: UnitCostChange | null
}

function parseStrictNumber(raw: string): number | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const num = Number(trimmed)
  return Number.isFinite(num) ? num : null
}

/**
 * Whether saving this unit cost is a cost change. `savedUnitCost` is null when an
 * earlier attempt was not confirmed, so the saved cost is not known.
 */
export function isUnitCostChange(
  rawUnitCost: string,
  savedUnitCost: number | null,
): boolean {
  const unitCost = parseStrictNumber(rawUnitCost)
  return unitCost !== null && unitCost !== savedUnitCost
}

export function validateProductForm(
  input: ProductFormInput,
  mode: 'create',
):
  | { error: string; data: null }
  | { error: null; data: ValidatedProductCreatePayload }
export function validateProductForm(
  input: ProductFormInput,
  mode: 'edit',
  savedUnitCost: number | null,
):
  | { error: string; data: null }
  | { error: null; data: ValidatedProductUpdatePayload }
export function validateProductForm(
  input: ProductFormInput,
  mode: 'create' | 'edit',
  savedUnitCost: number | null = null,
):
  | { error: string; data: null }
  | {
      error: null
      data: ValidatedProductCreatePayload | ValidatedProductUpdatePayload
    } {
  const normalizedSku = input.sku.trim().toUpperCase()
  if (mode === 'create') {
    if (normalizedSku.length < 1 || normalizedSku.length > 64) {
      return {
        error: 'SKU code must be between 1 and 64 characters.',
        data: null,
      }
    }
  }

  const productName = input.productName.trim()
  if (productName.length < 1 || productName.length > 200) {
    return {
      error: 'Product name must be between 1 and 200 characters.',
      data: null,
    }
  }

  const category = input.category.trim()
  if (category.length < 1 || category.length > 80) {
    return {
      error: 'Category must be between 1 and 80 characters.',
      data: null,
    }
  }

  const unitLabel = input.unitLabel.trim() || 'units'
  if (unitLabel.length > 32) {
    return {
      error: 'Unit label must be 32 characters or fewer.',
      data: null,
    }
  }

  const unitCost = parseStrictNumber(input.unitCost)
  if (
    unitCost === null ||
    unitCost < 0 ||
    unitCost > MAX_CURRENCY_VALUE ||
    !hasMaxDecimalPlaces(unitCost, 2)
  ) {
    return {
      error: 'Unit cost must be a valid non-negative amount (up to 2 decimal places).',
      data: null,
    }
  }

  const sellingPrice = parseStrictNumber(input.sellingPrice)
  if (
    sellingPrice === null ||
    sellingPrice < 0 ||
    sellingPrice > MAX_CURRENCY_VALUE ||
    !hasMaxDecimalPlaces(sellingPrice, 2)
  ) {
    return {
      error: 'Selling price must be a valid non-negative amount (up to 2 decimal places).',
      data: null,
    }
  }

  let reorderThreshold: number | null = null
  const rawThreshold = input.reorderThreshold.trim()
  if (rawThreshold !== '') {
    const parsedThreshold = parseStrictNumber(rawThreshold)
    if (
      parsedThreshold === null ||
      !Number.isInteger(parsedThreshold) ||
      parsedThreshold < 0 ||
      parsedThreshold > 100000
    ) {
      return {
        error: 'Reorder threshold must be a whole number between 0 and 100,000.',
        data: null,
      }
    }
    reorderThreshold = parsedThreshold
  }

  const recoveryTip = input.recoveryTip.trim() || null
  if (recoveryTip && recoveryTip.length > 500) {
    return {
      error: 'Recovery tip must be 500 characters or fewer.',
      data: null,
    }
  }

  if (mode === 'edit') {
    let costChange: UnitCostChange | null = null
    if (isUnitCostChange(input.unitCost, savedUnitCost)) {
      const reason = normalizeCostChangeReason(input.costChangeReason)
      if (reason === null) {
        return {
          error: `Enter a reason for the new unit cost (${MIN_COST_REASON_LENGTH} to ${MAX_COST_REASON_LENGTH} characters).`,
          data: null,
        }
      }
      costChange = { unitCost, reason }
    }
    return {
      error: null,
      data: {
        productName,
        category,
        ...(input.productClassification ? { productClassification: input.productClassification } : {}),
        unitLabel,
        sellingPrice,
        reorderThreshold,
        recoveryTip,
        costChange,
      },
    }
  }

  const initialStock = parseStrictNumber(input.initialStock)
  if (
    initialStock === null ||
    initialStock < 0 ||
    initialStock > MAX_STOCK_VALUE ||
    !hasMaxDecimalPlaces(initialStock, 3)
  ) {
    return {
      error: 'Opening stock must be 0 or greater (up to 3 decimal places).',
      data: null,
    }
  }

  return {
    error: null,
    data: {
      sku: normalizedSku,
      ...(input.productClassification ? { productClassification: input.productClassification } : {}),
      productName,
      category,
      unitLabel,
      unitCost,
      sellingPrice,
      initialStock,
      reorderThreshold: reorderThreshold ?? undefined,
      recoveryTip: recoveryTip ?? undefined,
    },
  }
}

export function validateStockAdjustment(
  input: StockAdjustmentInput,
  currentStock: number,
):
  | { error: string; delta: null; note: null }
  | { error: null; delta: number; note: string | null } {
  const parsed = parseStrictNumber(input.quantity)
  if (
    parsed === null ||
    parsed === 0 ||
    Math.abs(parsed) > MAX_STOCK_VALUE ||
    !hasMaxDecimalPlaces(parsed, 3)
  ) {
    return {
      error: 'Quantity must be a non-zero number with up to 3 decimal places.',
      delta: null,
      note: null,
    }
  }

  let signedDelta = parsed
  if (input.movementType === 'restock' || input.movementType === 'return') {
    if (parsed <= 0) {
      return {
        error: `${input.movementType === 'restock' ? 'Restock' : 'Return'} quantity must be greater than 0.`,
        delta: null,
        note: null,
      }
    }
    signedDelta = parsed
  } else if (input.movementType === 'shrinkage') {
    signedDelta = parsed > 0 ? -parsed : parsed
  }

  const resultingStock = currentStock + signedDelta
  if (resultingStock < 0 || resultingStock > MAX_STOCK_VALUE) {
    return {
      error: `Adjustment would reduce stock below zero (current stock: ${currentStock}).`,
      delta: null,
      note: null,
    }
  }

  const note = input.note.trim() || null
  if (note && note.length > 500) {
    return {
      error: 'Adjustment note must be 500 characters or fewer.',
      delta: null,
      note: null,
    }
  }

  return { error: null, delta: signedDelta, note }
}

export function validateReorderEditInputs(input: {
  suggestedQuantity: string
  note: string
}):
  | { error: string; suggestedQuantity: null; note: null }
  | { error: null; suggestedQuantity: number | null; note: string | null } {
  const rawQty = input.suggestedQuantity.trim()
  let suggestedQuantity: number | null = null

  if (rawQty !== '') {
    const parsed = parseStrictNumber(rawQty)
    if (
      parsed === null ||
      parsed <= 0 ||
      parsed > MAX_STOCK_VALUE ||
      !hasMaxDecimalPlaces(parsed, 3)
    ) {
      return {
        error:
          'Suggested quantity must be greater than 0 (up to 3 decimal places), or left blank.',
        suggestedQuantity: null,
        note: null,
      }
    }
    suggestedQuantity = parsed
  }

  const note = input.note.trim() || null
  if (note && note.length > MAX_REORDER_NOTE_LENGTH) {
    return {
      error: `Reorder note must be ${MAX_REORDER_NOTE_LENGTH} characters or fewer.`,
      suggestedQuantity: null,
      note: null,
    }
  }

  return { error: null, suggestedQuantity, note }
}

export function validateReceiveReorderInputs(input: {
  receivedQuantity: string
  note: string
}):
  | { error: string; receivedQuantity: null; note: null }
  | { error: null; receivedQuantity: number; note: string | null } {
  const parsed = parseStrictNumber(input.receivedQuantity)
  if (
    parsed === null ||
    parsed <= 0 ||
    parsed > MAX_STOCK_VALUE ||
    !hasMaxDecimalPlaces(parsed, 3)
  ) {
    return {
      error:
        'Received quantity must be greater than 0 (up to 3 decimal places).',
      receivedQuantity: null,
      note: null,
    }
  }

  const note = input.note.trim() || null
  if (note && note.length > MAX_REORDER_NOTE_LENGTH) {
    return {
      error: `Receiving note must be ${MAX_REORDER_NOTE_LENGTH} characters or fewer.`,
      receivedQuantity: null,
      note: null,
    }
  }

  return { error: null, receivedQuantity: parsed, note }
}

export function validPurchaseCost(value: string): boolean {
  return /^\d+(?:\.\d{1,2})?$/.test(value.trim()) && Number(value) <= 999999999.99
}
