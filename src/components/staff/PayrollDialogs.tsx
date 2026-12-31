import { useState } from 'react'
import { useStaffSubmit } from '../../hooks/useStaffSubmit.ts'
import { addPayrollAdjustment } from '../../services/staffPayrollService.ts'
import type { StaffClient } from '../../services/staffService.ts'
import type { PaymentReversal, PayrollLine, PayrollRunDetails, SalaryBalance, SalaryPayment } from '../../types/staffPayroll.ts'
import { formatPaiseInr } from '../../utils/money.ts'
import { checkAmount, checkReason, describePayment, formatMonth, indiaDay, remainingOf } from '../../utils/staffOperations.ts'
import { formatCalendarDate, MAX_REASON_LENGTH } from '../../utils/staffValidation.ts'
import { Button } from '../ui/Button.tsx'
import { Modal } from '../ui/Modal.tsx'
import type { ActionDialogProps } from './StaffActionDialogs.tsx'
import { StaffForm, TextField } from './StaffFormFields.tsx'
import { Facts, HistoryList, HistoryRow, SelectField } from './StaffPageParts.tsx'

/** Adds to or reduces a finalized salary, for example a bonus or an advance. */
export function AdjustmentDialog({
  client, runId, month, line, owedPaise, onClose, onSaved, onStale,
}: ActionDialogProps & { client: StaffClient | null; runId: string; month: string; line: PayrollLine; owedPaise: bigint }) {
  const [form, setForm] = useState({ kind: 'add' as 'add' | 'reduce', amount: '', reason: '' })
  const [errors, setErrors] = useState<{ amount?: string; reason?: string }>({})
  const { submit, error, isSubmitting } = useStaffSubmit(() => onSaved(`${line.employeeName}’s salary was adjusted.`), onStale)
  const close = () => {
    if (!isSubmitting) onClose()
  }
  return (
    <Modal
      isOpen onClose={close} eyebrow={line.employeeCode} title={`Adjust salary, ${line.employeeName}`} subtitle={formatMonth(month)}
      closeLabel="Close adjustment dialog"
    >
      <StaffForm
        submitLabel="Save adjustment" error={error} isSubmitting={isSubmitting} onCancel={close}
        onSubmit={() => {
          // The salary owed can never drop below what was already paid.
          const amount = checkAmount(form.amount, form.kind === 'reduce' ? owedPaise : null, 'still owed')
          const reason = checkReason(form.reason)
          setErrors({ amount: amount.ok ? undefined : amount.error, reason: reason.ok ? undefined : reason.error })
          if (!amount.ok || !reason.ok) return
          void submit((idempotencyKey) =>
            addPayrollAdjustment(client, {
              runId, employeeId: line.employeeId, idempotencyKey, reason: reason.value,
              amountPaise: form.kind === 'add' ? amount.value : -amount.value,
            }),
          )
        }}
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
          <SelectField
            label="Change" value={form.kind} disabled={isSubmitting} onChange={(kind) => setForm((p) => ({ ...p, kind }))}
            options={[{ value: 'add', label: 'Add to the salary' }, { value: 'reduce', label: 'Reduce the salary' }]}
          />
          <TextField
            label="Amount (₹)" inputMode="decimal" value={form.amount} error={errors.amount} disabled={isSubmitting}
            help={form.kind === 'reduce' ? `Up to ${formatPaiseInr(owedPaise)}, which is still owed.` : undefined}
            onChange={(amount) => setForm((p) => ({ ...p, amount }))}
          />
        </div>
        <TextField
          label="Reason" value={form.reason} placeholder="e.g., Festival bonus" maxLength={MAX_REASON_LENGTH} error={errors.reason}
          disabled={isSubmitting} onChange={(reason) => setForm((p) => ({ ...p, reason }))}
        />
        <p className="font-body text-body-sm text-on-surface-variant">
          An adjustment cannot be edited or deleted. To undo one, add the opposite adjustment.
        </p>
      </StaffForm>
    </Modal>
  )
}

interface PayDetailsDialogProps {
  details: PayrollRunDetails
  line: PayrollLine
  balance: SalaryBalance | null
  onClose: () => void
  onPay: () => void
  onAdjust: () => void
  onReverse: (payment: SalaryPayment, remainingPaise: bigint) => void
}

export function PayDetailsDialog({ details, line, balance, onClose, onPay, onAdjust, onReverse }: PayDetailsDialogProps) {
  const payments = details.payments.filter((p) => p.employeeId === line.employeeId)
  const adjustments = details.adjustments.filter((a) => a.employeeId === line.employeeId)
  const isFinalized = details.run.status === 'finalized'
  return (
    <Modal
      isOpen onClose={onClose} size="xl" eyebrow={line.employeeCode} title={line.employeeName} subtitle={formatMonth(details.run.month)}
      closeLabel="Close salary details dialog"
      footer={
        isFinalized && balance ? (
          <>
            <Button writeAction variant="secondary" size="sm" onClick={onAdjust}>Adjust salary</Button>
            <Button writeAction size="sm" disabled={balance.owedPaise <= 0n} onClick={onPay}>Record payment</Button>
          </>
        ) : undefined
      }
    >
      <Facts
        facts={[
          ['Job title', line.designation],
          ['Days employed', `${line.eligibleDays} of ${line.daysInMonth}`],
          ['Salary for these days', formatPaiseInr(line.basePaise)],
          ['Deducted for absence', `${formatPaiseInr(line.deductionPaise)} (${line.absentDays} unpaid ${line.absentDays === 1 ? 'day' : 'days'})`],
          ['Net salary', formatPaiseInr(line.netPaise)],
          ...(balance
            ? ([
                ['Adjustments', formatPaiseInr(balance.adjustmentsPaise)],
                ['Paid', formatPaiseInr(balance.paidPaise)],
                ['Still owed', formatPaiseInr(balance.owedPaise)],
              ] as const)
            : []),
        ]}
      />
      {isFinalized ? (
        <>
          <HistoryList title="Payments" empty={payments.length === 0 ? 'No payment recorded.' : null}>
            {payments.map((payment) => {
              const left = remainingOf(payment, details.reversals)
              return [
                <HistoryRow
                  key={payment.id}
                  title={formatPaiseInr(payment.amountPaise)}
                  muted={left === 0n}
                  details={[describePayment(payment)]}
                  action={
                    left > 0n ? (
                      <Button writeAction variant="secondary" size="sm" aria-label={`Reverse payment ${payment.number}`} onClick={() => onReverse(payment, left)}>
                        Reverse
                      </Button>
                    ) : null
                  }
                />,
                <ReversalRows key={`${payment.id}-reversals`} paymentId={payment.id} reversals={details.reversals} />,
              ]
            })}
          </HistoryList>
          <HistoryList title="Adjustments" empty={adjustments.length === 0 ? 'No adjustment recorded.' : null}>
            {adjustments.map((a) => (
              <HistoryRow
                key={a.id}
                title={`${a.amountPaise > 0n ? '+' : ''}${formatPaiseInr(a.amountPaise)}`}
                details={[formatCalendarDate(a.recognizedOn), a.reason]}
              />
            ))}
          </HistoryList>
        </>
      ) : (
        <p className="font-body text-body-md text-on-surface-variant">Payments can be recorded after this payroll is finalized.</p>
      )}
    </Modal>
  )
}

export function ReversalRows({ paymentId, reversals }: { paymentId: string; reversals: readonly PaymentReversal[] }) {
  return reversals
    .filter((r) => r.paymentId === paymentId)
    .map((r) => (
      <HistoryRow
        key={r.id} muted title={`-${formatPaiseInr(r.amountPaise)}`}
        details={[`${r.number}, Reversed on ${formatCalendarDate(indiaDay(r.reversedAt))}`, r.reason]}
      />
    ))
}
