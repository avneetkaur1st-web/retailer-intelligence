import { useState } from 'react'
import { useExpenseActivity } from '../../hooks/useStaffOperations.ts'
import { useStaffSubmit } from '../../hooks/useStaffSubmit.ts'
import { decideClaim, recordStaffExpense } from '../../services/staffExpenseService.ts'
import type { StaffClient } from '../../services/staffService.ts'
import type { EmployeeRecord } from '../../types/staff.ts'
import { EXPENSE_CATEGORIES, type ExpenseFunding, type ExpenseRefund, type StaffExpense } from '../../types/staffExpenses.ts'
import type { Payment } from '../../types/staffPayroll.ts'
import { formatPaiseInr, paiseToDecimalString } from '../../utils/money.ts'
import {
  CATEGORY_LABELS,
  checkAmount,
  checkOptional,
  checkPastDay,
  checkReason,
  describePayment,
  EXPENSE_METHODS,
  expenseActions,
  expenseStatus,
  indiaDay,
  MAX_REFERENCE_LENGTH,
  METHOD_LABELS,
  momentOn,
  remainingOf,
  type ExpenseAction,
} from '../../utils/staffOperations.ts'
import { formatCalendarDate, MAX_REASON_LENGTH } from '../../utils/staffValidation.ts'
import { Badge } from '../ui/Badge.tsx'
import { Button } from '../ui/Button.tsx'
import { Modal } from '../ui/Modal.tsx'
import { SegmentedToggle } from '../ui/SegmentedToggle.tsx'
import { ReversalRows } from './PayrollDialogs.tsx'
import type { ActionDialogProps } from './StaffActionDialogs.tsx'
import { StaffForm, TextField } from './StaffFormFields.tsx'
import { Facts, HistoryList, HistoryRow, LoadedContent, SelectField } from './StaffPageParts.tsx'

const FUNDING_OPTIONS = [
  { value: 'business_paid', label: 'Business paid' },
  { value: 'employee_paid_reimbursable', label: 'Employee paid' },
] as const

export function AddExpenseDialog({
  client, businessId, employees, onClose, onSaved, onStale,
}: ActionDialogProps & { client: StaffClient | null; businessId: string; employees: readonly EmployeeRecord[] }) {
  const [now] = useState(() => new Date().toISOString())
  const today = indiaDay(now)
  const [form, setForm] = useState({
    funding: 'business_paid' as ExpenseFunding, employeeId: '', category: '', description: '', amount: '',
    day: today, paidDay: today, method: '', receipt: '',
  })
  const [errors, setErrors] = useState<Partial<Record<keyof typeof form, string>>>({})
  const isClaim = form.funding === 'employee_paid_reimbursable'
  const { submit, error, isSubmitting } = useStaffSubmit(
    () => onSaved(isClaim ? 'The claim was recorded. It needs your decision before it is paid back.' : 'The expense was recorded.'), onStale,
  )
  const set = (key: keyof typeof form) => (value: string) => setForm((previous) => ({ ...previous, [key]: value }))
  const close = () => {
    if (!isSubmitting) onClose()
  }

  const onSubmit = () => {
    const amount = checkAmount(form.amount, null)
    const day = checkPastDay(form.day, null, today)
    const paidDay = isClaim ? ({ ok: true, value: '' } as const) : checkPastDay(form.paidDay, null, today)
    const description = checkOptional(form.description, MAX_REASON_LENGTH)
    const receipt = checkOptional(form.receipt, MAX_REFERENCE_LENGTH)
    const found = {
      amount: amount.ok ? undefined : amount.error,
      day: day.ok ? undefined : day.error,
      paidDay: paidDay.ok ? undefined : paidDay.error,
      description: !description.ok ? description.error : description.value === null ? 'Enter a description.' : undefined,
      receipt: receipt.ok ? undefined : receipt.error,
      category: form.category === '' ? 'Choose a category.' : undefined,
      employeeId: isClaim && form.employeeId === '' ? 'Choose who paid.' : undefined,
      method: !isClaim && form.method === '' ? 'Choose how it was paid.' : undefined,
    }
    setErrors(found)
    if (Object.values(found).some(Boolean) || !amount.ok || !day.ok || !paidDay.ok || !description.ok || !receipt.ok) return
    void submit((idempotencyKey) =>
      recordStaffExpense(client, {
        businessId,
        idempotencyKey,
        expense: {
          funding: form.funding,
          employeeId: form.employeeId || null,
          category: form.category,
          description: description.value,
          amountPaise: amount.value,
          expenseDate: day.value,
          businessPaidAt: isClaim ? null : momentOn(paidDay.value, now, null),
          businessMethod: isClaim ? null : form.method,
          receiptRef: receipt.value,
        },
      }),
    )
  }

  return (
    <Modal isOpen onClose={close} eyebrow="Staff expense" title="Add expense" closeLabel="Close add expense dialog">
      <StaffForm submitLabel={isClaim ? 'Record claim' : 'Record expense'} error={error} isSubmitting={isSubmitting} onCancel={close} onSubmit={onSubmit}>
        <div className="flex flex-col items-start gap-gutter-xs">
          <SegmentedToggle ariaLabel="Who paid" options={FUNDING_OPTIONS} value={form.funding} onChange={(funding) => { if (!isSubmitting) setForm((p) => ({ ...p, funding })) }} />
          <p className="font-body text-body-sm text-on-surface-variant">
            {isClaim ? 'The employee used their own money and the business will pay them back.' : 'The business already paid for this.'}
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
          <SelectField
            label="Category" value={form.category} onChange={set('category')} error={errors.category} disabled={isSubmitting}
            options={[{ value: '', label: 'Choose…' }, ...EXPENSE_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABELS[c] }))]}
          />
          <SelectField
            label={isClaim ? 'Employee' : 'Employee (optional)'} value={form.employeeId} onChange={set('employeeId')} error={errors.employeeId} disabled={isSubmitting}
            options={[
              { value: '', label: isClaim ? 'Choose…' : 'No one in particular' },
              ...employees.filter((e) => !e.isAnonymized).map((e) => ({ value: e.id, label: `${e.fullName} (${e.employeeCode})` })),
            ]}
          />
          <TextField label="Amount (₹)" inputMode="decimal" value={form.amount} onChange={set('amount')} error={errors.amount} disabled={isSubmitting} />
          <TextField label="Expense date" type="date" value={form.day} max={today} onChange={set('day')} error={errors.day} disabled={isSubmitting} help="Decides the month it counts in." />
          {isClaim ? null : (
            <>
              <TextField label="Paid on" type="date" value={form.paidDay} max={today} onChange={set('paidDay')} error={errors.paidDay} disabled={isSubmitting} />
              <SelectField
                label="Method" value={form.method} onChange={set('method')} error={errors.method} disabled={isSubmitting}
                options={[{ value: '', label: 'Choose…' }, ...EXPENSE_METHODS.map((m) => ({ value: m, label: METHOD_LABELS[m] }))]}
              />
            </>
          )}
        </div>
        <TextField label="Description" value={form.description} onChange={set('description')} maxLength={MAX_REASON_LENGTH} error={errors.description} disabled={isSubmitting} placeholder="e.g., Bus fare to the wholesale market" />
        <TextField label="Receipt or bill number (optional)" value={form.receipt} onChange={set('receipt')} maxLength={MAX_REFERENCE_LENGTH} error={errors.receipt} disabled={isSubmitting} />
      </StaffForm>
    </Modal>
  )
}

export function DecideClaimDialog({
  client, expense, employeeName, decision = 'approve', onClose, onSaved, onStale,
}: ActionDialogProps & { client: StaffClient | null; expense: StaffExpense; employeeName: string; decision?: 'approve' | 'reject' }) {
  const [form, setForm] = useState({ decision, amount: paiseToDecimalString(expense.amountPaise), note: '' })
  const [errors, setErrors] = useState<{ amount?: string; note?: string }>({})
  const isApproval = form.decision === 'approve'
  const { submit, error, isSubmitting } = useStaffSubmit(
    () => onSaved(`Claim ${expense.number} was ${isApproval ? 'approved' : 'rejected'}.`), onStale,
  )
  const close = () => {
    if (!isSubmitting) onClose()
  }
  return (
    <Modal isOpen onClose={close} eyebrow={expense.number} title="Decide claim" closeLabel="Close claim decision dialog">
      <StaffForm
        submitLabel={isApproval ? 'Approve claim' : 'Reject claim'} submitVariant={isApproval ? 'primary' : 'danger-outline'}
        error={error} isSubmitting={isSubmitting} onCancel={close}
        onSubmit={() => {
          const amount = isApproval ? checkAmount(form.amount, expense.amountPaise, 'claimed') : ({ ok: true, value: null } as const)
          // The reason for a rejection is asked for here; the database allows none.
          const note = isApproval ? checkOptional(form.note, MAX_REASON_LENGTH) : checkReason(form.note)
          setErrors({ amount: amount.ok ? undefined : amount.error, note: note.ok ? undefined : note.error })
          if (amount.ok && note.ok) void submit(() => decideClaim(client, { expenseId: expense.id, approvedPaise: amount.value, note: note.value }))
        }}
      >
        <p className="font-body text-body-md text-on-surface">
          {`${employeeName} claims ${formatPaiseInr(expense.amountPaise)} for: ${expense.description ?? CATEGORY_LABELS[expense.category]}. The decision cannot be changed later.`}
        </p>
        <SegmentedToggle
          ariaLabel="Decision" className="self-start" value={form.decision} onChange={(decision) => { if (!isSubmitting) setForm((p) => ({ ...p, decision })) }}
          options={[{ value: 'approve', label: 'Approve' }, { value: 'reject', label: 'Reject' }]}
        />
        {isApproval ? (
          <TextField
            label="Approved amount (₹)" inputMode="decimal" value={form.amount} error={errors.amount} disabled={isSubmitting}
            onChange={(amount) => setForm((p) => ({ ...p, amount }))}
          />
        ) : null}
        <TextField
          label={isApproval ? 'Note (optional)' : 'Reason'} value={form.note} maxLength={MAX_REASON_LENGTH} error={errors.note} disabled={isSubmitting}
          onChange={(note) => setForm((p) => ({ ...p, note }))}
        />
      </StaffForm>
    </Modal>
  )
}

const ACTION_LABELS: Readonly<Record<ExpenseAction, string>> = {
  decide: 'Decide claim',
  withdraw: 'Withdraw claim',
  reimburse: 'Pay back',
  refund: 'Record refund',
  void: 'Void',
}

interface ExpenseDetailsDialogProps {
  client: StaffClient | null
  businessId: string
  expense: StaffExpense
  employeeName: string
  onClose: () => void
  onAction: (action: ExpenseAction) => void
  onReverse: (payment: Payment, leftPaise: bigint) => void
  onVoidRefund: (refund: ExpenseRefund) => void
}

export function ExpenseDetailsDialog({ client, businessId, expense, employeeName, onClose, onAction, onReverse, onVoidRefund }: ExpenseDetailsDialogProps) {
  const activity = useExpenseActivity(client, businessId, expense.id)
  const status = expenseStatus(expense)
  const actions = expenseActions(expense)
  const isClaim = expense.funding === 'employee_paid_reimbursable'
  const data = activity.value
  return (
    <Modal
      isOpen onClose={onClose} size="xl" eyebrow={expense.number} title={expense.description ?? CATEGORY_LABELS[expense.category]} closeLabel="Close expense details dialog"
      footer={
        actions.length > 0 ? (
          <>
            {[...actions].reverse().map((action) => (
              <Button writeAction
                key={action} size="sm" onClick={() => onAction(action)}
                variant={action === 'void' ? 'danger-outline' : action === 'withdraw' ? 'secondary' : 'primary'}
              >
                {ACTION_LABELS[action]}
              </Button>
            ))}
          </>
        ) : undefined
      }
    >
      <div><Badge variant={status.tone}>{status.label}</Badge></div>
      <Facts
        facts={[
          ['Amount', formatPaiseInr(expense.amountPaise)],
          ['Expense date', formatCalendarDate(expense.expenseDate)],
          ['Category', CATEGORY_LABELS[expense.category] ?? expense.category],
          ['Employee', employeeName],
          ...(expense.receiptRef ? ([['Receipt', expense.receiptRef]] as const) : []),
          ...(expense.businessPaidAt
            ? ([['Paid by the business', `${formatCalendarDate(indiaDay(expense.businessPaidAt))}, ${METHOD_LABELS[expense.businessMethod ?? ''] ?? ''}`]] as const)
            : []),
          ...(expense.approvedPaise !== null
            ? ([['Approved', formatPaiseInr(expense.approvedPaise)], ['Still to pay back', formatPaiseInr(expense.owedPaise)]] as const)
            : []),
          ...(expense.decisionNote ? ([['Decision note', expense.decisionNote]] as const) : []),
          ...(expense.voidReason ? ([['Reason for voiding', expense.voidReason]] as const) : []),
        ]}
      />
      <LoadedContent noun="payments" hasLoaded={data !== null} isLoading={activity.isLoading} error={activity.error} reload={activity.reload}>
        {data && isClaim ? (
          <HistoryList title="Paid back" empty={data.payments.length === 0 ? 'Nothing paid back.' : null}>
            {data.payments.map((payment) => {
              const left = remainingOf(payment, data.reversals)
              return [
                <HistoryRow
                  key={payment.id} title={formatPaiseInr(payment.amountPaise)} muted={left === 0n} details={[describePayment(payment)]}
                  action={left > 0n ? <Button writeAction variant="secondary" size="sm" aria-label={`Reverse ${payment.number}`} onClick={() => onReverse(payment, left)}>Reverse</Button> : null}
                />,
                <ReversalRows key={`${payment.id}-reversals`} paymentId={payment.id} reversals={data.reversals} />,
              ]
            })}
          </HistoryList>
        ) : data ? (
          <HistoryList title="Refunds received" empty={data.refunds.length === 0 ? 'No refund recorded.' : null}>
            {data.refunds.map((refund) => (
              <HistoryRow
                key={refund.id} title={formatPaiseInr(refund.amountPaise)} muted={refund.isVoided}
                details={[describePayment({ ...refund, paidAt: refund.refundedAt }), refund.reason, refund.isVoided ? `Voided: ${refund.voidReason}` : null]}
                action={refund.isVoided ? null : <Button writeAction variant="secondary" size="sm" aria-label={`Void refund ${refund.number}`} onClick={() => onVoidRefund(refund)}>Void</Button>}
              />
            ))}
          </HistoryList>
        ) : null}
      </LoadedContent>
    </Modal>
  )
}
