// Words and small sums used only to show stock on the inventory screens.
import type {
  CategoryInventoryBreakdown,
  FullMovementType,
  ProductRecord,
} from '../../types/inventory.ts'

// Movement types added by migrations 016 to 018 (recipes, production, wastage and corrections).
type ProductionMovementType =
  | 'production_output'
  | 'production_consumption'
  | 'production_wastage'
  | 'production_correction'
  | 'production_reversal'

export const MOVEMENT_LABELS: Readonly<
  Record<FullMovementType | ProductionMovementType, string>
> = {
  initial_import: 'Opening stock',
  import_overwrite: 'Import update',
  restock: 'Received',
  manual_adjustment: 'Adjustment',
  sale: 'Sold',
  return: 'Returned',
  shrinkage: 'Damaged or lost',
  production_output: 'Produced',
  production_consumption: 'Used in production',
  production_wastage: 'Wasted in production',
  production_correction: 'Production correction',
  production_reversal: 'Production reversal',
}

export const CLASSIFICATION_LABELS: Readonly<
  Record<NonNullable<ProductRecord['productClassification']>, string>
> = {
  trading_product: 'Trading product',
  raw_material: 'Raw material',
  finished_good: 'Finished good',
}

export function formatMovementTime(isoString: string): string {
  const date = new Date(isoString)
  if (Number.isNaN(date.getTime())) return isoString
  return date.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  })
}

export function signedQuantity(quantity: number): string {
  return `${quantity > 0 ? '+' : ''}${quantity}`
}

/** Length of the stock bar. The reorder level is always the middle, 50. */
export function stockLevelPercent(currentStock: number, reorderLevel: number): number {
  if (currentStock <= 0) return 0
  if (reorderLevel <= 0) return 100
  return Math.min(100, (currentStock / reorderLevel) * 50)
}

/** Says how the days without a sale are known. */
export function agingText(
  item: Pick<ProductRecord, 'agingSource' | 'unsoldDays'>,
): string {
  const days = `${item.unsoldDays} ${item.unsoldDays === 1 ? 'day' : 'days'}`
  if (item.agingSource === 'verified_sale') return `${days} since the last sale`
  if (item.agingSource === 'imported_estimate') return `${days} unsold, estimated from an import`
  return `${days} since stock was added, no sale yet`
}

export interface CategoryEarning {
  readonly category: string
  /** Rupees of gross profit in every 100 rupees sold, at current prices. */
  readonly perHundred: number
}

/** Categories by margin, best first. Those with nothing for sale are left out. */
export function categoryEarnings(
  categories: readonly CategoryInventoryBreakdown[],
): readonly CategoryEarning[] {
  return categories
    .filter((row) => row.potentialRetailValue > 0)
    .map((row) => ({
      category: row.category,
      perHundred:
        (row.potentialUnrealizedGrossProfit / row.potentialRetailValue) * 100,
    }))
    .sort(
      (a, b) =>
        b.perHundred - a.perHundred || a.category.localeCompare(b.category),
    )
}

/** Puts blocks in two columns, always adding the next one to the shorter column. */
export function splitIntoColumns<T>(
  items: readonly T[],
  heightOf: (item: T) => number,
): readonly [readonly T[], readonly T[]] {
  const left: T[] = []
  const right: T[] = []
  let leftHeight = 0
  let rightHeight = 0
  for (const item of items) {
    if (leftHeight <= rightHeight) {
      left.push(item)
      leftHeight += heightOf(item)
    } else {
      right.push(item)
      rightHeight += heightOf(item)
    }
  }
  return [left, right]
}

/** Fields shared by the receive stock forms. */
export const RECEIPT_LABEL_CLASSES =
  'flex flex-col gap-gutter-xs font-label text-label-sm text-on-surface'
export const RECEIPT_INPUT_CLASSES =
  'w-full h-10 rounded bg-surface-container-low border border-outline-variant px-gutter-md font-body text-body-md text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent disabled:opacity-50 disabled:cursor-not-allowed'
