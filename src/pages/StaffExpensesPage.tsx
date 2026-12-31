import { Plus } from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'
import { PANEL_LINK_CLASSES } from '../components/shared/Panel.tsx'
import { AddExpenseDialog, DecideClaimDialog, ExpenseDetailsDialog } from '../components/staff/ExpenseDialogs.tsx'
import { MoneyDialog, ReasonDialog } from '../components/staff/StaffActionDialogs.tsx'
import { CountTabs, EmptyPanel, StaffPageFrame } from '../components/staff/StaffPageParts.tsx'
import { Badge } from '../components/ui/Badge.tsx'
import { Button } from '../components/ui/Button.tsx'
import { SearchInput } from '../components/ui/SearchInput.tsx'
import { useBusiness } from '../hooks/useBusiness.ts'
import { useEmployees } from '../hooks/useStaff.ts'
import { useStaffExpenses } from '../hooks/useStaffOperations.ts'
import { supabase } from '../lib/supabase.ts'
import {
  recordExpenseRefund,
  recordReimbursement,
  reverseReimbursement,
  voidExpenseRefund,
  voidStaffExpense,
  withdrawClaim,
} from '../services/staffExpenseService.ts'
import type { StaffClient } from '../services/staffService.ts'
import type { ExpenseRefund, StaffExpense } from '../types/staffExpenses.ts'
import type { Payment } from '../types/staffPayroll.ts'
import { formatPaiseInr } from '../utils/money.ts'
import { monthSpending } from '../utils/staffDisplay.ts'
import {
  CATEGORY_LABELS,
  EXPENSE_METHODS,
  expenseStatus,
  expenseTotals,
  filterExpenses,
  formatMonth,
  SALARY_METHODS,
  type ExpenseAction,
  type ExpenseFilter,
} from '../utils/staffOperations.ts'
import { formatCalendarDate, todayInIndia } from '../utils/staffValidation.ts'

type OpenDialog =
  | { readonly kind: 'add' }
  | {
      readonly kind: 'details' | ExpenseAction
      readonly expenseId: string
      readonly decision?: 'approve' | 'reject'
      /** Opened from the board, so closing goes back there and not to the details. */
      readonly isDirect?: boolean
    }
  | { readonly kind: 'reverse'; readonly expenseId: string; readonly payment: Payment; readonly leftPaise: bigint }
  | { readonly kind: 'void_refund'; readonly expenseId: string; readonly refund: ExpenseRefund }

/** Cards shown in one column before "Show all". */
const BOARD_LIMIT = 3

export function StaffExpensesPage() {
  const { business } = useBusiness()
  if (!business) return null
  return <ExpensesContent key={business.id} client={supabase} businessId={business.id} storeName={business.storeName} />
}

function ExpensesContent({ client, businessId, storeName }: { client: StaffClient | null; businessId: string; storeName: string }) {
  const staff = useEmployees(client, businessId)
  const expenses = useStaffExpenses(client, businessId)
  const [filter, setFilter] = useState<ExpenseFilter>('all')
  const [search, setSearch] = useState('')
  const [dialog, setDialog] = useState<OpenDialog | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const all = expenses.value ?? []
  const totals = expenseTotals(all)
  const nameOf = (id: string | null) => (id === null ? '—' : (staff.employees.find((e) => e.id === id)?.fullName ?? 'Unknown employee'))
  const visible = filterExpenses(all, filter, search, nameOf)
  const selected = dialog && 'expenseId' in dialog ? (all.find((e) => e.id === dialog.expenseId) ?? null) : null

  const open = (next: OpenDialog) => {
    setMessage(null)
    setDialog(next)
  }
  const reload = () => {
    staff.reload()
    expenses.reload()
  }
  const formProps = {
    onClose: () =>
      setDialog(selected && !(dialog && 'isDirect' in dialog && dialog.isDirect) ? { kind: 'details', expenseId: selected.id } : null),
    onStale: expenses.reload,
    onSaved: (text: string) => {
      setDialog(null)
      setMessage(text)
      expenses.reload()
    },
  }

  const status = (expense: StaffExpense) => {
    const { label, tone } = expenseStatus(expense)
    return <Badge variant={tone}>{label}</Badge>
  }
  const count = (value: ExpenseFilter) => filterExpenses(all, value, '', nameOf).length
  const month = todayInIndia()
  const spending = monthSpending(all, month)
  const monthName = formatMonth(month).split(' ')[0]
  const listRef = useRef<HTMLElement>(null)
  const showList = (value: ExpenseFilter) => {
    setSearch('')
    setFilter(value)
    listRef.current?.scrollIntoView({ block: 'start' })
    listRef.current?.focus({ preventScroll: true })
  }
  const card = (expense: StaffExpense, amountPaise: bigint, actions?: ReactNode) => (
    <li key={expense.id} className="min-w-0 rounded-lg bg-surface-container p-gutter-md flex flex-col gap-gutter-sm">
      <button
        type="button"
        onClick={() => open({ kind: 'details', expenseId: expense.id })}
        className="min-w-0 text-left rounded cursor-pointer hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <span className="sr-only">View </span>
        <span className="flex items-baseline justify-between gap-gutter-sm font-title text-title-sm text-on-surface">
          <span className="min-w-0 break-words">{expense.description ?? CATEGORY_LABELS[expense.category]}</span>
          <span className="shrink-0 tabular-nums">{formatPaiseInr(amountPaise)}</span>
        </span>
        <span className="block font-body text-body-sm text-on-surface-variant break-words">
          {expense.employeeId === null ? 'No one in particular' : `${expense.funding === 'business_paid' ? 'For' : 'Paid by'} ${nameOf(expense.employeeId)}`}
        </span>
        <span className="block font-body text-body-sm text-on-surface-variant">
          {CATEGORY_LABELS[expense.category] ?? expense.category}, {formatCalendarDate(expense.expenseDate)}
        </span>
      </button>
      {actions}
    </li>
  )
  const direct = (expense: StaffExpense, kind: ExpenseAction, decision?: 'approve' | 'reject') =>
    open({ kind, expenseId: expense.id, decision, isDirect: true })
  const toDecide = filterExpenses(all, 'to_decide', '', nameOf)
  const toPay = filterExpenses(all, 'to_pay', '', nameOf)
  const businessPaid = filterExpenses(all, 'business_paid', '', nameOf).filter(
    (e) => !e.isVoided && e.expenseDate.slice(0, 7) === month.slice(0, 7),
  )

  return (
    <>
      <StaffPageFrame
        title={`${storeName} staff expenses`}
        subtitle={
          expenses.value
            ? `${totals.waitingCount} ${totals.waitingCount === 1 ? 'claim needs' : 'claims need'} a decision (${formatPaiseInr(totals.waitingPaise)}), ${formatPaiseInr(totals.owedPaise)} to pay back`
            : undefined
        }
        message={message}
        noun="expenses"
        hasLoaded={expenses.value !== null && staff.hasLoaded}
        isLoading={expenses.isLoading || staff.isLoading}
        error={expenses.error ?? staff.error}
        reload={reload}
        actions={
          <Button writeAction leftIcon={<Plus className="w-4 h-4" />} disabled={expenses.value === null || !staff.hasLoaded} onClick={() => open({ kind: 'add' })}>
            Add expense
          </Button>
        }
      >
        {all.length === 0 ? (
          <EmptyPanel title="No staff expenses yet">
            <p>Record what the business spends on staff, or what employees paid and want back.</p>
          </EmptyPanel>
        ) : (
          <>
            <div className="grid grid-cols-1 lg:grid-cols-3 items-stretch gap-gutter-md">
              <BoardColumn
                title="Needs your decision" total={totals.waitingPaise} colour="bg-golden" empty="Nothing to decide."
                hidden={toDecide.length - BOARD_LIMIT} onShowAll={() => showList('to_decide')}
              >
                {toDecide.slice(0, BOARD_LIMIT).map((e) =>
                  card(
                    e,
                    e.amountPaise,
                    <div className="grid grid-cols-2 gap-gutter-sm">
                      <Button writeAction variant="dark" size="sm" aria-label={`Approve claim ${e.number}`} onClick={() => direct(e, 'decide', 'approve')}>Approve</Button>
                      <Button writeAction variant="secondary" size="sm" aria-label={`Reject claim ${e.number}`} onClick={() => direct(e, 'decide', 'reject')}>Reject</Button>
                    </div>,
                  ),
                )}
              </BoardColumn>
              <BoardColumn
                title="To pay back" total={totals.owedPaise} colour="bg-apricot" empty="Nothing to pay back."
                hidden={toPay.length - BOARD_LIMIT} onShowAll={() => showList('to_pay')}
              >
                {toPay.slice(0, BOARD_LIMIT).map((e) =>
                  card(
                    e,
                    e.owedPaise,
                    <Button writeAction variant="dark" size="sm" fullWidth aria-label={`Record payment for ${e.number}`} onClick={() => direct(e, 'reimburse')}>Record payment</Button>,
                  ),
                )}
              </BoardColumn>
              <BoardColumn
                title="Paid by the business" note={`In ${monthName}`} total={spending.businessPaise} colour="bg-pink" empty={`Nothing in ${monthName}.`}
                hidden={businessPaid.length - BOARD_LIMIT} onShowAll={() => showList('business_paid')}
              >
                {businessPaid.slice(0, BOARD_LIMIT).map((e) => card(e, e.amountPaise))}
              </BoardColumn>
            </div>

            <section aria-label={`Spent on staff in ${monthName}`} className="rounded-xl bg-surface-container p-gutter-md sm:p-gutter-lg flex flex-wrap items-center justify-between gap-x-gutter-lg gap-y-gutter-xs">
              <h3 className="font-title text-title-md text-on-surface">Spent on staff in {monthName}, beyond salaries</h3>
              <p className="font-body text-body-sm text-on-surface-variant sm:ml-auto">Business payments and approved claims, before refunds</p>
              <p className="font-headline text-headline-lg-mobile tabular-nums text-on-surface">{formatPaiseInr(spending.totalPaise)}</p>
            </section>

            <section ref={listRef} tabIndex={-1} aria-label="All expenses" className="scroll-mt-20 min-w-0 rounded-xl bg-surface-container p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md focus:outline-none">
              <div className="flex flex-wrap items-center justify-between gap-gutter-md">
                <h3 className="font-headline text-headline-sm font-extrabold text-on-surface">All expenses</h3>
                <SearchInput label="Search expenses" placeholder="Description, number or employee" value={search} onChange={setSearch} />
              </div>
              <CountTabs
                ariaLabel="Filter expenses" value={filter} onChange={setFilter}
                options={[
                  { value: 'all', label: 'All', count: count('all') },
                  { value: 'to_decide', label: 'Needs decision', count: count('to_decide') },
                  { value: 'to_pay', label: 'To pay back', count: count('to_pay') },
                  { value: 'business_paid', label: 'Business paid', count: count('business_paid') },
                ]}
              />
              {visible.length === 0 ? (
                <div className="flex flex-col items-start gap-gutter-sm border-t border-outline-variant pt-gutter-md">
                  <p className="font-body text-body-md text-on-surface-variant">No matching expenses.</p>
                  <Button variant="secondary" size="sm" onClick={() => { setFilter('all'); setSearch('') }}>Show all expenses</Button>
                </div>
              ) : (
                <ul className="divide-y divide-outline-variant border-t border-outline-variant">
                  {visible.map((e) => (
                    <li key={e.id} className="py-3 last:pb-0 grid grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_9rem_7rem_3rem] items-center gap-x-gutter-md gap-y-gutter-xs">
                      <div className="min-w-0">
                        <p className="font-title text-title-sm text-on-surface break-words">{e.description ?? CATEGORY_LABELS[e.category]}</p>
                        <p className="font-body text-body-sm text-on-surface-variant">{e.number}, {CATEGORY_LABELS[e.category] ?? e.category}</p>
                      </div>
                      <p className="col-start-1 md:col-auto font-body text-body-sm text-on-surface break-words">
                        {formatCalendarDate(e.expenseDate)}{e.employeeId === null ? '' : `, ${nameOf(e.employeeId)}`}
                      </p>
                      <div className="col-start-1 md:col-auto">{status(e)}</div>
                      <p className="col-start-2 row-start-1 md:col-auto md:row-auto text-right font-title text-title-sm tabular-nums text-on-surface">{formatPaiseInr(e.amountPaise)}</p>
                      <button
                        type="button" aria-label={`View expense ${e.number}`} onClick={() => open({ kind: 'details', expenseId: e.id })}
                        className={`${PANEL_LINK_CLASSES} min-h-9 col-start-2 md:col-auto text-right cursor-pointer`}
                      >
                        View
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </StaffPageFrame>

      {dialog?.kind === 'add' ? <AddExpenseDialog {...formProps} client={client} businessId={businessId} employees={staff.employees} /> : null}
      {selected && dialog?.kind === 'details' ? (
        <ExpenseDetailsDialog
          client={client} businessId={businessId} expense={selected} employeeName={nameOf(selected.employeeId)}
          onClose={() => setDialog(null)}
          onAction={(kind) => open({ kind, expenseId: selected.id })}
          onReverse={(payment, leftPaise) => open({ kind: 'reverse', expenseId: selected.id, payment, leftPaise })}
          onVoidRefund={(refund) => open({ kind: 'void_refund', expenseId: selected.id, refund })}
        />
      ) : null}
      {selected && dialog?.kind === 'decide' ? (
        <DecideClaimDialog {...formProps} client={client} expense={selected} employeeName={nameOf(selected.employeeId)} decision={dialog.decision} />
      ) : null}
      {selected && dialog?.kind === 'withdraw' ? (
        <ReasonDialog
          {...formProps} eyebrow={selected.number} title="Withdraw claim" submitLabel="Withdraw claim" savedMessage={`Claim ${selected.number} was withdrawn.`}
          description="Use this when the employee no longer wants the money back. It cannot be undone."
          send={(reason) => withdrawClaim(client, selected.id, reason)}
        />
      ) : null}
      {selected && dialog?.kind === 'void' ? (
        <ReasonDialog
          {...formProps} eyebrow={selected.number} title="Void expense" submitLabel="Void expense" savedMessage={`Expense ${selected.number} was voided.`}
          description="Use this for an expense recorded by mistake. It stays in the list, no longer counts, and cannot be restored."
          send={(reason) => voidStaffExpense(client, selected.id, reason)}
        />
      ) : null}
      {selected && dialog?.kind === 'reimburse' ? (
        <MoneyDialog
          {...formProps} eyebrow={selected.number} title={`Pay back ${nameOf(selected.employeeId)}`} submitLabel="Record payment"
          description="Records money you already paid back. The app does not move money."
          savedMessage={`The payment for ${selected.number} was recorded.`} dateLabel="Paid on" maxPaise={selected.owedPaise}
          earliest={selected.expenseDate} methods={SALARY_METHODS}
          send={(idempotencyKey, { amountPaise, at, method, reference }) =>
            recordReimbursement(client, { expenseId: selected.id, idempotencyKey, amountPaise, paidAt: at, method, reference })
          }
        />
      ) : null}
      {selected && dialog?.kind === 'refund' ? (
        <MoneyDialog
          {...formProps} eyebrow={selected.number} title="Record refund" submitLabel="Record refund"
          description="Records money the seller gave back to the business." savedMessage={`The refund for ${selected.number} was recorded.`}
          dateLabel="Received on" maxPaise={selected.amountPaise - selected.refundedPaise}
          earliest={selected.businessPaidAt ?? selected.expenseDate} methods={EXPENSE_METHODS} withReason
          send={(idempotencyKey, { amountPaise, at, method, reference, reason }) =>
            recordExpenseRefund(client, { expenseId: selected.id, idempotencyKey, amountPaise, refundedAt: at, method, reference, reason })
          }
        />
      ) : null}
      {dialog?.kind === 'reverse' ? (
        <MoneyDialog
          {...formProps} eyebrow={dialog.payment.number} title="Reverse payment" submitLabel="Reverse payment"
          description="Use this when the payment was wrong or came back. The amount is owed to the employee again."
          savedMessage={`Payment ${dialog.payment.number} was reversed.`} dateLabel="Reversed on" maxPaise={dialog.leftPaise}
          earliest={dialog.payment.paidAt} withReason
          send={(idempotencyKey, { amountPaise, at, isToday, reason }) =>
            reverseReimbursement(client, { paymentId: dialog.payment.id, idempotencyKey, amountPaise, reason, reversedAt: isToday ? null : at })
          }
        />
      ) : null}
      {dialog?.kind === 'void_refund' ? (
        <ReasonDialog
          {...formProps} eyebrow={dialog.refund.number} title="Void refund" submitLabel="Void refund" savedMessage={`Refund ${dialog.refund.number} was voided.`}
          description={`Use this for a refund of ${formatPaiseInr(dialog.refund.amountPaise)} recorded by mistake. It cannot be restored.`}
          send={(reason) => voidExpenseRefund(client, dialog.refund.id, reason)}
        />
      ) : null}
    </>
  )
}

interface BoardColumnProps {
  title: string
  note?: string
  total: bigint
  colour: string
  empty: string
  /** How many are left out; zero or less when all are shown. */
  hidden: number
  onShowAll: () => void
  children: readonly ReactNode[]
}

function BoardColumn({ title, note, total, colour, empty, hidden, onShowAll, children }: BoardColumnProps) {
  return (
    <section aria-label={title} className={`min-w-0 rounded-xl ${colour} text-chocolate p-gutter-md flex flex-col gap-gutter-sm`}>
      <header>
        <div className="flex flex-wrap items-baseline justify-between gap-x-gutter-sm">
          <h3 className="font-headline text-headline-sm">{title}</h3>
          {note ? <p className="font-body text-body-sm">{note}</p> : null}
        </div>
        <p className="font-headline text-headline-lg-mobile sm:text-headline-lg tabular-nums break-words">{formatPaiseInr(total)}</p>
      </header>
      {children.length === 0 ? <p className="font-body text-body-md">{empty}</p> : <ul className="flex flex-col gap-gutter-sm">{children}</ul>}
      {hidden > 0 ? (
        <button type="button" onClick={onShowAll} className="self-start min-h-9 font-label text-label-lg font-bold underline cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-chocolate">
          Show {hidden} more
        </button>
      ) : null}
    </section>
  )
}
