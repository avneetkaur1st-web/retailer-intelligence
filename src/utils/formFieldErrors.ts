// Field-level messages for forms. Each follows the same limits as the check
// that runs on save.

import type { ProductFormInput } from '../types/inventory.ts'
import { MAX_COST_REASON_LENGTH, MIN_COST_REASON_LENGTH, normalizeCostChangeReason } from './costChangeReason.ts'
import { parseMoneyToPaise } from './money.ts'
import { hasMaxDecimalPlaces, isUnitCostChange, MAX_CURRENCY_VALUE, MAX_STOCK_VALUE } from './productValidation.ts'

export type FieldMessages<K extends string> = Partial<Record<K, string>>

function numberError(
  raw: string,
  label: string,
  max: number,
  decimals: number,
): string | undefined {
  const text = raw.trim()
  if (!text) return `Enter ${label}.`
  const value = Number(text)
  if (!Number.isFinite(value)) return `Enter ${label} as a number.`
  if (value < 0) return 'This cannot be negative.'
  if (value > max) return 'This number is too large.'
  if (!hasMaxDecimalPlaces(value, decimals)) return `Use at most ${decimals} decimal places.`
  return undefined
}

export type ProductField =
  | 'sku' | 'productName' | 'category' | 'unitLabel' | 'unitCost'
  | 'sellingPrice' | 'initialStock' | 'reorderThreshold' | 'costChangeReason'

export function productFieldErrors(
  form: ProductFormInput,
  mode: 'create' | 'edit',
  savedUnitCost: number | null = null,
): FieldMessages<ProductField> {
  const errors: FieldMessages<ProductField> = {}
  const length = (value: string) => value.trim().length
  if (mode === 'create' && (length(form.sku) < 1 || length(form.sku) > 64)) errors.sku = 'Enter a SKU of 1 to 64 characters.'
  if (length(form.productName) < 1) errors.productName = 'Enter the product name.'
  if (length(form.category) < 1) errors.category = 'Enter a category.'
  if (length(form.unitLabel) > 32) errors.unitLabel = 'Use 32 characters or fewer.'
  const cost = numberError(form.unitCost, 'what it costs you', MAX_CURRENCY_VALUE, 2)
  if (cost) errors.unitCost = cost
  const price = numberError(form.sellingPrice, 'the selling price', MAX_CURRENCY_VALUE, 2)
  if (price) errors.sellingPrice = price
  if (mode === 'create') {
    const stock = numberError(form.initialStock, 'the stock you have now', MAX_STOCK_VALUE, 3)
    if (stock) errors.initialStock = stock
  }
  const threshold = form.reorderThreshold.trim()
  if (threshold && !(Number.isInteger(Number(threshold)) && Number(threshold) >= 0 && Number(threshold) <= 100000)) {
    errors.reorderThreshold = 'Use a whole number from 0 to 1,00,000.'
  }
  if (mode === 'edit' && isUnitCostChange(form.unitCost, savedUnitCost) && normalizeCostChangeReason(form.costChangeReason) === null) {
    errors.costChangeReason = `Say why the cost changed (${MIN_COST_REASON_LENGTH} to ${MAX_COST_REASON_LENGTH} characters).`
  }
  return errors
}

/** An amount of money that must be more than zero. */
export function positiveAmountError(text: string): string | undefined {
  if (!text.trim()) return 'Enter the amount.'
  if (text.trim().startsWith('-')) return 'The amount cannot be negative.'
  const parsed = parseMoneyToPaise(text)
  if (!parsed.ok) return 'Enter an amount such as 1500 or 1500.50.'
  if (parsed.value <= 0n) return 'The amount must be more than ₹0.'
  return undefined
}

export function operatingExpenseFieldErrors(input: {
  readonly expenseDate: string
  readonly amountText: string
  readonly payNow: boolean
  readonly initialPayText: string
}): FieldMessages<'expenseDate' | 'amount' | 'initialPay'> {
  const errors: FieldMessages<'expenseDate' | 'amount' | 'initialPay'> = {}
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.expenseDate)) errors.expenseDate = 'Choose the expense date.'
  const amount = positiveAmountError(input.amountText)
  if (amount) errors.amount = amount
  // An empty paid amount means the whole bill.
  if (input.payNow && input.initialPayText.trim()) {
    const paid = positiveAmountError(input.initialPayText)
    const total = parseMoneyToPaise(input.amountText)
    const part = parseMoneyToPaise(input.initialPayText)
    if (paid) errors.initialPay = paid
    else if (total.ok && part.ok && part.value > total.value) errors.initialPay = 'This is more than the expense amount.'
  }
  return errors
}

export function profileFieldErrors(input: {
  readonly storeName: string
  readonly city: string
  readonly state: string
  readonly nicCode: string
}): FieldMessages<'storeName' | 'city' | 'state' | 'nicCode'> {
  const errors: FieldMessages<'storeName' | 'city' | 'state' | 'nicCode'> = {}
  const outside = (value: string, max: number) => value.trim().length < 2 || value.trim().length > max
  if (outside(input.storeName, 160)) errors.storeName = 'Enter a store name of 2 to 160 characters.'
  if (outside(input.city, 100)) errors.city = 'Enter your city.'
  if (outside(input.state, 100)) errors.state = 'Enter your state.'
  if (input.nicCode.trim() && !/^\d{2,5}$/.test(input.nicCode.trim())) errors.nicCode = 'NIC code must be 2 to 5 digits.'
  return errors
}
