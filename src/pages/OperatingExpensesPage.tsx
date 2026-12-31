import { Plus, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import {
  OperatingExpenseDetailsDialog,
  RecordOperatingExpenseDialog,
} from '../components/expenses/OperatingExpenseDialogs.tsx'
import { Badge } from '../components/ui/Badge.tsx'
import { Button } from '../components/ui/Button.tsx'
import { SearchInput } from '../components/ui/SearchInput.tsx'
import { useBusiness } from '../hooks/useBusiness.ts'
import { useOperatingExpenses } from '../hooks/useOperatingExpenses.ts'
import { supabase } from '../lib/supabase.ts'
import type { StaffClient } from '../services/staffService.ts'
import {
  BILLING_FREQUENCY_LABELS,
  OPERATING_CATEGORY_META,
  type NextRecurringPrep,
  type OperatingExpense,
} from '../types/operatingExpenses.ts'
import { formatPaiseInr } from '../utils/money.ts'
import {
  filterOperatingExpenses,
  monthLabel,
  operatingExpenseMonths,
  operatingExpensesInPeriod,
  operatingExpenseStatusBadge,
  summarizeOperatingExpenses,
  type OperatingExpenseFilter,
  type OperatingExpensePeriod,
} from '../utils/operatingExpenses.ts'
import { todayInIndia } from '../utils/staffValidation.ts'

const FILTER_TABS: readonly { readonly id: OperatingExpenseFilter; readonly label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'pending', label: 'Unpaid' },
  { id: 'paid', label: 'Paid' },
  { id: 'recurring', label: 'Recurring' },
  { id: 'capital', label: 'Capital' },
  { id: 'voided', label: 'Voided' },
]

export function OperatingExpensesPage() {
  const { business } = useBusiness()
  if (!business) return null
  return <OperatingExpensesContent key={business.id} client={supabase} businessId={business.id} storeName={business.storeName} />
}

export function OperatingExpensesContent({
  client,
  businessId,
  storeName,
}: {
  readonly client: StaffClient | null
  readonly businessId: string
  readonly storeName: string
}) {
  const { expenses, loading, error, reload } = useOperatingExpenses(client, businessId)
  const [filter, setFilter] = useState<OperatingExpenseFilter>('all')
  const [search, setSearch] = useState('')
  const [showRecord, setShowRecord] = useState<NextRecurringPrep | null | false>(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const [period, setPeriod] = useState<OperatingExpensePeriod>('all')

  const currentMonth = todayInIndia().slice(0, 7)
  // With every expense listed, the month cards keep showing the current month.
  const cardMonth = period === 'all' ? currentMonth : period
  const inPeriod = operatingExpensesInPeriod(expenses, period)
  const monthly = summarizeOperatingExpenses(expenses, cardMonth)
  const summary = {
    ...summarizeOperatingExpenses(inPeriod, cardMonth),
    monthOperatingAccrualPaise: monthly.monthOperatingAccrualPaise,
    monthCapitalPaise: monthly.monthCapitalPaise,
  }
  const visible = filterOperatingExpenses(inPeriod, filter, search)
  const cardMonthLabel = period === 'all' ? 'This Month' : monthLabel(period)
  const selected: OperatingExpense | null = selectedId ? (expenses.find((e) => e.id === selectedId) ?? null) : null

  return (
    <div className="max-w-7xl mx-auto px-gutter-md sm:px-gutter-lg py-section space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-headline text-headline-md text-on-surface">Operating Expenses</h1>
          <p className="font-body text-body-md text-on-surface-variant">
            Rent, utilities, repairs and equipment purchases for {storeName}. Separate from staff reimbursements.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            leftIcon={<RefreshCw className="w-4 h-4" />}
            onClick={reload}
            disabled={loading}
          >
            Refresh
          </Button>
          <Button writeAction
            type="button"
            variant="primary"
            size="md"
            leftIcon={<Plus className="w-4 h-4" />}
            onClick={() => {
              setNotice(null)
              setShowRecord(null)
            }}
          >
            Record Expense
          </Button>
        </div>
      </div>

      {notice && (
        <div className="rounded-md bg-surface-container border border-outline-variant p-3 text-body-md text-on-surface">
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-md bg-error-container p-3 text-body-md text-on-error-container">{error}</div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-md bg-surface-container border border-outline-variant p-4">
          <div className="text-label-md text-on-surface-variant">{cardMonthLabel} Operating (Accrual)</div>
          <div className="mt-1 font-headline text-headline-sm text-on-surface">
            {formatPaiseInr(summary.monthOperatingAccrualPaise)}
          </div>
          <div className="mt-1 text-body-sm text-on-surface-variant">By expense date, less bills voided in the month; excludes capital</div>
        </div>
        <div className="rounded-md bg-surface-container border border-outline-variant p-4">
          <div className="text-label-md text-on-surface-variant">Outstanding Bills</div>
          <div className="mt-1 font-headline text-headline-sm text-on-surface">
            {formatPaiseInr(summary.outstandingPayablePaise)}
          </div>
          <div className="mt-1 text-body-sm text-on-surface-variant">
            {period === 'all' ? 'Unpaid & partially paid balance' : `Still due on ${monthLabel(period)} bills`}
          </div>
        </div>
        <div className="rounded-md bg-surface-container border border-outline-variant p-4">
          <div className="text-label-md text-on-surface-variant">{cardMonthLabel} Capital Purchases</div>
          <div className="mt-1 font-headline text-headline-sm text-on-surface">
            {formatPaiseInr(summary.monthCapitalPaise)}
          </div>
          <div className="mt-1 text-body-sm text-on-surface-variant">Disclosed separately (memo)</div>
        </div>
        <div className="rounded-md bg-surface-container border border-outline-variant p-4">
          <div className="text-label-md text-on-surface-variant">Recurring Series</div>
          <div className="mt-1 font-headline text-headline-sm text-on-surface">{summary.activeRecurringCount}</div>
          <div className="mt-1 text-body-sm text-on-surface-variant">Manual next-cycle confirmation</div>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div role="group" aria-label="Filter operating expenses" className="flex flex-wrap gap-2">
          {FILTER_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={filter === t.id}
              onClick={() => setFilter(t.id)}
              className={`px-3 py-1.5 rounded-md font-label text-label-md border transition-colors cursor-pointer ${
                filter === t.id
                  ? 'bg-primary text-on-primary border-primary'
                  : 'bg-surface-container text-on-surface-variant border-outline-variant hover:text-on-surface'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2 font-label text-label-md text-on-surface-variant">
          Period
          <select
            value={period}
            onChange={(event) => setPeriod(event.target.value)}
            className="h-9 rounded-md bg-surface-container border border-outline-variant px-2 font-body text-body-md text-on-surface focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent"
          >
            <option value="all">All time</option>
            {operatingExpenseMonths(expenses, currentMonth).map((month) => (
              <option key={month} value={month}>
                {monthLabel(month)}
              </option>
            ))}
          </select>
        </label>
        <SearchInput value={search} onChange={setSearch} placeholder="Search vendor, bill no, category..." />
      </div>

      {loading ? (
        <div className="rounded-md bg-surface-container border border-outline-variant p-8 text-center text-body-md text-on-surface-variant">
          Loading operating expenses...
        </div>
      ) : visible.length === 0 ? (
        <div className="rounded-md bg-surface-container border border-outline-variant p-8 text-center space-y-2">
          <div className="font-title text-title-md text-on-surface">No operating expenses found</div>
          <p className="text-body-md text-on-surface-variant">
            {expenses.length > 0
              ? 'Nothing matches this period, filter and search.'
              : 'Record rent, electricity, internet, repairs, or equipment purchases to track shop overhead.'}
          </p>
        </div>
      ) : (
        <div className="rounded-md bg-surface-container border border-outline-variant divide-y divide-outline-variant">
          {visible.map((exp) => {
            const badge = operatingExpenseStatusBadge(exp.paymentStatus)
            return (
              <div
                key={exp.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-surface-container-high/40"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-title text-title-sm text-on-surface">{exp.number}</span>
                    <Badge variant={badge.tone}>{badge.label}</Badge>
                    <Badge variant={exp.nature === 'capital' ? 'accent' : 'neutral'}>
                      {exp.nature === 'capital' ? 'Capital' : 'Operating'}
                    </Badge>
                    {exp.isRecurring && exp.billingFrequency && (
                      <Badge variant="neutral">{BILLING_FREQUENCY_LABELS[exp.billingFrequency]}</Badge>
                    )}
                  </div>
                  <div className="text-body-md text-on-surface">
                    {OPERATING_CATEGORY_META[exp.category].label}
                    {exp.vendorName ? ` · ${exp.vendorName}` : ''}
                    {exp.description ? ` — ${exp.description}` : ''}
                  </div>
                  <div className="text-body-sm text-on-surface-variant">
                    Date: {exp.expenseDate}
                    {exp.receiptRef ? ` · Ref: ${exp.receiptRef}` : ''}
                    {exp.isVoided && exp.voidDate ? ` · Voided ${exp.voidDate}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-4">
                  <div className="text-right">
                    <div className="font-title text-title-md text-on-surface">{formatPaiseInr(exp.amountPaise)}</div>
                    {!exp.isVoided && exp.outstandingPaise > 0n && (
                      <div className="text-body-sm text-on-surface-variant">
                        Due: {formatPaiseInr(exp.outstandingPaise)}
                      </div>
                    )}
                  </div>
                  <Button type="button" size="sm" variant="secondary" onClick={() => setSelectedId(exp.id)}>
                    Details
                  </Button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {showRecord !== false && (
        <RecordOperatingExpenseDialog
          client={client}
          businessId={businessId}
          initialPrep={showRecord}
          onClose={() => setShowRecord(false)}
          onSaved={(msg) => {
            setShowRecord(false)
            setNotice(msg)
            void reload()
          }}
        />
      )}

      {selected && (
        <OperatingExpenseDetailsDialog
          key={selected.id}
          client={client}
          businessId={businessId}
          expense={selected}
          onClose={() => setSelectedId(null)}
          onChanged={(msg) => {
            setSelectedId(null)
            setNotice(msg)
            void reload()
          }}
          onPrepareNext={(prep) => {
            setSelectedId(null)
            setShowRecord(prep)
          }}
        />
      )}
    </div>
  )
}
