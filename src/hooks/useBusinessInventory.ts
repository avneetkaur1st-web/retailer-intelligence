import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useBusiness } from './useBusiness.ts'
import {
  adjustProductStockRpc,
  createProductViaBatchRpc,
  fetchBusinessProducts,
  importInventoryBatchRpc,
  loadSampleInventoryRpc,
  setProductActiveState,
  updateProductMetadata,
  type BatchImportItemPayload,
  type ProductUpdateResult,
} from '../services/inventoryService.ts'
import {
  fetchBusinessReorderQueue,
  queueProductReorder,
  receiveReorderItemRpc,
  transitionReorderQueueStatus,
  updateReorderQueueDetails,
} from '../services/reorderService.ts'
import type {
  ExistingSkuPolicy,
  ImportCommitResult,
  ProductRecord,
  ReorderQueueItemRecord,
  ReorderQueueProductView,
  StockMovementType,
} from '../types/inventory.ts'
import {
  confirmActiveState,
  confirmProductUpdate,
} from '../utils/productSaveOutcome.ts'
import type {
  ValidatedProductCreatePayload,
  ValidatedProductUpdatePayload,
} from '../utils/productValidation.ts'

interface InventoryFetchState {
  readonly businessId: string | null
  readonly products: readonly ProductRecord[]
  readonly error: string | null
  readonly resolved: boolean
}

interface ReorderFetchState {
  readonly businessId: string | null
  readonly items: readonly ReorderQueueItemRecord[]
  readonly error: string | null
  readonly resolved: boolean
}

const EMPTY_STATE: InventoryFetchState = {
  businessId: null,
  products: [],
  error: null,
  resolved: false,
}

const EMPTY_REORDER_STATE: ReorderFetchState = {
  businessId: null,
  items: [],
  error: null,
  resolved: false,
}

export function useBusinessInventory() {
  const { business } = useBusiness()
  const activeBusinessId = business?.id ?? null

  const [state, setState] = useState<InventoryFetchState>(EMPTY_STATE)
  const [reorderState, setReorderState] =
    useState<ReorderFetchState>(EMPTY_REORDER_STATE)
  const requestSeqRef = useRef(0)
  const reorderSeqRef = useRef(0)
  const isMountedRef = useRef(true)

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
    }
  }, [])

  const loadProducts = useCallback(async (businessId: string) => {
    const requestId = ++requestSeqRef.current
    const result = await fetchBusinessProducts(businessId)

    if (!isMountedRef.current || requestId !== requestSeqRef.current) {
      return null
    }

    setState({
      businessId,
      products: result.products,
      error: result.error,
      resolved: true,
    })

    return result
  }, [])

  const loadReorderQueue = useCallback(async (businessId: string) => {
    const requestId = ++reorderSeqRef.current
    const result = await fetchBusinessReorderQueue(businessId)

    if (!isMountedRef.current || requestId !== reorderSeqRef.current) {
      return null
    }

    setReorderState({
      businessId,
      items: result.items,
      error: result.error,
      resolved: true,
    })

    return result
  }, [])

  useEffect(() => {
    if (!activeBusinessId) {
      return
    }

    let isCancelled = false
    const productRequestId = ++requestSeqRef.current
    const reorderRequestId = ++reorderSeqRef.current

    void fetchBusinessProducts(activeBusinessId).then((result) => {
      if (
        isCancelled ||
        !isMountedRef.current ||
        productRequestId !== requestSeqRef.current
      ) {
        return
      }
      setState({
        businessId: activeBusinessId,
        products: result.products,
        error: result.error,
        resolved: true,
      })
    })

    void fetchBusinessReorderQueue(activeBusinessId).then((result) => {
      if (
        isCancelled ||
        !isMountedRef.current ||
        reorderRequestId !== reorderSeqRef.current
      ) {
        return
      }
      setReorderState({
        businessId: activeBusinessId,
        items: result.items,
        error: result.error,
        resolved: true,
      })
    })

    return () => {
      isCancelled = true
    }
  }, [activeBusinessId])

  const reloadProducts = useCallback(async () => {
    if (!activeBusinessId) return
    setState((prev) => ({
      businessId: activeBusinessId,
      products: prev.businessId === activeBusinessId ? prev.products : [],
      error: null,
      resolved: false,
    }))
    await loadProducts(activeBusinessId)
  }, [activeBusinessId, loadProducts])

  const reloadReorderQueue = useCallback(async () => {
    if (!activeBusinessId) return
    setReorderState((prev) => ({
      businessId: activeBusinessId,
      items: prev.businessId === activeBusinessId ? prev.items : [],
      error: null,
      resolved: false,
    }))
    await loadReorderQueue(activeBusinessId)
  }, [activeBusinessId, loadReorderQueue])

  const createProduct = useCallback(
    async (payload: ValidatedProductCreatePayload, requestKey: string) => {
      if (!activeBusinessId) {
        return { error: 'Active business profile is required.' }
      }
      const res = await createProductViaBatchRpc(
        activeBusinessId,
        payload,
        requestKey,
      )
      // After a lost response the list shows what is really saved.
      if (!res.error || res.unconfirmed) {
        await loadProducts(activeBusinessId)
      }
      return res
    },
    [activeBusinessId, loadProducts],
  )

  const editProduct = useCallback(
    async (
      productId: string,
      payload: ValidatedProductUpdatePayload,
      requestKey: string,
    ): Promise<ProductUpdateResult> => {
      if (!activeBusinessId) {
        return {
          error: 'Active business profile is required.',
          costState: 'unchanged',
          detailsState: 'not_sent',
        }
      }
      const res = await updateProductMetadata(
        activeBusinessId,
        productId,
        payload,
        requestKey,
      )
      return confirmProductUpdate(productId, payload, res, () =>
        loadProducts(activeBusinessId),
      )
    },
    [activeBusinessId, loadProducts],
  )

  const toggleProductActive = useCallback(
    async (productId: string, isActive: boolean) => {
      if (!activeBusinessId) {
        return { error: 'Active business profile is required.' }
      }
      const res = await setProductActiveState(activeBusinessId, productId, isActive)
      if (res.error && !res.unconfirmed) return res
      const [loaded] = await Promise.all([
        loadProducts(activeBusinessId),
        loadReorderQueue(activeBusinessId),
      ])
      return res.unconfirmed ? confirmActiveState(productId, isActive, loaded) : res
    },
    [activeBusinessId, loadProducts, loadReorderQueue],
  )

  const adjustStock = useCallback(
    async (params: {
      productId: string
      quantityDelta: number
      movementType: StockMovementType
      note: string | null
      requestKey: string
    }) => {
      if (!activeBusinessId) {
        return { data: null, error: 'Active business profile is required.' }
      }
      const res = await adjustProductStockRpc(params)
      if (!res.error || res.unconfirmed) {
        await loadProducts(activeBusinessId)
      }
      return res
    },
    [activeBusinessId, loadProducts],
  )

  const importBatch = useCallback(
    async (
      items: readonly BatchImportItemPayload[],
      existingPolicy: ExistingSkuPolicy,
      requestKey: string,
    ): Promise<{ result: ImportCommitResult | null; error: string | null }> => {
      if (!activeBusinessId) {
        return { result: null, error: 'Active business profile is required.' }
      }
      const res = await importInventoryBatchRpc({
        businessId: activeBusinessId,
        items,
        existingPolicy,
        isSampleData: false,
        requestKey,
      })
      if (!res.error || res.unconfirmed) {
        await loadProducts(activeBusinessId)
      }
      return res
    },
    [activeBusinessId, loadProducts],
  )

  const loadSampleData = useCallback(async (requestKey: string) => {
    if (!activeBusinessId) {
      return { result: null, error: 'Active business profile is required.' }
    }
    const res = await loadSampleInventoryRpc(activeBusinessId, requestKey)
    if (!res.error || res.unconfirmed) {
      await loadProducts(activeBusinessId)
    }
    return res
  }, [activeBusinessId, loadProducts])

  const queueReorder = useCallback(
    async (params: {
      productId: string
      suggestedQuantity: number | null
      note: string | null
    }) => {
      if (!activeBusinessId) {
        return {
          item: null,
          error: 'Active business profile is required.',
        }
      }
      const res = await queueProductReorder({
        businessId: activeBusinessId,
        productId: params.productId,
        suggestedQuantity: params.suggestedQuantity,
        note: params.note,
      })
      if (!res.error || res.isDuplicateQueued) {
        await loadReorderQueue(activeBusinessId)
      }
      return res
    },
    [activeBusinessId, loadReorderQueue],
  )

  const updateReorder = useCallback(
    async (params: {
      reorderId: string
      expectedStatus: 'queued' | 'ordered'
      suggestedQuantity: number | null
      note: string | null
    }) => {
      if (!activeBusinessId) {
        return {
          item: null,
          error: 'Active business profile is required.',
        }
      }
      const res = await updateReorderQueueDetails({
        businessId: activeBusinessId,
        reorderId: params.reorderId,
        expectedStatus: params.expectedStatus,
        suggestedQuantity: params.suggestedQuantity,
        note: params.note,
      })
      if (!res.error || res.isConflict) {
        await loadReorderQueue(activeBusinessId)
      }
      return res
    },
    [activeBusinessId, loadReorderQueue],
  )

  const transitionReorder = useCallback(
    async (params: {
      reorderId: string
      expectedStatus: 'queued' | 'ordered'
      nextStatus: 'ordered' | 'cancelled'
    }) => {
      if (!activeBusinessId) {
        return {
          item: null,
          error: 'Active business profile is required.',
        }
      }
      const res = await transitionReorderQueueStatus({
        businessId: activeBusinessId,
        reorderId: params.reorderId,
        expectedStatus: params.expectedStatus,
        nextStatus: params.nextStatus,
      })
      if (!res.error || res.isConflict) {
        await loadReorderQueue(activeBusinessId)
      }
      return res
    },
    [activeBusinessId, loadReorderQueue],
  )

  const receiveReorder = useCallback(
    async (params: {
      requestKey: string
      reorderId: string
      receivedQuantity: number
      purchaseUnitId?: string | null
      purchaseUnitCost?: number
      note: string | null
    }) => {
      if (!activeBusinessId) {
        return {
          result: null,
          error: 'Active business profile is required.',
        }
      }
      const res = await receiveReorderItemRpc(params)
      // Always refresh both inventory and reorder queue before returning so UI stays synced.
      const [productsRes, reorderRes] = await Promise.all([
        loadProducts(activeBusinessId),
        loadReorderQueue(activeBusinessId),
      ])
      if (res.error) {
        return res
      }
      if (productsRes?.error || reorderRes?.error) {
        return {
          result: res.result,
          error:
            productsRes?.error ??
            reorderRes?.error ??
            'Order was received, but refreshing updated state failed.',
        }
      }
      return res
    },
    [activeBusinessId, loadProducts, loadReorderQueue],
  )

  const isCurrentBusinessResolved =
    activeBusinessId !== null &&
    state.resolved &&
    state.businessId === activeBusinessId

  const isReorderResolved =
    activeBusinessId !== null &&
    reorderState.resolved &&
    reorderState.businessId === activeBusinessId

  const productsList = useMemo(
    () => (isCurrentBusinessResolved ? state.products : []),
    [isCurrentBusinessResolved, state.products],
  )

  const reorderItems = useMemo(
    () => (isReorderResolved ? reorderState.items : []),
    [isReorderResolved, reorderState.items],
  )

  const reorderViews = useMemo<readonly ReorderQueueProductView[]>(() => {
    const productById = new Map<string, ProductRecord>()
    for (const product of productsList) {
      productById.set(product.id, product)
    }
    return reorderItems.map((item) => ({
      ...item,
      product: productById.get(item.productId) ?? null,
    }))
  }, [productsList, reorderItems])

  return {
    products: productsList,
    isLoading: activeBusinessId !== null && !isCurrentBusinessResolved,
    error: isCurrentBusinessResolved ? state.error : null,
    reorderItems,
    reorderViews,
    isReorderLoading: activeBusinessId !== null && !isReorderResolved,
    reorderError: isReorderResolved ? reorderState.error : null,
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
  }
}
