import type { SalesHistoryFilters } from '../../hooks/useSalesHistory.ts'
import type {
  Paise,
  PaymentMethod,
  PaymentStatus,
  SaleRecord,
} from '../../types/sales.ts'
import { IST_OFFSET_MS } from '../../utils/dashboardSalesPeriod.ts'
import { formatIstDateTime } from '../../utils/istTime.ts'

export type SalesSearchKind = 'customer' | 'invoice'

export interface SalesHistoryFilterFormState {
  readonly fromDate: string
  readonly toDate: string
  readonly paymentMethod: 'all' | PaymentMethod
  readonly paymentStatus: 'all' | PaymentStatus
  readonly searchKind: SalesSearchKind
  readonly searchText: string
}

export const INITIAL_SALES_FILTER_STATE: SalesHistoryFilterFormState = {
  fromDate: '',
  toDate: '',
  paymentMethod: 'all',
  paymentStatus: 'all',
  searchKind: 'customer',
  searchText: '',
}

const DATE_INPUT_RE = /^\d{4}-\d{2}-\d{2}$/

/**
 * Converts a YYYY-MM-DD date into the instant that India day starts, whatever
 * zone the device is in. When `addDays` is 1, produces the exclusive upper bound
 * (start of the next day). Returns the raw trimmed string if malformed so
 * normalizeFilters reports invalid_from / invalid_to.
 */
export function dateInputToIsoTimestamp(
  rawDate: string,
  addDays: 0 | 1,
): string | null {
  const trimmed = rawDate.trim()
  if (trimmed === '') return null
  if (!DATE_INPUT_RE.test(trimmed)) return trimmed
  const midnightUtc = Date.parse(`${trimmed}T00:00:00Z`)
  // Verify no calendar rollover (e.g. Feb 30 -> Mar 2).
  if (Number.isNaN(midnightUtc) || new Date(midnightUtc).toISOString().slice(0, 10) !== trimmed) {
    return trimmed
  }
  return new Date(midnightUtc + addDays * 86_400_000 - IST_OFFSET_MS).toISOString()
}

/** Filters named in the page address, e.g. a Co-Pilot link for one day. */
export function filterStateFromSearchParams(
  params: URLSearchParams,
): SalesHistoryFilterFormState {
  const date = (name: string) => {
    const value = params.get(name) ?? ''
    return DATE_INPUT_RE.test(value) ? value : ''
  }
  return { ...INITIAL_SALES_FILTER_STATE, fromDate: date('from'), toDate: date('to') }
}

export function buildSalesHistoryFilters(
  form: SalesHistoryFilterFormState,
): SalesHistoryFilters {
  const searchTrimmed = form.searchText.trim()
  return {
    from: dateInputToIsoTimestamp(form.fromDate, 0),
    to: dateInputToIsoTimestamp(form.toDate, 1),
    paymentMethod: form.paymentMethod === 'all' ? null : form.paymentMethod,
    paymentStatus: form.paymentStatus === 'all' ? null : form.paymentStatus,
    search:
      searchTrimmed === ''
        ? null
        : { kind: form.searchKind, text: searchTrimmed },
  }
}

export function hasActiveSalesHistoryFilters(
  form: SalesHistoryFilterFormState,
): boolean {
  return (
    form.fromDate.trim() !== '' ||
    form.toDate.trim() !== '' ||
    form.paymentMethod !== 'all' ||
    form.paymentStatus !== 'all' ||
    form.searchText.trim() !== ''
  )
}

export function computeSaleBalanceDuePaise(sale: SaleRecord): Paise {
  return sale.totalPaise > sale.amountPaidPaise
    ? sale.totalPaise - sale.amountPaidPaise
    : 0n
}

export const PAYMENT_METHOD_LABELS: Readonly<Record<PaymentMethod, string>> = {
  cash: 'Cash',
  upi: 'UPI',
  card: 'Card',
  credit: 'Credit (Khata)',
}

export function formatSaleTimestamp(iso: string): string {
  return formatIstDateTime(iso)
}
