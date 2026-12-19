import type {
  InventoryItem,
  InventoryThresholds,
  StockStatus,
} from '../types/inventory.ts'

export function getEffectiveReorderThreshold(
  item: Pick<InventoryItem, 'reorderThreshold'>,
  thresholds: InventoryThresholds,
): number {
  return item.reorderThreshold ?? thresholds.defaultReorderThreshold
}

/**
 * Evaluates stock status with Dead Stock taking strict priority over Low Stock
 * when a slow-moving SKU meets both conditions.
 */
export function evaluateStockStatus(
  item: Pick<InventoryItem, 'currentStock' | 'reorderThreshold' | 'unsoldDays'>,
  thresholds: InventoryThresholds,
): StockStatus {
  if (item.unsoldDays >= thresholds.deadStockMinDaysUnsold) {
    return 'dead_stock'
  }

  const reorderThreshold = getEffectiveReorderThreshold(item, thresholds)
  if (item.currentStock <= reorderThreshold) {
    return 'low_stock'
  }

  return 'healthy'
}

export function getStockBarPercent(
  item: Pick<InventoryItem, 'currentStock' | 'reorderThreshold'>,
  thresholds: InventoryThresholds,
): number {
  if (item.currentStock <= 0) return 0
  const reorderThreshold = Math.max(1, getEffectiveReorderThreshold(item, thresholds))
  const referenceMax = reorderThreshold * thresholds.healthyBarMaxMultiplier
  return Math.min(100, Math.max(8, Math.round((item.currentStock / referenceMax) * 100)))
}
