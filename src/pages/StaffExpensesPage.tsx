import { Plus, ReceiptText } from 'lucide-react'
import { useState } from 'react'
import { DataTable, type DataTableColumn } from '../components/shared/DataTable.tsx'
import { AddExpenseDialog, DecideClaimDialog, ExpenseDetailsDialog } from '../components/staff/ExpenseDialogs.tsx'
import { MoneyDialog, ReasonDialog } from '../components/staff/StaffActionDialogs.tsx'
import { EmptyPanel, StaffPageFrame } from '../components/staff/StaffPageParts.tsx'
import { Badge } from '../components/ui/Badge.tsx'
import { Button } from '../components/ui/Button.tsx'
import { FilterPills } from '../components/ui/FilterPills.tsx'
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
import {
  CATEGORY_LABELS,
  EXPENSE_METHODS,
  expenseStatus,
  expenseTotals,
  filterExpenses,
  SALARY_METHODS,
  type ExpenseAction,
  type ExpenseFilter,
} from '../utils/staffOperations.ts'
import { formatCalendarDate } from '../utils/staffValidation.ts'

type OpenDialog =
  | { readonly kind: 'add' }
  | { readonly kind: 'details' | ExpenseAction; readonly expenseId: string }
  | { readonly kind: 'reverse'; readonly expenseId: string; readonly payment: Payment; readonly leftPaise: bigint }
  | { readonly kind: 'void_refund'; readonly expenseId: string; readonly refund: ExpenseRefund }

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
    onClose: () => setDialog(selected ? { kind: 'details', expenseId: selected.id } : null),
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
  const view = (expense: StaffExpense) => (
    <Button variant="secondary" size="sm" aria-label={`View expense ${expense.number}`} onClick={() => open({ kind: 'details', expenseId: expense.id })}>View</Button>
  )
  const columns: readonly DataTableColumn<StaffExpense>[] = [
    {
      key: 'expense',
      header: 'Expense',
      renderCell: (e) => (
        <div className="flex flex-col min-w-0 max-w-72">
          <span className="font-body text-body-md text-on-surface truncate">{e.description ?? CATEGORY_LABELS[e.category]}</span>
          <span className="font-body text-body-sm text-on-surface-variant">{e.number} • {CATEGORY_LABELS[e.category] ?? e.category}</span>
        </div>
      ),
    },
    { key: 'date', header: 'Date', renderCell: (e) => <span className="font-body text-body-sm text-on-surface whitespace-nowrap">{formatCalendarDate(e.expenseDate)}</span> },
    { key: 'employee', header: 'Employee', renderCell: (e) => <span className="block max-w-48 truncate font-body text-body-md text-on-surface">{nameOf(e.employeeId)}</span> },
    { key: 'status', header: 'Status', renderCell: status },
    { key: 'amount', header: 'Amount', align: 'right', renderCell: (e) => <span className="font-mono tabular-nums text-body-md text-on-surface whitespace-nowrap">{formatPaiseInr(e.amountPaise)}</span> },
    { key: 'actions', header: 'Details', align: 'right', renderCell: view },
  ]

  return (
    <>
      <StaffPageFrame
        title={`${storeName} — Staff Expenses`}
        subtitle={
          expenses.value
            ? `${totals.waitingCount} ${totals.waitingCount === 1 ? 'claim needs' : 'claims need'} a decision (${formatPaiseInr(totals.waitingPaise)}) • ${formatPaiseInr(totals.owedPaise)} to pay back`
            : undefined
        }
        message={message}
        noun="expenses"
        hasLoaded={expenses.value !== null && staff.hasLoaded}
        isLoading={expenses.isLoading || staff.isLoading}
        error={expenses.error ?? staff.error}
        reload={reload}
        actions={
          <Button size="sm" leftIcon={<Plus className="w-4 h-4" />} disabled={expenses.value === null || !staff.hasLoaded} onClick={() => open({ kind: 'add' })}>
            Add Expense
          </Button>
        }
      >
        {all.length === 0 ? (
          <EmptyPanel icon={<ReceiptText className="w-8 h-8" />} title="No staff expenses yet">
            <p>Record what the business spends on staff, or what employees paid and want back.</p>
          </EmptyPanel>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-gutter-md">
              <SearchInput label="Search expenses" placeholder="Search description, number or employee" value={search} onChange={setSearch} />
              <FilterPills
                ariaLabel="Filter expenses" value={filter} onChange={setFilter}
                options={[
                  { value: 'all', label: 'All' },
                  { value: 'to_decide', label: 'Needs decision' },
                  { value: 'to_pay', label: 'To pay back' },
                  { value: 'business_paid', label: 'Business paid' },
                ]}
              />
            </div>
            {visible.length === 0 ? (
              <EmptyPanel title="No matching expenses">
                <Button variant="secondary" size="sm" onClick={() => { setFilter('all'); setSearch('') }}>Show All Expenses</Button>
              </EmptyPanel>
            ) : (
              <>
                <ul className="sm:hidden flex flex-col gap-gutter-sm">
                  {visible.map((e) => (
                    <li key={e.id} className="rounded-md bg-surface-container border border-outline-variant p-gutter-md flex flex-col gap-gutter-sm">
                      <div className="flex items-start justify-between gap-gutter-sm">
                        <div className="min-w-0">
                          <p className="font-body text-body-md text-on-surface break-words">{e.description ?? CATEGORY_LABELS[e.category]}</p>
                          <p className="font-body text-body-sm text-on-surface-variant break-words">{e.number} • {formatCalendarDate(e.expenseDate)} • {nameOf(e.employeeId)}</p>
                        </div>
                        {status(e)}
                      </div>
                      <div className="flex items-center justify-between gap-gutter-sm pt-gutter-xs border-t border-outline-variant">
                        <span className="font-mono tabular-nums text-body-md text-on-surface">{formatPaiseInr(e.amountPaise)}</span>
                        {view(e)}
                      </div>
                    </li>
                  ))}
                </ul>
                <div className="hidden sm:block">
                  <DataTable columns={columns} rows={visible} getRowKey={(e) => e.id} caption="Staff expenses" />
                </div>
              </>
            )}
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
        <DecideClaimDialog {...formProps} client={client} expense={selected} employeeName={nameOf(selected.employeeId)} />
      ) : null}
      {selected && dialog?.kind === 'withdraw' ? (
        <ReasonDialog
          {...formProps} eyebrow={selected.number} title="Withdraw Claim" submitLabel="Withdraw Claim" savedMessage={`Claim ${selected.number} was withdrawn.`}
          description="Use this when the employee no longer wants the money back. It cannot be undone."
          send={(reason) => withdrawClaim(client, selected.id, reason)}
        />
      ) : null}
      {selected && dialog?.kind === 'void' ? (
        <ReasonDialog
          {...formProps} eyebrow={selected.number} title="Void Expense" submitLabel="Void Expense" savedMessage={`Expense ${selected.number} was voided.`}
          description="Use this for an expense recorded by mistake. It stays in the list, no longer counts, and cannot be restored."
          send={(reason) => voidStaffExpense(client, selected.id, reason)}
        />
      ) : null}
      {selected && dialog?.kind === 'reimburse' ? (
        <MoneyDialog
          {...formProps} eyebrow={selected.number} title={`Pay Back ${nameOf(selected.employeeId)}`} submitLabel="Record Payment"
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
          {...formProps} eyebrow={selected.number} title="Record Refund" submitLabel="Record Refund"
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
          {...formProps} eyebrow={dialog.payment.number} title="Reverse Payment" submitLabel="Reverse Payment"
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
          {...formProps} eyebrow={dialog.refund.number} title="Void Refund" submitLabel="Void Refund" savedMessage={`Refund ${dialog.refund.number} was voided.`}
          description={`Use this for a refund of ${formatPaiseInr(dialog.refund.amountPaise)} recorded by mistake. It cannot be restored.`}
          send={(reason) => voidExpenseRefund(client, dialog.refund.id, reason)}
        />
      ) : null}
    </>
  )
}
