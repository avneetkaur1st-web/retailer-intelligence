// Stage 9 Phase 5: product catalogue for the POS checkout page.
//
// A focused, read-only product list for the selected business:
//   - one table (products), the signed-in user's client (row-level security
//     applies), and an explicit business_id filter on every request;
//   - active products only (filtered by the query and again here);
//   - ordered by product name, then id, so the order is stable;
//   - no reorder-queue or aging query (unlike useBusinessInventory).
//
// Prices are catalogue data for cart estimates only. They are kept exactly as
// returned and parsed once, by posCart.estimateCart. record_sale prices every
// line from the database at checkout; its amounts are the only real ones.
//
// The full list is read in pages until an empty page, so a server row limit
// cannot cut it short without notice. A row from another business, a
// malformed row or a product seen twice fails the whole load: nothing from
// such a response is shown.
//
// As with the Phase 4 hooks, the logic is a plain controller (testable in
// Node) and the hook is a thin useSyncExternalStore wrapper.

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { ProductRecord } from '../types/inventory.ts'
import type { QuantityMilli } from '../types/sales.ts'
import type { PostgrestResponseLike } from '../services/salesService.ts'
import { MAX_QUANTITY_MILLI, parseDecimalToMinorUnits } from '../utils/money.ts'
import { isUuid } from '../utils/saleValidation.ts'

// ---------------------------------------------------------------------------
// Read-only client interface
// ---------------------------------------------------------------------------

/** The PostgREST methods the catalogue query uses (no write methods). */
export interface PosCatalogQuery extends PromiseLike<PostgrestResponseLike> {
  eq(column: string, value: string | boolean): PosCatalogQuery
  order(column: string, options: { ascending: boolean }): PosCatalogQuery
  range(from: number, to: number): PosCatalogQuery
}

export interface PosCatalogClient {
  from(table: 'products'): { select(columns: string): PosCatalogQuery }
}

/** Adapts the app's Supabase client (or null when it is not configured). */
export function asPosCatalogClient(client: SupabaseClient | null): PosCatalogClient | null {
  return client as unknown as PosCatalogClient | null
}

export const POS_CATALOG_COLUMNS =
  'id, business_id, sku, product_name, category, unit_label, selling_price, current_stock, is_active, pos_eligible'

/** Rows requested per page. */
export const POS_CATALOG_PAGE_SIZE = 1000

/** A larger catalogue is refused rather than shown in part. */
export const MAX_POS_CATALOG_PRODUCTS = 20_000

// ---------------------------------------------------------------------------
// Products
// ---------------------------------------------------------------------------

/** One sellable product, as the POS shows it. Field names follow ProductRecord. */
export interface PosCatalogProduct {
  readonly id: ProductRecord['id']
  readonly businessId: ProductRecord['businessId']
  readonly sku: ProductRecord['sku']
  readonly productName: ProductRecord['productName']
  readonly category: ProductRecord['category']
  readonly unitLabel: ProductRecord['unitLabel']
  /**
   * Catalogue selling price exactly as returned (null if it was not a number
   * or decimal text). For estimates only; never sent to checkout.
   */
  readonly catalogPrice: number | string | null
  /** Stock when the list was read, in thousandths; null if unreadable. A hint only. */
  readonly stockMilli: QuantityMilli | null
}

type RowResult =
  | { readonly kind: 'product'; readonly product: PosCatalogProduct }
  | { readonly kind: 'inactive' }
  | { readonly kind: 'malformed' }

function nonEmptyText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

/** Validates one row. A row from another business is malformed. */
export function parseCatalogRow(row: unknown, businessId: string): RowResult {
  if (typeof row !== 'object' || row === null) return { kind: 'malformed' }
  const r = row as Record<string, unknown>
  if (typeof r.id !== 'string' || !isUuid(r.id)) return { kind: 'malformed' }
  if (typeof r.business_id !== 'string' || r.business_id.toLowerCase() !== businessId) return { kind: 'malformed' }
  if (typeof r.is_active !== 'boolean') return { kind: 'malformed' }
  if (!nonEmptyText(r.sku) || !nonEmptyText(r.product_name)) return { kind: 'malformed' }
  if (typeof r.category !== 'string' || typeof r.unit_label !== 'string') return { kind: 'malformed' }
  if (!r.is_active || r.pos_eligible === false) return { kind: 'inactive' }

  const price = r.selling_price
  const stock = r.current_stock
  let stockMilli: QuantityMilli | null = null
  if (typeof stock === 'number' || typeof stock === 'string') {
    const parsed = parseDecimalToMinorUnits(stock, 3, MAX_QUANTITY_MILLI)
    stockMilli = parsed.ok ? parsed.value : null
  }

  return {
    kind: 'product',
    product: {
      id: r.id.toLowerCase(),
      businessId,
      sku: r.sku,
      productName: r.product_name,
      category: r.category,
      unitLabel: r.unit_label,
      catalogPrice: typeof price === 'number' || typeof price === 'string' ? price : null,
      stockMilli,
    },
  }
}

export type CatalogLoadFailure = 'query_failed' | 'malformed' | 'changed_during_load' | 'too_many'

export type CatalogLoadResult =
  | { readonly ok: true; readonly products: readonly PosCatalogProduct[] }
  | { readonly ok: false; readonly reason: CatalogLoadFailure }

/**
 * Reads every active product of one business, page by page. `isCurrent` is
 * checked after each page; when it returns false the load stops early (the
 * result is then discarded by the caller).
 */
export async function fetchPosCatalog(
  client: PosCatalogClient,
  businessId: string,
  options: { readonly pageSize?: number; readonly isCurrent?: () => boolean } = {},
): Promise<CatalogLoadResult> {
  const pageSize = options.pageSize ?? POS_CATALOG_PAGE_SIZE
  const isCurrent = options.isCurrent ?? (() => true)
  const products: PosCatalogProduct[] = []
  const seen = new Set<string>()
  let offset = 0

  for (;;) {
    let response: PostgrestResponseLike
    try {
      response = await client
        .from('products')
        .select(POS_CATALOG_COLUMNS)
        .eq('business_id', businessId)
        .eq('is_active', true)
        .eq('pos_eligible', true)
        .order('product_name', { ascending: true })
        .order('id', { ascending: true })
        .range(offset, offset + pageSize - 1)
    } catch {
      return { ok: false, reason: 'query_failed' }
    }
    if (!isCurrent()) return { ok: false, reason: 'query_failed' }
    if (response.error) return { ok: false, reason: 'query_failed' }
    if (!Array.isArray(response.data) || response.data.length > pageSize) return { ok: false, reason: 'malformed' }

    const rows: readonly unknown[] = response.data
    if (rows.length === 0) return { ok: true, products }

    for (const row of rows) {
      const parsed = parseCatalogRow(row, businessId)
      if (parsed.kind === 'malformed') return { ok: false, reason: 'malformed' }
      if (parsed.kind === 'inactive') continue
      // Offset paging over a list that changed between pages can repeat a row.
      if (seen.has(parsed.product.id)) return { ok: false, reason: 'changed_during_load' }
      seen.add(parsed.product.id)
      products.push(parsed.product)
    }
    offset += rows.length
    if (offset > MAX_POS_CATALOG_PRODUCTS) return { ok: false, reason: 'too_many' }
  }
}

// ---------------------------------------------------------------------------
// Search and price lookup (pure)
// ---------------------------------------------------------------------------

function normalizeSearch(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-IN')
}

/**
 * Products whose name or SKU contains every word of `query` (case-insensitive),
 * in catalogue order. An empty query returns every product.
 */
export function searchCatalog(products: readonly PosCatalogProduct[], query: string): readonly PosCatalogProduct[] {
  const words = normalizeSearch(typeof query === 'string' ? query : '').split(' ').filter((w) => w !== '')
  if (words.length === 0) return products
  return products.filter((product) => {
    const name = normalizeSearch(product.productName)
    const sku = normalizeSearch(product.sku)
    return words.every((word) => name.includes(word) || sku.includes(word))
  })
}

/**
 * A price lookup for posCart.estimateCart. A product that is not in this
 * catalogue (for example made inactive since it was added to the cart) has
 * no price, so its estimate is reported as unavailable.
 */
export function catalogPriceLookup(products: readonly PosCatalogProduct[]): (productId: string) => number | string | null | undefined {
  const byId = new Map(products.map((product) => [product.id, product.catalogPrice]))
  return (productId) => byId.get(typeof productId === 'string' ? productId.toLowerCase() : '')
}

// ---------------------------------------------------------------------------
// Controller
// ---------------------------------------------------------------------------

export type PosCatalogStatus =
  /** No business selected, or the connection is not configured. */
  | 'unavailable'
  /** First load for this business; nothing is shown yet. */
  | 'loading'
  /** The list is current. */
  | 'loaded'
  /** The list is current and the business has no active products. */
  | 'empty'
  /** Reloading; the previous list is shown and is not yet confirmed current. */
  | 'refreshing'
  /** A reload failed; the previous list is shown and may be out of date. */
  | 'stale'
  /** The first load failed; nothing is shown. */
  | 'error'

export interface PosCatalogSnapshot {
  readonly status: PosCatalogStatus
  /** The business the products belong to (lower-case), or null. */
  readonly businessId: string | null
  readonly products: readonly PosCatalogProduct[]
  /** true only for 'loaded' and 'empty': the list was just read successfully. */
  readonly isCurrent: boolean
  /** Customer-safe message; never database text. */
  readonly message: string | null
}

export const CATALOG_MESSAGES = {
  no_business: 'Select a store to see its products.',
  not_configured: 'Products cannot be loaded because the connection is not configured.',
  load_failed: 'Products could not be loaded. Try again.',
  malformed: 'Products could not be loaded reliably. Try again.',
  changed_during_load: 'Products changed while loading. Try again.',
  too_many: 'This store has too many products to show here.',
  refresh_failed: 'Products could not be refreshed. Prices and stock shown may be out of date.',
} as const

const FAILURE_MESSAGE: Record<CatalogLoadFailure, string> = {
  query_failed: CATALOG_MESSAGES.load_failed,
  malformed: CATALOG_MESSAGES.malformed,
  changed_during_load: CATALOG_MESSAGES.changed_during_load,
  too_many: CATALOG_MESSAGES.too_many,
}

export interface PosCatalogDeps {
  readonly client: PosCatalogClient | null
  readonly pageSize?: number
}

export interface PosCatalogController {
  getSnapshot(): PosCatalogSnapshot
  subscribe(listener: () => void): () => void
  /** Switches business: clears the list at once and loads the new one. */
  setBusiness(businessId: string | null): void
  /**
   * Reloads the current business (e.g. after a sale). Resolves true when the
   * list is now current, false otherwise (failed, superseded or unavailable).
   */
  reload(): Promise<boolean>
}

const EMPTY: readonly PosCatalogProduct[] = []

function normalizeBusinessId(businessId: string | null): string | null {
  return typeof businessId === 'string' && isUuid(businessId) ? businessId.toLowerCase() : null
}

export function createPosCatalogController(deps: PosCatalogDeps, initialBusinessId: string | null = null): PosCatalogController {
  const listeners = new Set<() => void>()
  let generation = 0
  let snapshot: PosCatalogSnapshot = { status: 'unavailable', businessId: null, products: EMPTY, isCurrent: false, message: CATALOG_MESSAGES.no_business }
  /** The raw business id last passed in, to ignore repeated identical calls. */
  let requested: string | null | undefined

  function publish(next: PosCatalogSnapshot): void {
    snapshot = next
    for (const listener of [...listeners]) listener()
  }

  async function load(gen: number, businessId: string): Promise<boolean> {
    const client = deps.client
    if (client === null) return false
    const result = await fetchPosCatalog(client, businessId, {
      pageSize: deps.pageSize,
      isCurrent: () => gen === generation,
    })
    if (gen !== generation) return false

    if (result.ok) {
      publish({
        status: result.products.length === 0 ? 'empty' : 'loaded',
        businessId,
        products: result.products,
        isCurrent: true,
        message: null,
      })
      return true
    }
    if (snapshot.status === 'refreshing') {
      // Keep the previous list visible, but never as current.
      publish({ ...snapshot, status: 'stale', isCurrent: false, message: CATALOG_MESSAGES.refresh_failed })
    } else {
      publish({ status: 'error', businessId, products: EMPTY, isCurrent: false, message: FAILURE_MESSAGE[result.reason] })
    }
    return false
  }

  function start(businessId: string | null): Promise<boolean> {
    generation += 1
    const gen = generation
    if (businessId === null) {
      publish({ status: 'unavailable', businessId: null, products: EMPTY, isCurrent: false, message: CATALOG_MESSAGES.no_business })
      return Promise.resolve(false)
    }
    if (deps.client === null) {
      publish({ status: 'unavailable', businessId, products: EMPTY, isCurrent: false, message: CATALOG_MESSAGES.not_configured })
      return Promise.resolve(false)
    }
    const sameBusiness = snapshot.businessId === businessId
    const hasList = sameBusiness && (snapshot.status === 'loaded' || snapshot.status === 'empty' || snapshot.status === 'refreshing' || snapshot.status === 'stale')
    publish(
      hasList
        ? { ...snapshot, status: 'refreshing', isCurrent: false, message: null }
        : { status: 'loading', businessId, products: EMPTY, isCurrent: false, message: null },
    )
    return load(gen, businessId)
  }

  const controller: PosCatalogController = {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    setBusiness(businessId) {
      if (requested !== undefined && businessId === requested) return
      requested = businessId
      void start(normalizeBusinessId(businessId))
    },
    reload() {
      if (snapshot.businessId === null || deps.client === null) return Promise.resolve(false)
      return start(snapshot.businessId)
    },
  }

  if (initialBusinessId !== null) {
    // Show 'loading' from the first render; the effect starts the request.
    const id = normalizeBusinessId(initialBusinessId)
    if (id !== null && deps.client !== null) {
      snapshot = { status: 'loading', businessId: id, products: EMPTY, isCurrent: false, message: null }
    }
  }
  return controller
}

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

export interface UsePosCatalogResult extends PosCatalogSnapshot {
  readonly reload: PosCatalogController['reload']
  /** searchCatalog over the current list. */
  readonly search: (query: string) => readonly PosCatalogProduct[]
  /** catalogPriceLookup over the current list, for posCart.estimateCart. */
  readonly priceOf: (productId: string) => number | string | null | undefined
}

/**
 * Active products of the selected business for the POS. `deps` must be
 * stable for the component's lifetime (the first value is used); pass
 * { client: asPosCatalogClient(supabase) }.
 */
export function usePosCatalog(businessId: string | null, deps: PosCatalogDeps): UsePosCatalogResult {
  const [controller] = useState(() => createPosCatalogController(deps, businessId))
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)

  useEffect(() => {
    controller.setBusiness(businessId)
  }, [controller, businessId])

  const products = snapshot.products
  const priceOf = useMemo(() => catalogPriceLookup(products), [products])
  const search = useMemo(() => (query: string) => searchCatalog(products, query), [products])

  return { ...snapshot, reload: controller.reload, search, priceOf }
}
