// Unit tests for Checkpoint 4 POS checkout state and recovery UI logic.
// Run with Node's built-in test runner (no extra dependencies):
//   node --test tests/unit/

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  canSubmitForCheckout,
  getCartLockNotice,
  getCheckoutFeedbackDescriptor,
  getSubmitButtonLabel,
  isCartEditingLocked,
} from '../../src/components/pos/posCheckoutState.ts'
import type {
  CheckoutState,
  RecordSaleResult,
  SaleError,
  SaleRecord,
} from '../../src/types/sales.ts'

const BUSINESS = 'b0b0b0b0-0000-4000-8000-000000000001'
const SALE_ID = 'c0ffee00-0000-4000-8000-000000000001'
const KEY1 = 'cccccccc-0000-4000-8000-000000000001'

function makeError(overrides: Partial<SaleError> = {}): SaleError {
  return {
    kind: 'transient',
    message: 'Could not reach the server. Please try again.',
    sqlstate: null,
    hint: null,
    httpStatus: 503,
    responded: false,
    autoRetry: true,
    evidence: 'none',
    ...overrides,
  }
}

function makeSale(overrides: Partial<SaleRecord> = {}): SaleRecord {
  return {
    id: SALE_ID,
    businessId: BUSINESS,
    invoiceSeq: 42,
    invoiceNumber: 'INV-000042',
    idempotencyKey: KEY1,
    paymentMethod: 'upi',
    paymentStatus: 'paid',
    totalPaise: 15000n,
    amountPaidPaise: 15000n,
    totalCostPaise: 10000n,
    lineCount: 2,
    customerName: 'Ramesh',
    customerPhone: null,
    note: null,
    createdBy: null,
    createdAt: '2026-12-18T10:00:00.000Z',
    ...overrides,
  }
}

function makeReceipt(overrides: Partial<RecordSaleResult> = {}): RecordSaleResult {
  return {
    saleId: SALE_ID,
    invoiceNumber: 'INV-000042',
    invoiceSeq: 42,
    totalPaise: 15000n,
    amountPaidPaise: 15000n,
    paymentMethod: 'cash',
    paymentStatus: 'paid',
    lineCount: 2,
    createdAt: '2026-12-18T10:00:00.000Z',
    replayed: false,
    ...overrides,
  }
}

describe('posCheckoutState submission and cart lock rules', () => {
  it('enforces canSubmitForCheckout and isCartEditingLocked across all 12 phases', () => {
    const cases: Array<{
      state: CheckoutState
      busy: boolean
      canSubmit: boolean
      locked: boolean
    }> = [
      { state: { phase: 'unavailable', reason: 'no_business' }, busy: false, canSubmit: false, locked: false },
      { state: { phase: 'idle' }, busy: false, canSubmit: true, locked: false },
      { state: { phase: 'idle' }, busy: true, canSubmit: false, locked: true },
      { state: { phase: 'invalid', errors: [] }, busy: false, canSubmit: true, locked: false },
      { state: { phase: 'waiting_for_tab' }, busy: true, canSubmit: false, locked: true },
      { state: { phase: 'confirm_required', reason: 'waited_for_other_tab' }, busy: false, canSubmit: true, locked: false },
      { state: { phase: 'submitting', attempt: 1 }, busy: true, canSubmit: false, locked: true },
      { state: { phase: 'retry_wait', attempt: 1, retryAt: 1000, lastError: makeError() }, busy: false, canSubmit: false, locked: true },
      { state: { phase: 'needs_attention', lastError: makeError() }, busy: false, canSubmit: false, locked: true },
      { state: { phase: 'rejected', error: makeError({ kind: 'stock', message: 'Not enough stock.' }) }, busy: false, canSubmit: true, locked: false },
      { state: { phase: 'blocked', error: makeError({ kind: 'session', message: 'Session expired.' }) }, busy: false, canSubmit: false, locked: true },
      { state: { phase: 'reconcile', existingSale: null, error: null }, busy: false, canSubmit: false, locked: false },
      { state: { phase: 'reconcile', existingSale: makeSale(), error: null }, busy: false, canSubmit: false, locked: true },
      { state: { phase: 'succeeded', receipt: makeReceipt(), refreshWarning: null }, busy: false, canSubmit: true, locked: false },
    ]

    for (const c of cases) {
      assert.equal(canSubmitForCheckout(c.state, c.busy), c.canSubmit, `canSubmit for ${c.state.phase}`)
      assert.equal(isCartEditingLocked(c.state, c.busy), c.locked, `locked for ${c.state.phase}`)
    }

    assert.ok(getCartLockNotice({ phase: 'retry_wait', attempt: 1, retryAt: 1000, lastError: makeError() }))
    assert.ok(getCartLockNotice({ phase: 'needs_attention', lastError: null }))
    assert.ok(getCartLockNotice({ phase: 'reconcile', existingSale: makeSale(), error: null }))
    assert.equal(getCartLockNotice({ phase: 'reconcile', existingSale: null, error: null }), null)
    assert.ok(getCartLockNotice({ phase: 'blocked', error: makeError({ kind: 'access' }) }))
    assert.equal(getCartLockNotice({ phase: 'idle' }), null)
  })

  it('produces clear submit button labels for checkout states', () => {
    assert.equal(getSubmitButtonLabel({ phase: 'idle' }, false), 'Complete Sale')
    assert.equal(getSubmitButtonLabel({ phase: 'idle' }, true), 'Record Credit (Khata) Sale')
    assert.equal(getSubmitButtonLabel({ phase: 'confirm_required', reason: 'waited_for_other_tab' }, false), 'Confirm & Complete Sale')
    assert.equal(getSubmitButtonLabel({ phase: 'unavailable', reason: 'no_business' }, false), 'Checkout Unavailable')
    assert.equal(getSubmitButtonLabel({ phase: 'waiting_for_tab' }, false), 'Waiting for Another Tab...')
    assert.equal(getSubmitButtonLabel({ phase: 'retry_wait', attempt: 1, retryAt: 1000, lastError: makeError() }, false), 'Retrying Saved Checkout...')
    assert.equal(getSubmitButtonLabel({ phase: 'needs_attention', lastError: null }, false), 'Resolve Pending Checkout Above')
    assert.equal(getSubmitButtonLabel({ phase: 'blocked', error: makeError({ kind: 'access' }) }, false), 'Checkout Blocked')
    assert.equal(getSubmitButtonLabel({ phase: 'reconcile', existingSale: makeSale(), error: null }, false), 'Acknowledge Earlier Sale Above')
    assert.equal(getSubmitButtonLabel({ phase: 'reconcile', existingSale: null, error: null }, false), 'Resolve Unresolved Checkout Above')
  })
})

describe('getCheckoutFeedbackDescriptor across all 12 states', () => {
  it('returns null for idle and distinct messages for unavailable reasons', () => {
    assert.equal(getCheckoutFeedbackDescriptor({ phase: 'idle' }, null, false), null)

    const noBiz = getCheckoutFeedbackDescriptor({ phase: 'unavailable', reason: 'no_business' }, null, false)
    assert.equal(noBiz?.phase, 'unavailable')
    if (noBiz?.phase === 'unavailable') assert.match(noBiz.description, /active store/)

    const notCfg = getCheckoutFeedbackDescriptor({ phase: 'unavailable', reason: 'not_configured' }, null, false)
    assert.equal(notCfg?.phase, 'unavailable')
    if (notCfg?.phase === 'unavailable') assert.match(notCfg.description, /not configured/)

    const unsupported = getCheckoutFeedbackDescriptor({ phase: 'unavailable', reason: 'unsupported_browser' }, null, false)
    assert.equal(unsupported?.phase, 'unavailable')
    if (unsupported?.phase === 'unavailable') assert.match(unsupported.description, /Web Locks/)
  })

  it('handles invalid, waiting_for_tab, confirm_required, and submitting', () => {
    const invalid = getCheckoutFeedbackDescriptor(
      {
        phase: 'invalid',
        errors: [
          { field: 'customerName', message: 'Customer name required.' },
          { field: 'business', message: 'No valid business is selected.' },
        ],
      },
      null,
      true,
    )
    assert.equal(invalid?.phase, 'invalid')
    if (invalid?.phase === 'invalid') {
      assert.match(invalid.summary, /2 highlighted fields/)
      assert.equal(invalid.businessErrors.length, 1)
    }

    const waiting = getCheckoutFeedbackDescriptor({ phase: 'waiting_for_tab' }, 'Other tab active.', true)
    assert.equal(waiting?.phase, 'waiting_for_tab')
    if (waiting?.phase === 'waiting_for_tab') {
      assert.deepEqual(waiting.actions, ['stop_waiting'])
    }

    const confirm = getCheckoutFeedbackDescriptor({ phase: 'confirm_required', reason: 'waited_for_other_tab' }, null, true)
    assert.equal(confirm?.phase, 'confirm_required')
    if (confirm?.phase === 'confirm_required') {
      assert.match(confirm.description, /nothing was sent automatically/)
      assert.match(confirm.guidance, /Confirm & Complete Sale/)
      assert.deepEqual(confirm.actions, [])
    }

    const submitting = getCheckoutFeedbackDescriptor({ phase: 'submitting', attempt: 2 }, null, true)
    assert.equal(submitting?.phase, 'submitting')
    if (submitting?.phase === 'submitting') {
      assert.equal(submitting.title, 'Recording Sale (Attempt 2)')
      assert.match(submitting.description, /duplicate submissions are disabled/)
    }
  })

  it('handles retry_wait and needs_attention with exact Phase 4 recovery actions', () => {
    const retry = getCheckoutFeedbackDescriptor(
      {
        phase: 'retry_wait',
        attempt: 1,
        retryAt: 1000,
        lastError: makeError({ message: 'Temporary connection issue.' }),
      },
      null,
      true,
    )
    assert.equal(retry?.phase, 'retry_wait')
    if (retry?.phase === 'retry_wait') {
      assert.equal(retry.errorMessage, 'Temporary connection issue.')
      assert.match(retry.sameKeyNote, /same checkout key and exact saved payload/)
      assert.deepEqual(retry.actions, ['retry_now', 'check_status'])
    }

    const attention = getCheckoutFeedbackDescriptor(
      {
        phase: 'needs_attention',
        lastError: makeError({ message: 'Outcome unconfirmed.' }),
      },
      'Check status before starting a new sale.',
      true,
    )
    assert.equal(attention?.phase, 'needs_attention')
    if (attention?.phase === 'needs_attention') {
      assert.equal(attention.message, 'Outcome unconfirmed.')
      assert.equal(attention.extraNotice, 'Check status before starting a new sale.')
      assert.match(attention.preservationNote, /cart and checkout key are preserved/)
      assert.deepEqual(attention.actions, ['retry', 'check_status'])
    }
  })

  it('handles rejected and blocked while preserving cart', () => {
    const rejected = getCheckoutFeedbackDescriptor(
      {
        phase: 'rejected',
        error: makeError({ kind: 'stock', message: 'Not enough stock for Sugar.' }),
      },
      null,
      true,
    )
    assert.equal(rejected?.phase, 'rejected')
    if (rejected?.phase === 'rejected') {
      assert.equal(rejected.errorMessage, 'Not enough stock for Sugar.')
      assert.match(rejected.preservationNote, /cart has been preserved/)
    }

    const blocked = getCheckoutFeedbackDescriptor(
      {
        phase: 'blocked',
        error: makeError({ kind: 'session', message: 'Session expired.' }),
      },
      null,
      true,
    )
    assert.equal(blocked?.phase, 'blocked')
    if (blocked?.phase === 'blocked') {
      assert.equal(blocked.errorMessage, 'Session expired.')
      assert.match(blocked.guidance, /Sign in again/)
    }
  })

  it('handles reconcile branches and succeeded receipt', () => {
    const unresolvedWithCart = getCheckoutFeedbackDescriptor(
      { phase: 'reconcile', existingSale: null, error: null },
      null,
      true,
    )
    assert.equal(unresolvedWithCart?.phase, 'reconcile')
    if (unresolvedWithCart?.phase === 'reconcile') {
      assert.equal(unresolvedWithCart.existingSale, null)
      assert.match(unresolvedWithCart.missingLookupNote ?? '', /missing lookup result does not prove/)
      assert.deepEqual(unresolvedWithCart.actions, ['check_status', 'send_current_cart'])
    }

    const unresolvedEmptyCart = getCheckoutFeedbackDescriptor(
      { phase: 'reconcile', existingSale: null, error: null },
      null,
      false,
    )
    assert.equal(unresolvedEmptyCart?.phase, 'reconcile')
    if (unresolvedEmptyCart?.phase === 'reconcile') {
      assert.deepEqual(unresolvedEmptyCart.actions, ['check_status'])
    }

    const earlierSale = getCheckoutFeedbackDescriptor(
      { phase: 'reconcile', existingSale: makeSale(), error: null },
      null,
      true,
    )
    assert.equal(earlierSale?.phase, 'reconcile')
    if (earlierSale?.phase === 'reconcile') {
      assert.equal(earlierSale.existingSale?.invoiceNumber, 'INV-000042')
      assert.equal(earlierSale.missingLookupNote, null)
      assert.deepEqual(earlierSale.actions, ['acknowledge_reconciliation'])
    }

    const succeeded = getCheckoutFeedbackDescriptor(
      {
        phase: 'succeeded',
        receipt: makeReceipt({ replayed: true }),
        refreshWarning: 'Browser storage cleanup failed.',
      },
      null,
      false,
    )
    assert.equal(succeeded?.phase, 'succeeded')
    if (succeeded?.phase === 'succeeded') {
      assert.equal(succeeded.title, 'Sale Recorded — INV-000042')
      assert.equal(succeeded.receipt.replayed, true)
      assert.equal(succeeded.refreshWarning, 'Browser storage cleanup failed.')
      assert.deepEqual(succeeded.actions, ['start_new_sale'])
    }
  })
})
