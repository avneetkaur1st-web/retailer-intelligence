import type { SalesHistoryFilters } from '../../hooks/useSalesHistory.ts'
import type {
  Paise,
  PaymentMethod,
  PaymentStatus,
  SaleRecord,
} from '../../types/sales.ts'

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

const DATE_INPUT_RE = /^(\d{4})-(\d{2})-(\d{2})$/

/**
 * Converts a YYYY-MM-DD local calendar date into an ISO-8601 UTC timestamp
 * matching useSalesHistory's TIMESTAMP_RE. When `addDays` is 1, produces the
 * exclusive upper bound (start of the next local day). Returns the raw trimmed
 * string if malformed so normalizeFilters reports invalid_from / invalid_to.
 */
export function dateInputToIsoTimestamp(
  rawDate: string,
  addDays: 0 | 1,
): string | null {
  const trimmed = rawDate.trim()
  if (trimmed === '') return null
  const match = DATE_INPUT_RE.exec(trimmed)
  if (match === null) return trimmed

  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const date = new Date(year, month - 1, day + addDays, 0, 0, 0, 0)

  // Verify no calendar rollover (e.g. Feb 30 -> Mar 2) before adding offset.
  const check = new Date(year, month - 1, day, 0, 0, 0, 0)
  if (
    check.getFullYear() !== year ||
    check.getMonth() !== month - 1 ||
    check.getDate() !== day ||
    Number.isNaN(date.getTime())
  ) {
    return trimmed
  }

  return date.toISOString()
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
  const parsed = new Date(iso)
  if (Number.isNaN(parsed.getTime())) return iso
  return parsed.toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
}
