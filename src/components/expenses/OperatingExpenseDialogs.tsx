import { useEffect, useRef, useState } from 'react'
import { Badge } from '../ui/Badge.tsx'
import { Button } from '../ui/Button.tsx'
import { Modal } from '../ui/Modal.tsx'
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

  const catMeta = OPERATING_CATEGORY_META[category]

  const onCategoryChange = (next: OperatingExpenseCategory) => {
    setCategory(next)
    setNature(OPERATING_CATEGORY_META[next].defaultNature)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (saving) return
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

    setSaving(true)
    setError(null)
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
    setSaving(false)
    if (!res.ok) {
      setError(res.error.message)
      return
    }
    onSaved(`Recorded ${res.value.expenseNumber}${res.value.replayed ? ' (replayed)' : ''}.`)
  }

  return (
    <Modal isOpen onClose={onClose} title={initialPrep ? 'Record Next Recurring Bill' : 'Record Business Expense'}>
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
          <div>
            <label className={LABEL_CLS}>Category</label>
            <select
              className={FIELD_CLS}
              value={category}
              disabled={Boolean(initialPrep)}
              onChange={(ev) => onCategoryChange(ev.target.value as OperatingExpenseCategory)}
            >
              {OPERATING_EXPENSE_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {OPERATING_CATEGORY_META[c].label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={LABEL_CLS}>Classification</label>
            <select
              className={FIELD_CLS}
              value={nature}
              disabled={catMeta.lockNature || Boolean(initialPrep)}
              onChange={(ev) => setNature(ev.target.value as OperatingExpenseNature)}
            >
              <option value="operating">Operating expense (affects profit)</option>
              <option value="capital">Capital purchase (disclosed separately)</option>
            </select>
          </div>
          <div>
            <label className={LABEL_CLS}>Expense Date</label>
            <input type="date" className={FIELD_CLS} value={expenseDate} onChange={(e) => setExpenseDate(e.target.value)} required />
          </div>
          <div>
            <label className={LABEL_CLS}>Amount (INR)</label>
            <input
              type="text"
              inputMode="decimal"
              placeholder="0.00"
              className={FIELD_CLS}
              value={amountText}
              onChange={(e) => setAmountText(e.target.value)}
              required
            />
          </div>
          <div>
            <label className={LABEL_CLS}>Vendor / Biller</label>
            <input
              type="text"
              maxLength={120}
              placeholder="e.g. MSEDCL, Landlord"
              className={FIELD_CLS}
              value={vendorName}
              onChange={(e) => setVendorName(e.target.value)}
            />
          </div>
          <div>
            <label className={LABEL_CLS}>Bill / Receipt Ref</label>
            <input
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
          <label className={LABEL_CLS}>Description</label>
          <input
            type="text"
            maxLength={250}
            placeholder="Brief description of the bill or purchase"
            className={FIELD_CLS}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>
        <div>
          <label className={LABEL_CLS}>Notes</label>
          <input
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
              <div>
                <label className={LABEL_CLS}>Billing Frequency</label>
                <select
                  className={FIELD_CLS}
                  value={frequency}
                  disabled={Boolean(initialPrep)}
                  onChange={(e) => setFrequency(e.target.value as BillingFrequency)}
                >
                  {(['monthly', 'quarterly', 'yearly'] as const).map((f) => (
                    <option key={f} value={f}>
                      {BILLING_FREQUENCY_LABELS[f]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={LABEL_CLS}>Billing Month</label>
                <input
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
                <label className={LABEL_CLS}>Paid Amount (INR)</label>
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder={amountText || '0.00'}
                  className={FIELD_CLS}
                  value={initialPayText}
                  onChange={(e) => setInitialPayText(e.target.value)}
                />
              </div>
              <div>
                <label className={LABEL_CLS}>Method</label>
                <select
                  className={FIELD_CLS}
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value as OperatingPaymentMethod)}
                >
                  {(Object.keys(OPERATING_PAYMENT_METHOD_LABELS) as OperatingPaymentMethod[]).map((m) => (
                    <option key={m} value={m}>
                      {OPERATING_PAYMENT_METHOD_LABELS[m]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={LABEL_CLS}>Transaction Ref</label>
                <input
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

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={saving}>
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

  const handlePay = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    const parsed = parseMoneyToPaise(amountText)
    if (!parsed.ok || parsed.value <= 0n || parsed.value > expense.outstandingPaise) {
      setError(`Payment must be between ₹0.01 and ${formatPaiseInr(expense.outstandingPaise)}.`)
      return
    }
    setBusy(true)
    setError(null)
    const res = await recordOperatingExpensePayment(client, {
      expenseId: expense.id,
      idempotencyKey: actionKeyRef.current,
      amountPaise: parsed.value,
      paidAt: new Date().toISOString(),
      method,
      transactionRef: refOrReason.trim() || null,
    })
    setBusy(false)
    if (!res.ok) return setError(res.error.message)
    onChanged(`Recorded payment ${res.value.paymentNumber}.`)
  }

  const handleReverse = async (e: React.FormEvent, payment: OperatingExpensePayment) => {
    e.preventDefault()
    if (busy) return
    const parsed = parseMoneyToPaise(amountText)
    if (!parsed.ok || parsed.value <= 0n || !refOrReason.trim()) {
      setError('Enter a valid reversal amount and reason.')
      return
    }
    setBusy(true)
    setError(null)
    const res = await reverseOperatingExpensePayment(client, {
      paymentId: payment.id,
      idempotencyKey: actionKeyRef.current,
      amountPaise: parsed.value,
      reason: refOrReason.trim(),
    })
    setBusy(false)
    if (!res.ok) return setError(res.error.message)
    onChanged(`Recorded reversal ${res.value.reversalNumber}.`)
  }

  const handleVoid = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy || !refOrReason.trim()) {
      setError('Provide a reason to void this expense.')
      return
    }
    setBusy(true)
    setError(null)
    const res = await voidOperatingExpense(client, expense.id, refOrReason.trim())
    setBusy(false)
    if (!res.ok) return setError(res.error.message)
    onChanged(`Voided ${expense.number} (${res.value.voidNumber}).`)
  }

  const handleNextCycle = async () => {
    setBusy(true)
    setError(null)
    const res = await prepareNextRecurringOperatingExpense(client, expense.id)
    setBusy(false)
    if (!res.ok) return setError(res.error.message)
    onPrepareNext(res.value)
  }

  return (
    <Modal isOpen onClose={onClose} title={`${expense.number} · ${OPERATING_CATEGORY_META[expense.category].label}`}>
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
            <Button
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
            <Button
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
            <Button size="sm" variant="secondary" onClick={handleNextCycle} disabled={busy}>
              Record Next Cycle
            </Button>
          )}
        </div>

        {subMode === 'pay' && (
          <form onSubmit={handlePay} className="rounded-md border border-outline-variant p-3 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input type="text" inputMode="decimal" className={FIELD_CLS} value={amountText} onChange={(e) => setAmountText(e.target.value)} placeholder="Amount" required />
              <select className={FIELD_CLS} value={method} onChange={(e) => setMethod(e.target.value as OperatingPaymentMethod)}>
                {(Object.keys(OPERATING_PAYMENT_METHOD_LABELS) as OperatingPaymentMethod[]).map((m) => (
                  <option key={m} value={m}>{OPERATING_PAYMENT_METHOD_LABELS[m]}</option>
                ))}
              </select>
              <input type="text" className={FIELD_CLS} value={refOrReason} onChange={(e) => setRefOrReason(e.target.value)} placeholder="Transaction ref (optional)" />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" size="sm" variant="secondary" onClick={() => setSubMode('none')}>Cancel</Button>
              <Button type="submit" size="sm" variant="primary" disabled={busy}>Save Payment</Button>
            </div>
          </form>
        )}

        {subMode === 'void' && (
          <form onSubmit={handleVoid} className="rounded-md border border-outline-variant p-3 space-y-3">
            <input type="text" className={FIELD_CLS} value={refOrReason} onChange={(e) => setRefOrReason(e.target.value)} placeholder="Reason for voiding (required)" required />
            <div className="flex justify-end gap-2">
              <Button type="button" size="sm" variant="secondary" onClick={() => setSubMode('none')}>Cancel</Button>
              <Button type="submit" size="sm" variant="primary" disabled={busy}>Confirm Void</Button>
            </div>
          </form>
        )}

        {typeof subMode === 'object' && 'reverse' in subMode && (
          <form onSubmit={(e) => handleReverse(e, subMode.reverse)} className="rounded-md border border-outline-variant p-3 space-y-3">
            <div className="text-label-md text-on-surface">Reverse {subMode.reverse.number}</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input type="text" inputMode="decimal" className={FIELD_CLS} value={amountText} onChange={(e) => setAmountText(e.target.value)} placeholder="Reversal amount" required />
              <input type="text" className={FIELD_CLS} value={refOrReason} onChange={(e) => setRefOrReason(e.target.value)} placeholder="Reason for reversal (required)" required />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" size="sm" variant="secondary" onClick={() => setSubMode('none')}>Cancel</Button>
              <Button type="submit" size="sm" variant="primary" disabled={busy}>Confirm Reversal</Button>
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
                        <Button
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
