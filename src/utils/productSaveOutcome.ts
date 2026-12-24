import type { ProductUpdateResult } from '../services/inventoryService.ts'
import type { ProductRecord } from '../types/inventory.ts'
import type { ValidatedProductUpdatePayload } from './productValidation.ts'

/** The product list read again after a save; null when that read did not finish. */
export type ReloadedProducts = {
  readonly products: readonly ProductRecord[]
  readonly error: string | null
} | null

const RELOAD_FAILED =
  'The product could not be reloaded either, so the outcome is not known. Check your connection, then check the product before you change anything else.'

function findSaved(loaded: ReloadedProducts, productId: string): ProductRecord | undefined {
  return loaded && loaded.error === null
    ? loaded.products.find((product) => product.id === productId)
    : undefined
}

/** The details that are saved differently from what was requested, with their saved values. */
function savedDifferences(
  payload: ValidatedProductUpdatePayload,
  saved: ProductRecord,
): string {
  const rows: [string, string | number | null, string | number | null][] = [
    ['product name', payload.productName, saved.productName],
    ['category', payload.category, saved.category],
    ['unit label', payload.unitLabel, saved.unitLabel],
    ['selling price', payload.sellingPrice, saved.sellingPrice],
    ['reorder threshold', payload.reorderThreshold, saved.reorderThreshold ?? null],
    ['recovery tip', payload.recoveryTip, saved.recoveryTip ?? null],
  ]
  return rows
    .filter(([, wanted, actual]) => wanted !== actual)
    .map(([label, , actual]) => `${label}: ${actual ?? 'empty'}`)
    .join('; ')
}

/**
 * Reloads the products after an edit. When a response was lost, the reloaded
 * product decides what the user is told. It never sends the change again.
 */
export async function confirmProductUpdate(
  productId: string,
  payload: ValidatedProductUpdatePayload,
  result: ProductUpdateResult,
  reload: () => Promise<ReloadedProducts>,
): Promise<ProductUpdateResult> {
  const { costState, detailsState } = result
  const nothingSaved =
    costState === 'unchanged' &&
    (detailsState === 'not_saved' || detailsState === 'not_sent')
  if (nothingSaved) return result

  const loaded = await reload()
  if (costState !== 'unconfirmed' && detailsState !== 'unconfirmed') return result

  const saved = findSaved(loaded, productId)

  if (costState === 'unconfirmed') {
    if (!saved || !payload.costChange) {
      return {
        ...result,
        error: `We could not confirm whether the new unit cost was saved. The other details were not sent. ${RELOAD_FAILED}`,
      }
    }
    if (saved.unitCost !== payload.costChange.unitCost) {
      return {
        ...result,
        error: `We could not confirm the new unit cost. The product was reloaded and still shows ${saved.unitCost}. The other details were not sent. Try again without changing the cost or its reason; the cost will not be changed twice.`,
      }
    }
    const differences = savedDifferences(payload, saved)
    return differences === ''
      ? { error: null, costState: 'saved', detailsState: 'saved' }
      : {
          error: `The product was reloaded and has the new unit cost. The other details were not sent. Saved now: ${differences}. Save again to send them.`,
          costState: 'saved',
          detailsState: 'not_sent',
        }
  }

  const costNote = costState === 'saved' ? 'The new unit cost was saved. ' : ''
  if (!saved) {
    return {
      ...result,
      error: `${costNote}We could not confirm whether the other details were saved. ${RELOAD_FAILED}`,
    }
  }
  const differences = savedDifferences(payload, saved)
  return differences === ''
    ? { error: null, costState, detailsState: 'saved' }
    : {
        ...result,
        error: `${costNote}The connection was lost while the other details were being saved. The product was reloaded and shows: ${differences}. Check these, then save again if you still want to change them.`,
      }
}

/** The same check after archiving or reactivating a product. */
export function confirmActiveState(
  productId: string,
  isActive: boolean,
  loaded: ReloadedProducts,
): { error: string | null; unconfirmed: boolean } {
  const saved = findSaved(loaded, productId)
  if (!saved) {
    return {
      error: `We could not confirm whether this change was saved. ${RELOAD_FAILED}`,
      unconfirmed: true,
    }
  }
  if (saved.isActive === isActive) return { error: null, unconfirmed: false }
  return {
    error: `The connection was lost. The product was reloaded and is still ${saved.isActive ? 'active' : 'archived'}. Try again if you still want to change it.`,
    unconfirmed: true,
  }
}
