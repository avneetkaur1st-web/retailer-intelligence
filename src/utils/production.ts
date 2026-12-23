// Pure rules for recipes and production. The database repeats every rule and
// calculates what is saved; these only fill in forms and give clearer messages.

import type {
  CorrectionPayload,
  ExactCost,
  ProductionDetails,
  ProductionPayload,
  ProductionRun,
  Recipe,
  RecipeMaterial,
  RecipePayload,
} from '../types/production.ts'
import { formatQuantityMilli, MAX_QUANTITY_MILLI, parseQuantityToMilli, parseUnitPriceToPaise } from './money.ts'
import { checkOptional, type Checked } from './staffOperations.ts'

export const MAX_RECIPE_MATERIALS = 50
export const MIN_REASON_LENGTH = 5
export const MAX_TEXT_LENGTH = 300

const bad = (error: string) => ({ ok: false, error }) as const

// ---------------------------------------------------------------------------
// Exact amounts
// ---------------------------------------------------------------------------

/** a / b for non-negative values, half rounded up like PostgreSQL round(). */
const roundDiv = (a: bigint, b: bigint): bigint => (2n * a + b) / (2n * b)

/** Reads a non-negative decimal with at most `scale` decimals; null otherwise. */
export function parseScaled(value: unknown, scale: number): bigint | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const match = /^(\d+)(?:\.(\d+))?$/.exec(String(value))
  if (!match || (match[2] ?? '').length > scale) return null
  return BigInt(match[1] + (match[2] ?? '').padEnd(scale, '0'))
}

export const costToPaise = (cost: ExactCost): bigint => roundDiv(cost, 1000n)

/** '2', '1.5' or '0.005': no unnecessary zeros. */
export const formatQuantity = (milli: bigint): string => formatQuantityMilli(milli).replace(/\.?0+$/, '')

/** What the recipe needs for this quantity, rounded as record_production_v2 does. */
export function expectedUse(recipe: Pick<Recipe, 'outputMilli'>, material: Pick<RecipeMaterial, 'stockMicro'>, quantityMilli: bigint): bigint {
  return roundDiv(material.stockMicro * quantityMilli, recipe.outputMilli * 1000n)
}

// ---------------------------------------------------------------------------
// Reading what is saved
// ---------------------------------------------------------------------------

/** The highest version of each product. */
export function currentRecipes(recipes: readonly Recipe[]): Recipe[] {
  const current = new Map<string, Recipe>()
  for (const recipe of recipes) {
    if ((current.get(recipe.productId)?.version ?? 0) < recipe.version) current.set(recipe.productId, recipe)
  }
  return [...current.values()]
}

/** Present costs of a production: the last correction replaces the material cost. */
export function productionCosts(run: ProductionRun) {
  const materials = run.corrections.at(-1)?.materialsAfter ?? run.recordedMaterialsCost
  const total = materials + run.wastageCost + run.extraCost
  return {
    materialsPaise: costToPaise(materials),
    wastagePaise: costToPaise(run.wastageCost),
    extraPaise: costToPaise(run.extraCost),
    totalPaise: costToPaise(total),
    /** For one unit of the finished good. */
    unitPaise: roundDiv(total, run.quantityMilli),
  }
}

export function productionStatus(run: ProductionRun): { label: string; tone: 'success' | 'warning' | 'neutral' } {
  if (run.reversal) return { label: 'Reversed', tone: 'neutral' }
  return run.corrections.length > 0 ? { label: 'Corrected', tone: 'warning' } : { label: 'Recorded', tone: 'success' }
}

/** False when the lines and the costs come from different moments. */
export function detailsMatch(run: ProductionRun, details: ProductionDetails): boolean {
  const used = details.materials.reduce((sum, m) => sum + m.actualMilli * m.unitCostPaise, 0n)
  const wasted = details.wastage.reduce((sum, w) => sum + w.cost, 0n)
  return used === (run.corrections.at(-1)?.materialsAfter ?? run.recordedMaterialsCost) && wasted === run.wastageCost
}

// ---------------------------------------------------------------------------
// Forms
// ---------------------------------------------------------------------------

export function checkQuantity(input: string): Checked<bigint> {
  const parsed = parseQuantityToMilli(input.trim().replace(/,/g, ''))
  if (parsed.ok) return parsed
  switch (parsed.reason) {
    case 'empty':
      return bad('Enter a quantity.')
    case 'negative':
    case 'zero_not_allowed':
      return bad('Enter a quantity above zero.')
    case 'too_many_decimals':
      return bad('Use at most 3 decimal places.')
    case 'out_of_range':
      return bad('This quantity is too large.')
    default:
      return bad('Enter a quantity such as 2 or 1.5.')
  }
}

/** The database asks for 5 to 300 characters. */
export function checkProductionReason(input: string): Checked<string> {
  const value = input.trim()
  const length = [...value].length
  if (length < MIN_REASON_LENGTH) return bad(`Enter a reason of at least ${MIN_REASON_LENGTH} characters.`)
  return length > MAX_TEXT_LENGTH ? bad(`Use ${MAX_TEXT_LENGTH} characters or fewer.`) : { ok: true, value }
}

function checkExtraCost(input: string): Checked<bigint> {
  const text = input.trim().replace(/,/g, '')
  if (text === '') return { ok: true, value: 0n }
  const parsed = parseUnitPriceToPaise(text)
  if (parsed.ok) return parsed
  if (parsed.reason === 'negative') return bad('Extra cost cannot be negative.')
  if (parsed.reason === 'too_many_decimals') return bad('Use at most 2 decimal places.')
  if (parsed.reason === 'out_of_range') return bad('This amount is too large.')
  return bad('Enter an amount such as 150 or 150.50.')
}

export type FormErrors = Readonly<Record<string, string>>
export type FormCheck<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly errors: FormErrors }

/** Collects one error text for each field; `take` gives null for a bad field. */
function collector() {
  const errors: Record<string, string> = {}
  return {
    errors,
    take<T>(field: string, checked: Checked<T>): T | null {
      if (checked.ok) return checked.value
      errors[field] = checked.error
      return null
    },
    result<T>(value: () => T): FormCheck<T> {
      return Object.keys(errors).length > 0 ? { ok: false, errors } : { ok: true, value: value() }
    },
  }
}

export interface RecipeLineForm {
  readonly id: number
  readonly productId: string
  readonly quantity: string
  /** Set only when a saved line was entered in another unit than the stock unit. */
  readonly unit: string | null
}

export function recipeLines(recipe: Recipe | null): RecipeLineForm[] {
  if (recipe === null) return [{ id: 1, productId: '', quantity: '', unit: null }]
  return recipe.materials.map((m, i) => ({
    id: i + 1,
    productId: m.productId,
    quantity: formatQuantity(m.enteredMilli),
    unit: m.enteredUnit === m.stockUnit ? null : m.enteredUnit,
  }))
}

/** Errors are keyed product, output, lines, material-<id> and quantity-<id>. */
export function checkRecipe(
  form: { readonly productId: string; readonly output: string; readonly lines: readonly RecipeLineForm[] },
  rawMaterialIds: ReadonlySet<string>,
): FormCheck<RecipePayload> {
  const { errors, take, result } = collector()
  if (form.productId === '') errors.product = 'Choose a finished good.'
  const output = take('output', checkQuantity(form.output))
  if (form.lines.length === 0) errors.lines = 'Add at least one material.'
  if (form.lines.length > MAX_RECIPE_MATERIALS) errors.lines = `A recipe can have at most ${MAX_RECIPE_MATERIALS} materials.`
  const seen = new Set<string>()
  const materials = form.lines.map((line) => {
    if (line.productId === '') errors[`material-${line.id}`] = 'Choose a material.'
    else if (!rawMaterialIds.has(line.productId)) errors[`material-${line.id}`] = 'This is no longer an active raw material.'
    else if (seen.has(line.productId)) errors[`material-${line.id}`] = 'This material is already in the recipe.'
    seen.add(line.productId)
    return { productId: line.productId, quantityMilli: take(`quantity-${line.id}`, checkQuantity(line.quantity)) ?? 0n, unit: line.unit }
  })
  return result(() => ({ productId: form.productId, outputMilli: output!, materials }))
}

export interface MaterialUseForm {
  readonly actual?: string
  readonly wasted?: string
  readonly reason?: string
}

/**
 * Errors are keyed quantity, extraCost, note, and actual-, wasted- and
 * reason-<product id>. Every shown amount is sent, so what the owner saw is
 * what is saved.
 */
export function checkProduction(
  recipe: Recipe,
  form: { readonly quantity: string; readonly extraCost: string; readonly note: string; readonly use: Readonly<Record<string, MaterialUseForm>> },
): FormCheck<ProductionPayload> {
  const { errors, take, result } = collector()
  const quantity = take('quantity', checkQuantity(form.quantity))
  const extraCost = take('extraCost', checkExtraCost(form.extraCost))
  const note = take('note', checkOptional(form.note, MAX_TEXT_LENGTH))
  const actual: ProductionPayload['actual'][number][] = []
  const wastage: ProductionPayload['wastage'][number][] = []
  for (const material of recipe.materials) {
    const { productId } = material
    const use = form.use[productId] ?? {}
    if (quantity !== null) {
      const expected = expectedUse(recipe, material, quantity)
      // The database refuses the whole run when the recipe amount rounds to nothing.
      if (expected === 0n) errors.quantity = 'This quantity is too small for the recipe.'
      else if (expected > MAX_QUANTITY_MILLI) errors.quantity = 'This quantity is too large for the recipe.'
      else {
        const used = use.actual === undefined ? expected : take(`actual-${productId}`, checkQuantity(use.actual))
        if (used !== null) actual.push({ productId, quantityMilli: used })
      }
    }
    const wasted = use.wasted?.trim() ?? ''
    const reason = use.reason?.trim() ?? ''
    if (wasted === '' && reason === '') continue
    const wastedMilli = take(`wasted-${productId}`, checkQuantity(wasted))
    const why = take(`reason-${productId}`, checkProductionReason(reason))
    if (wastedMilli !== null && why !== null) wastage.push({ productId, quantityMilli: wastedMilli, reason: why })
  }
  return result(() => ({ recipeId: recipe.id, quantityMilli: quantity!, actual, wastage, extraCostPaise: extraCost!, note }))
}

/** Errors are keyed actual-<product id>, reason and form. */
export function checkCorrection(
  runId: string,
  details: ProductionDetails,
  form: { readonly actual: Readonly<Record<string, string>>; readonly reason: string },
): FormCheck<CorrectionPayload> {
  const { errors, take, result } = collector()
  const reason = take('reason', checkProductionReason(form.reason))
  const actual = details.materials.flatMap(({ productId, actualMilli }) => {
    const text = form.actual[productId]
    if (text === undefined) return []
    const quantityMilli = take(`actual-${productId}`, checkQuantity(text))
    return quantityMilli === null || quantityMilli === actualMilli ? [] : [{ productId, quantityMilli }]
  })
  if (actual.length === 0 && !Object.keys(errors).some((key) => key.startsWith('actual-'))) {
    errors.form = 'Change at least one quantity. These are already recorded.'
  }
  return result(() => ({ runId, actual, reason: reason! }))
}
