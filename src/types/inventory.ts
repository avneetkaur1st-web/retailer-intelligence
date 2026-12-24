export type ProductClassification = 'raw_material' | 'finished_good' | 'trading_product'

export type StockStatus = 'healthy' | 'low_stock' | 'dead_stock'

export type StockStatusFilter = 'all' | StockStatus

export type ProductVisibilityFilter = 'active' | 'inactive' | 'all'

export type AgingSource = 'verified_sale' | 'imported_estimate' | 'stock_baseline'

export type StockMovementType =
  | 'restock'
  | 'manual_adjustment'
  | 'return'
  | 'shrinkage'

export type ReorderStatus = 'queued' | 'ordered' | 'received' | 'cancelled'

export type ReorderQueueFilter = 'active' | ReorderStatus | 'history'

export interface ReorderQueueItemRecord {
  readonly id: string
  readonly businessId: string
  readonly productId: string
  /** The ordered quantity once the item is ordered; null when none was entered. */
  readonly suggestedQuantity: number | null
  /** How much has arrived. 0 for reorders that were received before migration 015. */
  readonly receivedQuantity: number
  readonly receivedQuantityKnown?: boolean
  readonly status: ReorderStatus
  readonly note: string | null
  readonly queuedBy: string | null
  readonly createdAt: string
  readonly updatedAt: string
}

export interface ReorderQueueProductView extends ReorderQueueItemRecord {
  readonly product: ProductRecord | null
}

export interface ReceiveReorderRpcResult {
  readonly reorderId: string
  readonly productId: string
  readonly movementId: string
  readonly stockBefore: number
  readonly stockAfter: number
  readonly quantity: number
  readonly remainingQuantity: number
  /** 'ordered': part of the quantity is still expected. */
  readonly status: 'ordered' | 'received'
  /** True when this request had already been saved; nothing was added again. */
  readonly replayed: boolean
}

export interface InventoryThresholds {
  defaultReorderThreshold: number
  deadStockMinDaysUnsold: number
  healthyBarMaxMultiplier: number
}

export interface InventoryItem {
  productClassification?: ProductClassification
  sku: string
  productName: string
  category: string
  currentStock: number
  unitLabel: string
  unitCost: number
  sellingPrice: number
  reorderThreshold?: number
  unsoldDays: number
  recoveryTip?: string
}

export interface ProductRecord extends InventoryItem {
  readonly id: string
  readonly businessId: string
  readonly stockUnitCode?: string | null
  readonly posEligible?: boolean
  readonly isActive: boolean
  readonly isSampleData: boolean
  readonly agingSource: AgingSource
  readonly lastSoldAt: string | null
  readonly importedUnsoldDays: number | null
  readonly importedAgingRecordedAt: string | null
  readonly baselineStockAt: string
  readonly createdAt: string
  readonly updatedAt: string
}

export interface ProductFormInput {
  productClassification?: ProductClassification
  sku: string
  productName: string
  category: string
  unitLabel: string
  unitCost: string
  sellingPrice: string
  initialStock: string
  reorderThreshold: string
  recoveryTip: string
  /** Required when an edit changes the unit cost; unused when creating. */
  costChangeReason: string
}

export interface StockAdjustmentInput {
  movementType: StockMovementType
  quantity: string
  note: string
}

export type InventorySortOption =
  | 'default'
  | 'name-asc'
  | 'name-desc'
  | 'stock-asc'
  | 'stock-desc'
  | 'value-desc'
  | 'margin-desc'

export type ImportTargetField =
  | 'sku'
  | 'productName'
  | 'category'
  | 'currentStock'
  | 'unitCost'
  | 'sellingPrice'
  | 'unitLabel'
  | 'reorderThreshold'
  | 'unsoldDays'
  | 'productClassification'

export type ColumnMapping = Record<ImportTargetField, string>

export type ExistingSkuPolicy = 'skip' | 'overwrite'

export type ParsedRowValidationStatus =
  | 'new'
  | 'update'
  | 'skip_existing'
  | 'invalid'

export interface ValidatedImportRow {
  rowNumber: number
  status: ParsedRowValidationStatus
  rawSku: string
  rawProductName: string
  hasExplicitUnsoldDays?: boolean
  item?: InventoryItem
  errors: readonly string[]
  warnings: readonly string[]
}

export interface ImportValidationSummary {
  newCount: number
  updateCount: number
  skippedExistingCount: number
  invalidCount: number
  warningCount: number
  rows: readonly ValidatedImportRow[]
}

export interface ImportCommitResult {
  addedCount: number
  updatedCount: number
  skippedCount: number
  invalidCount: number
  batchId?: string
}

export type FullMovementType =
  | 'initial_import'
  | 'import_overwrite'
  | 'restock'
  | 'manual_adjustment'
  | 'sale'
  | 'return'
  | 'shrinkage'

export interface InventoryMovementRecord {
  readonly id: string
  readonly businessId: string
  readonly productId: string
  readonly movementType: FullMovementType
  readonly quantityDelta: number
  readonly stockBefore: number
  readonly stockAfter: number
  readonly unitCostSnapshot: number
  readonly referenceId: string | null
  readonly note: string | null
  readonly createdBy: string | null
  readonly createdAt: string
}

export interface InventoryAgingBreakdown {
  readonly verifiedSaleCount: number
  readonly importedEstimateCount: number
  readonly stockBaselineCount: number
  readonly deadStockVerifiedSaleCount: number
  readonly deadStockImportedEstimateCount: number
  readonly deadStockStockBaselineCount: number
}

export interface InventoryOverviewStats {
  readonly totalSkus: number
  readonly archivedSkus: number
  readonly categoryCount: number
  readonly totalUnits: number
  readonly totalCostValue: number
  readonly potentialRetailValue: number
  readonly potentialUnrealizedGrossProfit: number
  readonly averageMarginPercent: number
  readonly weightedMarginPercent: number
  readonly healthyCount: number
  readonly lowStockCount: number
  readonly deadStockCount: number
  readonly deadStockValue: number
  readonly deadStockRetailValue: number
  readonly agingBreakdown: InventoryAgingBreakdown
}

export interface CategoryInventoryBreakdown {
  readonly category: string
  readonly skuCount: number
  readonly totalUnits: number
  readonly totalCostValue: number
  readonly potentialRetailValue: number
  readonly potentialUnrealizedGrossProfit: number
  readonly healthyCount: number
  readonly lowStockCount: number
  readonly deadStockCount: number
  readonly deadStockCostValue: number
}

export type ReorderUrgencyTier = 'out_of_stock' | 'critical' | 'replenish'

export interface SmartReorderRecommendation {
  readonly product: ProductRecord
  readonly reorderThreshold: number
  readonly targetStockLevel: number
  readonly currentStock: number
  readonly orderedQuantity: number
  readonly orderedCount: number
  readonly projectedStock: number
  readonly thresholdDeficit: number
  readonly uncoveredThresholdDeficit: number
  readonly uncoveredDeficit: number
  readonly suggestedQuantity: number
  readonly estimatedCost: number
  readonly unitMarginPercent: number
  readonly urgency: ReorderUrgencyTier
  readonly calculationBasis: string
}

export type RuleInsightTone = 'accent' | 'success' | 'warning' | 'error'

export type RuleInsightKind =
  | 'low_stock_deficit'
  | 'dead_stock_capital'
  | 'margin_alert'
  | 'incoming_order_coverage'
  | 'shrinkage_observation'

export interface InventoryInsightRecord {
  readonly id: string
  readonly kind: RuleInsightKind
  readonly categoryLabel: string
  readonly title: string
  readonly summary: string
  readonly metricLabel: string
  readonly tone: RuleInsightTone
  readonly isRuleBased: true
}

export interface InventoryMovementSummary {
  readonly totalMovements: number
  readonly restockCount: number
  readonly restockUnits: number
  readonly manualAdjustmentCount: number
  readonly importEventCount: number
  readonly returnCount: number
  readonly returnUnits: number
  readonly shrinkageCount: number
  readonly shrinkageUnits: number
  readonly shrinkageCostImpact: number
  readonly netUnitsDelta: number
}

export interface DeadStockProductSummary {
  readonly product: ProductRecord
  readonly lockedCostValue: number
  readonly unrealizedRetailValue: number
}
