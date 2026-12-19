import {
  AlertTriangle,
  Eye,
  Loader2,
  ReceiptText,
  RefreshCw,
  RotateCcw,
  SearchX,
} from 'lucide-react'
import { useId, useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { SaleDetailModal } from '../components/sales/SaleDetailModal.tsx'
import {
  INITIAL_SALES_FILTER_STATE,
  PAYMENT_METHOD_LABELS,
  buildSalesHistoryFilters,
  computeSaleBalanceDuePaise,
  formatSaleTimestamp,
  hasActiveSalesHistoryFilters,
  type SalesHistoryFilterFormState,
  type SalesSearchKind,
} from '../components/sales/salesHistoryHelpers.ts'
import { DataTable, type DataTableColumn } from '../components/shared/DataTable.tsx'
import { Badge } from '../components/ui/Badge.tsx'
import { Button } from '../components/ui/Button.tsx'
import { SearchInput } from '../components/ui/SearchInput.tsx'
import { SegmentedToggle, type SegmentedOption } from '../components/ui/SegmentedToggle.tsx'
import { SelectInput, type SelectOption } from '../components/ui/SelectInput.tsx'
import { StatusBanner } from '../components/ui/StatusBanner.tsx'
import { getButtonClasses } from '../components/ui/buttonStyles.ts'
import { useBusiness } from '../hooks/useBusiness.ts'
import {
  FILTER_MESSAGES,
  asSalesHistoryClient,
  useSalesHistory,
} from '../hooks/useSalesHistory.ts'
import { supabase } from '../lib/supabase.ts'
import type { BusinessRecord } from '../types/business.ts'
import type { PaymentMethod, PaymentStatus, SaleRecord } from '../types/sales.ts'
import { formatPaiseInr } from '../utils/money.ts'

const PAYMENT_METHOD_FILTER_OPTIONS: readonly SelectOption<'all' | PaymentMethod>[] = [
  { value: 'all', label: 'All methods' },
  { value: 'cash', label: 'Cash' },
  { value: 'upi', label: 'UPI' },
  { value: 'card', label: 'Card' },
  { value: 'credit', label: 'Credit (Khata)' },
]

const PAYMENT_STATUS_FILTER_OPTIONS: readonly SelectOption<'all' | PaymentStatus>[] = [
  { value: 'all', label: 'All statuses' },
  { value: 'paid', label: 'Paid' },
  { value: 'unpaid', label: 'Unpaid (Khata)' },
]

const SEARCH_KIND_OPTIONS: readonly SegmentedOption<SalesSearchKind>[] = [
  { value: 'customer', label: 'Customer' },
  { value: 'invoice', label: 'Invoice #' },
]

const DATE_INPUT_CLASSES =
  'w-full h-10 rounded bg-surface-container-low border border-outline-variant px-gutter-md text-body-md text-on-surface focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-colors duration-state-change ease-state-change disabled:opacity-50 disabled:cursor-not-allowed'

interface SalesHistoryContentProps {
  readonly business: BusinessRecord | null
  readonly historyDeps: { readonly client: ReturnType<typeof asSalesHistoryClient> }
}

export function SalesHistoryPage() {
  const { business } = useBusiness()
  const [historyDeps] = useState(() => ({
    client: asSalesHistoryClient(supabase),
  }))

  return (
    <SalesHistoryContent
      key={business?.id ?? 'none'}
      business={business}
      historyDeps={historyDeps}
    />
  )
}

function SalesHistoryContent({
  business,
  historyDeps,
}: SalesHistoryContentProps) {
  const businessId = business?.id ?? null

  const fromDateId = useId()
  const toDateId = useId()

  const history = useSalesHistory(businessId, historyDeps)

  const [filterForm, setFilterForm] = useState<SalesHistoryFilterFormState>(
    INITIAL_SALES_FILTER_STATE,
  )

  const applyFilters = (nextForm: SalesHistoryFilterFormState) => {
    history.setFilters(buildSalesHistoryFilters(nextForm))
  }

  const handleResetFilters = () => {
    setFilterForm(INITIAL_SALES_FILTER_STATE)
    history.setFilters({})
  }

  const handleFromDateChange = (fromDate: string) => {
    const next = { ...filterForm, fromDate }
    setFilterForm(next)
    applyFilters(next)
  }

  const handleToDateChange = (toDate: string) => {
    const next = { ...filterForm, toDate }
    setFilterForm(next)
    applyFilters(next)
  }

  const handlePaymentMethodChange = (paymentMethod: 'all' | PaymentMethod) => {
    const next = { ...filterForm, paymentMethod }
    setFilterForm(next)
    applyFilters(next)
  }

  const handlePaymentStatusChange = (paymentStatus: 'all' | PaymentStatus) => {
    const next = { ...filterForm, paymentStatus }
    setFilterForm(next)
    applyFilters(next)
  }

  const handleSearchKindChange = (searchKind: SalesSearchKind) => {
    const next: SalesHistoryFilterFormState = {
      ...filterForm,
      searchKind,
      searchText: '',
    }
    setFilterForm(next)
    if (filterForm.searchText.trim() !== '') {
      applyFilters(next)
    }
  }

  const handleSearchTextChange = (searchText: string) => {
    setFilterForm((prev) => ({ ...prev, searchText }))
  }

  const handleClearSearch = () => {
    const next = { ...filterForm, searchText: '' }
    setFilterForm(next)
    applyFilters(next)
  }

  const handleSearchSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    applyFilters(filterForm)
  }

  const columns: readonly DataTableColumn<SaleRecord>[] = useMemo(
    () => [
      {
        key: 'invoice',
        header: 'Invoice',
        renderCell: (sale) => (
          <div className="flex flex-col">
            <span className="font-mono text-mono-md text-on-surface font-medium whitespace-nowrap">
              {sale.invoiceNumber}
            </span>
            <span className="font-label text-label-sm text-on-surface-variant">
              {sale.lineCount} {sale.lineCount === 1 ? 'item' : 'items'}
            </span>
          </div>
        ),
      },
      {
        key: 'date',
        header: 'Date & Time',
        renderCell: (sale) => (
          <span className="font-body text-body-sm text-on-surface whitespace-nowrap">
            {formatSaleTimestamp(sale.createdAt)}
          </span>
        ),
      },
      {
        key: 'customer',
        header: 'Customer',
        renderCell: (sale) => (
          <div className="flex flex-col min-w-0 max-w-52">
            <span className="font-body text-body-md text-on-surface truncate">
              {sale.customerName ?? 'Walk-in customer'}
            </span>
            {sale.customerPhone ? (
              <span className="font-mono text-label-sm text-on-surface-variant truncate">
                {sale.customerPhone}
              </span>
            ) : null}
          </div>
        ),
      },
      {
        key: 'paymentMethod',
        header: 'Method',
        renderCell: (sale) => (
          <span className="font-label text-label-md text-on-surface whitespace-nowrap">
            {PAYMENT_METHOD_LABELS[sale.paymentMethod]}
          </span>
        ),
      },
      {
        key: 'paymentStatus',
        header: 'Status',
        renderCell: (sale) => (
          <Badge
            variant={sale.paymentStatus === 'unpaid' ? 'warning' : 'success'}
          >
            {sale.paymentStatus === 'unpaid' ? 'Unpaid (Khata)' : 'Paid'}
          </Badge>
        ),
      },
      {
        key: 'total',
        header: 'Total',
        align: 'right',
        renderCell: (sale) => {
          const due = computeSaleBalanceDuePaise(sale)
          return (
            <div className="flex flex-col items-end">
              <span className="font-mono tabular-nums text-body-md text-on-surface font-medium whitespace-nowrap">
                {formatPaiseInr(sale.totalPaise, { fixedDecimals: true })}
              </span>
              {due > 0n ? (
                <span className="font-label text-label-sm text-warning whitespace-nowrap">
                  Due: {formatPaiseInr(due, { fixedDecimals: true })}
                </span>
              ) : null}
            </div>
          )
        },
      },
      {
        key: 'actions',
        header: 'Details',
        align: 'right',
        renderCell: (sale) => (
          <Button
            variant="secondary"
            size="sm"
            leftIcon={<Eye className="w-3.5 h-3.5" />}
            onClick={() => {
              void history.openDetail(sale.id)
            }}
          >
            View
          </Button>
        ),
      },
    ],
    [history],
  )

  const filtersActive = hasActiveSalesHistoryFilters(filterForm)
  const isInitialLoading = history.status === 'loading'
  const isUnavailable = history.status === 'unavailable'

  return (
    <div className="flex flex-col gap-gutter-lg">
      <div className="flex flex-wrap items-start justify-between gap-gutter-md">
        <div className="flex flex-col gap-gutter-xs">
          <p className="font-label text-label-sm uppercase tracking-wider text-accent">
            SALES LEDGER
          </p>
          <h2 className="font-headline text-headline-sm text-on-surface">
            {business ? `${business.storeName} — Sales History` : 'Sales History'}
          </h2>
          <p className="font-body text-body-md text-on-surface-variant">
            Browse recorded invoices, filter by date or Khata status, and inspect immutable sale snapshots.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-gutter-sm">
          <Button
            variant="secondary"
            size="sm"
            leftIcon={
              <RefreshCw
                className={`w-3.5 h-3.5 ${isInitialLoading ? 'animate-spin' : ''}`}
              />
            }
            disabled={isInitialLoading || isUnavailable}
            onClick={() => {
              void history.refresh()
            }}
          >
            Refresh
          </Button>
          <Link
            to="/pos"
            className={getButtonClasses({ variant: 'primary', size: 'sm' })}
          >
            New POS Sale
          </Link>
        </div>
      </div>

      <section
        aria-label="Sales filters"
        className="rounded-md bg-surface-container-low border border-outline-variant p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md"
      >
        <form
          onSubmit={handleSearchSubmit}
          className="flex flex-col lg:flex-row lg:items-center gap-gutter-sm"
        >
          <SegmentedToggle
            options={SEARCH_KIND_OPTIONS}
            value={filterForm.searchKind}
            onChange={handleSearchKindChange}
            ariaLabel="Search mode"
          />

          <SearchInput
            value={filterForm.searchText}
            onChange={handleSearchTextChange}
            onClear={handleClearSearch}
            label={
              filterForm.searchKind === 'invoice'
                ? 'Search by invoice number'
                : 'Search by customer name'
            }
            placeholder={
              filterForm.searchKind === 'invoice'
                ? 'Enter invoice # (e.g. INV-000012 or 12)...'
                : 'Search customer name...'
            }
            disabled={isUnavailable}
            className="max-w-none flex-1"
          />

          <div className="flex flex-wrap items-center gap-gutter-sm">
            <Button
              type="submit"
              variant="primary"
              size="md"
              disabled={isUnavailable}
            >
              Apply Search
            </Button>
            {filtersActive ? (
              <Button
                type="button"
                variant="secondary"
                size="md"
                leftIcon={<RotateCcw className="w-4 h-4" />}
                disabled={isUnavailable}
                onClick={handleResetFilters}
              >
                Reset Filters
              </Button>
            ) : null}
          </div>
        </form>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-gutter-sm">
          <div className="flex flex-col gap-gutter-xs">
            <label
              htmlFor={fromDateId}
              className="font-label text-label-sm text-on-surface-variant"
            >
              From Date
            </label>
            <input
              id={fromDateId}
              type="date"
              value={filterForm.fromDate}
              disabled={isUnavailable}
              onChange={(e) => handleFromDateChange(e.target.value)}
              className={DATE_INPUT_CLASSES}
            />
          </div>

          <div className="flex flex-col gap-gutter-xs">
            <label
              htmlFor={toDateId}
              className="font-label text-label-sm text-on-surface-variant"
            >
              To Date
            </label>
            <input
              id={toDateId}
              type="date"
              value={filterForm.toDate}
              disabled={isUnavailable}
              onChange={(e) => handleToDateChange(e.target.value)}
              className={DATE_INPUT_CLASSES}
            />
          </div>

          <SelectInput
            label="Payment Method"
            layout="stacked"
            options={PAYMENT_METHOD_FILTER_OPTIONS}
            value={filterForm.paymentMethod}
            disabled={isUnavailable}
            onChange={handlePaymentMethodChange}
          />

          <SelectInput
            label="Payment Status"
            layout="stacked"
            options={PAYMENT_STATUS_FILTER_OPTIONS}
            value={filterForm.paymentStatus}
            disabled={isUnavailable}
            onChange={handlePaymentStatusChange}
          />
        </div>
      </section>

      {history.status === 'unavailable' && history.message ? (
        <StatusBanner tone="warning" description={history.message} />
      ) : null}

      {history.status === 'invalid_filters' ? (
        <StatusBanner
          tone="error"
          title="Invalid Sales Filters"
          description={
            <div className="flex flex-col gap-gutter-xs">
              <p>{history.message ?? 'Check the filters and try again.'}</p>
              {history.filterProblems.length > 0 ? (
                <ul className="list-disc pl-5 text-body-sm">
                  {history.filterProblems.map((problem) => (
                    <li key={problem}>{FILTER_MESSAGES[problem]}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          }
          actions={
            <Button
              variant="secondary"
              size="sm"
              onClick={handleResetFilters}
            >
              Reset Filters
            </Button>
          }
        />
      ) : null}

      {history.status === 'error' ? (
        <StatusBanner
          tone="error"
          title="Could Not Load Sales"
          description={history.message ?? 'Sales could not be loaded. Try again.'}
          actions={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                void history.refresh()
              }}
            >
              Try Again
            </Button>
          }
        />
      ) : null}

      {history.status === 'incomplete' ? (
        <StatusBanner
          tone="warning"
          icon={<AlertTriangle className="w-5 h-5" />}
          title="Sales List Incomplete"
          description={
            history.message ??
            'Some sales could not be loaded. The list below is not complete.'
          }
          announce
          actions={
            <Button
              variant="primary"
              size="sm"
              isLoading={history.loadingMore}
              loadingText="Retrying..."
              onClick={() => {
                void history.loadMore()
              }}
            >
              Retry Next Page
            </Button>
          }
        />
      ) : null}

      {isInitialLoading ? (
        <div
          role="status"
          aria-live="polite"
          className="rounded-md bg-surface-container border border-outline-variant p-gutter-xl flex items-center justify-center gap-gutter-sm text-on-surface-variant"
        >
          <Loader2
            className="w-5 h-5 animate-spin text-accent shrink-0"
            aria-hidden="true"
          />
          <span className="font-label text-label-lg">
            Loading sales history...
          </span>
        </div>
      ) : history.status === 'empty' ? (
        <div className="rounded-md bg-surface-container border border-outline-variant p-gutter-xl text-center flex flex-col items-center gap-gutter-sm">
          {filtersActive ? (
            <>
              <SearchX
                className="w-8 h-8 text-on-surface-variant"
                aria-hidden="true"
              />
              <p className="font-title text-title-md text-on-surface">
                No matching sales
              </p>
              <p className="font-body text-body-md text-on-surface-variant max-w-md">
                No sales matched your current date, payment, or search filters.
              </p>
              <Button
                variant="secondary"
                size="sm"
                onClick={handleResetFilters}
              >
                Reset Filters
              </Button>
            </>
          ) : (
            <>
              <ReceiptText
                className="w-8 h-8 text-on-surface-variant"
                aria-hidden="true"
              />
              <p className="font-title text-title-md text-on-surface">
                No recorded sales yet
              </p>
              <p className="font-body text-body-md text-on-surface-variant max-w-md">
                Sales recorded at the POS counter will appear here with immutable invoice snapshots.
              </p>
              <Link
                to="/pos"
                className={getButtonClasses({ variant: 'primary', size: 'sm' })}
              >
                Open POS Checkout
              </Link>
            </>
          )}
        </div>
      ) : history.sales.length > 0 ? (
        <div className="flex flex-col gap-gutter-md">
          {/* Mobile card view */}
          <ul className="sm:hidden flex flex-col gap-gutter-sm">
            {history.sales.map((sale) => {
              const due = computeSaleBalanceDuePaise(sale)
              return (
                <li
                  key={sale.id}
                  className="rounded-md bg-surface-container border border-outline-variant p-gutter-md flex flex-col gap-gutter-sm"
                >
                  <div className="flex items-start justify-between gap-gutter-sm">
                    <div className="min-w-0">
                      <p className="font-mono text-mono-md text-on-surface font-medium">
                        {sale.invoiceNumber}
                      </p>
                      <p className="font-body text-body-sm text-on-surface-variant">
                        {formatSaleTimestamp(sale.createdAt)}
                      </p>
                    </div>
                    <Badge
                      variant={
                        sale.paymentStatus === 'unpaid' ? 'warning' : 'success'
                      }
                    >
                      {sale.paymentStatus === 'unpaid'
                        ? 'Unpaid (Khata)'
                        : 'Paid'}
                    </Badge>
                  </div>

                  <div className="flex items-center justify-between gap-gutter-sm text-body-sm">
                    <span className="text-on-surface truncate">
                      {sale.customerName ?? 'Walk-in customer'}
                    </span>
                    <span className="font-label text-label-sm text-on-surface-variant shrink-0">
                      {PAYMENT_METHOD_LABELS[sale.paymentMethod]} •{' '}
                      {sale.lineCount} {sale.lineCount === 1 ? 'item' : 'items'}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-gutter-sm pt-gutter-xs border-t border-outline-variant">
                    <div className="flex flex-col">
                      <span className="font-mono tabular-nums text-title-md text-on-surface font-semibold">
                        {formatPaiseInr(sale.totalPaise, { fixedDecimals: true })}
                      </span>
                      {due > 0n ? (
                        <span className="font-label text-label-sm text-warning">
                          Due: {formatPaiseInr(due, { fixedDecimals: true })}
                        </span>
                      ) : null}
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      leftIcon={<Eye className="w-3.5 h-3.5" />}
                      onClick={() => {
                        void history.openDetail(sale.id)
                      }}
                    >
                      View Details
                    </Button>
                  </div>
                </li>
              )
            })}
          </ul>

          {/* Tablet/Desktop table view */}
          <div className="hidden sm:block">
            <DataTable
              columns={columns}
              rows={history.sales}
              getRowKey={(row) => row.id}
              caption="Store sales history"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-gutter-sm rounded bg-surface-container-low border border-outline-variant px-gutter-md py-gutter-sm">
            <p className="font-label text-label-md text-on-surface-variant">
              {history.status === 'incomplete'
                ? `Loaded ${history.sales.length} ${history.sales.length === 1 ? 'sale' : 'sales'} so far (incomplete — retry next page).`
                : history.hasMore
                  ? `Showing ${history.sales.length} loaded ${history.sales.length === 1 ? 'sale' : 'sales'} (more pages available).`
                  : history.complete
                    ? `Showing all ${history.sales.length} matching ${history.sales.length === 1 ? 'sale' : 'sales'}.`
                    : `Showing ${history.sales.length} ${history.sales.length === 1 ? 'sale' : 'sales'}.`}
            </p>

            {history.hasMore ? (
              <Button
                variant="secondary"
                size="sm"
                isLoading={history.loadingMore}
                loadingText="Loading more..."
                onClick={() => {
                  void history.loadMore()
                }}
              >
                {history.status === 'incomplete'
                  ? 'Retry Next Page'
                  : 'Load More Sales'}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      <SaleDetailModal
        detail={history.detail}
        onRetry={(saleId) => {
          void history.openDetail(saleId)
        }}
        onClose={() => {
          history.closeDetail()
        }}
      />
    </div>
  )
}
