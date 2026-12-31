import { useEffect, useId, useRef, useState } from 'react'
import { Badge } from '../ui/Badge.tsx'
import { Button } from '../ui/Button.tsx'
import { Modal } from '../ui/Modal.tsx'
import { SelectInput } from '../ui/SelectInput.tsx'
import {
  fetchOperatingExpenseActivity,
  prepareNextRecurringOperatingExpense,
  recordOperatingExpense,
  recordOperatingExpensePayment,
  reverseOperatingExpensePayment,
  voidOperatingExpense,
} from '../../services/operatingExpenseService.ts'
import type { StaffClient } from '../../services/staffService.ts'
import {
  BILLING_FREQUENCY_LABELS,
  OPERATING_CATEGORY_META,
  OPERATING_EXPENSE_CATEGORIES,
  OPERATING_PAYMENT_METHOD_LABELS,
  type BillingFrequency,
  type NextRecurringPrep,
  type OperatingExpense,
  type OperatingExpenseActivity,
  type OperatingExpenseCategory,
  type OperatingExpenseNature,
  type OperatingExpensePayment,
  type OperatingPaymentMethod,
} from '../../types/operatingExpenses.ts'
import { useTouched } from '../../hooks/useTouched.ts'
import { operatingExpenseFieldErrors } from '../../utils/formFieldErrors.ts'
import { formatPaiseInr, parseMoneyToPaise } from '../../utils/money.ts'
import { monthStartFromDate, operatingExpenseStatusBadge } from '../../utils/operatingExpenses.ts'
import { todayInIndia } from '../../utils/staffValidation.ts'

const FIELD_CLS =
  'w-full rounded-md border border-outline-variant bg-surface px-3 py-2 font-body text-body-md text-on-surface focus:outline-none focus:ring-2 focus:ring-primary'
const LABEL_CLS = 'block font-label text-label-md text-on-surface-variant mb-1'

export function RecordOperatingExpenseDialog({
  client,
  businessId,
  initialPrep,
  onClose,
  onSaved,
}: {
  readonly client: StaffClient | null
  readonly businessId: string
  readonly initialPrep: NextRecurringPrep | null
  readonly onClose: () => void
  readonly onSaved: (message: string) => void
}) {
  const today = todayInIndia()
  const keyRef = useRef(crypto.randomUUID())
  const [category, setCategory] = useState<OperatingExpenseCategory>(initialPrep?.category ?? 'rent_internet')
  const [nature, setNature] = useState<OperatingExpenseNature>(
    initialPrep?.nature ?? OPERATING_CATEGORY_META['rent_internet'].defaultNature,
  )
  const [expenseDate, setExpenseDate] = useState(
    initialPrep ? (initialPrep.nextBillingPeriod > today ? initialPrep.nextBillingPeriod : today) : today,
  )
  const [amountText, setAmountText] = useState(
    initialPrep ? (Number(initialPrep.amountPaise) / 100).toFixed(2) : '',
  )
  const [vendorName, setVendorName] = useState(initialPrep?.vendorName ?? '')
  const [description, setDescription] = useState(initialPrep?.description ?? '')
  const [receiptRef, setReceiptRef] = useState('')
  const [notes, setNotes] = useState('')
  const [isRecurring, setIsRecurring] = useState(Boolean(initialPrep))
  const [frequency, setFrequency] = useState<BillingFrequency>(initialPrep?.billingFrequency ?? 'monthly')
  const [billingPeriod, setBillingPeriod] = useState(
    initialPrep?.nextBillingPeriod ?? monthStartFromDate(today),
  )
  const [payNow, setPayNow] = useState(false)
  const [initialPayText, setInitialPayText] = useState('')
  const [payMethod, setPayMethod] = useState<OperatingPaymentMethod>('upi')
  const [txRef, setTxRef] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const savingRef = useRef(false)
  const fieldId = useId()

  const catMeta = OPERATING_CATEGORY_META[category]
  const { touch, shown } = useTouched()
  const fieldErrors = operatingExpenseFieldErrors({ expenseDate, amountText, payNow, initialPayText })
  const isInvalid = Object.keys(fieldErrors).length > 0
  const fieldError = (field: keyof typeof fieldErrors) => {
    const message = shown(fieldErrors, field)
    return message ? <p className="mt-1 text-body-sm text-error">{message}</p> : null
  }

  const onCategoryChange = (next: OperatingExpenseCategory) => {
    setCategory(next)
    setNature(OPERATING_CATEGORY_META[next].defaultNature)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (savingRef.current || saving) return
    const parsedAmt = parseMoneyToPaise(amountText)
    if (!parsedAmt.ok || parsedAmt.value <= 0n) {
      setError('Enter a valid amount greater than ₹0.')
      return
    }
    const amountPaise = parsedAmt.value
    let initialPaymentPaise: bigint | null = null
    if (payNow) {
      const parsed = parseMoneyToPaise(initialPayText || amountText)
      if (!parsed.ok || parsed.value <= 0n || parsed.value > amountPaise) {
        setError('Initial payment must be between ₹0.01 and the total expense amount.')
        return
      }
      initialPaymentPaise = parsed.value
    }

    savingRef.current = true
    setSaving(true)
    setError(null)
    try {
      const res = await recordOperatingExpense(client, {
        businessId,
        idempotencyKey: keyRef.current,
        expenseDate,
        category,
        nature,
        amountPaise,
        vendorName: vendorName.trim() || null,
        description: description.trim() || null,
        receiptRef: receiptRef.trim() || null,
        notes: notes.trim() || null,
        isRecurring,
        billingFrequency: isRecurring ? frequency : null,
        billingPeriod: isRecurring ? monthStartFromDate(billingPeriod || expenseDate) : null,
        recurringSeriesId: initialPrep?.recurringSeriesId ?? null,
        initialPaymentPaise,
        paidAt: payNow ? new Date().toISOString() : null,
        paymentMethod: payNow ? payMethod : null,
        transactionRef: payNow ? txRef.trim() || null : null,
      })
      if (!res.ok) {
        setError(res.error.message)
        return
      }
      onSaved(`Recorded ${res.value.expenseNumber}${res.value.replayed ? ' (replayed)' : ''}.`)
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  return (
    <Modal isOpen onClose={saving ? () => {} : onClose} title={initialPrep ? 'Record Next Recurring Bill' : 'Record Business Expense'}>
      <form onSubmit={handleSubmit} className="space-y-4">
        {initialPrep?.alreadyRecorded && (
          <div className="rounded-md bg-warning/10 border border-warning/30 p-3 text-body-sm text-on-surface">
            A bill for this recurring series and period ({initialPrep.nextBillingPeriod.slice(0, 7)}) is already recorded.
          </div>
        )}
        {error && (
          <div className="rounded-md bg-error-container p-3 text-body-sm text-on-error-container">{error}</div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <SelectInput<OperatingExpenseCategory>
            label="Category"
            layout="stacked"
            value={category}
            disabled={Boolean(initialPrep)}
            onChange={onCategoryChange}
            options={OPERATING_EXPENSE_CATEGORIES.map((c) => ({
              value: c,
              label: OPERATING_CATEGORY_META[c].label,
            }))}
          />
          <SelectInput<OperatingExpenseNature>
            label="Classification"
            layout="stacked"
            value={nature}
            disabled={catMeta.lockNature || Boolean(initialPrep)}
            onChange={setNature}
            options={[
              { value: 'operating', label: 'Operating expense (affects profit)' },
              { value: 'capital', label: 'Capital purchase (disclosed separately)' },
            ]}
          />
          <div>
            <label htmlFor={`${fieldId}-expense-date`} className={LABEL_CLS}>Expense Date</label>
            <input id={`${fieldId}-expense-date`} type="date" className={FIELD_CLS} value={expenseDate} onChange={(e) => setExpenseDate(e.target.value)} onBlur={() => touch('expenseDate')} required />
            {fieldError('expenseDate')}
          </div>
          <div>
            <label htmlFor={`${fieldId}-amount`} className={LABEL_CLS}>Amount (INR)</label>
            <input
              id={`${fieldId}-amount`}
              type="text"
              inputMode="decimal"
              placeholder="0.00"
              className={FIELD_CLS}
              value={amountText}
              onChange={(e) => {
                setAmountText(e.target.value)
                touch('amount')
              }}
              onBlur={() => touch('amount')}
              aria-invalid={shown(fieldErrors, 'amount') ? true : undefined}
              required
            />
            {fieldError('amount')}
          </div>
          <div>
            <label htmlFor={`${fieldId}-vendor`} className={LABEL_CLS}>Vendor / Biller</label>
            <input
              id={`${fieldId}-vendor`}
              type="text"
              maxLength={120}
              placeholder="e.g. MSEDCL, Landlord"
              className={FIELD_CLS}
              value={vendorName}
              onChange={(e) => setVendorName(e.target.value)}
            />
          </div>
          <div>
            <label htmlFor={`${fieldId}-receipt-ref`} className={LABEL_CLS}>Bill / Receipt Ref</label>
            <input
              id={`${fieldId}-receipt-ref`}
              type="text"
              maxLength={64}
              placeholder="Optional bill no."
              className={FIELD_CLS}
              value={receiptRef}
              onChange={(e) => setReceiptRef(e.target.value)}
            />
          </div>
        </div>
        <div>
          <label htmlFor={`${fieldId}-description`} className={LABEL_CLS}>Description</label>
          <input
            id={`${fieldId}-description`}
            type="text"
            maxLength={250}
            placeholder="Brief description of the bill or purchase"
            className={FIELD_CLS}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor={`${fieldId}-notes`} className={LABEL_CLS}>Notes</label>
          <input
            id={`${fieldId}-notes`}
            type="text"
            maxLength={500}
            placeholder="Optional internal notes"
            className={FIELD_CLS}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>

        <div className="rounded-md border border-outline-variant p-3 space-y-3">
          <label className="flex items-center gap-2 text-body-md text-on-surface cursor-pointer">
            <input
              type="checkbox"
              checked={isRecurring}
              disabled={Boolean(initialPrep)}
              onChange={(e) => setIsRecurring(e.target.checked)}
            />
            Recurring bill series (never auto-charged)
          </label>
          {isRecurring && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <SelectInput<BillingFrequency>
                label="Billing Frequency"
                layout="stacked"
                value={frequency}
                disabled={Boolean(initialPrep)}
                onChange={setFrequency}
                options={(['monthly', 'quarterly', 'yearly'] as const).map((f) => ({
                  value: f,
                  label: BILLING_FREQUENCY_LABELS[f],
                }))}
              />
              <div>
                <label htmlFor={`${fieldId}-billing-month`} className={LABEL_CLS}>Billing Month</label>
                <input
                  id={`${fieldId}-billing-month`}
                  type="month"
                  className={FIELD_CLS}
                  value={billingPeriod.slice(0, 7)}
                  disabled={Boolean(initialPrep)}
                  onChange={(e) => setBillingPeriod(`${e.target.value}-01`)}
                />
              </div>
            </div>
          )}
        </div>

        <div className="rounded-md border border-outline-variant p-3 space-y-3">
          <label className="flex items-center gap-2 text-body-md text-on-surface cursor-pointer">
            <input type="checkbox" checked={payNow} onChange={(e) => setPayNow(e.target.checked)} />
            Record an initial payment now
          </label>
          {payNow && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor={`${fieldId}-initial-pay`} className={LABEL_CLS}>Paid Amount (INR)</label>
                <input
                  id={`${fieldId}-initial-pay`}
                  type="text"
                  inputMode="decimal"
                  placeholder={amountText || '0.00'}
                  className={FIELD_CLS}
                  value={initialPayText}
                  onChange={(e) => {
                    setInitialPayText(e.target.value)
                    touch('initialPay')
                  }}
                />
                {fieldError('initialPay')}
              </div>
              <SelectInput<OperatingPaymentMethod>
                label="Method"
                layout="stacked"
                value={payMethod}
                onChange={setPayMethod}
                options={(Object.keys(OPERATING_PAYMENT_METHOD_LABELS) as OperatingPaymentMethod[]).map((m) => ({
                  value: m,
                  label: OPERATING_PAYMENT_METHOD_LABELS[m],
                }))}
              />
              <div>
                <label htmlFor={`${fieldId}-tx-ref`} className={LABEL_CLS}>Transaction Ref</label>
                <input
                  id={`${fieldId}-tx-ref`}
                  type="text"
                  maxLength={64}
                  placeholder="Optional UTR / ref"
                  className={FIELD_CLS}
                  value={txRef}
                  onChange={(e) => setTxRef(e.target.value)}
                />
              </div>
            </div>
          )}
        </div>

        {isInvalid ? (
          <p role="status" className="text-body-sm text-on-surface-variant">
            To save, enter a date and an amount above ₹0{fieldErrors.initialPay ? ', and fix the paid amount' : ''}.
          </p>
        ) : null}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button writeAction type="submit" variant="primary" disabled={saving || isInvalid}>
            {saving ? 'Saving...' : 'Save Expense'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

export function OperatingExpenseDetailsDialog({
  client,
  businessId,
  expense,
  onClose,
  onChanged,
  onPrepareNext,
}: {
  readonly client: StaffClient | null
  readonly businessId: string
  readonly expense: OperatingExpense
  readonly onClose: () => void
  readonly onChanged: (message: string) => void
  readonly onPrepareNext: (prep: NextRecurringPrep) => void
}) {
  const [activity, setActivity] = useState<OperatingExpenseActivity | null>(null)
  const [loading, setLoading] = useState(true)
  const [subMode, setSubMode] = useState<'none' | 'pay' | 'void' | { readonly reverse: OperatingExpensePayment }>('none')
  const [amountText, setAmountText] = useState('')
  const [method, setMethod] = useState<OperatingPaymentMethod>('upi')
  const [refOrReason, setRefOrReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const actionKeyRef = useRef(crypto.randomUUID())

  useEffect(() => {
    let active = true
    // `loading` starts as true, and the dialog is mounted once per expense.
    fetchOperatingExpenseActivity(client, businessId, expense.id).then((res) => {
      if (!active) return
      if (res.ok) setActivity(res.value)
      else setError(res.error.message)
      setLoading(false)
    })
    return () => {
      active = false
    }
  }, [client, businessId, expense.id])

  const badge = operatingExpenseStatusBadge(expense.paymentStatus)
  const busyRef = useRef(false)

  const handlePay = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busyRef.current || busy) return
    const parsed = parseMoneyToPaise(amountText)
    if (!parsed.ok || parsed.value <= 0n || parsed.value > expense.outstandingPaise) {
      setError(`Payment must be between ₹0.01 and ${formatPaiseInr(expense.outstandingPaise)}.`)
      return
    }
    busyRef.current = true
    setBusy(true)
    setError(null)
    try {
      const res = await recordOperatingExpensePayment(client, {
        expenseId: expense.id,
        idempotencyKey: actionKeyRef.current,
        amountPaise: parsed.value,
        paidAt: new Date().toISOString(),
        method,
        transactionRef: refOrReason.trim() || null,
      })
      if (!res.ok) return setError(res.error.message)
      onChanged(`Recorded payment ${res.value.paymentNumber}.`)
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  const handleReverse = async (e: React.FormEvent, payment: OperatingExpensePayment) => {
    e.preventDefault()
    if (busyRef.current || busy) return
    const parsed = parseMoneyToPaise(amountText)
    if (!parsed.ok || parsed.value <= 0n || !refOrReason.trim()) {
      setError('Enter a valid reversal amount and reason.')
      return
    }
    busyRef.current = true
    setBusy(true)
    setError(null)
    try {
      const res = await reverseOperatingExpensePayment(client, {
        paymentId: payment.id,
        idempotencyKey: actionKeyRef.current,
        amountPaise: parsed.value,
        reason: refOrReason.trim(),
      })
      if (!res.ok) return setError(res.error.message)
      onChanged(`Recorded reversal ${res.value.reversalNumber}.`)
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  const handleVoid = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busyRef.current || busy) return
    if (!refOrReason.trim()) {
      setError('Provide a reason to void this expense.')
      return
    }
    busyRef.current = true
    setBusy(true)
    setError(null)
    try {
      const res = await voidOperatingExpense(client, expense.id, refOrReason.trim())
      if (!res.ok) return setError(res.error.message)
      onChanged(`Voided ${expense.number} (${res.value.voidNumber}).`)
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  const handleNextCycle = async () => {
    if (busyRef.current || busy) return
    busyRef.current = true
    setBusy(true)
    setError(null)
    try {
      const res = await prepareNextRecurringOperatingExpense(client, expense.id)
      if (!res.ok) return setError(res.error.message)
      onPrepareNext(res.value)
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  return (
    <Modal isOpen onClose={busy ? () => {} : onClose} title={`${expense.number} · ${OPERATING_CATEGORY_META[expense.category].label}`}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={badge.tone}>{badge.label}</Badge>
          <Badge variant={expense.nature === 'capital' ? 'accent' : 'neutral'}>
            {expense.nature === 'capital' ? 'Capital purchase' : 'Operating expense'}
          </Badge>
          {expense.isRecurring && expense.billingFrequency && (
            <Badge variant="neutral">{BILLING_FREQUENCY_LABELS[expense.billingFrequency]}</Badge>
          )}
        </div>

        <div className="grid grid-cols-1 min-[340px]:grid-cols-2 sm:grid-cols-4 gap-3 rounded-md bg-surface-container-low p-3 border border-outline-variant">
          <div className="min-w-0">
            <div className="text-label-sm text-on-surface-variant">Amount</div>
            <div className="text-title-sm font-medium text-on-surface">{formatPaiseInr(expense.amountPaise)}</div>
          </div>
          <div className="min-w-0">
            <div className="text-label-sm text-on-surface-variant">Net Paid</div>
            <div className="text-title-sm font-medium text-on-surface">{formatPaiseInr(expense.netPaidPaise)}</div>
          </div>
          <div className="min-w-0">
            <div className="text-label-sm text-on-surface-variant">Outstanding</div>
            <div className="text-title-sm font-medium text-on-surface">{formatPaiseInr(expense.outstandingPaise)}</div>
          </div>
          <div className="min-w-0">
            <div className="text-label-sm text-on-surface-variant">Expense Date</div>
            <div className="text-title-sm font-medium text-on-surface">{expense.expenseDate}</div>
          </div>
        </div>

        <div className="text-body-sm text-on-surface-variant space-y-1">
          {expense.vendorName && <div>Vendor: <span className="text-on-surface">{expense.vendorName}</span></div>}
          {expense.description && <div>Description: <span className="text-on-surface">{expense.description}</span></div>}
          {expense.receiptRef && <div>Bill Ref: <span className="text-on-surface">{expense.receiptRef}</span></div>}
          {expense.isVoided && (
            <div className="rounded-md bg-error-container/50 p-2 text-on-error-container">
              Voided ({expense.voidNumber} on {expense.voidDate}): {expense.voidReason}
            </div>
          )}
        </div>

        {error && <div className="rounded-md bg-error-container p-3 text-body-sm text-on-error-container">{error}</div>}

        <div className="flex flex-wrap gap-2">
          {!expense.isVoided && expense.outstandingPaise > 0n && (
            <Button writeAction
              size="sm"
              variant="primary"
              onClick={() => {
                actionKeyRef.current = crypto.randomUUID()
                setAmountText((Number(expense.outstandingPaise) / 100).toFixed(2))
                setRefOrReason('')
                setSubMode('pay')
              }}
            >
              Record Payment
            </Button>
          )}
          {!expense.isVoided && expense.netPaidPaise === 0n && (
            <Button writeAction
              size="sm"
              variant="secondary"
              onClick={() => {
                setRefOrReason('')
                setSubMode('void')
              }}
            >
              Void Expense
            </Button>
          )}
          {expense.isRecurring && !expense.isVoided && (
            <Button writeAction size="sm" variant="secondary" onClick={handleNextCycle} disabled={busy}>
              Record Next Cycle
            </Button>
          )}
        </div>

        {subMode === 'pay' && (
          <form onSubmit={handlePay} className="rounded-md border border-outline-variant p-3 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input type="text" inputMode="decimal" aria-label="Payment amount" className={FIELD_CLS} value={amountText} onChange={(e) => setAmountText(e.target.value)} placeholder="Amount" required />
              <SelectInput<OperatingPaymentMethod>
                label="Payment method"
                hideLabel
                value={method}
                onChange={setMethod}
                options={(Object.keys(OPERATING_PAYMENT_METHOD_LABELS) as OperatingPaymentMethod[]).map((m) => ({
                  value: m,
                  label: OPERATING_PAYMENT_METHOD_LABELS[m],
                }))}
              />
              <input type="text" aria-label="Transaction reference" className={FIELD_CLS} value={refOrReason} onChange={(e) => setRefOrReason(e.target.value)} placeholder="Transaction ref (optional)" />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => setSubMode('none')}>Cancel</Button>
              <Button writeAction type="submit" size="sm" variant="primary" isLoading={busy} loadingText="Saving…">Save Payment</Button>
            </div>
          </form>
        )}

        {subMode === 'void' && (
          <form onSubmit={handleVoid} className="rounded-md border border-outline-variant p-3 space-y-3">
            <input type="text" aria-label="Reason for voiding" className={FIELD_CLS} value={refOrReason} onChange={(e) => setRefOrReason(e.target.value)} placeholder="Reason for voiding (required)" required />
            <div className="flex justify-end gap-2">
              <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => setSubMode('none')}>Cancel</Button>
              <Button writeAction type="submit" size="sm" variant="primary" isLoading={busy} loadingText="Voiding…">Confirm Void</Button>
            </div>
          </form>
        )}

        {typeof subMode === 'object' && 'reverse' in subMode && (
          <form onSubmit={(e) => handleReverse(e, subMode.reverse)} className="rounded-md border border-outline-variant p-3 space-y-3">
            <div className="text-label-md text-on-surface">Reverse {subMode.reverse.number}</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input type="text" inputMode="decimal" aria-label="Reversal amount" className={FIELD_CLS} value={amountText} onChange={(e) => setAmountText(e.target.value)} placeholder="Reversal amount" required />
              <input type="text" aria-label="Reason for reversal" className={FIELD_CLS} value={refOrReason} onChange={(e) => setRefOrReason(e.target.value)} placeholder="Reason for reversal (required)" required />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => setSubMode('none')}>Cancel</Button>
              <Button writeAction type="submit" size="sm" variant="primary" isLoading={busy} loadingText="Reversing…">Confirm Reversal</Button>
            </div>
          </form>
        )}

        <div className="space-y-2">
          <div className="text-label-md text-on-surface-variant">Payment & Reversal History</div>
          {loading ? (
            <div className="text-body-sm text-on-surface-variant">Loading history...</div>
          ) : !activity || activity.payments.length === 0 ? (
            <div className="text-body-sm text-on-surface-variant">No payments recorded yet.</div>
          ) : (
            <ul className="space-y-2">
              {activity.payments.map((p) => {
                const revs = activity.reversals.filter((r) => r.paymentId === p.id)
                const revSum = revs.reduce((s, r) => s + r.amountPaise, 0n)
                const remaining = p.amountPaise - revSum
                return (
                  <li key={p.id} className="rounded-md border border-outline-variant p-2 text-body-sm">
                    <div className="flex items-center justify-between gap-2">
                      <span>
                        <strong>{p.number}</strong> · {formatPaiseInr(p.amountPaise)} via {OPERATING_PAYMENT_METHOD_LABELS[p.method]}
                      </span>
                      {remaining > 0n && (
                        <Button writeAction
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            actionKeyRef.current = crypto.randomUUID()
                            setAmountText((Number(remaining) / 100).toFixed(2))
                            setRefOrReason('')
                            setSubMode({ reverse: p })
                          }}
                        >
                          Reverse
                        </Button>
                      )}
                    </div>
                    {revs.map((r) => (
                      <div key={r.id} className="mt-1 pl-3 text-on-surface-variant">
                        ↳ {r.number}: -{formatPaiseInr(r.amountPaise)} ({r.reason})
                      </div>
                    ))}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </div>
    </Modal>
  )
}
