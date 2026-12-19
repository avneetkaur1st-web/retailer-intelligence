// Unit tests for src/components/sales/salesHistoryHelpers.ts.
// Run with Node's built-in test runner (no extra dependencies):
//   node --test tests/unit/

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  INITIAL_SALES_FILTER_STATE,
  buildSalesHistoryFilters,
  computeSaleBalanceDuePaise,
  dateInputToIsoTimestamp,
  hasActiveSalesHistoryFilters,
} from '../../src/components/sales/salesHistoryHelpers.ts'
import { normalizeFilters } from '../../src/hooks/useSalesHistory.ts'
import type { SaleRecord } from '../../src/types/sales.ts'

const BUSINESS = 'b0b0b0b0-0000-4000-8000-000000000001'
const SALE_ID = 'c0ffee00-0000-4000-8000-000000000001'
const KEY_1 = 'cccccccc-0000-4000-8000-000000000001'

describe('dateInputToIsoTimestamp & buildSalesHistoryFilters', () => {
  it('maps empty filter state cleanly through normalizeFilters', () => {
    assert.equal(hasActiveSalesHistoryFilters(INITIAL_SALES_FILTER_STATE), false)
    const built = buildSalesHistoryFilters(INITIAL_SALES_FILTER_STATE)
    const normalized = normalizeFilters(built)
    assert.equal(normalized.ok, true)
    if (normalized.ok) {
      assert.deepEqual(normalized.value, {
        from: null,
        to: null,
        paymentMethod: null,
        paymentStatus: null,
        invoiceSeq: null,
        customerPattern: null,
      })
    }
  })

  it('converts single-day range into an inclusive-start, exclusive-next-day-end ISO range', () => {
    const built = buildSalesHistoryFilters({
      ...INITIAL_SALES_FILTER_STATE,
      fromDate: '2026-12-18',
      toDate: '2026-12-18',
    })
    assert.ok(built.from !== null && built.to !== null)
    const diffMs = Date.parse(built.to!) - Date.parse(built.from!)
    assert.equal(diffMs, 24 * 60 * 60 * 1000)

    const normalized = normalizeFilters(built)
    assert.equal(normalized.ok, true)
  })

  it('flags reversed date ranges and malformed or calendar-invalid dates', () => {
    const reversed = normalizeFilters(
      buildSalesHistoryFilters({
        ...INITIAL_SALES_FILTER_STATE,
        fromDate: '2026-12-19',
        toDate: '2026-12-18',
      }),
    )
    assert.equal(reversed.ok, false)
    if (!reversed.ok) assert.deepEqual(reversed.problems, ['empty_range'])

    const badFeb = normalizeFilters(
      buildSalesHistoryFilters({
        ...INITIAL_SALES_FILTER_STATE,
        fromDate: '2026-02-30',
      }),
    )
    assert.equal(badFeb.ok, false)
    if (!badFeb.ok) assert.deepEqual(badFeb.problems, ['invalid_from'])

    assert.equal(dateInputToIsoTimestamp('', 0), null)
    assert.equal(dateInputToIsoTimestamp('not-a-date', 1), 'not-a-date')
  })

  it('maps payment method, payment status, invoice search, and customer search through normalizeFilters', () => {
    const invoiceFilter = buildSalesHistoryFilters({
      ...INITIAL_SALES_FILTER_STATE,
      paymentMethod: 'credit',
      paymentStatus: 'unpaid',
      searchKind: 'invoice',
      searchText: 'INV-000012',
    })
    assert.equal(hasActiveSalesHistoryFilters({
      ...INITIAL_SALES_FILTER_STATE,
      searchKind: 'invoice',
      searchText: 'INV-000012',
    }), true)

    const normalizedInvoice = normalizeFilters(invoiceFilter)
    assert.equal(normalizedInvoice.ok, true)
    if (normalizedInvoice.ok) {
      assert.equal(normalizedInvoice.value.paymentMethod, 'credit')
      assert.equal(normalizedInvoice.value.paymentStatus, 'unpaid')
      assert.equal(normalizedInvoice.value.invoiceSeq, 12)
      assert.equal(normalizedInvoice.value.customerPattern, null)
    }

    const customerFilter = buildSalesHistoryFilters({
      ...INITIAL_SALES_FILTER_STATE,
      searchKind: 'customer',
      searchText: 'Ramesh',
    })
    const normalizedCustomer = normalizeFilters(customerFilter)
    assert.equal(normalizedCustomer.ok, true)
    if (normalizedCustomer.ok) {
      assert.equal(normalizedCustomer.value.customerPattern, '%Ramesh%')
      assert.equal(normalizedCustomer.value.invoiceSeq, null)
    }

    const badInvoice = normalizeFilters(
      buildSalesHistoryFilters({
        ...INITIAL_SALES_FILTER_STATE,
        searchKind: 'invoice',
        searchText: 'abc',
      }),
    )
    assert.equal(badInvoice.ok, false)
    if (!badInvoice.ok) assert.deepEqual(badInvoice.problems, ['invalid_invoice'])
  })
})

describe('computeSaleBalanceDuePaise', () => {
  const baseSale: SaleRecord = {
    id: SALE_ID,
    businessId: BUSINESS,
    invoiceSeq: 12,
    invoiceNumber: 'INV-000012',
    idempotencyKey: KEY_1,
    paymentMethod: 'credit',
    paymentStatus: 'unpaid',
    totalPaise: 25075n,
    amountPaidPaise: 0n,
    totalCostPaise: 18000n,
    lineCount: 2,
    customerName: 'Ramesh',
    customerPhone: null,
    note: null,
    createdBy: null,
    createdAt: '2026-12-18T10:00:00.000Z',
  }

  it('computes exact unpaid balance for Khata and 0n for paid sales', () => {
    assert.equal(computeSaleBalanceDuePaise(baseSale), 25075n)
    assert.equal(
      computeSaleBalanceDuePaise({
        ...baseSale,
        paymentMethod: 'upi',
        paymentStatus: 'paid',
        amountPaidPaise: 25075n,
      }),
      0n,
    )
  })
})
