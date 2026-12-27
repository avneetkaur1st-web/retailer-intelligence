import { supabase } from '../lib/supabase.ts'
import type {
  FullMovementType,
  InventoryMovementRecord,
} from '../types/inventory.ts'
import { mapInventorySupabaseError } from './inventoryService.ts'
import {
  fetchMlWeeklySalesHistoryWithClient,
  type FetchMlWeeklyHistoryResult,
  type MlWeeklyHistoryClient,
} from './mlWeeklyHistoryService.ts'

export const DEFAULT_MOVEMENT_FETCH_LIMIT = 200
export const MAX_MOVEMENT_FETCH_LIMIT = 500

export interface InventoryMovementQueryOptions {
  readonly movementTypes?: readonly FullMovementType[]
  readonly productIds?: readonly string[]
  readonly since?: string
  readonly until?: string
  readonly limit?: number
  readonly ascending?: boolean
}

interface InventoryMovementRow {
  id: string
  business_id: string
  product_id: string
  movement_type: FullMovementType
  quantity_delta: number | string
  stock_before: number | string
  stock_after: number | string
  unit_cost_snapshot: number | string
  reference_id: string | null
  note: string | null
  created_by: string | null
  created_at: string
}

const MOVEMENT_SELECT_COLUMNS =
  'id, business_id, product_id, movement_type, quantity_delta, stock_before, stock_after, unit_cost_snapshot, reference_id, note, created_by, created_at'

function mapMovementRow(row: InventoryMovementRow): InventoryMovementRecord {
  return {
    id: row.id,
    businessId: row.business_id,
    productId: row.product_id,
    movementType: row.movement_type,
    quantityDelta: Number(row.quantity_delta),
    stockBefore: Number(row.stock_before),
    stockAfter: Number(row.stock_after),
    unitCostSnapshot: Number(row.unit_cost_snapshot),
    referenceId: row.reference_id,
    note: row.note,
    createdBy: row.created_by,
    createdAt: row.created_at,
  }
}

export function mapMovementSupabaseError(error: unknown): string {
  if (!error || typeof error !== 'object') {
    return 'An unexpected inventory movement database error occurred.'
  }

  const record = error as { code?: unknown; message?: unknown }
  const code = typeof record.code === 'string' ? record.code : ''
  const message = typeof record.message === 'string' ? record.message : ''
  const lower = message.toLowerCase()

  if (code === '42501') {
    return (
      message ||
      'You do not have permission to view inventory movements for this business.'
    )
  }
  if (
    code === '42P01' ||
    lower.includes('does not exist') ||
    lower.includes('schema cache')
  ) {
    return 'Inventory movements table is not available in Supabase yet.'
  }

  return mapInventorySupabaseError(error)
}

function clampMovementLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) {
    return DEFAULT_MOVEMENT_FETCH_LIMIT
  }
  return Math.min(MAX_MOVEMENT_FETCH_LIMIT, Math.max(1, Math.trunc(limit)))
}

function isValidIsoTimestamp(value: string): boolean {
  return !Number.isNaN(Date.parse(value))
}

/**
 * Read-only query for public.inventory_movements scoped strictly to a single business.
 * Relies on Supabase RLS (inventory_movements_select_own via is_business_owner) and
 * never performs INSERT, UPDATE, or DELETE operations.
 */
export async function fetchBusinessInventoryMovements(
  businessId: string,
  options: InventoryMovementQueryOptions = {},
): Promise<{
  movements: readonly InventoryMovementRecord[]
  error: string | null
}> {
  const normalizedBusinessId = businessId.trim()
  if (!normalizedBusinessId) {
    return {
      movements: [],
      error: 'Active business ID is required to fetch inventory movements.',
    }
  }

  if (options.movementTypes && options.movementTypes.length === 0) {
    return { movements: [], error: null }
  }

  if (options.productIds && options.productIds.length === 0) {
    return { movements: [], error: null }
  }

  if (options.since !== undefined && !isValidIsoTimestamp(options.since)) {
    return { movements: [], error: 'Invalid start timestamp filter.' }
  }

  if (options.until !== undefined && !isValidIsoTimestamp(options.until)) {
    return { movements: [], error: 'Invalid end timestamp filter.' }
  }

  const client = supabase
  if (!client) {
    return {
      movements: [],
      error: 'Supabase client is not configured.',
    }
  }

  const safeLimit = clampMovementLimit(options.limit)
  const ascending = options.ascending ?? false

  try {
    let query = client
      .from('inventory_movements')
      .select(MOVEMENT_SELECT_COLUMNS)
      .eq('business_id', normalizedBusinessId)

    if (options.movementTypes && options.movementTypes.length > 0) {
      query = query.in('movement_type', [...new Set(options.movementTypes)])
    }

    if (options.productIds && options.productIds.length > 0) {
      query = query.in('product_id', [...new Set(options.productIds)])
    }

    if (options.since !== undefined) {
      query = query.gte('created_at', options.since)
    }

    if (options.until !== undefined) {
      query = query.lte('created_at', options.until)
    }

    const { data, error } = await query
      .order('created_at', { ascending })
      .limit(safeLimit)

    if (error) {
      return {
        movements: [],
        error: mapMovementSupabaseError(error),
      }
    }

    const rows = (data ?? []) as InventoryMovementRow[]
    return {
      movements: rows.map(mapMovementRow),
      error: null,
    }
  } catch (err: unknown) {
    return {
      movements: [],
      error: mapMovementSupabaseError(err),
    }
  }
}

/**
 * Fetches 26-week server-aggregated per-SKU sales history via Migration 024 RPC.
 * Falls back cleanly (`supported: false`) if Migration 024 is not yet deployed.
 */
export async function fetchMlWeeklySalesHistory(
  businessId: string,
  weeks = 26,
): Promise<FetchMlWeeklyHistoryResult> {
  return fetchMlWeeklySalesHistoryWithClient(
    supabase as unknown as MlWeeklyHistoryClient | null,
    businessId,
    weeks,
  )
}
