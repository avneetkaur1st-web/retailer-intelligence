import { INITIAL_INVENTORY_ITEMS } from '../data/inventoryData.ts'
import { supabase } from '../lib/supabase.ts'
import type {
  AgingSource,
  ExistingSkuPolicy,
  ImportCommitResult,
  InventoryItem,
  ProductRecord,
  StockMovementType,
} from '../types/inventory.ts'
import type {
  ValidatedProductCreatePayload,
  ValidatedProductUpdatePayload,
} from '../utils/productValidation.ts'

export const MAX_IMPORT_BATCH_ROWS = 1000

interface ProductWithAgingRow {
  id: string
  business_id: string
  sku: string
  product_name: string
  category: string
  unit_label: string
  product_classification?: ProductRecord['productClassification']
  stock_unit_code?: string | null
  pos_eligible?: boolean
  unit_cost: number | string
  selling_price: number | string
  current_stock: number | string
  reorder_threshold: number | null
  last_sold_at: string | null
  imported_unsold_days: number | null
  imported_aging_recorded_at: string | null
  baseline_stock_at: string
  recovery_tip: string | null
  is_sample_data: boolean
  is_active: boolean
  created_at: string
  updated_at: string
  aging_source: AgingSource
  effective_unsold_days: number
}

interface ImportBatchRpcResponse {
  batch_id?: string
  added_count?: number
  updated_count?: number
  skipped_count?: number
}

interface AdjustStockRpcResponse {
  product_id: string
  movement_id: string
  stock_before: number | string
  stock_after: number | string
  /** True when the database recognised a request it had already saved. */
  replayed: boolean
}

export interface BatchImportItemPayload extends InventoryItem {
  productClassification?: ProductRecord['productClassification']
  hasExplicitUnsoldDays?: boolean
}

const PRODUCT_AGING_COLUMNS =
  'id, business_id, sku, product_name, category, unit_label, unit_cost, selling_price, current_stock, reorder_threshold, last_sold_at, imported_unsold_days, imported_aging_recorded_at, baseline_stock_at, recovery_tip, is_sample_data, is_active, created_at, updated_at, aging_source, effective_unsold_days, product_classification, stock_unit_code, pos_eligible'

function mapProductRow(row: ProductWithAgingRow): ProductRecord {
  return {
    id: row.id,
    businessId: row.business_id,
    sku: row.sku,
    productName: row.product_name,
    category: row.category,
    unitLabel: row.unit_label,
    productClassification: row.product_classification ?? 'trading_product',
    stockUnitCode: row.stock_unit_code ?? null,
    posEligible: row.pos_eligible ?? true,
    unitCost: Number(row.unit_cost),
    sellingPrice: Number(row.selling_price),
    currentStock: Number(row.current_stock),
    reorderThreshold: row.reorder_threshold ?? undefined,
    unsoldDays: Number(row.effective_unsold_days ?? 0),
    recoveryTip: row.recovery_tip ?? undefined,
    isActive: row.is_active,
    isSampleData: row.is_sample_data,
    agingSource: row.aging_source,
    lastSoldAt: row.last_sold_at,
    importedUnsoldDays: row.imported_unsold_days,
    importedAgingRecordedAt: row.imported_aging_recorded_at,
    baselineStockAt: row.baseline_stock_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

/** Another save held the rows for too long, or the two blocked each other. */
const BUSY_CODES = new Set(['55P03', '40P01', '40001'])

export const UNCONFIRMED_DETAILS_MESSAGE =
  'The connection was lost, so we could not confirm whether this change was saved. Check the product before you try again.'

export const UNCONFIRMED_SAVE_MESSAGE =
  'We could not confirm whether this was saved. Try again without changing anything; it will not be saved twice. Before entering anything different, check the product and its stock history.'

function errorText(error: unknown, field: 'code' | 'hint'): string {
  if (!error || typeof error !== 'object') return ''
  const value = (error as Record<string, unknown>)[field]
  return typeof value === 'string' ? value : ''
}

/**
 * A database or API error code means the server answered and saved nothing.
 * Without one the response was lost, so the save may have gone through. Codes 08*,
 * 40003 and PGRST001 say that the server lost its own database connection.
 */
export function isOutcomeUnknown(error: unknown): boolean {
  const code = errorText(error, 'code')
  return (
    !/^([0-9A-Z]{5}|PGRST\w+)$/.test(code) ||
    /^(08.{3}|40003|PGRST001)$/.test(code)
  )
}

/** For saves sent with a request key, which are safe to repeat unchanged. */
function mapKeyedSaveError(error: unknown): { error: string; unconfirmed: boolean } {
  if (isOutcomeUnknown(error)) {
    return { error: UNCONFIRMED_SAVE_MESSAGE, unconfirmed: true }
  }
  return { error: mapInventorySupabaseError(error), unconfirmed: false }
}

export function mapInventorySupabaseError(error: unknown): string {
  if (!error || typeof error !== 'object') {
    return 'An unexpected inventory database error occurred.'
  }

  const record = error as { code?: unknown; message?: unknown }
  const code = typeof record.code === 'string' ? record.code : ''
  const message = typeof record.message === 'string' ? record.message : ''
  const lower = message.toLowerCase()

  if (BUSY_CODES.has(code)) {
    return 'Another change to this inventory is being saved right now. Wait a moment and try again.'
  }
  if (errorText(error, 'hint') === 'idempotency_key_conflict') {
    return 'An earlier attempt was already saved with different details. Close this form and check the product and its stock history.'
  }
  if (code === '42501') {
    return message || 'You do not have permission to modify this inventory record.'
  }
  if (code === '23505') {
    return message || 'Duplicate SKU detected within this business inventory.'
  }
  if (code === '22023') {
    return message || 'Invalid inventory value or precision.'
  }
  if (
    code === '42P01' ||
    lower.includes('does not exist') ||
    lower.includes('schema cache')
  ) {
    return 'Stage 7B inventory tables or RPCs are not available in Supabase yet.'
  }
  if (lower.includes('failed to fetch') || lower.includes('network')) {
    return 'Network error reaching Supabase. Check your connection and try again.'
  }

  return message || 'Failed to complete inventory operation.'
}

/** Rows requested per page. */
export const INVENTORY_PAGE_SIZE = 1000

/**
 * Reads every page until an empty one, so a server row limit cannot cut the
 * list short without notice (same approach as fetchPosCatalog). `readPage` must
 * use a fixed order that ends with id. A failed or unreadable page, or a row
 * seen twice because the list changed between pages, fails the whole read:
 * rows are returned only when the list is complete.
 */
export async function readAllInventoryRows<T extends { readonly id: string }>(
  readPage: (
    from: number,
    to: number,
  ) => PromiseLike<{ readonly data: unknown; readonly error: unknown }>,
): Promise<{ rows: T[]; error: unknown }> {
  const rows: T[] = []
  const seen = new Set<string>()

  for (;;) {
    const { data, error } = await readPage(
      rows.length,
      rows.length + INVENTORY_PAGE_SIZE - 1,
    )
    if (error) return { rows: [], error }
    if (!Array.isArray(data)) {
      return {
        rows: [],
        error: { message: 'Records could not be loaded reliably. Try again.' },
      }
    }
    if (data.length === 0) return { rows, error: null }

    for (const row of data as T[]) {
      if (seen.has(row.id)) {
        return {
          rows: [],
          error: { message: 'Records changed while loading. Try again.' },
        }
      }
      seen.add(row.id)
      rows.push(row)
    }
  }
}

export async function fetchBusinessProducts(businessId: string): Promise<{
  products: readonly ProductRecord[]
  error: string | null
}> {
  const client = supabase
    if (!client) {
    return {
      products: [],
      error: 'Supabase client is not configured.',
    }
  }

  try {
    const { rows, error } = await readAllInventoryRows<ProductWithAgingRow>(
      (from, to) =>
        client
          .from('v_products_with_aging')
          .select(PRODUCT_AGING_COLUMNS)
          .eq('business_id', businessId)
          .order('product_name', { ascending: true })
          .order('id', { ascending: true })
          .range(from, to),
    )

    if (error) {
      return {
        products: [],
        error: mapInventorySupabaseError(error),
      }
    }

    return {
      products: rows.map(mapProductRow),
      error: null,
    }
  } catch (err: unknown) {
    return {
      products: [],
      error: mapInventorySupabaseError(err),
    }
  }
}

export async function importInventoryBatchRpc(params: {
  businessId: string
  items: readonly BatchImportItemPayload[]
  existingPolicy: ExistingSkuPolicy
  isSampleData?: boolean
  requestKey: string
}): Promise<{
  result: ImportCommitResult | null
  error: string | null
  /** The response was lost: the import may have been saved. */
  unconfirmed?: boolean
}> {
  const client = supabase
  if (!client) {
    return { result: null, error: 'Supabase client is not configured.' }
  }

  if (params.items.length < 1) {
    return { result: null, error: 'At least 1 valid product is required.' }
  }

  if (params.items.length > MAX_IMPORT_BATCH_ROWS) {
    return {
      result: null,
      error: `Import batch exceeds the ${MAX_IMPORT_BATCH_ROWS}-row per-transaction limit. Split the file into smaller batches.`,
    }
  }

  const rpcItems = params.items.map((item) => ({
    sku: item.sku.trim().toUpperCase(),
    productName: item.productName.trim(),
    category: item.category.trim(),
    unitLabel: item.unitLabel.trim() || 'units',
    ...(item.productClassification ? { productClassification: item.productClassification } : {}),
    unitCost: item.unitCost,
    sellingPrice: item.sellingPrice,
    currentStock: item.currentStock,
    ...(item.reorderThreshold !== undefined
      ? { reorderThreshold: item.reorderThreshold }
      : {}),
    ...(item.hasExplicitUnsoldDays
      ? { unsoldDays: item.unsoldDays }
      : {}),
    ...(item.recoveryTip?.trim()
      ? { recoveryTip: item.recoveryTip.trim() }
      : {}),
  }))

  try {
    const { data, error } = await client.rpc('import_inventory_batch_v2', {
      p_business_id: params.businessId,
      p_idempotency_key: params.requestKey,
      p_items: rpcItems,
      p_existing_policy: params.existingPolicy,
      p_is_sample_data: Boolean(params.isSampleData),
    })

    if (error) {
      return { result: null, ...mapKeyedSaveError(error) }
    }

    const parsed = (data ?? {}) as ImportBatchRpcResponse
    return {
      result: {
        batchId: parsed.batch_id,
        addedCount: Number(parsed.added_count ?? 0),
        updatedCount: Number(parsed.updated_count ?? 0),
        skippedCount: Number(parsed.skipped_count ?? 0),
        invalidCount: 0,
      },
      error: null,
    }
  } catch (err: unknown) {
    return { result: null, ...mapKeyedSaveError(err) }
  }
}

export async function createProductViaBatchRpc(
  businessId: string,
  payload: ValidatedProductCreatePayload,
  requestKey: string,
): Promise<{ error: string | null; unconfirmed?: boolean }> {
  const { result, error, unconfirmed } = await importInventoryBatchRpc({
    businessId,
    requestKey,
    existingPolicy: 'skip',
    isSampleData: false,
    items: [
      {
        sku: payload.sku,
        ...(payload.productClassification ? { productClassification: payload.productClassification } : {}),
        productName: payload.productName,
        category: payload.category,
        unitLabel: payload.unitLabel,
        unitCost: payload.unitCost,
        sellingPrice: payload.sellingPrice,
        currentStock: payload.initialStock,
        reorderThreshold: payload.reorderThreshold,
        unsoldDays: 0,
        hasExplicitUnsoldDays: false,
        recoveryTip: payload.recoveryTip,
      },
    ],
  })

  if (error) {
    return { error, unconfirmed }
  }

  if (result && result.addedCount === 0 && result.skippedCount > 0) {
    return {
      error: `SKU "${payload.sku}" already exists in your store (active or archived). Open or reactivate that SKU instead.`,
    }
  }

  return { error: null }
}

/** Records the reason and the cost history; the only way the app changes a cost. */
export async function updateProductUnitCostRpc(params: {
  productId: string
  unitCost: number
  reason: string
  requestKey: string
}): Promise<{ error: string | null; unconfirmed: boolean }> {
  const client = supabase
  if (!client) {
    return { error: 'Supabase client is not configured.', unconfirmed: false }
  }

  try {
    const { error } = await client.rpc('update_product_unit_cost', {
      p_product_id: params.productId,
      p_idempotency_key: params.requestKey,
      p_new_unit_cost: params.unitCost,
      p_reason: params.reason,
    })
    // cost_unchanged: the product already has this cost, for example because it
    // was changed in another tab. Nothing is left to do.
    if (error && errorText(error, 'hint') !== 'cost_unchanged') {
      return mapKeyedSaveError(error)
    }
    return { error: null, unconfirmed: false }
  } catch (err: unknown) {
    return mapKeyedSaveError(err)
  }
}

export interface ProductUpdateResult {
  readonly error: string | null
  /** 'unconfirmed': the response was lost, so the new cost may have been saved. */
  readonly costState: 'unchanged' | 'saved' | 'unconfirmed'
  /** 'not_sent': the cost was not confirmed, so the other details were held back. */
  readonly detailsState: 'saved' | 'not_saved' | 'unconfirmed' | 'not_sent'
}

/**
 * A new cost and the other details are two separate saves. The cost goes first:
 * if it fails, nothing else is sent. Nothing is ever repeated automatically; see
 * confirmProductUpdate() for what happens when a response is lost.
 */
export async function updateProductMetadata(
  businessId: string,
  productId: string,
  payload: ValidatedProductUpdatePayload,
  requestKey: string,
): Promise<ProductUpdateResult> {
  let costState: ProductUpdateResult['costState'] = 'unchanged'
  if (payload.costChange) {
    const cost = await updateProductUnitCostRpc({
      productId,
      ...payload.costChange,
      requestKey,
    })
    if (cost.error !== null) {
      return {
        error: cost.error,
        costState: cost.unconfirmed ? 'unconfirmed' : 'unchanged',
        detailsState: 'not_sent',
      }
    }
    costState = 'saved'
  }

  const details = await updateProductDetails(businessId, productId, payload)
  if (details.unconfirmed) {
    return {
      error: UNCONFIRMED_DETAILS_MESSAGE,
      costState,
      detailsState: 'unconfirmed',
    }
  }
  return {
    error:
      details.error !== null && costState === 'saved'
        ? `The new unit cost was saved, but the other details were not. ${details.error}`
        : details.error,
    costState,
    detailsState: details.error === null ? 'saved' : 'not_saved',
  }
}

/** For a change without a request key: it either answers, or the outcome is open. */
function mapPlainSaveError(error: unknown): { error: string; unconfirmed: boolean } {
  return isOutcomeUnknown(error)
    ? { error: UNCONFIRMED_DETAILS_MESSAGE, unconfirmed: true }
    : { error: mapInventorySupabaseError(error), unconfirmed: false }
}

async function updateProductDetails(
  businessId: string,
  productId: string,
  payload: ValidatedProductUpdatePayload,
): Promise<{ error: string | null; unconfirmed: boolean }> {
  const client = supabase
  if (!client) {
    return { error: 'Supabase client is not configured.', unconfirmed: false }
  }

  try {
    if (payload.productClassification) {
      const { error } = await client.rpc('configure_inventory_product', {
        p_product_id: productId,
        p_classification: payload.productClassification,
        p_stock_unit_label: payload.unitLabel,
      })
      if (error) return mapPlainSaveError(error)
    }
    // Only metadata columns granted by 002_stage7b_business_inventory.sql;
    // current_stock, sku and unit_cost are intentionally omitted.
    const { error } = await client
      .from('products')
      .update({
        product_name: payload.productName,
        category: payload.category,
        ...(payload.productClassification ? {} : { unit_label: payload.unitLabel }),
        selling_price: payload.sellingPrice,
        reorder_threshold: payload.reorderThreshold,
        recovery_tip: payload.recoveryTip,
      })
      .eq('id', productId)
      .eq('business_id', businessId)
      .select('id')
      .single()

    if (error) {
      const failure = mapPlainSaveError(error)
      return payload.productClassification
        ? { ...failure, error: `Classification/stock unit was saved. Other details: ${failure.error}` }
        : failure
    }

    return { error: null, unconfirmed: false }
  } catch (err: unknown) {
    return mapPlainSaveError(err)
  }
}

export async function setProductActiveState(
  businessId: string,
  productId: string,
  isActive: boolean,
): Promise<{ error: string | null; unconfirmed: boolean }> {
  const client = supabase
  if (!client) {
    return { error: 'Supabase client is not configured.', unconfirmed: false }
  }

  try {
    const { error } = await client
      .from('products')
      .update({ is_active: isActive })
      .eq('id', productId)
      .eq('business_id', businessId)
      .select('id')
      .single()

    if (error) {
      return mapPlainSaveError(error)
    }

    return { error: null, unconfirmed: false }
  } catch (err: unknown) {
    return mapPlainSaveError(err)
  }
}

export async function adjustProductStockRpc(params: {
  productId: string
  quantityDelta: number
  movementType: StockMovementType
  note: string | null
  requestKey: string
}): Promise<{
  data: AdjustStockRpcResponse | null
  error: string | null
  /** The response was lost: the adjustment may have been saved. */
  unconfirmed?: boolean
}> {
  const client = supabase
  if (!client) {
    return { data: null, error: 'Supabase client is not configured.' }
  }

  try {
    const { data, error } = await client.rpc('adjust_inventory_stock_v2', {
      p_idempotency_key: params.requestKey,
      p_product_id: params.productId,
      p_quantity_delta: params.quantityDelta,
      p_movement_type: params.movementType,
      p_note: params.note,
    })

    if (error) {
      return { data: null, ...mapKeyedSaveError(error) }
    }

    return {
      data: (data ?? null) as AdjustStockRpcResponse | null,
      error: null,
    }
  } catch (err: unknown) {
    return { data: null, ...mapKeyedSaveError(err) }
  }
}

export async function loadSampleInventoryRpc(
  businessId: string,
  requestKey: string,
): Promise<{
  result: ImportCommitResult | null
  error: string | null
  unconfirmed?: boolean
}> {
  const sampleItems: readonly BatchImportItemPayload[] =
    INITIAL_INVENTORY_ITEMS.map((item) => ({
      ...item,
      hasExplicitUnsoldDays: true,
    }))

  return importInventoryBatchRpc({
    businessId,
    items: sampleItems,
    existingPolicy: 'skip',
    isSampleData: true,
    requestKey,
  })
}
