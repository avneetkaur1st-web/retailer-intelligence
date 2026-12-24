import { supabase } from '../lib/supabase.ts'
import type {
  ReceiveReorderRpcResult,
  ReorderQueueItemRecord,
  ReorderStatus,
} from '../types/inventory.ts'
import {
  isOutcomeUnknown,
  mapInventorySupabaseError,
  readAllInventoryRows,
  UNCONFIRMED_SAVE_MESSAGE,
} from './inventoryService.ts'

interface ReorderQueueRow {
  id: string
  business_id: string
  product_id: string
  suggested_quantity: number | string | null
  received_quantity: number | string
  received_quantity_known?: boolean
  status: ReorderStatus
  note: string | null
  queued_by: string | null
  created_at: string
  updated_at: string
}

interface ReceiveReorderRpcRaw {
  reorder_id: string
  product_id: string
  movement_id: string
  stock_before: number | string
  stock_after: number | string
  quantity: number | string
  remaining_quantity: number | string
  status: 'ordered' | 'received'
  replayed: boolean
}

const REORDER_SELECT_COLUMNS =
  'id, business_id, product_id, suggested_quantity, received_quantity, received_quantity_known, status, note, queued_by, created_at, updated_at'

function mapReorderRow(row: ReorderQueueRow): ReorderQueueItemRecord {
  return {
    id: row.id,
    businessId: row.business_id,
    productId: row.product_id,
    suggestedQuantity:
      row.suggested_quantity !== null ? Number(row.suggested_quantity) : null,
    receivedQuantity: Number(row.received_quantity),
    receivedQuantityKnown: row.received_quantity_known ?? true,
    status: row.status,
    note: row.note,
    queuedBy: row.queued_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export function mapReorderSupabaseError(error: unknown): string {
  if (!error || typeof error !== 'object') {
    return 'An unexpected reorder queue error occurred.'
  }

  const record = error as { code?: unknown; message?: unknown }
  const code = typeof record.code === 'string' ? record.code : ''
  const message = typeof record.message === 'string' ? record.message : ''
  const lower = message.toLowerCase()

  if (code === '23505') {
    return 'This product already has an active queued reorder entry.'
  }
  if (code === '23503') {
    return 'Only active products in your store can be queued for reorder.'
  }
  if (code === '42501') {
    return message || 'You do not have permission to update this reorder item.'
  }
  if (code === '22023') {
    return message || 'Invalid reorder quantity, note, or status transition.'
  }
  if (
    code === '42P01' ||
    code === '42883' ||
    lower.includes('does not exist') ||
    lower.includes('schema cache')
  ) {
    return 'Stage 8B reorder RPC or reorder_queue_items table is not available in Supabase.'
  }

  return mapInventorySupabaseError(error)
}

export async function fetchBusinessReorderQueue(businessId: string): Promise<{
  items: readonly ReorderQueueItemRecord[]
  error: string | null
}> {
  const client = supabase
  if (!client) {
    return { items: [], error: 'Supabase client is not configured.' }
  }

  try {
    const { rows, error } = await readAllInventoryRows<ReorderQueueRow>(
      (from, to) =>
        client
          .from('reorder_queue_items')
          .select(REORDER_SELECT_COLUMNS)
          .eq('business_id', businessId)
          .order('created_at', { ascending: false })
          .order('id', { ascending: true })
          .range(from, to),
    )

    if (error) {
      return { items: [], error: mapReorderSupabaseError(error) }
    }

    return {
      items: rows.map(mapReorderRow),
      error: null,
    }
  } catch (err: unknown) {
    return { items: [], error: mapReorderSupabaseError(err) }
  }
}

export async function queueProductReorder(params: {
  businessId: string
  productId: string
  suggestedQuantity: number | null
  note: string | null
}): Promise<{
  item: ReorderQueueItemRecord | null
  error: string | null
  isDuplicateQueued?: boolean
}> {
  const client = supabase
  if (!client) {
    return {
      item: null,
      error: 'Supabase client is not configured.',
    }
  }

  try {
    const { data, error } = await client.rpc('queue_reorder_item', {
      p_business_id: params.businessId,
      p_product_id: params.productId,
      p_suggested_quantity: params.suggestedQuantity,
      p_note: params.note,
    })

    if (error) {
      return {
        item: null,
        error: mapReorderSupabaseError(error),
        isDuplicateQueued: error.code === '23505',
      }
    }

    if (!data) {
      return { item: null, error: mapReorderSupabaseError(null) }
    }

    return {
      item: mapReorderRow(data as ReorderQueueRow),
      error: null,
    }
  } catch (err: unknown) {
    return { item: null, error: mapReorderSupabaseError(err) }
  }
}

export async function updateReorderQueueDetails(params: {
  businessId: string
  reorderId: string
  expectedStatus: 'queued' | 'ordered'
  suggestedQuantity: number | null
  note: string | null
}): Promise<{
  item: ReorderQueueItemRecord | null
  error: string | null
  isConflict?: boolean
}> {
  const client = supabase
  if (!client) {
    return { item: null, error: 'Supabase client is not configured.' }
  }

  try {
    // Returns null when the entry no longer has the expected status.
    const { data, error } = await client.rpc('amend_reorder_item', {
      p_business_id: params.businessId,
      p_reorder_id: params.reorderId,
      p_expected_status: params.expectedStatus,
      p_suggested_quantity: params.suggestedQuantity,
      p_note: params.note,
    })

    if (error) {
      return { item: null, error: mapReorderSupabaseError(error) }
    }

    if (!data) {
      return {
        item: null,
        isConflict: true,
        error:
          'This reorder entry was updated or finalized in another session. Queue data has been refreshed.',
      }
    }

    return {
      item: mapReorderRow(data as ReorderQueueRow),
      error: null,
    }
  } catch (err: unknown) {
    return { item: null, error: mapReorderSupabaseError(err) }
  }
}

export async function transitionReorderQueueStatus(params: {
  businessId: string
  reorderId: string
  expectedStatus: 'queued' | 'ordered'
  nextStatus: 'ordered' | 'cancelled'
}): Promise<{
  item: ReorderQueueItemRecord | null
  error: string | null
  isConflict?: boolean
}> {
  const client = supabase
  if (!client) {
    return { item: null, error: 'Supabase client is not configured.' }
  }

  try {
    // Returns null when the entry no longer has the expected status.
    const { data, error } = await client.rpc('transition_reorder_item', {
      p_business_id: params.businessId,
      p_reorder_id: params.reorderId,
      p_expected_status: params.expectedStatus,
      p_next_status: params.nextStatus,
    })

    if (error) {
      return { item: null, error: mapReorderSupabaseError(error) }
    }

    if (!data) {
      return {
        item: null,
        isConflict: true,
        error:
          'This reorder entry is no longer in its previous status. Queue data has been refreshed.',
      }
    }

    return {
      item: mapReorderRow(data as ReorderQueueRow),
      error: null,
    }
  } catch (err: unknown) {
    return { item: null, error: mapReorderSupabaseError(err) }
  }
}

/** For receipts, which carry a request key and are safe to repeat unchanged. */
function mapReceiptError(error: unknown): { error: string; unconfirmed: boolean } {
  return isOutcomeUnknown(error)
    ? { error: UNCONFIRMED_SAVE_MESSAGE, unconfirmed: true }
    : { error: mapReorderSupabaseError(error), unconfirmed: false }
}

/** Records a full or partial delivery of an ordered item. */
export async function receiveReorderItemRpc(params: {
  requestKey: string
  reorderId: string
  receivedQuantity: number
  purchaseUnitId?: string | null
  purchaseUnitCost?: number
  note: string | null
}): Promise<{
  result: ReceiveReorderRpcResult | null
  error: string | null
  unconfirmed?: boolean
}> {
  const client = supabase
  if (!client) {
    return { result: null, error: 'Supabase client is not configured.' }
  }

  try {
    const { data, error } = await client.rpc('receive_reorder_item_v2', {
      p_idempotency_key: params.requestKey,
      p_reorder_id: params.reorderId,
      p_received_quantity: params.receivedQuantity,
      p_note: params.note,
      ...(params.purchaseUnitCost !== undefined ? { p_purchase_unit_id: params.purchaseUnitId ?? null, p_purchase_unit_cost: params.purchaseUnitCost } : {}),
    })

    if (error) {
      return { result: null, ...mapReceiptError(error) }
    }

    const raw = data as ReceiveReorderRpcRaw | null
    if (!raw) {
      return { result: null, error: UNCONFIRMED_SAVE_MESSAGE, unconfirmed: true }
    }

    return {
      result: {
        reorderId: raw.reorder_id,
        productId: raw.product_id,
        movementId: raw.movement_id,
        stockBefore: Number(raw.stock_before),
        stockAfter: Number(raw.stock_after),
        quantity: Number(raw.quantity),
        remainingQuantity: Number(raw.remaining_quantity),
        status: raw.status,
        replayed: raw.replayed,
      },
      error: null,
    }
  } catch (err: unknown) {
    return { result: null, ...mapReceiptError(err) }
  }
}
