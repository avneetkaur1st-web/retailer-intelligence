import {
  AlertTriangle,
  Archive,
  ArchiveX,
  ArrowUpDown,
  Banknote,
  ClipboardList,
  Database,
  Download,
  Loader2,
  Package,
  PackagePlus,
  PackageSearch,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Upload,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { InventoryImportModal } from '../components/inventory/InventoryImportModal.tsx'
import { InventoryIntelligenceSection } from '../components/inventory/InventoryIntelligenceSection.tsx'
import { ProductDetailsModal } from '../components/inventory/ProductDetailsModal.tsx'
import { ProductFormModal } from '../components/inventory/ProductFormModal.tsx'
import { ReorderQueueModal } from '../components/inventory/ReorderQueueModal.tsx'
import { StockReceiptModal } from '../components/inventory/StockReceiptModal.tsx'
import { upgradeBusinessToManufacturing } from '../services/stockReceiptService.ts'
import { StockAdjustmentModal } from '../components/inventory/StockAdjustmentModal.tsx'
import { DataTable, type DataTableColumn } from '../components/shared/DataTable.tsx'
import { KpiCard } from '../components/shared/KpiCard.tsx'
import { Badge } from '../components/ui/Badge.tsx'
import { Button } from '../components/ui/Button.tsx'
import { FilterPills, type FilterOption } from '../components/ui/FilterPills.tsx'
import { Modal } from '../components/ui/Modal.tsx'
import { SearchInput } from '../components/ui/SearchInput.tsx'
import { SelectInput } from '../components/ui/SelectInput.tsx'
import { StatusBanner } from '../components/ui/StatusBanner.tsx'
import {
  DEFAULT_INVENTORY_THRESHOLDS,
  INVENTORY_SORT_OPTIONS,
  STOCK_STATUS_FILTER_OPTIONS,
} from '../data/inventoryData.ts'
import { useBusiness } from '../hooks/useBusiness.ts'
import { useBusinessInventory } from '../hooks/useBusinessInventory.ts'
import { useBusinessMovements } from '../hooks/useBusinessMovements.ts'
import type { BatchImportItemPayload } from '../services/inventoryService.ts'
import type {
  ExistingSkuPolicy,
  ImportCommitResult,
  InventorySortOption,
  InventoryThresholds,
  ProductRecord,
  ProductVisibilityFilter,
  ReorderQueueItemRecord,
  StockMovementType,
  StockStatusFilter,
} from '../types/inventory.ts'
import {
  calculateProfitMarginPercent,
  formatInr,
  formatMarginPercent,
} from '../utils/formatCurrency.ts'
import {
  buildRuleBasedInventoryInsights,
  computeCategoryBreakdown,
  computeInventoryOverviewStats,
  computeMovementSummary,
  computeSmartReorderRecommendations,
  getTopDeadStockProducts,
} from '../utils/inventoryAnalytics.ts'
import { exportInventoryToCsv } from '../utils/inventorySpreadsheet.ts'
import {
  evaluateStockStatus,
  getEffectiveReorderThreshold,
  getStockBarPercent,
} from '../utils/inventoryStatus.ts'
import {
  PRODUCT_VISIBILITY_OPTIONS,
  type ValidatedProductCreatePayload,
  type ValidatedProductUpdatePayload,
} from '../utils/productValidation.ts'
import { createRequestKeys } from '../utils/requestKey.ts'

const PAGE_SIZE = 25

export function InventoryManagementPage() {
  const { business, refreshBusiness } = useBusiness()
  const [receivingProduct, setReceivingProduct] = useState<ProductRecord | null>(null)
  const [modelFeedback, setModelFeedback] = useState<string | null>(null)
  const {
    products,
    isLoading,
    error,
    reorderItems,
    reorderViews,
    isReorderLoading,
    reorderError,
    reloadProducts,
    reloadReorderQueue,
    createProduct,
    editProduct,
    toggleProductActive,
    adjustStock,
    importBatch,
    loadSampleData,
    queueReorder,
    updateReorder,
    transitionReorder,
    receiveReorder,
  } = useBusinessInventory()

  const {
    movements,
    isLoading: isMovementsLoading,
    error: movementsError,
    reloadMovements,
  } = useBusinessMovements({
    limit: 200,
    enabled: Boolean(business) && !isLoading && products.length > 0,
  })

  const thresholds: InventoryThresholds = useMemo(
    () =>
      business
        ? {
            defaultReorderThreshold: business.defaultReorderThreshold,
            deadStockMinDaysUnsold: business.deadStockMinDays,
            healthyBarMaxMultiplier: business.healthyBarMultiplier,
          }
        : DEFAULT_INVENTORY_THRESHOLDS,
    [business],
  )

  const [searchQuery, setSearchQuery] = useState('')
  const [selectedCategory, setSelectedCategory] = useState<string>('all')
  const [selectedStatus, setSelectedStatus] = useState<StockStatusFilter>('all')
  const [visibilityFilter, setVisibilityFilter] =
    useState<ProductVisibilityFilter>('active')
  const [sortBy, setSortBy] = useState<InventorySortOption>('default')
  const [currentPage, setCurrentPage] = useState(1)

  const [isImportOpen, setIsImportOpen] = useState(false)
  const [isProductFormOpen, setIsProductFormOpen] = useState(false)
  const [editingProduct, setEditingProduct] = useState<ProductRecord | null>(null)
  const [adjustingProduct, setAdjustingProduct] = useState<ProductRecord | null>(
    null,
  )
  const [inspectedItem, setInspectedItem] = useState<ProductRecord | null>(null)
  const [isReorderQueueOpen, setIsReorderQueueOpen] = useState(false)
  const [queueFocusProduct, setQueueFocusProduct] =
    useState<ProductRecord | null>(null)
  const [isSampleConfirmOpen, setIsSampleConfirmOpen] = useState(false)
  const [isSeedingSample, setIsSeedingSample] = useState(false)
  const [reactivatingProductId, setReactivatingProductId] = useState<
    string | null
  >(null)
  const [queueingProductId, setQueueingProductId] = useState<string | null>(
    null,
  )

  const [feedbackMessage, setFeedbackMessage] = useState<{
    tone: 'success' | 'info' | 'error'
    text: string
  } | null>(null)

  const isSeedingRef = useRef(false)
  const [sampleKeys] = useState(() => createRequestKeys())
  const queueingRef = useRef(false)
  const isMountedRef = useRef(true)

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
    }
  }, [])

  const activeProducts = useMemo(
    () => products.filter((item) => item.isActive),
    [products],
  )
  const archivedCount = products.length - activeProducts.length
  const hasSampleProducts = useMemo(
    () => activeProducts.some((item) => item.isSampleData),
    [activeProducts],
  )

  const activeReordersByProductId = useMemo(() => {
    const map = new Map<string, ReorderQueueItemRecord[]>()
    for (const item of reorderItems) {
      if (item.status === 'queued' || item.status === 'ordered') {
        const list = map.get(item.productId) ?? []
        list.push(item)
        map.set(item.productId, list)
      }
    }
    return map
  }, [reorderItems])

  const totalActiveReorderCount = useMemo(
    () =>
      reorderItems.filter(
        (item) => item.status === 'queued' || item.status === 'ordered',
      ).length,
    [reorderItems],
  )

  const existingCategoryNames = useMemo(
    () => Array.from(new Set(products.map((item) => item.category))).sort(),
    [products],
  )

  const visibilityScopedProducts = useMemo(() => {
    if (visibilityFilter === 'active') return activeProducts
    if (visibilityFilter === 'inactive') {
      return products.filter((item) => !item.isActive)
    }
    return products
  }, [products, activeProducts, visibilityFilter])

  const categoryOptions: readonly FilterOption<string>[] = useMemo(() => {
    const categories = Array.from(
      new Set(visibilityScopedProducts.map((item) => item.category)),
    )
    return [
      { value: 'all', label: 'All Categories' },
      ...categories.map((cat) => ({ value: cat, label: cat })),
    ]
  }, [visibilityScopedProducts])

  const effectiveCategory =
    selectedCategory === 'all' ||
    categoryOptions.some((opt) => opt.value === selectedCategory)
      ? selectedCategory
      : 'all'

  const overviewStats = useMemo(
    () => computeInventoryOverviewStats(products, thresholds),
    [products, thresholds],
  )

  const categoryBreakdown = useMemo(
    () => computeCategoryBreakdown(products, thresholds),
    [products, thresholds],
  )

  const smartRecommendations = useMemo(
    () =>
      computeSmartReorderRecommendations(products, reorderItems, thresholds),
    [products, reorderItems, thresholds],
  )

  const topDeadStock = useMemo(
    () => getTopDeadStockProducts(products, thresholds, 5),
    [products, thresholds],
  )

  const movementSummary = useMemo(
    () => computeMovementSummary(movements),
    [movements],
  )

  const ruleInsights = useMemo(
    () =>
      buildRuleBasedInventoryInsights(
        products,
        reorderItems,
        thresholds,
        movements,
      ),
    [products, reorderItems, thresholds, movements],
  )

  const statusFilterOptions: readonly FilterOption<StockStatusFilter>[] = useMemo(
    () =>
      STOCK_STATUS_FILTER_OPTIONS.map((opt) => {
        const scope = visibilityScopedProducts
        if (opt.value === 'all') {
          return { ...opt, count: scope.length }
        }
        return {
          ...opt,
          count: scope.filter(
            (item) => evaluateStockStatus(item, thresholds) === opt.value,
          ).length,
        }
      }),
    [visibilityScopedProducts, thresholds],
  )

  const visibilityOptionsWithCounts: readonly FilterOption<ProductVisibilityFilter>[] =
    useMemo(
      () =>
        PRODUCT_VISIBILITY_OPTIONS.map((opt) => {
          if (opt.value === 'active') {
            return { ...opt, count: activeProducts.length }
          }
          if (opt.value === 'inactive') {
            return { ...opt, count: archivedCount }
          }
          return { ...opt, count: products.length }
        }),
      [activeProducts.length, archivedCount, products.length],
    )

  const filteredAndSortedItems = useMemo(() => {
    const query = searchQuery.trim().toLowerCase()

    const filtered = visibilityScopedProducts.filter((item) => {
      const matchesQuery =
        query === '' ||
        item.productName.toLowerCase().includes(query) ||
        item.sku.toLowerCase().includes(query) ||
        item.category.toLowerCase().includes(query)

      const matchesCategory =
        effectiveCategory === 'all' || item.category === effectiveCategory

      const itemStatus = evaluateStockStatus(item, thresholds)
      const matchesStatus =
        selectedStatus === 'all' || itemStatus === selectedStatus

      return matchesQuery && matchesCategory && matchesStatus
    })

    if (sortBy === 'default') return filtered

    return [...filtered].sort((a, b) => {
      switch (sortBy) {
        case 'name-asc':
          return a.productName.localeCompare(b.productName)
        case 'name-desc':
          return b.productName.localeCompare(a.productName)
        case 'stock-asc':
          return a.currentStock - b.currentStock
        case 'stock-desc':
          return b.currentStock - a.currentStock
        case 'value-desc':
          return b.currentStock * b.unitCost - a.currentStock * a.unitCost
        case 'margin-desc':
          return (
            calculateProfitMarginPercent(b.unitCost, b.sellingPrice) -
            calculateProfitMarginPercent(a.unitCost, a.sellingPrice)
          )
        default:
          return 0
      }
    })
  }, [
    visibilityScopedProducts,
    searchQuery,
    effectiveCategory,
    selectedStatus,
    sortBy,
    thresholds,
  ])

  const totalPages = Math.max(
    1,
    Math.ceil(filteredAndSortedItems.length / PAGE_SIZE),
  )
  const safePage = Math.min(currentPage, totalPages)
  const paginatedItems = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE
    return filteredAndSortedItems.slice(start, start + PAGE_SIZE)
  }, [filteredAndSortedItems, safePage])

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    effectiveCategory !== 'all' ||
    selectedStatus !== 'all' ||
    visibilityFilter !== 'active' ||
    sortBy !== 'default'

  const handleClearFilters = () => {
    setSearchQuery('')
    setSelectedCategory('all')
    setSelectedStatus('all')
    setVisibilityFilter('active')
    setSortBy('default')
    setCurrentPage(1)
  }

  const handleOpenReorderQueue = (focusProduct: ProductRecord | null) => {
    setInspectedItem(null)
    setQueueFocusProduct(focusProduct)
    setIsReorderQueueOpen(true)
  }

  const handleQueueReorder = async (
    item: ProductRecord,
    suggestedQuantityOverride?: number,
  ): Promise<{ error: string | null }> => {
    if (queueingRef.current) {
      return { error: 'Another reorder request is already in progress.' }
    }

    const effectiveThreshold = getEffectiveReorderThreshold(item, thresholds)
    const computedFallback = Math.max(
      1,
      Number(
        Math.max(
          effectiveThreshold * 2 - item.currentStock,
          effectiveThreshold,
          1,
        ).toFixed(3),
      ),
    )
    const suggestedQuantity =
      suggestedQuantityOverride !== undefined &&
      Number.isFinite(suggestedQuantityOverride) &&
      suggestedQuantityOverride > 0
        ? Number(suggestedQuantityOverride.toFixed(3))
        : computedFallback

    queueingRef.current = true
    setQueueingProductId(item.id)

    try {
      const res = await queueReorder({
        productId: item.id,
        suggestedQuantity,
        note: null,
      })

      if (!isMountedRef.current) return { error: res.error }

      if (res.error) {
        setFeedbackMessage({
          tone: res.isDuplicateQueued ? 'info' : 'error',
          text: res.error,
        })
        return { error: res.error }
      }

      setFeedbackMessage({
        tone: 'success',
        text: `Queued ${item.productName} (${item.sku}) in Supabase reorder queue (${suggestedQuantity} ${item.unitLabel} suggested).`,
      })
      return { error: null }
    } finally {
      queueingRef.current = false
      if (isMountedRef.current) {
        setQueueingProductId(null)
      }
    }
  }

  const handleExportReport = () => {
    exportInventoryToCsv(
      filteredAndSortedItems,
      thresholds,
      'retailer-intelligence-inventory.csv',
    )
    setFeedbackMessage({
      tone: 'info',
      text: `Exported ${filteredAndSortedItems.length} ${
        filteredAndSortedItems.length === 1 ? 'SKU' : 'SKUs'
      } to retailer-intelligence-inventory.csv.`,
    })
  }

  const handleOpenCreateModal = () => {
    setEditingProduct(null)
    setIsProductFormOpen(true)
  }

  const handleOpenEditModal = (product: ProductRecord) => {
    setInspectedItem(null)
    setEditingProduct(product)
    setIsProductFormOpen(true)
  }

  const handleOpenAdjustStockModal = (product: ProductRecord) => {
    setInspectedItem(null)
    setAdjustingProduct(product)
  }

  const handleCreateProduct = async (
    payload: ValidatedProductCreatePayload,
    requestKey: string,
  ) => {
    const res = await createProduct(payload, requestKey)
    if (!res.error) {
      void reloadMovements()
      if (isMountedRef.current) {
        setFeedbackMessage({
          tone: 'success',
          text: `Created SKU ${payload.sku} (${payload.productName}) with opening stock ${payload.initialStock} ${payload.unitLabel}.`,
        })
      }
    }
    return res
  }

  const handleUpdateProduct = async (
    productId: string,
    payload: ValidatedProductUpdatePayload,
    requestKey: string,
  ) => {
    const res = await editProduct(productId, payload, requestKey)
    if (!res.error && isMountedRef.current) {
      setFeedbackMessage({
        tone: 'success',
        text: `Updated product details for ${payload.productName}.`,
      })
    }
    return res
  }

  const handleToggleActive = async (
    item: ProductRecord,
    nextActive: boolean,
  ) => {
    setReactivatingProductId(item.id)
    try {
      const res = await toggleProductActive(item.id, nextActive)
      if (!isMountedRef.current) return res
      if (res.error) {
        setFeedbackMessage({ tone: 'error', text: res.error })
        return res
      }
      setFeedbackMessage({
        tone: 'success',
        text: nextActive
          ? `Reactivated SKU ${item.sku} (${item.productName}).`
          : `Archived SKU ${item.sku} (${item.productName}). Movement audit history remains preserved.`,
      })
      return res
    } finally {
      if (isMountedRef.current) {
        setReactivatingProductId(null)
      }
    }
  }

  const handleAdjustStockSubmit = async (params: {
    productId: string
    quantityDelta: number
    movementType: StockMovementType
    note: string | null
    requestKey: string
  }) => {
    const res = await adjustStock(params)
    if (!res.error && res.data) {
      void reloadMovements()
      if (isMountedRef.current) {
        setFeedbackMessage({
          tone: 'success',
          text: `Stock updated from ${res.data.stock_before} to ${res.data.stock_after}.`,
        })
      }
    }
    return { error: res.error }
  }

  const handleConfirmImport = async (
    itemsToCommit: readonly BatchImportItemPayload[],
    existingPolicy: ExistingSkuPolicy,
    clientSummary: ImportCommitResult,
    requestKey: string,
  ) => {
    const res = await importBatch(itemsToCommit, existingPolicy, requestKey)
    if (!isMountedRef.current) return res

    if (!res.error && res.result) {
      void reloadMovements()
      setIsImportOpen(false)
      setSelectedCategory('all')
      setSelectedStatus('all')
      setSearchQuery('')
      setCurrentPage(1)
      setFeedbackMessage({
        tone: 'success',
        text: `Supabase import complete: ${res.result.addedCount} added, ${res.result.updatedCount} overwritten, ${
          res.result.skippedCount + clientSummary.skippedCount
        } existing skipped${
          clientSummary.invalidCount > 0
            ? `, ${clientSummary.invalidCount} invalid/duplicate rows excluded.`
            : '.'
        }`,
      })
    }
    return res
  }

  const handleLoadSampleData = async () => {
    if (isSeedingRef.current) return
    isSeedingRef.current = true
    setIsSeedingSample(true)

    try {
      const res = await loadSampleData(sampleKeys.keyFor('sample'))
      if (!isMountedRef.current) return
      if (res.error) {
        setFeedbackMessage({ tone: 'error', text: res.error })
        return
      }
      sampleKeys.clear()
      void reloadMovements()
      setIsSampleConfirmOpen(false)
      setFeedbackMessage({
        tone: 'success',
        text: `Loaded ${res.result?.addedCount ?? 0} illustrative sample SKUs (tagged Sample Data; ${res.result?.skippedCount ?? 0} existing skipped).`,
      })
    } finally {
      isSeedingRef.current = false
      if (isMountedRef.current) {
        setIsSeedingSample(false)
      }
    }
  }

  const handleReceiveReorder = async (params: {
    requestKey: string
    reorderId: string
    receivedQuantity: number
    purchaseUnitId?: string | null
    purchaseUnitCost?: number
    note: string | null
  }) => {
    const res = await receiveReorder(params)
    if (res.result) {
      void reloadMovements()
    }
    return res
  }

  const columns: readonly DataTableColumn<ProductRecord>[] = [
    {
      key: 'productName',
      header: 'Product Name',
      sortDirection:
        sortBy === 'name-asc'
          ? 'ascending'
          : sortBy === 'name-desc'
            ? 'descending'
            : 'none',
      onSort: () =>
        setSortBy((prev) => (prev === 'name-asc' ? 'name-desc' : 'name-asc')),
      renderCell: (row) => (
        <div className="flex flex-col items-start gap-gutter-xs min-w-[160px]">
          <button
            type="button"
            onClick={() => setInspectedItem(row)}
            aria-label={`View details for ${row.productName}`}
            className="text-left font-body text-body-md text-on-surface hover:text-accent transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-sm cursor-pointer"
          >
            {row.productName}
          </button>
          {row.isSampleData || !row.isActive ? (
            <div className="flex flex-wrap gap-gutter-xs">
              {row.isSampleData ? (
                <Badge variant="neutral">Sample</Badge>
              ) : null}
              {!row.isActive ? (
                <Badge variant="neutral">Archived</Badge>
              ) : null}
            </div>
          ) : null}
        </div>
      ),
    },
    {
      key: 'sku',
      header: 'SKU',
      cellClassName: 'whitespace-nowrap',
      renderCell: (row) => (
        <span className="font-mono text-mono-md text-on-surface-variant">
          {row.sku}<span className="block text-xs font-body">{(row.productClassification ?? 'trading_product').replaceAll('_', ' ')}</span>
        </span>
      ),
    },
    {
      key: 'category',
      header: 'Category',
      cellClassName: 'whitespace-nowrap',
      renderCell: (row) => (
        <span className="font-body text-body-md text-on-surface-variant">
          {row.category}
        </span>
      ),
    },
    {
      key: 'currentStock',
      header: 'Current Stock',
      sortDirection:
        sortBy === 'stock-asc'
          ? 'ascending'
          : sortBy === 'stock-desc'
            ? 'descending'
            : 'none',
      onSort: () =>
        setSortBy((prev) => (prev === 'stock-asc' ? 'stock-desc' : 'stock-asc')),
      cellClassName: 'whitespace-nowrap',
      renderCell: (row) => {
        const status = evaluateStockStatus(row, thresholds)
        const fillPercent = getStockBarPercent(row, thresholds)
        const barColor = !row.isActive
          ? 'bg-outline-variant'
          : status === 'dead_stock'
            ? 'bg-error'
            : status === 'low_stock'
              ? 'bg-warning'
              : 'bg-success'

        return (
          <div className="flex items-center gap-gutter-sm">
            <div
              aria-hidden="true"
              className="w-14 h-2 rounded-full bg-surface-container-low overflow-hidden shrink-0"
            >
              <div
                className={`h-full rounded-full ${barColor}`}
                style={{ width: `${fillPercent}%` }}
              />
            </div>
            <span className="font-body text-body-md text-on-surface tabular-nums">
              {row.currentStock} {row.unitLabel}
            </span>
          </div>
        )
      },
    },
    {
      key: 'unitCost',
      header: 'Unit Cost',
      align: 'right',
      cellClassName: 'whitespace-nowrap',
      renderCell: (row) => (
        <span className="font-body text-body-md text-on-surface-variant tabular-nums">
          {formatInr(row.unitCost)}
        </span>
      ),
    },
    {
      key: 'sellingPrice',
      header: 'Selling Price',
      align: 'right',
      cellClassName: 'whitespace-nowrap',
      renderCell: (row) => (
        <span className="font-body text-body-md text-on-surface tabular-nums">
          {row.posEligible === false ? 'N/A' : formatInr(row.sellingPrice)}
        </span>
      ),
    },
    {
      key: 'profitMargin',
      header: 'Profit Margin',
      align: 'right',
      sortDirection: sortBy === 'margin-desc' ? 'descending' : 'none',
      onSort: () =>
        setSortBy((prev) => (prev === 'margin-desc' ? 'default' : 'margin-desc')),
      cellClassName: 'whitespace-nowrap',
      renderCell: (row) => {
        if (row.posEligible === false) return <span className="text-on-surface-variant">N/A</span>
        const margin = calculateProfitMarginPercent(row.unitCost, row.sellingPrice)
        return (
          <span
            className={`font-body text-body-md tabular-nums ${
              margin < 0 ? 'text-error' : 'text-on-surface'
            }`}
          >
            {formatMarginPercent(margin)}
          </span>
        )
      },
    },
    {
      key: 'stockStatus',
      header: 'Stock Status',
      cellClassName: 'whitespace-nowrap',
      renderCell: (row) => {
        if (!row.isActive) {
          return <Badge variant="neutral">Archived</Badge>
        }
        const status = evaluateStockStatus(row, thresholds)
        if (status === 'dead_stock') {
          return <Badge variant="error">Dead Stock • {row.unsoldDays}d</Badge>
        }
        if (status === 'low_stock') {
          return <Badge variant="warning">Low Stock</Badge>
        }
        return <Badge variant="success">Healthy</Badge>
      },
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      cellClassName: 'whitespace-nowrap',
      renderCell: (row) => {
        const activeOrders = activeReordersByProductId.get(row.id) ?? []
        const queuedEntry = activeOrders.find((r) => r.status === 'queued')
        const orderedCount = activeOrders.filter(
          (r) => r.status === 'ordered',
        ).length

        if (!row.isActive) {
          return (
            <div className="inline-flex items-center justify-end gap-gutter-xs">
              {activeOrders.length > 0 ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => handleOpenReorderQueue(row)}
                >
                  Orders ({activeOrders.length})
                </Button>
              ) : null}
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                isLoading={reactivatingProductId === row.id}
                loadingText="Restoring..."
                onClick={() => {
                  void handleToggleActive(row, true)
                }}
              >
                Reactivate
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setInspectedItem(row)}
              >
                Details
              </Button>
            </div>
          )
        }

        const status = evaluateStockStatus(row, thresholds)

        return (
          <div className="inline-flex items-center justify-end gap-gutter-xs">
            <Button variant="secondary" size="sm" disabled={!row.isActive} onClick={() => setReceivingProduct(row)}>Receive stock</Button>
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<ArrowUpDown className="w-3.5 h-3.5" />}
              onClick={() => handleOpenAdjustStockModal(row)}
              aria-label={`Adjust stock for ${row.productName}`}
            >
              Stock
            </Button>

            {orderedCount > 0 ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => handleOpenReorderQueue(row)}
                aria-label={`Manage ${orderedCount} ordered shipments for ${row.productName}`}
              >
                Ordered ({orderedCount})
              </Button>
            ) : null}

            {queuedEntry ? (
              <Button
                variant="success-container"
                size="sm"
                onClick={() => handleOpenReorderQueue(row)}
                aria-label={`Manage queued reorder for ${row.productName}`}
              >
                Queued
              </Button>
            ) : (
              <Button
                variant="secondary"
                size="sm"
                isLoading={queueingProductId === row.id}
                loadingText="Queueing..."
                onClick={() => {
                  void handleQueueReorder(row)
                }}
                aria-label={`Queue reorder for ${row.productName}`}
              >
                Reorder
              </Button>
            )}

            <Button
              variant="secondary"
              size="sm"
              onClick={() => setInspectedItem(row)}
              aria-label={`Inspect details for ${row.productName}`}
            >
              {status === 'dead_stock' ? 'Recovery Tip' : 'Details'}
            </Button>
          </div>
        )
      },
    },
  ]

  return (
    <div className="flex flex-col gap-gutter-lg min-w-0">
      <StatusBanner
        tone={hasSampleProducts ? 'warning' : 'info'}
        icon={<Database className="w-4 h-4 text-accent" />}
        description={
          hasSampleProducts
            ? `${business?.storeName ?? 'Your store'} inventory and reorder queue are connected to Supabase PostgreSQL (some SKUs are marked as illustrative Sample Data; stock updates and order receipts run through atomic RPCs).`
            : `${business?.storeName ?? 'Your store'} inventory ledger and reorder queue are synced with Supabase PostgreSQL. Stock updates and order receipts run exclusively through atomic database RPCs.`
        }
        badge={
          <Badge variant={hasSampleProducts ? 'warning' : 'success'}>
            {hasSampleProducts ? 'Supabase + Sample SKUs' : 'Supabase Live'}
          </Badge>
        }
      />

      {/* Page Header */}
      <section className="flex flex-wrap items-start sm:items-center justify-between gap-gutter-md">
        <div className="min-w-0 flex-1">
          <h2 className="font-title text-title-lg text-on-surface">
            SKU Stock & Margin Ledger
          </h2>
          <p className="font-body text-body-md text-on-surface-variant mt-gutter-xs">
            Manage store products, costs, margins, low-stock thresholds (&le;{' '}
            {thresholds.defaultReorderThreshold} default), and{' '}
            {thresholds.deadStockMinDaysUnsold}+ day aging.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-gutter-sm w-full sm:w-auto min-w-0">
          <Button
            variant="secondary"
            size="md"
            leftIcon={<ClipboardList className="w-4 h-4" />}
            disabled={isLoading || !business}
            onClick={() => handleOpenReorderQueue(null)}
          >
            Reorder Queue ({totalActiveReorderCount})
          </Button>
          <Button
            variant="secondary"
            size="md"
            leftIcon={<Download className="w-4 h-4" />}
            disabled={filteredAndSortedItems.length === 0 || isLoading}
            onClick={handleExportReport}
          >
            Export Report
          </Button>
          <Button
            variant="secondary"
            size="md"
            leftIcon={<Upload className="w-4 h-4" />}
            disabled={isLoading || !business}
            onClick={() => setIsImportOpen(true)}
          >
            Upload Inventory
          </Button>
          <Button
            variant="primary"
            size="md"
            leftIcon={<PackagePlus className="w-4 h-4" />}
            disabled={isLoading || !business}
            onClick={handleOpenCreateModal}
          >
            Add Product
          </Button>
        </div>
      </section>

      {feedbackMessage ? (
        <StatusBanner
          tone={feedbackMessage.tone}
          announce
          description={feedbackMessage.text}
          actions={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setFeedbackMessage(null)}
            >
              Dismiss
            </Button>
          }
        />
      ) : null}

      {/* Inventory Overview KPI Strip (Active SKUs) */}
      <section
        aria-label="Inventory Overview"
        className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-gutter-md items-stretch"
      >
        <KpiCard
          label="Active SKUs"
          value={overviewStats.totalSkus.toLocaleString('en-IN')}
          delta={`${overviewStats.categoryCount} categories`}
          deltaTone="default"
          icon={<Package className="w-5 h-5" />}
          iconTone="accent"
        />
        <KpiCard
          label="Total Inventory Value"
          value={formatInr(overviewStats.totalCostValue)}
          delta="Active stock at cost"
          deltaTone="default"
          icon={<Banknote className="w-5 h-5" />}
          iconTone="electric-blue"
        />
        <KpiCard
          label="Low Stock Items"
          value={overviewStats.lowStockCount.toLocaleString('en-IN')}
          valueTone="warning"
          delta={`≤ ${thresholds.defaultReorderThreshold} default threshold`}
          deltaTone="warning"
          icon={<AlertTriangle className="w-5 h-5" />}
          iconTone="warning"
        />
        <KpiCard
          label="Dead Stock Items"
          value={overviewStats.deadStockCount.toLocaleString('en-IN')}
          valueTone="error"
          delta={`${formatInr(overviewStats.deadStockValue)} • ${thresholds.deadStockMinDaysUnsold}d+`}
          deltaTone="error"
          icon={<ArchiveX className="w-5 h-5" />}
          iconTone="error"
        />
      </section>

      {isLoading ? (
        <section
          role="status"
          aria-live="polite"
          className="rounded-md bg-surface-container border border-outline-variant p-gutter-xl flex items-center justify-center gap-gutter-sm text-on-surface-variant"
        >
          <Loader2
            className="w-5 h-5 animate-spin text-accent shrink-0"
            aria-hidden="true"
          />
          <span className="font-label text-label-lg">
            Loading inventory ledger from Supabase...
          </span>
        </section>
      ) : error ? (
        <StatusBanner
          tone="error"
          description={error}
          actions={
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<RefreshCw className="w-4 h-4" />}
              onClick={() => {
                void reloadProducts()
              }}
            >
              Retry Load
            </Button>
          }
        />
      ) : products.length === 0 ? (
        <section className="rounded-md bg-surface-container border border-outline-variant p-gutter-xl flex flex-col items-center justify-center text-center gap-gutter-md">
          <div className="w-12 h-12 rounded-full bg-surface-container-low border border-outline-variant flex items-center justify-center text-accent">
            <PackageSearch className="w-6 h-6" aria-hidden="true" />
          </div>
          <div className="flex flex-col gap-gutter-xs max-w-lg">
            <h3 className="font-title text-title-lg text-on-surface">
              Your store inventory ledger is empty
            </h3>
            <p className="font-body text-body-md text-on-surface-variant">
              Add your first product manually, import an Excel/CSV sheet from
              Tally or Marg ERP, or load illustrative sample store data to
              explore the workflow.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-gutter-sm">
            <Button
              variant="primary"
              size="md"
              leftIcon={<PackagePlus className="w-4 h-4" />}
              onClick={handleOpenCreateModal}
            >
              Add First Product
            </Button>
            <Button
              variant="secondary"
              size="md"
              leftIcon={<Upload className="w-4 h-4" />}
              onClick={() => setIsImportOpen(true)}
            >
              Upload Excel / CSV
            </Button>
            <Button
              variant="secondary"
              size="md"
              leftIcon={<Sparkles className="w-4 h-4" />}
              onClick={() => setIsSampleConfirmOpen(true)}
            >
              Load Sample Store Data
            </Button>
          </div>
        </section>
      ) : (
        <>
          <InventoryIntelligenceSection
            overview={overviewStats}
            categories={categoryBreakdown}
            recommendations={smartRecommendations}
            topDeadStock={topDeadStock}
            insights={ruleInsights}
            movementSummary={movementSummary}
            movements={movements}
            products={products}
            thresholds={thresholds}
            isMovementsLoading={isMovementsLoading}
            movementsError={movementsError}
            onRetryMovements={reloadMovements}
            queueingProductId={queueingProductId}
            onQueueReorder={handleQueueReorder}
            onInspectProduct={(item) => setInspectedItem(item)}
            onOpenReorderQueue={handleOpenReorderQueue}
          />

          {/* Search, Filters & Sorting */}
          <section
            aria-label="Search and filters"
            className="rounded-md bg-surface-container border border-outline-variant p-gutter-md flex flex-col gap-gutter-md"
          >
            <div className="flex flex-wrap items-center justify-between gap-gutter-md">
              <SearchInput
                value={searchQuery}
                onChange={(val) => {
                  setSearchQuery(val)
                  setCurrentPage(1)
                }}
                label="Search products by name or SKU"
                placeholder="Search SKU, product, or category..."
              />

              <div className="flex flex-wrap items-center gap-gutter-sm">
                <SelectInput
                  label="Sort by"
                  options={INVENTORY_SORT_OPTIONS}
                  value={sortBy}
                  onChange={(val) => {
                    setSortBy(val)
                    setCurrentPage(1)
                  }}
                />
                {hasActiveFilters ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={handleClearFilters}
                  >
                    Clear Filters
                  </Button>
                ) : null}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-gutter-md pt-gutter-sm border-t border-outline-variant">
              <div className="flex flex-wrap items-center gap-gutter-sm">
                <span className="font-label text-label-sm text-on-surface-variant">
                  Category:
                </span>
                <FilterPills
                  ariaLabel="Filter by product category"
                  options={categoryOptions}
                  value={effectiveCategory}
                  onChange={(val) => {
                    setSelectedCategory(val)
                    setCurrentPage(1)
                  }}
                  inactiveSurface="low"
                />
              </div>

              <div className="flex flex-wrap items-center gap-gutter-sm">
                <span className="font-label text-label-sm text-on-surface-variant">
                  Status:
                </span>
                <FilterPills
                  ariaLabel="Filter by stock status"
                  options={statusFilterOptions}
                  value={selectedStatus}
                  onChange={(val) => {
                    setSelectedStatus(val)
                    setCurrentPage(1)
                  }}
                  inactiveSurface="low"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-gutter-md pt-gutter-sm border-t border-outline-variant">
              <div className="flex flex-wrap items-center gap-gutter-sm">
                <span className="font-label text-label-sm text-on-surface-variant flex items-center gap-gutter-xs">
                  <Archive className="w-3.5 h-3.5" aria-hidden="true" />
                  Visibility:
                </span>
                <FilterPills
                  ariaLabel="Filter by product active or archived visibility"
                  options={visibilityOptionsWithCounts}
                  value={visibilityFilter}
                  onChange={(val) => {
                    setVisibilityFilter(val)
                    setCurrentPage(1)
                  }}
                  inactiveSurface="low"
                />
              </div>

              <p className="font-label text-label-sm text-on-surface-variant tabular-nums">
                Showing {filteredAndSortedItems.length} of{' '}
                {visibilityScopedProducts.length} SKUs (click any product name
                for full details)
              </p>
            </div>
          </section>

          {/* Responsive Inventory Table (scrolls inside table container only) */}
          <DataTable
            columns={columns}
            rows={paginatedItems}
            getRowKey={(row) => row.id}
            caption="Store SKU inventory ledger"
            emptyState={
              <div className="flex flex-col items-center justify-center text-center gap-gutter-sm py-gutter-md">
                <PackageSearch
                  className="w-8 h-8 text-on-surface-variant"
                  aria-hidden="true"
                />
                <p className="font-title text-title-md text-on-surface">
                  No matching SKUs found
                </p>
                <p className="font-body text-body-md text-on-surface-variant max-w-md">
                  Try adjusting your search query, category pill, stock status,
                  or active/archived visibility filter.
                </p>
                {hasActiveFilters ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={handleClearFilters}
                  >
                    Clear All Filters
                  </Button>
                ) : null}
              </div>
            }
          />

          {filteredAndSortedItems.length > PAGE_SIZE ? (
            <nav
              aria-label="Inventory table pagination"
              className="flex flex-wrap items-center justify-between gap-gutter-sm rounded-md bg-surface-container border border-outline-variant px-gutter-md py-gutter-sm"
            >
              <span className="font-label text-label-sm text-on-surface-variant tabular-nums">
                Page {safePage} of {totalPages} • Showing{' '}
                {(safePage - 1) * PAGE_SIZE + 1}–
                {Math.min(
                  safePage * PAGE_SIZE,
                  filteredAndSortedItems.length,
                )}{' '}
                of {filteredAndSortedItems.length} SKUs
              </span>
              <div className="flex items-center gap-gutter-xs">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={safePage <= 1}
                  onClick={() => setCurrentPage(safePage - 1)}
                >
                  Previous
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={safePage >= totalPages}
                  onClick={() => setCurrentPage(safePage + 1)}
                >
                  Next
                </Button>
              </div>
            </nav>
          ) : null}
        </>
      )}

      {business?.businessModel === 'trading' && <div className="flex flex-wrap gap-2 items-center">
        <Button variant="secondary" size="sm" onClick={async () => {
          if (!window.confirm('Upgrade to manufacturing? Manufacturing history will prevent a future downgrade.')) return
          try {
            const result = await upgradeBusinessToManufacturing(business.id)
            setModelFeedback(result.error ?? 'Manufacturing enabled.')
            if (!result.error) await refreshBusiness()
          } catch { setModelFeedback('Business upgrade could not be confirmed.') }
        }}>Enable manufacturing</Button>
        {modelFeedback && <span role="status">{modelFeedback}</span>}
      </div>}
            {/* 3-Step Upload / Map / Validate / Confirm Modal -> import_inventory_batch_v2 RPC */}
      <InventoryImportModal
        isOpen={isImportOpen}
        existingItems={products}
        businessModel={business?.businessModel}
        onClose={() => setIsImportOpen(false)}
        onConfirmImport={handleConfirmImport}
      />

      {/* Add / Edit Product Metadata Modal */}
      <ProductFormModal
        isOpen={isProductFormOpen}
        editingProduct={editingProduct}
        existingCategories={existingCategoryNames}
        businessModel={business?.businessModel}
        onClose={() => {
          setIsProductFormOpen(false)
          setEditingProduct(null)
        }}
        onCreateProduct={handleCreateProduct}
        onUpdateProduct={handleUpdateProduct}
      />

      {receivingProduct && <StockReceiptModal key={receivingProduct.id} product={receivingProduct}
        onClose={() => setReceivingProduct(null)} onSaved={async () => { await reloadProducts(); await reloadMovements() }} />}
      {/* Secure Stock Adjustment Modal -> adjust_inventory_stock_v2 RPC */}
      <StockAdjustmentModal
        product={adjustingProduct}
        onClose={() => setAdjustingProduct(null)}
        onSubmitAdjustment={handleAdjustStockSubmit}
      />

      {/* Accessible Product Details Modal */}
      <ProductDetailsModal
        key={inspectedItem?.id ?? 'details-closed'}
        item={inspectedItem}
        thresholds={thresholds}
        activeReorders={
          inspectedItem
            ? (activeReordersByProductId.get(inspectedItem.id) ?? [])
            : []
        }
        onQueueReorder={handleQueueReorder}
        onOpenReorderQueue={(item) => handleOpenReorderQueue(item)}
        onEditProduct={handleOpenEditModal}
        onAdjustStock={handleOpenAdjustStockModal}
        onToggleActive={handleToggleActive}
        onClose={() => setInspectedItem(null)}
      />

      {/* Persistent Reorder Queue Management & Receive Modal */}
      <ReorderQueueModal
        isOpen={isReorderQueueOpen}
        focusProduct={queueFocusProduct}
        reorderViews={reorderViews}
        isLoading={isReorderLoading}
        error={reorderError}
        onClearFocusProduct={() => setQueueFocusProduct(null)}
        onRetryLoad={reloadReorderQueue}
        onUpdateReorder={updateReorder}
        onTransitionStatus={transitionReorder}
        onReceiveReorder={handleReceiveReorder}
        onReactivateProduct={(product) => handleToggleActive(product, true)}
        onClose={() => {
          setIsReorderQueueOpen(false)
          setQueueFocusProduct(null)
        }}
      />

      {/* Explicit Confirmation Modal for Loading Sample Store Data */}
      <Modal
        isOpen={isSampleConfirmOpen}
        onClose={() => {
          if (!isSeedingSample) setIsSampleConfirmOpen(false)
        }}
        eyebrow="ILLUSTRATIVE DEMO SEED"
        title="Load Sample Store Data?"
        subtitle="Explicit user-triggered demo dataset for testing"
        size="md"
        borderTone="highlighted"
        closeLabel="Close sample data confirmation"
        footer={
          <>
            <Button
              variant="secondary"
              size="md"
              disabled={isSeedingSample}
              onClick={() => setIsSampleConfirmOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              size="md"
              isLoading={isSeedingSample}
              loadingText="Loading sample SKUs..."
              leftIcon={<Sparkles className="w-4 h-4" />}
              onClick={() => {
                void handleLoadSampleData()
              }}
            >
              Confirm Load (10 SKUs)
            </Button>
          </>
        }
      >
        <StatusBanner
          tone="info"
          description="This will insert 10 fictional sample retail SKUs into your Supabase inventory ledger marked clearly as Sample Data (is_sample_data = true), skipping any SKUs you have already created."
        />
      </Modal>
    </div>
  )
}
