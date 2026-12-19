import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useBusiness } from './useBusiness.ts'
import {
  fetchBusinessInventoryMovements,
  type InventoryMovementQueryOptions,
} from '../services/movementService.ts'
import type {
  FullMovementType,
  InventoryMovementRecord,
} from '../types/inventory.ts'

export interface UseBusinessMovementsOptions extends InventoryMovementQueryOptions {
  readonly enabled?: boolean
}

interface MovementFetchState {
  readonly businessId: string | null
  readonly queryKey: string
  readonly movements: readonly InventoryMovementRecord[]
  readonly error: string | null
  readonly resolved: boolean
}

const EMPTY_MOVEMENT_STATE: MovementFetchState = {
  businessId: null,
  queryKey: '',
  movements: [],
  error: null,
  resolved: false,
}

function buildOptionsKey(options: InventoryMovementQueryOptions): string {
  const normalized: {
    movementTypes?: readonly FullMovementType[]
    productIds?: readonly string[]
    since?: string
    until?: string
    limit?: number
    ascending?: boolean
  } = {}

  if (options.movementTypes !== undefined) {
    normalized.movementTypes = [...new Set(options.movementTypes)].sort()
  }
  if (options.productIds !== undefined) {
    normalized.productIds = [...new Set(options.productIds)].sort()
  }
  if (options.since !== undefined) {
    normalized.since = options.since
  }
  if (options.until !== undefined) {
    normalized.until = options.until
  }
  if (options.limit !== undefined) {
    normalized.limit = options.limit
  }
  if (options.ascending !== undefined) {
    normalized.ascending = options.ascending
  }

  return JSON.stringify(normalized)
}

export function useBusinessMovements(
  options: UseBusinessMovementsOptions = {},
) {
  const { business } = useBusiness()
  const activeBusinessId = business?.id ?? null
  const enabled = options.enabled ?? true

  const optionsKey = buildOptionsKey({
    movementTypes: options.movementTypes,
    productIds: options.productIds,
    since: options.since,
    until: options.until,
    limit: options.limit,
    ascending: options.ascending,
  })

  const stableOptions = useMemo<InventoryMovementQueryOptions>(
    () => JSON.parse(optionsKey) as InventoryMovementQueryOptions,
    [optionsKey],
  )

  const [state, setState] = useState<MovementFetchState>(EMPTY_MOVEMENT_STATE)
  const requestSeqRef = useRef(0)
  const isMountedRef = useRef(true)

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
    }
  }, [])

  const loadMovements = useCallback(
    async (
      businessId: string,
      queryOptions: InventoryMovementQueryOptions,
      queryKey: string,
    ) => {
      const requestId = ++requestSeqRef.current
      const result = await fetchBusinessInventoryMovements(
        businessId,
        queryOptions,
      )

      if (!isMountedRef.current || requestId !== requestSeqRef.current) {
        return null
      }

      setState({
        businessId,
        queryKey,
        movements: result.movements,
        error: result.error,
        resolved: true,
      })

      return result
    },
    [],
  )

  useEffect(() => {
    if (!activeBusinessId || !enabled) {
      return
    }

    let isCancelled = false
    const requestId = ++requestSeqRef.current

    void fetchBusinessInventoryMovements(activeBusinessId, stableOptions).then(
      (result) => {
        if (
          isCancelled ||
          !isMountedRef.current ||
          requestId !== requestSeqRef.current
        ) {
          return
        }

        setState({
          businessId: activeBusinessId,
          queryKey: optionsKey,
          movements: result.movements,
          error: result.error,
          resolved: true,
        })
      },
    )

    return () => {
      isCancelled = true
    }
  }, [activeBusinessId, enabled, optionsKey, stableOptions])

  const reloadMovements = useCallback(async () => {
    if (!activeBusinessId || !enabled) return
    setState((prev) => ({
      businessId: activeBusinessId,
      queryKey: optionsKey,
      movements:
        prev.businessId === activeBusinessId && prev.queryKey === optionsKey
          ? prev.movements
          : [],
      error: null,
      resolved: false,
    }))
    await loadMovements(activeBusinessId, stableOptions, optionsKey)
  }, [activeBusinessId, enabled, loadMovements, optionsKey, stableOptions])

  const isCurrentResolved =
    activeBusinessId !== null &&
    enabled &&
    state.resolved &&
    state.businessId === activeBusinessId &&
    state.queryKey === optionsKey

  const movements = useMemo(
    () => (isCurrentResolved ? state.movements : []),
    [isCurrentResolved, state.movements],
  )

  return {
    movements,
    isLoading: activeBusinessId !== null && enabled && !isCurrentResolved,
    error: isCurrentResolved ? state.error : null,
    reloadMovements,
  }
}
