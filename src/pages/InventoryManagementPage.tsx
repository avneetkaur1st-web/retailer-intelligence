import { useEffect, useMemo, useRef, useState } from 'react'
import { EnableManufacturing } from '../components/inventory/EnableManufacturing.tsx'
import { InventoryImport } from '../components/inventory/InventoryImportModal.tsx'
import { MlInventoryForecastPanel } from '../components/inventory/MlInventoryForecastPanel.tsx'
import { ProductDetails } from '../components/inventory/ProductDetails.tsx'
import { ProductDetailsModal } from '../components/inventory/ProductDetailsModal.tsx'
import { ProductFormModal } from '../components/inventory/ProductFormModal.tsx'
import { ReorderQueueModal } from '../components/inventory/ReorderQueueModal.tsx'
import { StockReceiptModal } from '../components/inventory/StockReceiptModal.tsx'
import { StockAdjustmentModal } from '../components/inventory/StockAdjustmentModal.tsx'
import { StockList } from '../components/inventory/StockList.tsx'
import { StockMoneyMap } from '../components/inventory/StockMoneyMap.tsx'
import { StockMovementsPanel } from '../components/inventory/StockMovementsPanel.tsx'
import { StockSuggestions } from '../components/inventory/StockSuggestions.tsx'
import { PANEL_LINK_CLASSES } from '../components/shared/Panel.tsx'
import { TextTabs } from '../components/shared/TextTabs.tsx'
import { Button } from '../components/ui/Button.tsx'
import type { FilterOption } from '../components/ui/FilterPills.tsx'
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
import { useMediaQuery } from '../hooks/useMediaQuery.ts'
import {
  forecastProductsWithMl,
  type ProductMlPrediction,
  type TrainedModelsBundle,
  type WeeklySalesBucketRecord,
} from '../ml/mlInference.ts'
import trainedModelsRaw from '../ml/models/trainedModels.json'
import type { BatchImportItemPayload } from '../services/inventoryService.ts'
import { buildMovementRefreshSignature } from '../services/mlWeeklyHistoryService.ts'
import { fetchMlWeeklySalesHistory } from '../services/movementService.ts'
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
  getDefaultReorderQuantity,
  getEffectiveReorderThreshold,
} from '../utils/inventoryStatus.ts'
import {
  PRODUCT_VISIBILITY_OPTIONS,
  type ValidatedProductCreatePayload,
  type ValidatedProductUpdatePayload,
} from '../utils/productValidation.ts'
import { createRequestKeys } from '../utils/requestKey.ts'

const PAGE_SIZE = 25
const TRAINED_ML_MODELS = trainedModelsRaw as unknown as TrainedModelsBundle

type StockTab = 'list' | 'money' | 'todo'

const TABS: readonly { readonly value: StockTab; readonly label: string }[] = [
  { value: 'list', label: 'Full list' },
  { value: 'money', label: 'Money map' },
  { value: 'todo', label: 'What to do' },
]

const STATUS_TILES = [
  { value: 'low_stock', label: 'Running low', colour: 'bg-apricot' },
  { value: 'dead_stock', label: 'Not selling', colour: 'bg-golden' },
  { value: 'healthy', label: 'Healthy', colour: 'bg-pink' },
] as const

export function InventoryManagementPage() {
  const { business, refreshBusiness } = useBusiness()
  const [receivingProduct, setReceivingProduct] = useState<ProductRecord | null>(null)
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

  const [weeklyHistoryState, setWeeklyHistoryState] = useState<{
    readonly businessId: string | null
    readonly buckets: readonly WeeklySalesBucketRecord[] | null
  }>({ businessId: null, buckets: null })
  const weeklyHistoryReqSeqRef = useRef(0)

  const activeBusinessId = business?.id ?? null
  const shouldFetchWeeklyHistory =
    Boolean(activeBusinessId) && !isLoading && products.length > 0
  const movementRefreshSignature = useMemo(
    () => buildMovementRefreshSignature(movements),
    [movements],
  )

  useEffect(() => {
    if (!shouldFetchWeeklyHistory || !activeBusinessId) return
    let cancelled = false
    const reqId = ++weeklyHistoryReqSeqRef.current
    void fetchMlWeeklySalesHistory(activeBusinessId, 26).then((res) => {
      if (cancelled || reqId !== weeklyHistoryReqSeqRef.current) return
      setWeeklyHistoryState({
        businessId: activeBusinessId,
        buckets: res.supported && res.buckets.length > 0 ? res.buckets : null,
      })
    })
    return () => {
      cancelled = true
    }
  }, [activeBusinessId, shouldFetchWeeklyHistory, movementRefreshSignature])

  const weeklyHistory =
    weeklyHistoryState.businessId === activeBusinessId
      ? weeklyHistoryState.buckets
      : null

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

  const [tab, setTab] = useState<StockTab>('list')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  // Room for the selected product beside the list.
  const isWide = useMediaQuery('(min-width: 1280px)')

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
      { value: 'all', label: 'All' },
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

  const mlPredictions = useMemo(
    () =>
      forecastProductsWithMl(
        TRAINED_ML_MODELS,
        activeProducts,
        movements,
        undefined,
        weeklyHistory ? { weeklyHistory } : undefined,
      ),
    [activeProducts, movements, weeklyHistory],
  )

  const mlPredictionsByProductId = useMemo(() => {
    const map = new Map<string, ProductMlPrediction>()
    for (const pred of mlPredictions) {
      map.set(pred.product.id, pred)
    }
    return map
  }, [mlPredictions])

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

    const suggestedQuantity =
      suggestedQuantityOverride !== undefined &&
      Number.isFinite(suggestedQuantityOverride) &&
      suggestedQuantityOverride > 0
        ? Number(suggestedQuantityOverride.toFixed(3))
        : getDefaultReorderQuantity(item, thresholds)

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
        text: `Added ${suggestedQuantity} ${item.unitLabel} of ${item.productName} to the order list.`,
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
        filteredAndSortedItems.length === 1 ? 'product' : 'products'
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
          text: `Added ${payload.productName} (${payload.sku}) with opening stock ${payload.initialStock} ${payload.unitLabel}.`,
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
        text: `Saved the details of ${payload.productName}.`,
      })
    }
    return res
  }

  const handleToggleActive = async (
    item: ProductRecord,
    nextActive: boolean,
  ) => {
    const res = await toggleProductActive(item.id, nextActive)
    if (!isMountedRef.current) return res
    if (res.error) {
      setFeedbackMessage({ tone: 'error', text: res.error })
      return res
    }
    setFeedbackMessage({
      tone: 'success',
      text: nextActive
        ? `${item.productName} is active again.`
        : `${item.productName} is archived. Its stock history is kept.`,
    })
    return res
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
        text: `Import finished: ${res.result.addedCount} added, ${res.result.updatedCount} updated, ${
          res.result.skippedCount + clientSummary.skippedCount
        } already here and skipped${
          clientSummary.invalidCount > 0
            ? `, ${clientSummary.invalidCount} rows with problems left out.`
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
        text: `Loaded ${res.result?.addedCount ?? 0} sample products, marked as Sample (${res.result?.skippedCount ?? 0} already here and skipped).`,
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

  const lowStockProducts = useMemo(
    () =>
      activeProducts
        .filter((item) => evaluateStockStatus(item, thresholds) === 'low_stock')
        .sort((a, b) => {
          const deficit = (item: ProductRecord) =>
            getEffectiveReorderThreshold(item, thresholds) - item.currentStock
          return deficit(b) - deficit(a) || a.productName.localeCompare(b.productName)
        }),
    [activeProducts, thresholds],
  )

  const panelProduct =
    filteredAndSortedItems.find((item) => item.id === selectedId) ??
    paginatedItems[0] ??
    null
  // The dialog shows the product as it is now, also after a change to it.
  const dialogProduct = inspectedItem
    ? (products.find((item) => item.id === inspectedItem.id) ?? inspectedItem)
    : null

  const showList = (filters: { category?: string; status?: StockStatusFilter }) => {
    handleClearFilters()
    setSelectedCategory(filters.category ?? 'all')
    setSelectedStatus(filters.status ?? 'all')
    setTab('list')
  }

  const detailsProps = {
    thresholds,
    movements,
    isMovementsLoading,
    movementsError,
    onQueueReorder: (item: ProductRecord) => handleQueueReorder(item),
    onOpenReorderQueue: handleOpenReorderQueue,
    onEditProduct: handleOpenEditModal,
    onAdjustStock: handleOpenAdjustStockModal,
    onReceiveStock: (item: ProductRecord) => {
      setInspectedItem(null)
      setReceivingProduct(item)
    },
    onToggleActive: handleToggleActive,
    onClose: () => setInspectedItem(null),
  }

  const isReady = !isLoading && !error && products.length > 0

  if (isImportOpen) {
    return (
      <InventoryImport
        existingItems={products}
        businessModel={business?.businessModel}
        onClose={() => setIsImportOpen(false)}
        onConfirmImport={handleConfirmImport}
      />
    )
  }

  return (
    <div className="flex flex-col gap-gutter-md sm:gap-gutter-lg min-w-0">
      <div className="flex flex-wrap items-end justify-between gap-gutter-md">
        <div className="min-w-0">
          {isReady ? (
            <p className="pb-gutter-sm font-body text-body-md text-on-surface-variant tabular-nums">
              <span className="font-label text-label-lg text-on-surface">
                {overviewStats.totalSkus.toLocaleString('en-IN')}{' '}
                {overviewStats.totalSkus === 1 ? 'product' : 'products'}
              </span>
              , {formatInr(overviewStats.totalCostValue)} at cost
            </p>
          ) : null}
          <TextTabs ariaLabel="Stock views" options={TABS} value={tab} onChange={setTab} />
        </div>

        <div className="w-full min-w-0 lg:w-auto flex flex-wrap items-center gap-gutter-sm">
          <SearchInput
            value={searchQuery}
            onChange={(val) => {
              setSearchQuery(val)
              setCurrentPage(1)
              setTab('list')
            }}
            label="Search products by name, SKU or category"
            placeholder="Name or SKU"
            className="basis-full max-w-none sm:basis-56"
          />
          <Button
            variant="secondary"
            className="px-gutter-md!"
            disabled={isLoading || !business}
            onClick={() => handleOpenReorderQueue(null)}
          >
            Order list ({totalActiveReorderCount})
          </Button>
          <Button
            variant="secondary"
            className="px-gutter-md!"
            disabled={isLoading || !business}
            onClick={() => setIsImportOpen(true)}
          >
            Import
          </Button>
          <Button
            className="px-gutter-md!"
            disabled={isLoading || !business}
            onClick={handleOpenCreateModal}
          >
            Add product
          </Button>
        </div>
      </div>

      {hasSampleProducts ? (
        <StatusBanner
          tone="warning"
          description="Some of these products are sample data. They are marked Sample in the list."
        />
      ) : null}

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

      {isLoading ? (
        <p
          role="status"
          aria-live="polite"
          className="rounded-xl bg-surface-container p-gutter-xl text-center font-body text-body-md text-on-surface-variant"
        >
          Loading your stock…
        </p>
      ) : error ? (
        <StatusBanner
          tone="error"
          description={error}
          actions={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                void reloadProducts()
              }}
            >
              Try Again
            </Button>
          }
        />
      ) : products.length === 0 ? (
        <section className="rounded-xl bg-surface-container p-gutter-lg sm:p-gutter-xl flex flex-col items-start gap-gutter-md">
          <div className="flex flex-col gap-gutter-xs max-w-xl">
            <h2 className="font-headline text-headline-lg-mobile text-on-surface">
              No products yet
            </h2>
            <p className="font-body text-body-md text-on-surface-variant">
              Add your first product, bring in an Excel or CSV sheet from Tally or
              Marg, or load sample products to look around.
            </p>
          </div>
          <div className="flex flex-wrap gap-gutter-sm">
            <Button onClick={handleOpenCreateModal}>Add first product</Button>
            <Button variant="secondary" onClick={() => setIsImportOpen(true)}>
              Import a sheet
            </Button>
            <Button variant="secondary" onClick={() => setIsSampleConfirmOpen(true)}>
              Load sample products
            </Button>
          </div>
        </section>
      ) : tab === 'money' ? (
        <StockMoneyMap
          categories={categoryBreakdown}
          lowStockProducts={lowStockProducts}
          topDeadStock={topDeadStock}
          deadStockCount={overviewStats.deadStockCount}
          thresholds={thresholds}
          onOpenCategory={(category) => showList({ category })}
          onOpenLowStock={() => showList({ status: 'low_stock' })}
          onInspectProduct={setInspectedItem}
        />
      ) : tab === 'todo' ? (
        <div className="min-w-0 flex flex-col gap-gutter-md">
          <StockSuggestions
            hasManufacturing={business?.businessModel === 'manufacturing'}
            overview={overviewStats}
            categories={categoryBreakdown}
            recommendations={smartRecommendations}
            topDeadStock={topDeadStock}
            insights={ruleInsights}
            thresholds={thresholds}
            queueingProductId={queueingProductId}
            onQueueReorder={handleQueueReorder}
            onInspectProduct={setInspectedItem}
            onOpenReorderQueue={handleOpenReorderQueue}
            mlPredictionsByProductId={mlPredictionsByProductId}
          />
          <MlInventoryForecastPanel
            activeProducts={activeProducts}
            predictions={mlPredictions}
            isMovementsLoading={isMovementsLoading}
            movementsError={movementsError}
            onRetryMovements={reloadMovements}
            onInspectProduct={setInspectedItem}
          />
        </div>
      ) : (
        <div
          className={`grid items-start gap-gutter-md ${isWide && panelProduct ? 'grid-cols-[minmax(0,1fr)_minmax(320px,360px)]' : 'grid-cols-1'}`}
        >
          <div className="min-w-0 flex flex-col gap-gutter-md">
            <div
              role="group"
              aria-label="Filter by stock status"
              className="grid grid-cols-3 gap-gutter-sm"
            >
              {STATUS_TILES.map(({ value, label, colour }) => {
                const isActive = selectedStatus === value
                const count =
                  statusFilterOptions.find((option) => option.value === value)?.count ?? 0
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => {
                      setSelectedStatus(isActive ? 'all' : value)
                      setCurrentPage(1)
                    }}
                    className={`min-w-0 rounded-xl ${colour} px-gutter-sm py-gutter-sm sm:p-gutter-md flex flex-col sm:flex-row sm:items-center justify-between gap-x-gutter-sm text-left text-chocolate cursor-pointer hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-chocolate focus-visible:ring-offset-2 focus-visible:ring-offset-surface ${
                      isActive ? 'outline-2 -outline-offset-2 outline-chocolate' : ''
                    }`}
                  >
                    <span className="font-label text-label-sm sm:text-label-lg break-words">{label}</span>
                    <span className="font-headline text-headline-lg-mobile tabular-nums">
                      {count.toLocaleString('en-IN')}
                    </span>
                  </button>
                )
              })}
            </div>

            <section
              aria-label="Products"
              className="min-w-0 rounded-xl bg-surface-container py-gutter-md flex flex-col gap-gutter-md"
            >
              <div className="px-gutter-md sm:px-gutter-lg grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-gutter-sm">
                <SelectInput
                  layout="stacked"
                  label="Category"
                  containerClassName="min-w-0"
                  options={categoryOptions}
                  value={effectiveCategory}
                  onChange={(val) => {
                    setSelectedCategory(val)
                    setCurrentPage(1)
                  }}
                />
                <SelectInput
                  layout="stacked"
                  label="Show"
                  containerClassName="min-w-0"
                  options={visibilityOptionsWithCounts.map(({ value, label, count }) => ({
                    value,
                    label: `${label} (${count ?? 0})`,
                  }))}
                  value={visibilityFilter}
                  onChange={(val) => {
                    setVisibilityFilter(val)
                    setCurrentPage(1)
                  }}
                />
                <SelectInput
                  layout="stacked"
                  label="Sort by"
                  containerClassName="min-w-0 sm:col-span-2 md:col-span-1"
                  options={INVENTORY_SORT_OPTIONS}
                  value={sortBy}
                  onChange={(val) => {
                    setSortBy(val)
                    setCurrentPage(1)
                  }}
                />
              </div>
              <div className="px-gutter-md sm:px-gutter-lg flex flex-wrap items-center justify-between gap-x-gutter-md gap-y-gutter-xs">
                <p
                  role="status"
                  className="font-body text-body-sm text-on-surface-variant tabular-nums"
                >
                  {filteredAndSortedItems.length} of {visibilityScopedProducts.length}{' '}
                  {visibilityScopedProducts.length === 1 ? 'product' : 'products'}
                </p>
                <div className="flex flex-wrap gap-gutter-md">
                  {hasActiveFilters ? (
                    <button
                      type="button"
                      onClick={handleClearFilters}
                      className={`${PANEL_LINK_CLASSES} cursor-pointer`}
                    >
                      Clear filters
                    </button>
                  ) : null}
                  <button
                    type="button"
                    disabled={filteredAndSortedItems.length === 0}
                    onClick={handleExportReport}
                    className={`${PANEL_LINK_CLASSES} cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed`}
                  >
                    Export CSV
                  </button>
                </div>
              </div>

              {paginatedItems.length === 0 ? (
                <p className="px-gutter-md sm:px-gutter-lg py-gutter-md font-body text-body-md text-on-surface-variant">
                  No product matches. Try another search or clear the filters.
                </p>
              ) : (
                <StockList
                  items={paginatedItems}
                  thresholds={thresholds}
                  activeReorders={activeReordersByProductId}
                  selectedId={isWide ? (panelProduct?.id ?? null) : null}
                  onSelect={(item) => {
                    setSelectedId(item.id)
                    if (!isWide) setInspectedItem(item)
                  }}
                  sortBy={sortBy}
                  onSort={setSortBy}
                />
              )}

              {filteredAndSortedItems.length > PAGE_SIZE ? (
                <nav
                  aria-label="Product pages"
                  className="px-gutter-md sm:px-gutter-lg flex flex-wrap items-center justify-between gap-gutter-sm"
                >
                  <span className="font-body text-body-sm text-on-surface-variant tabular-nums">
                    {(safePage - 1) * PAGE_SIZE + 1} to{' '}
                    {Math.min(safePage * PAGE_SIZE, filteredAndSortedItems.length)} of{' '}
                    {filteredAndSortedItems.length}, page {safePage} of {totalPages}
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
            </section>

            <StockMovementsPanel
              movements={movements}
              summary={movementSummary}
              products={products}
              isLoading={isMovementsLoading}
              error={movementsError}
              onReload={reloadMovements}
            />
          </div>

          {isWide && panelProduct ? (
            <aside
              aria-label="Selected product"
              className="min-w-0 sticky top-20 max-h-[calc(100dvh-6rem)] overflow-y-auto rounded-xl"
            >
              <ProductDetails
                key={panelProduct.id}
                item={panelProduct}
                activeReorders={activeReordersByProductId.get(panelProduct.id) ?? []}
                {...detailsProps}
              />
            </aside>
          ) : null}
        </div>
      )}

      {business?.businessModel === 'trading' ? (
        <EnableManufacturing businessId={business.id} onEnabled={refreshBusiness} />
      ) : null}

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
        item={dialogProduct}
        activeReorders={
          dialogProduct
            ? (activeReordersByProductId.get(dialogProduct.id) ?? [])
            : []
        }
        {...detailsProps}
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
        mlPredictionsByProductId={mlPredictionsByProductId}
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
        title="Load sample products?"
        size="md"
        closeLabel="Close sample data confirmation"
        footer={
          <>
            <Button
              variant="secondary"
              disabled={isSeedingSample}
              onClick={() => setIsSampleConfirmOpen(false)}
            >
              Cancel
            </Button>
            <Button
              isLoading={isSeedingSample}
              loadingText="Loading…"
              onClick={() => {
                void handleLoadSampleData()
              }}
            >
              Load 10 products
            </Button>
          </>
        }
      >
        <p className="font-body text-body-md text-on-surface">
          This adds 10 made-up products to your stock, each marked Sample. Products
          you already have are not changed.
        </p>
      </Modal>
    </div>
  )
}
