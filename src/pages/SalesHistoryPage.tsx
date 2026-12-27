import { AlertTriangle, Loader2, RefreshCw, RotateCcw } from 'lucide-react'
import { useEffect, useId, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { SaleBill } from '../components/sales/SaleBill.tsx'
import { SaleDetailModal } from '../components/sales/SaleDetailModal.tsx'
import { SalesSummaryPanel } from '../components/sales/SalesSummaryPanel.tsx'
import {
  INITIAL_SALES_FILTER_STATE,
  PAYMENT_METHOD_LABELS,
  buildSalesHistoryFilters,
  computeSaleBalanceDuePaise,
  filterStateFromSearchParams,
  formatSaleTimestamp,
  hasActiveSalesHistoryFilters,
  type SalesHistoryFilterFormState,
  type SalesSearchKind,
} from '../components/sales/salesHistoryHelpers.ts'
import { Button } from '../components/ui/Button.tsx'
import { SearchInput } from '../components/ui/SearchInput.tsx'
import { SegmentedToggle, type SegmentedOption } from '../components/ui/SegmentedToggle.tsx'
import { SelectInput, type SelectOption } from '../components/ui/SelectInput.tsx'
import { StatusBanner } from '../components/ui/StatusBanner.tsx'
import { getButtonClasses } from '../components/ui/buttonStyles.ts'
import { useBusiness } from '../hooks/useBusiness.ts'
import { useMediaQuery } from '../hooks/useMediaQuery.ts'
import {
  FILTER_MESSAGES,
  asSalesHistoryClient,
  useSalesHistory,
} from '../hooks/useSalesHistory.ts'
import { supabase } from '../lib/supabase.ts'
import type { BusinessRecord } from '../types/business.ts'
import type { PaymentMethod, PaymentStatus, SaleRecord } from '../types/sales.ts'
import { formatPaiseInr } from '../utils/money.ts'

const PAYMENT_METHOD_FILTERS: readonly {
  readonly value: 'all' | PaymentMethod
  readonly label: string
}[] = [
  { value: 'all', label: 'All' },
  { value: 'cash', label: 'Cash' },
  { value: 'upi', label: 'UPI' },
  { value: 'card', label: 'Card' },
  { value: 'credit', label: 'Khata' },
]

const PAYMENT_STATUS_FILTER_OPTIONS: readonly SelectOption<'all' | PaymentStatus>[] = [
  { value: 'all', label: 'All statuses' },
  { value: 'paid', label: 'Paid' },
  { value: 'unpaid', label: 'Unpaid (Khata)' },
]

const SEARCH_KIND_OPTIONS: readonly SegmentedOption<SalesSearchKind>[] = [
  { value: 'customer', label: 'Customer' },
  { value: 'invoice', label: 'Bill number' },
]

const DATE_INPUT_CLASSES =
  'w-full h-10 rounded bg-surface-container-low border border-outline-variant px-gutter-md text-body-md text-on-surface focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-colors duration-state-change ease-state-change disabled:opacity-50 disabled:cursor-not-allowed'

function paymentText(sale: SaleRecord): string {
  const method = PAYMENT_METHOD_LABELS[sale.paymentMethod]
  return `${method}, ${sale.paymentStatus}`
}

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

  const [searchParams] = useSearchParams()
  const [linkedFilters] = useState(() => filterStateFromSearchParams(searchParams))
  const [filterForm, setFilterForm] = useState<SalesHistoryFilterFormState>(linkedFilters)

  const { setFilters } = history
  useEffect(() => {
    if (businessId && (linkedFilters.fromDate || linkedFilters.toDate)) {
      setFilters(buildSalesHistoryFilters(linkedFilters))
    }
  }, [businessId, linkedFilters, setFilters])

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

  const filtersActive = hasActiveSalesHistoryFilters(filterForm)
  const isInitialLoading = history.status === 'loading'
  const isUnavailable = history.status === 'unavailable'

  // Wide screens show the open bill beside the list; smaller ones use a dialog.
  const hasSidePanel = useMediaQuery('(min-width: 1280px)')
  const openSaleId =
    history.detail.status === 'closed' ? null : history.detail.saleId
  const openBill = (saleId: string) => {
    void history.openDetail(saleId)
  }

  return (
    <div className="flex flex-col gap-gutter-md sm:gap-gutter-lg">
      <section aria-label="Sales filters" className="flex flex-col gap-gutter-md">
        <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
          <form
            onSubmit={handleSearchSubmit}
            className="flex flex-1 basis-full lg:basis-0 flex-wrap items-center gap-gutter-sm"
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
                  ? 'INV-000012 or 12'
                  : 'Customer name'
              }
              disabled={isUnavailable}
              className="basis-48 max-w-none sm:max-w-md"
            />
            <Button
              type="submit"
              variant="dark"
              size="md"
              className="px-gutter-md!"
              disabled={isUnavailable}
            >
              Search
            </Button>
          </form>

          <div className="flex flex-wrap items-center gap-gutter-sm">
            <Button
              variant="secondary"
              size="md"
              className="px-gutter-md!"
              leftIcon={
                <RefreshCw
                  className={`w-4 h-4 ${isInitialLoading ? 'animate-spin' : ''}`}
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
              className={getButtonClasses({ variant: 'primary', size: 'md' })}
            >
              New bill
            </Link>
          </div>
        </div>

        <div className="grid grid-cols-1 min-[440px]:grid-cols-2 md:flex md:flex-wrap md:items-end gap-gutter-sm md:gap-gutter-md">
          <div className="min-w-0 flex flex-col gap-gutter-xs md:w-44">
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

          <div className="min-w-0 flex flex-col gap-gutter-xs md:w-44">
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
            label="Payment Status"
            layout="stacked"
            containerClassName="min-w-0 md:w-44"
            options={PAYMENT_STATUS_FILTER_OPTIONS}
            value={filterForm.paymentStatus}
            disabled={isUnavailable}
            onChange={handlePaymentStatusChange}
          />

          {filtersActive ? (
            <Button
              variant="secondary"
              size="md"
              className="self-end px-gutter-md!"
              leftIcon={<RotateCcw className="w-4 h-4" />}
              disabled={isUnavailable}
              onClick={handleResetFilters}
            >
              Reset Filters
            </Button>
          ) : null}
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
              loadingText="Retrying…"
              onClick={() => {
                void history.loadMore()
              }}
            >
              Retry Next Page
            </Button>
          }
        />
      ) : null}

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_20rem] gap-gutter-md items-start">
        <div className="min-w-0 grid grid-cols-1 2xl:grid-cols-[17rem_minmax(0,1fr)] gap-gutter-md items-start">
          {history.sales.length > 0 ? (
            <SalesSummaryPanel
              sales={history.sales}
              isComplete={history.complete}
            />
          ) : null}

          <section
            aria-label="Bills"
            className={`min-w-0 rounded-xl bg-surface-container py-gutter-md sm:py-gutter-lg flex flex-col gap-gutter-md ${
              history.sales.length > 0 ? '' : '2xl:col-span-2'
            }`}
          >
            <div
              role="group"
              aria-label="Payment method"
              className="flex flex-wrap gap-gutter-sm px-gutter-md sm:px-gutter-lg"
            >
              {PAYMENT_METHOD_FILTERS.map(({ value, label }) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={filterForm.paymentMethod === value}
                  disabled={isUnavailable}
                  onClick={() => handlePaymentMethodChange(value)}
                  className={`min-h-10 rounded px-gutter-md font-label text-label-lg cursor-pointer transition-colors duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50 disabled:cursor-not-allowed ${
                    filterForm.paymentMethod === value
                      ? 'bg-chocolate text-cream'
                      : 'bg-peach text-on-surface hover:bg-surface-container-high'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {isInitialLoading ? (
              <div
                role="status"
                aria-live="polite"
                className="p-gutter-xl flex items-center justify-center gap-gutter-sm text-on-surface-variant"
              >
                <Loader2
                  className="w-5 h-5 animate-spin text-accent shrink-0"
                  aria-hidden="true"
                />
                <span className="font-label text-label-lg">
                  Loading sales history…
                </span>
              </div>
            ) : history.status === 'empty' ? (
              <div className="px-gutter-md sm:px-gutter-lg py-gutter-md flex flex-col items-start gap-gutter-sm">
                <p className="font-title text-title-lg text-on-surface">
                  {filtersActive ? 'No matching sales' : 'No recorded sales yet'}
                </p>
                <p className="font-body text-body-md text-on-surface-variant max-w-md">
                  {filtersActive
                    ? 'No sales matched your current date, payment, or search filters.'
                    : 'Sales recorded at the POS counter will appear here.'}
                </p>
                {filtersActive ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={handleResetFilters}
                  >
                    Reset Filters
                  </Button>
                ) : (
                  <Link
                    to="/pos"
                    className={getButtonClasses({ variant: 'primary', size: 'sm' })}
                  >
                    Open POS Checkout
                  </Link>
                )}
              </div>
            ) : history.sales.length > 0 ? (
              <>
                {/* Phones */}
                <ul className="sm:hidden border-y border-outline-variant divide-y divide-outline-variant">
                  {history.sales.map((sale) => {
                    const due = computeSaleBalanceDuePaise(sale)
                    return (
                      <li key={sale.id}>
                        <button
                          type="button"
                          aria-label={`View bill ${sale.invoiceNumber}`}
                          aria-describedby={`bill-${sale.id}`}
                          onClick={() => openBill(sale.id)}
                          className={`w-full px-gutter-md py-3 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${
                            sale.id === openSaleId ? 'bg-golden' : ''
                          }`}
                        >
                          <span
                            id={`bill-${sale.id}`}
                            className="flex items-start justify-between gap-gutter-md"
                          >
                            <span className="min-w-0 font-body text-body-sm text-on-surface-variant">
                              <span className="block font-title text-title-md text-on-surface">
                                {sale.invoiceNumber}
                              </span>
                              <span className="block truncate">
                                {sale.customerName ?? 'Walk-in customer'}
                              </span>
                              <span className="block">
                                {formatSaleTimestamp(sale.createdAt)}
                              </span>
                            </span>
                            <span className="shrink-0 text-right font-body text-body-sm text-on-surface-variant">
                              <span className="block font-title text-title-md text-on-surface tabular-nums">
                                {formatPaiseInr(sale.totalPaise, { fixedDecimals: true })}
                              </span>
                              <span className="block">{paymentText(sale)}</span>
                              <span className="block">
                                {sale.lineCount} {sale.lineCount === 1 ? 'item' : 'items'}
                              </span>
                              {due > 0n ? (
                                <span className="block font-bold text-warning tabular-nums">
                                  Due: {formatPaiseInr(due, { fixedDecimals: true })}
                                </span>
                              ) : null}
                            </span>
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>

                {/* Tablets and computers */}
                <div className="hidden sm:block overflow-x-auto">
                  <table className="w-full border-collapse text-left font-body text-body-md text-on-surface">
                    <caption className="sr-only">Store sales history</caption>
                    <thead>
                      <tr className="font-body text-body-sm text-on-surface-variant">
                        <th scope="col" className="py-gutter-xs pl-gutter-lg pr-gutter-sm font-normal">Bill</th>
                        <th scope="col" className="py-gutter-xs px-gutter-sm font-normal">Time</th>
                        <th scope="col" className="py-gutter-xs px-gutter-sm font-normal">Customer</th>
                        <th scope="col" className="py-gutter-xs px-gutter-sm font-normal">Paid by</th>
                        <th scope="col" className="py-gutter-xs pl-gutter-sm pr-gutter-lg font-normal text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-outline-variant">
                      {history.sales.map((sale) => {
                        const due = computeSaleBalanceDuePaise(sale)
                        const isOpen = sale.id === openSaleId
                        const quietText = isOpen
                          ? 'text-on-surface'
                          : 'text-on-surface-variant'
                        return (
                          <tr
                            key={sale.id}
                            onClick={() => openBill(sale.id)}
                            className={`cursor-pointer transition-colors duration-state-change ${
                              isOpen ? 'bg-golden' : 'hover:bg-surface-container-high'
                            }`}
                          >
                            <td className="py-3 pl-gutter-lg pr-gutter-sm">
                              <button
                                type="button"
                                aria-label={`View bill ${sale.invoiceNumber}`}
                                aria-current={isOpen ? 'true' : undefined}
                                onClick={(event) => {
                                  event.stopPropagation()
                                  openBill(sale.id)
                                }}
                                className="font-title text-title-sm whitespace-nowrap rounded underline decoration-outline underline-offset-4 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                              >
                                {sale.invoiceNumber}
                              </button>
                              <span className={`block text-body-sm ${quietText}`}>
                                {sale.lineCount} {sale.lineCount === 1 ? 'item' : 'items'}
                              </span>
                            </td>
                            <td className="py-3 px-gutter-sm min-w-28 tabular-nums">
                              {/* Wrap between the date and the time, not before "pm". */}
                              {formatSaleTimestamp(sale.createdAt).replace(/\s(?=[ap]m$)/i, '\u00a0')}
                            </td>
                            <td className="py-3 px-gutter-sm max-w-40">
                              <span className="block truncate">
                                {sale.customerName ?? 'Walk-in customer'}
                              </span>
                              {sale.customerPhone ? (
                                <span className={`block truncate text-body-sm tabular-nums ${quietText}`}>
                                  {sale.customerPhone}
                                </span>
                              ) : null}
                            </td>
                            <td className="py-3 px-gutter-sm">
                              {sale.paymentStatus === 'unpaid' ? (
                                <span className="inline-block rounded bg-surface-container-highest px-gutter-sm py-gutter-xs font-label text-label-sm">
                                  {paymentText(sale)}
                                </span>
                              ) : (
                                <>
                                  {PAYMENT_METHOD_LABELS[sale.paymentMethod]}
                                  <span className={`block text-body-sm ${quietText}`}>
                                    Paid
                                  </span>
                                </>
                              )}
                            </td>
                            <td className="py-3 pl-gutter-sm pr-gutter-lg text-right whitespace-nowrap tabular-nums">
                              <span className="font-title text-title-md">
                                {formatPaiseInr(sale.totalPaise, { fixedDecimals: true })}
                              </span>
                              {due > 0n ? (
                                <span className={`block text-body-sm font-bold ${isOpen ? 'text-on-surface' : 'text-warning'}`}>
                                  Due: {formatPaiseInr(due, { fixedDecimals: true })}
                                </span>
                              ) : null}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-gutter-sm px-gutter-md sm:px-gutter-lg">
                  <p className="font-body text-body-md text-on-surface-variant">
                    {history.status === 'incomplete'
                      ? `Loaded ${history.sales.length} ${history.sales.length === 1 ? 'sale' : 'sales'} so far (incomplete, retry next page).`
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
                      loadingText="Loading more…"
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
              </>
            ) : (
              <p className="px-gutter-md sm:px-gutter-lg font-body text-body-md text-on-surface-variant">
                No bills to show.
              </p>
            )}
          </section>
        </div>

        {hasSidePanel ? (
          <aside
            aria-label="Open bill"
            className="min-w-0 sticky top-22 max-h-[calc(100dvh-7rem)] overflow-y-auto rounded-xl"
          >
            <SaleBill
              detail={history.detail}
              onRetry={openBill}
              action={
                <button
                  type="button"
                  onClick={history.closeDetail}
                  className="shrink-0 min-h-9 rounded px-gutter-sm font-label text-label-lg cursor-pointer hover:bg-cream/12 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-golden"
                >
                  Close
                </button>
              }
            />
          </aside>
        ) : null}
      </div>

      {hasSidePanel ? null : (
        <SaleDetailModal
          detail={history.detail}
          onRetry={openBill}
          onClose={history.closeDetail}
        />
      )}
    </div>
  )
}
