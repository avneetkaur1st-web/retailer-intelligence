// Stage 9 sales history: newest-first, cursor-paginated list of the current
// business's sales, with filters and a detail view.
//
// Reads only, through the signed-in user's client (row-level security applies)
// and always with an explicit business_id filter. Nothing here writes to the
// database or touches the pending-checkout store.
//
// Rows are validated with the sales service's parseSaleRow and details come
// from getSaleDetail, so validation is not duplicated. Money stays in exact
// bigint paise. A failed or malformed page is never presented as the end of
// the history: the list is marked incomplete and the page can be retried.
//
// As with useCheckout, the logic is a plain controller (testable in Node) and
// the hook is a thin useSyncExternalStore wrapper.

import { useEffect, useState, useSyncExternalStore } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { PaymentMethod, PaymentStatus, SaleItemRecord, SaleRecord, SalesCursor } from '../types/sales.ts'
import { PAYMENT_METHODS, PAYMENT_STATUSES } from '../types/sales.ts'
import {
  SALE_SELECT_COLUMNS,
  SALE_TOTALS_SELECT_COLUMNS,
  getSaleDetail,
  parseSaleRow,
  type PostgrestResponseLike,
  type SalesClient,
} from '../services/salesService.ts'
import { countCodePoints, isUuid } from '../utils/saleValidation.ts'

// ---------------------------------------------------------------------------
// Read-only client interface for the list query
// ---------------------------------------------------------------------------

/** The PostgREST filter methods the list query uses (no write methods). */
export interface SalesHistoryQuery extends PromiseLike<PostgrestResponseLike> {
  eq(column: string, value: string): SalesHistoryQuery
  gte(column: string, value: string): SalesHistoryQuery
  lt(column: string, value: string): SalesHistoryQuery
  ilike(column: string, pattern: string): SalesHistoryQuery
  or(filters: string): SalesHistoryQuery
  order(column: string, options: { ascending: boolean }): SalesHistoryQuery
  limit(count: number): SalesHistoryQuery
}

export interface SalesHistoryListClient {
  from(table: 'sales'): { select(columns: string): SalesHistoryQuery }
}

/** The list query plus getSaleDetail's reads. */
export type SalesHistoryClient = SalesHistoryListClient & SalesClient

/** Adapts the app's Supabase client (or null when it is not configured). */
export function asSalesHistoryClient(client: SupabaseClient | null): SalesHistoryClient | null {
  return client as unknown as SalesHistoryClient | null
}

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------

export interface SalesHistoryFilters {
  /** Inclusive lower bound, ISO-8601 with a time zone. */
  readonly from?: string | null
  /** Exclusive upper bound, ISO-8601 with a time zone. */
  readonly to?: string | null
  readonly paymentMethod?: PaymentMethod | null
  readonly paymentStatus?: PaymentStatus | null
  /**
   * invoice: "INV-000012", "000012" or "12" (exact invoice number).
   * customer: part of the customer name (case-insensitive).
   */
  readonly search?: { readonly kind: 'invoice' | 'customer'; readonly text: string } | null
}

export interface NormalizedFilters {
  readonly from: string | null
  readonly to: string | null
  readonly paymentMethod: PaymentMethod | null
  readonly paymentStatus: PaymentStatus | null
  readonly invoiceSeq: number | null
  /** Escaped ILIKE pattern, e.g. "%ram%". */
  readonly customerPattern: string | null
  /** Set when the search also means bills with no customer name. */
  readonly includeWalkIn?: true
}

export type FilterProblem =
  | 'invalid_from'
  | 'invalid_to'
  | 'empty_range'
  | 'invalid_payment_method'
  | 'invalid_payment_status'
  | 'invalid_invoice'
  | 'invalid_search'

export const FILTER_MESSAGES: Readonly<Record<FilterProblem, string>> = {
  invalid_from: 'The start date is not valid.',
  invalid_to: 'The end date is not valid.',
  empty_range: 'The start date must be before the end date.',
  invalid_payment_method: 'Choose a valid payment method.',
  invalid_payment_status: 'Choose a valid payment status.',
  invalid_invoice: 'Enter an invoice number such as INV-000012.',
  invalid_search: 'Search text must be 1 to 120 characters without * or control characters.',
}

const TIMESTAMP_RE = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/
const MAX_SEARCH_LENGTH = 120

/**
 * Orders timestamps exactly, including microseconds that a JS Date would
 * drop: nanoseconds since the epoch as a bigint; null when not a timestamp.
 */
export function timestampNanos(value: string): bigint | null {
  const match = TIMESTAMP_RE.exec(value)
  if (match === null) return null
  const ms = Date.parse(`${match[1]}${match[3] === 'Z' ? 'Z' : match[3]}`)
  if (!Number.isFinite(ms)) return null
  const fraction = BigInt((match[2] ?? '').padEnd(9, '0'))
  return BigInt(ms) * 1_000_000n + fraction
}

function hasControlCharacter(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code < 0x20 || code === 0x7f) return true
  }
  return false
}

/** Escapes LIKE wildcards so customer text is matched literally. */
function likeLiteral(text: string): string {
  return text.replace(/[\\%_]/g, (ch) => `\\${ch}`)
}

/** What bills without a customer name are called on screen. */
export const WALK_IN_LABEL = 'Walk-in customer'

/** "Walk", "walk in", "Walk-in customer": the start of that label. */
export function isWalkInSearch(text: string): boolean {
  const plain = (value: string) => value.toLowerCase().replace(/[^a-z]+/g, '')
  const typed = plain(text)
  return typed.length >= 4 && plain(WALK_IN_LABEL).startsWith(typed)
}

export function normalizeFilters(
  filters: SalesHistoryFilters,
): { readonly ok: true; readonly value: NormalizedFilters } | { readonly ok: false; readonly problems: readonly FilterProblem[] } {
  const problems: FilterProblem[] = []
  const from = filters.from ?? null
  const to = filters.to ?? null
  const fromNanos = from === null ? null : timestampNanos(from)
  const toNanos = to === null ? null : timestampNanos(to)
  if (from !== null && fromNanos === null) problems.push('invalid_from')
  if (to !== null && toNanos === null) problems.push('invalid_to')
  if (fromNanos !== null && toNanos !== null && fromNanos >= toNanos) problems.push('empty_range')

  const paymentMethod = filters.paymentMethod ?? null
  if (paymentMethod !== null && !(PAYMENT_METHODS as readonly string[]).includes(paymentMethod)) {
    problems.push('invalid_payment_method')
  }
  const paymentStatus = filters.paymentStatus ?? null
  if (paymentStatus !== null && !(PAYMENT_STATUSES as readonly string[]).includes(paymentStatus)) {
    problems.push('invalid_payment_status')
  }

  let invoiceSeq: number | null = null
  let customerPattern: string | null = null
  let includeWalkIn: true | undefined
  const search = filters.search ?? null
  if (search !== null) {
    const text = typeof search.text === 'string' ? search.text.trim() : ''
    if (search.kind === 'invoice') {
      const match = /^(?:INV-?)?(\d{1,15})$/i.exec(text)
      const seq = match === null ? NaN : Number(match[1])
      if (!Number.isSafeInteger(seq) || seq < 1) problems.push('invalid_invoice')
      else invoiceSeq = seq
    } else if (search.kind === 'customer') {
      // PostgREST also treats * as a wildcard, so it is refused, not escaped.
      if (text === '' || countCodePoints(text) > MAX_SEARCH_LENGTH || text.includes('*') || hasControlCharacter(text)) {
        problems.push('invalid_search')
      } else {
        customerPattern = `%${likeLiteral(text)}%`
        if (isWalkInSearch(text)) includeWalkIn = true
      }
    } else {
      problems.push('invalid_search')
    }
  }

  if (problems.length > 0) return { ok: false, problems }
  return { ok: true, value: { from, to, paymentMethod, paymentStatus, invoiceSeq, customerPattern, ...(includeWalkIn ? { includeWalkIn } : {}) } }
}

// ---------------------------------------------------------------------------
// One page
// ---------------------------------------------------------------------------

export const DEFAULT_PAGE_SIZE = 25
export const MAX_PAGE_SIZE = 100

export type PageResult =
  | { readonly ok: true; readonly sales: readonly SaleRecord[]; readonly nextCursor: SalesCursor | null }
  | { readonly ok: false; readonly reason: 'unavailable' | 'invalid_argument' | 'query_failed' | 'malformed'; readonly problem: string | null }

function cursorOf(sale: SaleRecord): SalesCursor {
  return { createdAt: sale.createdAt, id: sale.id }
}

/** true when a sorts strictly after b in (created_at DESC, id DESC) order. */
function isAfter(a: SalesCursor, b: SalesCursor): boolean {
  const ta = timestampNanos(a.createdAt)!
  const tb = timestampNanos(b.createdAt)!
  return ta < tb || (ta === tb && a.id < b.id)
}

function validCursor(cursor: SalesCursor): boolean {
  // Both values are placed inside a PostgREST or() filter, so only values
  // with a known safe shape are accepted (no quotes, commas or parentheses).
  return (
    typeof cursor.createdAt === 'string' &&
    timestampNanos(cursor.createdAt) !== null &&
    typeof cursor.id === 'string' &&
    isUuid(cursor.id) &&
    cursor.id === cursor.id.toLowerCase()
  )
}

/**
 * Reads one page, newest first: ORDER BY created_at DESC, id DESC. The next
 * page continues strictly after the cursor:
 *   created_at < c.created_at OR (created_at = c.created_at AND id < c.id)
 * One extra row is requested to learn whether another page exists.
 */
export async function fetchSalesPage(
  client: SalesHistoryListClient | null,
  businessId: string,
  filters: NormalizedFilters,
  cursor: SalesCursor | null,
  pageSize: number = DEFAULT_PAGE_SIZE,
  options: { readonly omitCustomer?: boolean } = {},
): Promise<PageResult> {
  if (client === null || typeof client?.from !== 'function') return { ok: false, reason: 'unavailable', problem: null }
  if (typeof businessId !== 'string' || !isUuid(businessId)) return { ok: false, reason: 'invalid_argument', problem: 'business' }
  if (cursor !== null && !validCursor(cursor)) return { ok: false, reason: 'invalid_argument', problem: 'cursor' }
  const size = Number.isInteger(pageSize) ? Math.min(Math.max(pageSize, 1), MAX_PAGE_SIZE) : DEFAULT_PAGE_SIZE
  const business = businessId.toLowerCase()

  let response: PostgrestResponseLike
  try {
    let query = client
      .from('sales')
      .select(options.omitCustomer ? SALE_TOTALS_SELECT_COLUMNS : SALE_SELECT_COLUMNS)
      .eq('business_id', business)
    if (filters.from !== null) query = query.gte('created_at', filters.from)
    if (filters.to !== null) query = query.lt('created_at', filters.to)
    if (filters.paymentMethod !== null) query = query.eq('payment_method', filters.paymentMethod)
    if (filters.paymentStatus !== null) query = query.eq('payment_status', filters.paymentStatus)
    if (filters.invoiceSeq !== null) query = query.eq('invoice_seq', String(filters.invoiceSeq))
    if (filters.customerPattern !== null) {
      // Walk-in bills store no name. Names containing the words still match.
      // isWalkInSearch allows only letters, spaces and punctuation, so strip
      // everything that means something inside an or() filter.
      query = filters.includeWalkIn
        ? query.or(`customer_name.is.null,customer_name.eq."",customer_name.ilike."*${filters.customerPattern.replace(/[^a-zA-Z -]/g, '')}*"`)
        : query.ilike('customer_name', filters.customerPattern)
    }
    if (cursor !== null) {
      const at = `"${cursor.createdAt}"`
      query = query.or(`created_at.lt.${at},and(created_at.eq.${at},id.lt.${cursor.id})`)
    }
    response = await query
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(size + 1)
  } catch {
    return { ok: false, reason: 'query_failed', problem: 'request threw' }
  }

  if (typeof response !== 'object' || response === null) return { ok: false, reason: 'query_failed', problem: 'no response' }
  if (response.error !== null && response.error !== undefined) return { ok: false, reason: 'query_failed', problem: 'error response' }
  if (!Array.isArray(response.data)) return { ok: false, reason: 'malformed', problem: 'data is not a list' }
  if (response.data.length > size + 1) return { ok: false, reason: 'malformed', problem: 'too many rows' }

  const sales: SaleRecord[] = []
  let previous = cursor
  for (const row of response.data) {
    const sale = parseSaleRow(row, business, { customerOmitted: options.omitCustomer })
    if (typeof sale === 'string') return { ok: false, reason: 'malformed', problem: sale }
    const position = cursorOf(sale)
    if (timestampNanos(position.createdAt) === null) return { ok: false, reason: 'malformed', problem: 'invalid created_at' }
    // Rows must arrive in strict order, after the cursor and without repeats.
    if (previous !== null && !isAfter(position, previous)) return { ok: false, reason: 'malformed', problem: 'rows out of order' }
    if (!matchesFilters(sale, filters)) return { ok: false, reason: 'malformed', problem: 'row outside the filters' }
    sales.push(sale)
    previous = position
  }

  const hasMore = sales.length > size
  const page = hasMore ? sales.slice(0, size) : sales
  return { ok: true, sales: page, nextCursor: hasMore ? cursorOf(page[page.length - 1]) : null }
}

/** Defence in depth: a returned row must satisfy the filters that were sent. */
function matchesFilters(sale: SaleRecord, filters: NormalizedFilters): boolean {
  const at = timestampNanos(sale.createdAt)!
  if (filters.from !== null && at < timestampNanos(filters.from)!) return false
  if (filters.to !== null && at >= timestampNanos(filters.to)!) return false
  if (filters.paymentMethod !== null && sale.paymentMethod !== filters.paymentMethod) return false
  if (filters.paymentStatus !== null && sale.paymentStatus !== filters.paymentStatus) return false
  if (filters.invoiceSeq !== null && sale.invoiceSeq !== filters.invoiceSeq) return false
  // A walk-in search asks for bills that have no name, so those belong here.
  if (filters.customerPattern !== null && sale.customerName === null && !filters.includeWalkIn) return false
  return true
}

// ---------------------------------------------------------------------------
// Controller
// ---------------------------------------------------------------------------

export type SalesHistoryStatus =
  /** No business selected, or no client configured. */
  | 'unavailable'
  /** The filters are invalid; nothing was loaded. */
  | 'invalid_filters'
  /** The first page is loading. */
  | 'loading'
  /** The first page loaded and there are no matching sales. */
  | 'empty'
  /** Every page requested so far loaded; see hasMore. */
  | 'loaded'
  /** Some sales are shown but a later page failed: the list is not complete. */
  | 'incomplete'
  /** The first page failed; nothing is shown. */
  | 'error'

export type SaleDetailView =
  | { readonly status: 'closed' }
  | { readonly status: 'loading'; readonly saleId: string }
  | { readonly status: 'loaded'; readonly saleId: string; readonly sale: SaleRecord; readonly items: readonly SaleItemRecord[] }
  | { readonly status: 'error'; readonly saleId: string; readonly message: string }

export interface SalesHistorySnapshot {
  readonly status: SalesHistoryStatus
  readonly businessId: string | null
  readonly sales: readonly SaleRecord[]
  /** More sales exist beyond those shown (or the last page must be retried). */
  readonly hasMore: boolean
  /** true only when every matching sale has been loaded without error. */
  readonly complete: boolean
  readonly loadingMore: boolean
  /** Customer-safe message; never database text. */
  readonly message: string | null
  readonly filterProblems: readonly FilterProblem[]
  readonly detail: SaleDetailView
}

export const HISTORY_MESSAGES = {
  no_business: 'Select a store to see its sales.',
  not_configured: 'Sales cannot be loaded because the connection is not configured.',
  first_page_failed: 'Sales could not be loaded. Try again.',
  first_page_malformed: 'Sales could not be loaded reliably. Try again.',
  later_page_failed: 'Some sales could not be loaded. The list below is not complete. Try loading more again.',
  later_page_malformed: 'Some sales could not be loaded reliably. The list below is not complete. Try loading more again.',
  invalid_filters: 'Check the filters and try again.',
} as const

export interface SalesHistoryDeps {
  readonly client: SalesHistoryClient | null
  readonly pageSize?: number
}

export interface SalesHistoryController {
  getSnapshot(): SalesHistorySnapshot
  subscribe(listener: () => void): () => void
  /** Switches business; reloads from the first page. */
  setBusiness(businessId: string | null): void
  /** Applies filters; reloads from the first page. Returns the problems, if any. */
  setFilters(filters: SalesHistoryFilters): readonly FilterProblem[]
  /** Reloads from the first page with the current filters. */
  refresh(): Promise<void>
  /** Loads the next page, or retries the page that failed. */
  loadMore(): Promise<void>
  openDetail(saleId: string): Promise<void>
  closeDetail(): void
}

const CLOSED: SaleDetailView = { status: 'closed' }
const NO_FILTERS: NormalizedFilters = {
  from: null,
  to: null,
  paymentMethod: null,
  paymentStatus: null,
  invoiceSeq: null,
  customerPattern: null,
}

export function createSalesHistoryController(deps: SalesHistoryDeps, initialBusinessId: string | null): SalesHistoryController {
  const listeners = new Set<() => void>()
  let business: string | null = typeof initialBusinessId === 'string' && isUuid(initialBusinessId) ? initialBusinessId.toLowerCase() : null
  let filters: NormalizedFilters = NO_FILTERS
  let filterProblems: readonly FilterProblem[] = []
  /** Bumped on every business or filter change and every reload. */
  let generation = 0
  let detailGeneration = 0
  let cursor: SalesCursor | null = null
  let started = false
  let snapshot: SalesHistorySnapshot = initialSnapshot()

  function initialSnapshot(): SalesHistorySnapshot {
    const unavailable = unavailableMessage()
    return {
      status: unavailable === null ? 'loading' : 'unavailable',
      businessId: business,
      sales: [],
      hasMore: false,
      complete: false,
      loadingMore: false,
      message: unavailable,
      filterProblems: [],
      detail: CLOSED,
    }
  }

  function unavailableMessage(): string | null {
    if (business === null) return HISTORY_MESSAGES.no_business
    if (deps.client === null) return HISTORY_MESSAGES.not_configured
    return null
  }

  function emit(next: SalesHistorySnapshot): void {
    snapshot = next
    for (const listener of [...listeners]) {
      try {
        listener()
      } catch {
        // A broken listener must not stop the others.
      }
    }
  }

  async function reload(): Promise<void> {
    generation += 1
    detailGeneration += 1
    const gen = generation
    cursor = null
    const unavailable = unavailableMessage()
    if (unavailable !== null || filterProblems.length > 0) {
      emit({
        ...initialSnapshot(),
        status: unavailable !== null ? 'unavailable' : 'invalid_filters',
        message: unavailable ?? HISTORY_MESSAGES.invalid_filters,
        filterProblems,
      })
      return
    }
    const businessId = business!
    emit({ ...initialSnapshot(), status: 'loading', message: null })

    const page = await fetchSalesPage(deps.client, businessId, filters, null, deps.pageSize)
    if (gen !== generation) return // A newer business, filter or reload won.

    if (!page.ok) {
      emit({
        ...snapshot,
        status: 'error',
        message: page.reason === 'malformed' ? HISTORY_MESSAGES.first_page_malformed : HISTORY_MESSAGES.first_page_failed,
      })
      return
    }
    cursor = page.nextCursor
    emit({
      ...snapshot,
      status: page.sales.length === 0 ? 'empty' : 'loaded',
      sales: page.sales,
      hasMore: page.nextCursor !== null,
      complete: page.nextCursor === null,
      message: null,
    })
  }

  async function loadMore(): Promise<void> {
    const status = snapshot.status
    if (snapshot.loadingMore || !snapshot.hasMore || (status !== 'loaded' && status !== 'incomplete')) return
    const businessId = business
    const from = cursor
    if (businessId === null || from === null) return
    const gen = generation
    emit({ ...snapshot, loadingMore: true })

    const page = await fetchSalesPage(deps.client, businessId, filters, from, deps.pageSize)
    if (gen !== generation || cursor !== from) return

    if (!page.ok) {
      // Keep the cursor so the same page can be retried; never claim completeness.
      emit({
        ...snapshot,
        status: 'incomplete',
        loadingMore: false,
        hasMore: true,
        complete: false,
        message: page.reason === 'malformed' ? HISTORY_MESSAGES.later_page_malformed : HISTORY_MESSAGES.later_page_failed,
      })
      return
    }
    const seen = new Set(snapshot.sales.map((sale) => sale.id))
    if (page.sales.some((sale) => seen.has(sale.id))) {
      emit({ ...snapshot, status: 'incomplete', loadingMore: false, hasMore: true, complete: false, message: HISTORY_MESSAGES.later_page_malformed })
      return
    }
    cursor = page.nextCursor
    emit({
      ...snapshot,
      status: 'loaded',
      sales: [...snapshot.sales, ...page.sales],
      hasMore: page.nextCursor !== null,
      complete: page.nextCursor === null,
      loadingMore: false,
      message: null,
    })
  }

  async function openDetail(saleId: string): Promise<void> {
    const businessId = business
    if (businessId === null || typeof saleId !== 'string' || !isUuid(saleId)) return
    detailGeneration += 1
    const gen = detailGeneration
    const id = saleId.toLowerCase()
    emit({ ...snapshot, detail: { status: 'loading', saleId: id } })
    const result = await getSaleDetail(deps.client, businessId, id)
    if (gen !== detailGeneration || business !== businessId) return
    emit({
      ...snapshot,
      detail: result.ok
        ? { status: 'loaded', saleId: id, sale: result.sale, items: result.items }
        : { status: 'error', saleId: id, message: result.message },
    })
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    setBusiness(businessId) {
      const next = typeof businessId === 'string' && isUuid(businessId) ? businessId.toLowerCase() : null
      if (next === business && started) return
      started = true
      business = next
      void reload()
    },
    setFilters(next) {
      const normalized = normalizeFilters(next)
      filterProblems = normalized.ok ? [] : normalized.problems
      if (normalized.ok) filters = normalized.value
      started = true
      void reload()
      return filterProblems
    },
    refresh: reload,
    loadMore,
    openDetail,
    closeDetail() {
      detailGeneration += 1
      if (snapshot.detail.status !== 'closed') emit({ ...snapshot, detail: CLOSED })
    },
  }
}

// ---------------------------------------------------------------------------
// React hook
// ---------------------------------------------------------------------------

export interface UseSalesHistoryResult extends SalesHistorySnapshot {
  readonly setFilters: SalesHistoryController['setFilters']
  readonly refresh: SalesHistoryController['refresh']
  readonly loadMore: SalesHistoryController['loadMore']
  readonly openDetail: SalesHistoryController['openDetail']
  readonly closeDetail: SalesHistoryController['closeDetail']
}

/**
 * Sales history for the selected business. `deps` must be stable for the
 * component's lifetime (the first value is used); pass
 * { client: asSalesHistoryClient(supabase) }.
 */
export function useSalesHistory(businessId: string | null, deps: SalesHistoryDeps): UseSalesHistoryResult {
  const [controller] = useState(() => createSalesHistoryController(deps, businessId))
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)

  useEffect(() => {
    controller.setBusiness(businessId)
  }, [controller, businessId])

  return {
    ...snapshot,
    setFilters: controller.setFilters,
    refresh: controller.refresh,
    loadMore: controller.loadMore,
    openDetail: controller.openDetail,
    closeDetail: controller.closeDetail,
  }
}
