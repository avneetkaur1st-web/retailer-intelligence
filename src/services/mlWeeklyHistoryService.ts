// Client for Migration 024 RPC: public.get_ml_weekly_sales_history.
// Gracefully falls back when Migration 024 is not yet deployed (42883 / PGRST202).

import type { WeeklySalesBucketRecord } from '../ml/mlInference.ts'

export interface MlWeeklyHistoryRpcResponse {
  readonly data: unknown
  readonly error: { readonly code?: unknown; readonly message?: unknown } | null
}

export interface MlWeeklyHistoryClient {
  rpc(
    fn: 'get_ml_weekly_sales_history',
    args: { readonly p_business_id: string; readonly p_weeks: number },
  ): PromiseLike<MlWeeklyHistoryRpcResponse>
}

export interface FetchMlWeeklyHistoryResult {
  readonly supported: boolean
  readonly buckets: readonly WeeklySalesBucketRecord[]
  readonly error: string | null
}

interface RawWeeklyHistoryRow {
  readonly product_id?: unknown
  readonly week_offset?: unknown
  readonly qty_sold?: unknown
  readonly tx_count?: unknown
  readonly had_stockout?: unknown
  readonly last_sale_at?: unknown
}

const MISSING_RPC_CODES = new Set(['42883', 'PGRST202'])

/**
 * Produces a stable refresh key for the loaded movement feed so a new sale or
 * stock event triggers a fresh weekly-history RPC even when the movement feed
 * remains at its 200-item cap.
 */
export function buildMovementRefreshSignature(
  movements: readonly { readonly id: string; readonly createdAt: string }[],
): string {
  if (movements.length === 0) return 'empty'
  const newest = movements[0]
  return `${movements.length}:${newest?.id ?? ''}:${newest?.createdAt ?? ''}`
}

function toSafeNumber(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? n : 0
}

// A database without migration 024 answers 404 every time, so it is asked only
// once per page load.
const clientsWithoutRpc = new WeakSet<MlWeeklyHistoryClient>()

export async function fetchMlWeeklySalesHistoryWithClient(
  client: MlWeeklyHistoryClient | null,
  businessId: string,
  weeks = 26,
): Promise<FetchMlWeeklyHistoryResult> {
  const normalizedBusinessId = businessId.trim()
  if (!client || !normalizedBusinessId || clientsWithoutRpc.has(client)) {
    return { supported: false, buckets: [], error: null }
  }

  const safeWeeks = Math.max(1, Math.min(52, Math.floor(weeks)))

  try {
    const { data, error } = await client.rpc('get_ml_weekly_sales_history', {
      p_business_id: normalizedBusinessId,
      p_weeks: safeWeeks,
    })

    if (error) {
      const code = typeof error.code === 'string' ? error.code : ''
      const message =
        typeof error.message === 'string' ? error.message : 'Unable to load weekly sales history.'
      if (
        MISSING_RPC_CODES.has(code) ||
        message.toLowerCase().includes('could not find the function')
      ) {
        clientsWithoutRpc.add(client)
        return { supported: false, buckets: [], error: null }
      }
      return { supported: false, buckets: [], error: message }
    }

    if (!Array.isArray(data)) {
      return {
        supported: false,
        buckets: [],
        error: 'Unexpected response format from ML weekly sales history RPC.',
      }
    }

    const buckets: WeeklySalesBucketRecord[] = []
    for (const raw of data as RawWeeklyHistoryRow[]) {
      if (!raw || typeof raw !== 'object' || typeof raw.product_id !== 'string') {
        continue
      }
      buckets.push({
        productId: raw.product_id,
        weekOffset: Math.floor(toSafeNumber(raw.week_offset)),
        qtySold: Math.max(0, toSafeNumber(raw.qty_sold)),
        txCount: Math.max(0, Math.floor(toSafeNumber(raw.tx_count))),
        hadStockout: Boolean(raw.had_stockout),
        lastSaleAt: typeof raw.last_sale_at === 'string' ? raw.last_sale_at : null,
      })
    }

    return { supported: true, buckets, error: null }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unable to load weekly sales history.'
    return { supported: false, buckets: [], error: message }
  }
}
