// Unit tests for src/services/salesService.ts.
// Run with Node's built-in test runner (no extra dependencies):
//   node --test tests/unit/

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { RecordSalePayload } from '../../src/types/sales.ts'
import {
  SALE_ITEM_SELECT_COLUMNS,
  SALE_SELECT_COLUMNS,
  getSaleDetail,
  isRecordSalePayload,
  lookupSaleByIdempotencyKey,
  prepareRecordSalePayload,
  recordSale,
  type PostgrestResponseLike,
  type SalesClient,
  type SalesFilterBuilder,
} from '../../src/services/salesService.ts'
import { classifyRecordSaleResponse, saleErrorMessage } from '../../src/utils/saleErrors.ts'
import { validateSaleDraft } from '../../src/utils/saleValidation.ts'

const BUSINESS = 'b0b0b0b0-0000-4000-8000-000000000001'
const OTHER_BUSINESS = 'b0b0b0b0-0000-4000-8000-000000000002'
const KEY = 'cccccccc-0000-4000-8000-000000000001'
const SALE_ID = 'c0ffee00-0000-4000-8000-000000000001'
const P1 = '11111111-1111-4111-8111-111111111111'
const P2 = '22222222-2222-4222-8222-222222222222'
const P3 = '33333333-3333-4333-8333-333333333333'
const USER = '0e0e0e0e-0000-4000-8000-000000000001'

// ---------------------------------------------------------------------------
// Mock Supabase client
// ---------------------------------------------------------------------------

type Op = readonly [string, ...unknown[]]

interface QueryCall {
  readonly table: string
  readonly ops: Op[]
}

class MockClient {
  readonly rpcCalls: Array<{ fn: string; args: unknown }> = []
  readonly queries: QueryCall[] = []
  readonly writes: string[] = []
  rpcResponses: Array<PostgrestResponseLike | Error> = []
  tableResponses: Record<string, Array<PostgrestResponseLike | Error>> = {}

  rpc(fn: string, args: unknown): Promise<PostgrestResponseLike> {
    this.rpcCalls.push({ fn, args: structuredClone(args) })
    const next = this.rpcResponses.shift()
    if (next === undefined) return Promise.reject(new Error('unexpected rpc call'))
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next)
  }

  from(table: string) {
    const call: QueryCall = { table, ops: [] }
    this.queries.push(call)
    const responses = (this.tableResponses[table] ??= [])
    const builder: SalesFilterBuilder & Record<string, unknown> = {
      eq: (column: string, value: string) => {
        call.ops.push(['eq', column, value])
        return builder
      },
      order: (column: string, options: { ascending: boolean }) => {
        call.ops.push(['order', column, options])
        return builder
      },
      limit: (count: number) => {
        call.ops.push(['limit', count])
        return builder
      },
      then: (onFulfilled, onRejected) => {
        const next = responses.shift()
        const promise =
          next === undefined
            ? Promise.reject(new Error(`unexpected query on ${table}`))
            : next instanceof Error
              ? Promise.reject(next)
              : Promise.resolve(next)
        return promise.then(onFulfilled, onRejected)
      },
    }
    for (const write of ['insert', 'update', 'upsert', 'delete']) {
      builder[write] = () => {
        this.writes.push(`${table}.${write}`)
        throw new Error('writes are not allowed')
      }
    }
    return {
      select: (columns: string) => {
        call.ops.push(['select', columns])
        return builder
      },
      insert: () => this.writes.push(`${table}.insert`),
      update: () => this.writes.push(`${table}.update`),
      upsert: () => this.writes.push(`${table}.upsert`),
      delete: () => this.writes.push(`${table}.delete`),
    }
  }

  asClient(): SalesClient {
    return this as unknown as SalesClient
  }
}

function eqFilters(call: QueryCall): Record<string, unknown> {
  return Object.fromEntries(call.ops.filter((op) => op[0] === 'eq').map((op) => [op[1], op[2]]))
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function cartPayload(): RecordSalePayload {
  const validated = validateSaleDraft({
    paymentMethod: 'credit',
    customerName: ' Ramesh ',
    customerPhone: '+91 98765-43210',
    note: '',
    lines: [
      { productId: P2, quantityInput: '2.5' },
      { productId: P1, quantityInput: '0.75' },
    ],
  })
  assert.ok(validated.ok)
  const prepared = prepareRecordSalePayload(validated.value, BUSINESS, KEY)
  assert.ok(prepared.ok)
  return prepared.payload
}

function rpcSuccess(overrides: Record<string, unknown> = {}): PostgrestResponseLike {
  return {
    data: {
      sale_id: SALE_ID,
      invoice_number: 'INV-000007',
      invoice_seq: 7,
      total_amount: 249.99,
      amount_paid: 0,
      payment_method: 'credit',
      payment_status: 'unpaid',
      line_count: 2,
      created_at: '2026-12-18T10:00:01.123456+00:00',
      replayed: false,
      ...overrides,
    },
    error: null,
    status: 200,
  }
}

function saleRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: SALE_ID,
    business_id: BUSINESS,
    invoice_seq: 7,
    invoice_number: 'INV-000007',
    idempotency_key: KEY,
    status: 'completed',
    payment_method: 'credit',
    payment_status: 'unpaid',
    total_amount: 249.99,
    amount_paid: 0,
    total_cost: 175,
    line_count: 2,
    customer_name: 'Ramesh',
    customer_phone: '+919876543210',
    note: null,
    created_by: USER,
    created_at: '2026-12-18T10:00:01.123456+00:00',
    ...overrides,
  }
}

// 2.500 x 55.00 = 137.50 (cost 2.500 x 40.00 = 100.00)
// 0.750 x 149.99 = 112.4925 -> 112.49 (cost 0.750 x 100.00 = 75.00)
function itemRows(): Array<Record<string, unknown>> {
  return [
    {
      id: 'd0000000-0000-4000-8000-000000000001',
      sale_id: SALE_ID,
      business_id: BUSINESS,
      line_number: 1,
      product_id: P2,
      sku_snapshot: 'SKU-2',
      product_name_snapshot: 'Basmati Rice 1kg',
      unit_label_snapshot: 'kg',
      quantity: 2.5,
      unit_price: 55,
      unit_cost: 40,
      line_total: 137.5,
      line_cost: 100,
      created_at: '2026-12-18T10:00:01.123456+00:00',
    },
    {
      id: 'd0000000-0000-4000-8000-000000000002',
      sale_id: SALE_ID,
      business_id: BUSINESS,
      line_number: 2,
      product_id: P1,
      sku_snapshot: 'SKU-1',
      product_name_snapshot: 'Ghee 500ml',
      unit_label_snapshot: 'pc',
      quantity: 0.75,
      unit_price: 149.99,
      unit_cost: 100,
      line_total: 112.49,
      line_cost: 75,
      created_at: '2026-12-18T10:00:01.123456+00:00',
    },
  ]
}

const ok = (data: unknown): PostgrestResponseLike => ({ data, error: null, status: 200 })

// ---------------------------------------------------------------------------

describe('recordSale: the RPC call', () => {
  it('calls only record_sale with exactly the seven named arguments, in cart order', async () => {
    const mock = new MockClient()
    mock.rpcResponses = [rpcSuccess()]
    const payload = cartPayload()
    await recordSale(mock.asClient(), payload)

    assert.equal(mock.rpcCalls.length, 1)
    assert.equal(mock.rpcCalls[0].fn, 'record_sale')
    assert.deepEqual(mock.rpcCalls[0].args, {
      p_business_id: BUSINESS,
      p_idempotency_key: KEY,
      p_payment_method: 'credit',
      p_items: [
        { product_id: P2, quantity: '2.500' },
        { product_id: P1, quantity: '0.750' },
      ],
      p_customer_name: 'Ramesh',
      p_customer_phone: '+919876543210',
      p_note: null,
    })
    assert.deepEqual(Object.keys(mock.rpcCalls[0].args as object).sort(), [
      'p_business_id',
      'p_customer_name',
      'p_customer_phone',
      'p_idempotency_key',
      'p_items',
      'p_note',
      'p_payment_method',
    ])
    assert.equal(JSON.stringify(mock.rpcCalls[0].args).includes('price'), false)
    assert.equal(mock.queries.length, 0)
    assert.deepEqual(mock.writes, [])
  })

  it('sends a stored payload unchanged (byte-identical JSON)', async () => {
    const mock = new MockClient()
    mock.rpcResponses = [rpcSuccess()]
    const stored = JSON.stringify(cartPayload())
    await recordSale(mock.asClient(), JSON.parse(stored) as RecordSalePayload)
    assert.equal(JSON.stringify(mock.rpcCalls[0].args), stored)
  })

  it('a new sale is a success with exact paise', async () => {
    const mock = new MockClient()
    mock.rpcResponses = [rpcSuccess()]
    const result = await recordSale(mock.asClient(), cartPayload())
    assert.equal(result.kind, 'sent')
    if (result.kind !== 'sent' || result.outcome.kind !== 'success') return assert.fail('expected success')
    assert.equal(result.outcome.result.totalPaise, 24999n)
    assert.equal(result.outcome.result.amountPaidPaise, 0n)
    assert.equal(result.outcome.result.invoiceNumber, 'INV-000007')
    assert.equal(result.outcome.result.replayed, false)
    assert.equal(result.outcome.keyEffect, 'retire')
  })

  it('a replay is a success marked replayed', async () => {
    const mock = new MockClient()
    mock.rpcResponses = [rpcSuccess({ replayed: true })]
    const result = await recordSale(mock.asClient(), cartPayload())
    assert.ok(result.kind === 'sent' && result.outcome.kind === 'success' && result.outcome.result.replayed)
  })

  const responses: Array<[string, PostgrestResponseLike]> = [
    ['22023 no hint', { data: null, error: { code: '22023', message: 'Customer phone must contain 6 to 15 digits.', hint: null, details: null }, status: 400 }],
    ['idempotency conflict', { data: null, error: { code: '22023', message: 'This idempotency key was already used for a different sale.', hint: 'idempotency_key_conflict' }, status: 400 }],
    ['insufficient stock', { data: null, error: { code: '22023', message: 'Line 1 (SKU-2): insufficient stock (available 1, requested 2.5).', hint: 'insufficient_stock' }, status: 400 }],
    ['inactive product', { data: null, error: { code: '22023', message: 'x', hint: 'product_inactive' }, status: 400 }],
    ['product missing', { data: null, error: { code: '23503', message: 'One or more products were not found in this business.' }, status: 409 }],
    ['amount cap', { data: null, error: { code: '22003', message: 'Sale total exceeds the supported maximum.' }, status: 400 }],
    ['access denied', { data: null, error: { code: '42501', message: 'Business not found or access denied.' }, status: 403 }],
    ['lock timeout', { data: null, error: { code: '55P03', message: 'canceling statement due to lock timeout' }, status: 500 }],
    ['serialization', { data: null, error: { code: '40001', message: 'x' }, status: 500 }],
    ['deadlock', { data: null, error: { code: '40P01', message: 'x' }, status: 500 }],
    ['statement timeout', { data: null, error: { code: '57014', message: 'x' }, status: 500 }],
    ['unique violation', { data: null, error: { code: '23505', message: 'x' }, status: 409 }],
    ['session', { data: null, error: { code: 'PGRST301', message: 'JWT expired' }, status: 401 }],
    ['missing function', { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.record_sale' }, status: 404 }],
    ['undefined function', { data: null, error: { code: '42883', message: 'x' }, status: 404 }],
    ['internal', { data: null, error: { code: 'XX000', message: 'Internal error: sale totals do not match line items.' }, status: 500 }],
    ['network', { data: null, error: { message: 'TypeError: Failed to fetch', code: '' }, status: 0 }],
    ['gateway', { data: null, error: { message: '<html>502</html>' }, status: 502 }],
    ['unreadable 200', { data: null, error: { message: 'garbled' }, status: 200 }],
    ['malformed success', { data: { sale_id: SALE_ID }, error: null, status: 200 }],
  ]
  for (const [label, response] of responses) {
    it(`passes "${label}" through the classifier unchanged, with no retry`, async () => {
      const mock = new MockClient()
      mock.rpcResponses = [response, rpcSuccess()]
      const result = await recordSale(mock.asClient(), cartPayload())
      assert.equal(mock.rpcCalls.length, 1, 'exactly one RPC call')
      assert.equal(result.kind, 'sent')
      if (result.kind !== 'sent') return
      assert.deepEqual(result.outcome, classifyRecordSaleResponse(response))
      if (result.outcome.kind === 'failure') {
        const error = result.outcome.error
        const raw = (response.error as { message?: string } | null)?.message
        if (raw) assert.equal(error.message.includes(raw), false, 'raw text is not customer-facing')
        assert.equal(error.message, saleErrorMessage(error.reason))
        assert.equal(error.diagnostics.message, raw ?? null)
        assert.equal(error.httpStatus, response.status)
      }
    })
  }

  it('keeps SQLSTATE, hint, HTTP status and raw text in diagnostics', async () => {
    const mock = new MockClient()
    mock.rpcResponses = [
      { data: null, error: { code: '22023', message: 'raw', hint: 'insufficient_stock', details: 'd' }, status: 400 },
    ]
    const result = await recordSale(mock.asClient(), cartPayload())
    assert.ok(result.kind === 'sent' && result.outcome.kind === 'failure')
    assert.deepEqual(result.outcome.error.diagnostics, {
      code: '22023',
      sqlstate: '22023',
      httpStatus: 400,
      hint: 'insufficient_stock',
      message: 'raw',
      details: 'd',
    })
  })

  it('a thrown exception is classified (uncertain), not retried', async () => {
    const mock = new MockClient()
    mock.rpcResponses = [new TypeError('Failed to fetch'), rpcSuccess()]
    const result = await recordSale(mock.asClient(), cartPayload())
    assert.equal(mock.rpcCalls.length, 1)
    assert.ok(result.kind === 'sent' && result.outcome.kind === 'failure')
    assert.equal(result.outcome.error.reason, 'network_failure')
    assert.equal(result.outcome.error.keyEffect, 'keep')
  })

  it('does not send without a client or with a malformed payload', async () => {
    assert.deepEqual(await recordSale(null, cartPayload()), { kind: 'not_sent', reason: 'client_unavailable' })
    const mock = new MockClient()
    const bad: unknown[] = [
      { ...cartPayload(), p_extra: 1 },
      { ...cartPayload(), p_items: [] },
      { ...cartPayload(), p_items: [{ product_id: P1, quantity: '2.5' }] },
      { ...cartPayload(), p_items: [{ product_id: P1, quantity: '1.000', unit_price: '1.00' }] },
      { ...cartPayload(), p_idempotency_key: 'new' },
      { ...cartPayload(), p_payment_method: 'cheque' },
      null,
    ]
    for (const payload of bad) {
      assert.deepEqual(await recordSale(mock.asClient(), payload as RecordSalePayload), {
        kind: 'not_sent',
        reason: 'invalid_payload',
      })
    }
    assert.equal(mock.rpcCalls.length, 0)
    assert.equal(isRecordSalePayload(cartPayload()), true)
  })

  it('never changes the idempotency key', async () => {
    const mock = new MockClient()
    mock.rpcResponses = [{ data: null, error: { code: '55P03', message: 'x' }, status: 500 }]
    await recordSale(mock.asClient(), cartPayload())
    assert.equal((mock.rpcCalls[0].args as RecordSalePayload).p_idempotency_key, KEY)
  })

  it('prepareRecordSalePayload reports invalid ids', () => {
    const validated = validateSaleDraft({ paymentMethod: 'cash', customerName: '', customerPhone: '', note: '', lines: [{ productId: P1, quantityInput: '1' }] })
    assert.ok(validated.ok)
    const prepared = prepareRecordSalePayload(validated.value, 'x', KEY)
    assert.equal(prepared.ok, false)
  })
})

describe('lookupSaleByIdempotencyKey', () => {
  it('filters by both business id and idempotency key, reads only', async () => {
    const mock = new MockClient()
    mock.tableResponses.sales = [ok([saleRow()])]
    const result = await lookupSaleByIdempotencyKey(mock.asClient(), BUSINESS.toUpperCase(), KEY.toUpperCase())
    assert.equal(mock.queries.length, 1)
    assert.equal(mock.queries[0].table, 'sales')
    assert.deepEqual(mock.queries[0].ops[0], ['select', SALE_SELECT_COLUMNS])
    assert.deepEqual(eqFilters(mock.queries[0]), { business_id: BUSINESS, idempotency_key: KEY })
    assert.deepEqual(mock.queries[0].ops.at(-1), ['limit', 2])
    assert.equal(mock.rpcCalls.length, 0)
    assert.deepEqual(mock.writes, [])

    assert.equal(result.status, 'found')
    if (result.status !== 'found') return
    assert.equal(result.outcome.keyEffect, 'retire_after_reconcile')
    assert.equal(result.sale.invoiceNumber, 'INV-000007')
    assert.equal(result.sale.totalPaise, 24999n)
    assert.equal(result.sale.totalCostPaise, 17500n)
    assert.equal(result.sale.idempotencyKey, KEY)
  })

  const keepCases: Array<[string, PostgrestResponseLike | Error, string]> = [
    ['empty result', ok([]), 'not_found'],
    ['null data', ok(null), 'not_found'],
    ['two rows', ok([saleRow(), saleRow({ id: 'c0ffee00-0000-4000-8000-000000000002' })]), 'ambiguous'],
    ['row for another key', ok([saleRow({ idempotency_key: 'cccccccc-0000-4000-8000-000000000009' })]), 'malformed'],
    ['row for another business', ok([saleRow({ business_id: OTHER_BUSINESS })]), 'malformed'],
    ['row missing id', ok([saleRow({ id: undefined })]), 'malformed'],
    ['matching row with bad amount', ok([saleRow({ total_amount: 1.005 })]), 'malformed'],
    ['matching row breaking the payment rule', ok([saleRow({ amount_paid: 10 })]), 'malformed'],
    ['matching row with mismatched invoice', ok([saleRow({ invoice_number: 'INV-000008' })]), 'malformed'],
    ['single object instead of a list', ok(saleRow()), 'ambiguous'],
    ['string data', ok('x'), 'malformed'],
    ['RLS or permission error', { data: null, error: { code: '42501', message: 'permission denied' }, status: 403 }, 'failed'],
    ['network error', { data: null, error: { message: 'TypeError: Failed to fetch' }, status: 0 }, 'failed'],
    ['thrown exception', new Error('boom'), 'failed'],
  ]
  for (const [label, response, status] of keepCases) {
    it(`${label}: ${status}, key kept`, async () => {
      const mock = new MockClient()
      mock.tableResponses.sales = [response]
      const result = await lookupSaleByIdempotencyKey(mock.asClient(), BUSINESS, KEY)
      assert.equal(result.status, status)
      assert.ok(result.status !== 'found' && result.keyEffect === 'keep')
      assert.ok(result.message.length > 0)
    })
  }

  it('the not-found message does not claim the sale was not recorded', async () => {
    const mock = new MockClient()
    mock.tableResponses.sales = [ok([])]
    const result = await lookupSaleByIdempotencyKey(mock.asClient(), BUSINESS, KEY)
    assert.ok(result.status === 'not_found')
    assert.match(result.message, /does not prove/)
  })

  it('keeps query diagnostics but not as the message', async () => {
    const mock = new MockClient()
    mock.tableResponses.sales = [{ data: null, error: { code: '42501', message: 'permission denied for table sales', hint: null }, status: 403 }]
    const result = await lookupSaleByIdempotencyKey(mock.asClient(), BUSINESS, KEY)
    assert.ok(result.status === 'failed')
    assert.equal(result.diagnostics.sqlstate, '42501')
    assert.equal(result.diagnostics.httpStatus, 403)
    assert.equal(result.message.includes('permission denied'), false)
  })

  it('no client or invalid ids: no query, key kept', async () => {
    assert.equal((await lookupSaleByIdempotencyKey(null, BUSINESS, KEY)).status, 'unavailable')
    const mock = new MockClient()
    assert.equal((await lookupSaleByIdempotencyKey(mock.asClient(), 'x', KEY)).status, 'failed')
    assert.equal((await lookupSaleByIdempotencyKey(mock.asClient(), BUSINESS, '')).status, 'failed')
    assert.equal(mock.queries.length, 0)
  })
})

describe('getSaleDetail', () => {
  function detailMock(sale: PostgrestResponseLike | Error = ok([saleRow()]), items: PostgrestResponseLike | Error = ok(itemRows())) {
    const mock = new MockClient()
    mock.tableResponses.sales = [sale]
    mock.tableResponses.sale_items = [items]
    return mock
  }

  it('filters the sale by business and id, and items by business and sale', async () => {
    const mock = detailMock()
    const result = await getSaleDetail(mock.asClient(), BUSINESS, SALE_ID.toUpperCase())
    assert.equal(mock.queries.length, 2)
    assert.equal(mock.queries[0].table, 'sales')
    assert.deepEqual(mock.queries[0].ops[0], ['select', SALE_SELECT_COLUMNS])
    assert.deepEqual(eqFilters(mock.queries[0]), { business_id: BUSINESS, id: SALE_ID })
    assert.equal(mock.queries[1].table, 'sale_items')
    assert.deepEqual(mock.queries[1].ops[0], ['select', SALE_ITEM_SELECT_COLUMNS])
    assert.deepEqual(eqFilters(mock.queries[1]), { business_id: BUSINESS, sale_id: SALE_ID })
    assert.ok(mock.queries[1].ops.some((op) => op[0] === 'order' && op[1] === 'line_number'))
    assert.deepEqual(mock.writes, [])
    assert.equal(mock.rpcCalls.length, 0)

    assert.equal(result.ok, true)
    if (!result.ok) return
    assert.equal(result.sale.totalPaise, 24999n)
    assert.deepEqual(
      result.items.map((item) => [item.lineNumber, item.productId, item.quantityMilli, item.unitPricePaise, item.lineTotalPaise]),
      [
        [1, P2, 2500n, 5500n, 13750n],
        [2, P1, 750n, 14999n, 11249n],
      ],
    )
  })

  it('item rows arriving out of order are returned in line order', async () => {
    const result = await getSaleDetail(detailMock(ok([saleRow()]), ok(itemRows().reverse())).asClient(), BUSINESS, SALE_ID)
    assert.ok(result.ok)
    assert.deepEqual(result.items.map((item) => item.lineNumber), [1, 2])
  })

  it('accepts numeric values sent as strings', async () => {
    const items = itemRows().map((row) => ({
      ...row,
      quantity: String(row.quantity === 2.5 ? '2.500' : '0.750'),
      unit_price: String(row.unit_price),
      line_total: String(row.line_total),
    }))
    const result = await getSaleDetail(detailMock(ok([saleRow({ total_amount: '249.99', total_cost: '175.00' })]), ok(items)).asClient(), BUSINESS, SALE_ID)
    assert.ok(result.ok)
  })

  const failures: Array<[string, () => MockClient, string]> = [
    ['sale not found', () => detailMock(ok([])), 'not_found'],
    ['two sales', () => detailMock(ok([saleRow(), saleRow()])), 'ambiguous'],
    ['sale for another business', () => detailMock(ok([saleRow({ business_id: OTHER_BUSINESS })])), 'malformed'],
    ['sale with another id', () => detailMock(ok([saleRow({ id: 'c0ffee00-0000-4000-8000-000000000009' })])), 'malformed'],
    ['sale status not completed', () => detailMock(ok([saleRow({ status: 'voided' })])), 'malformed'],
    ['sale query error', () => detailMock({ data: null, error: { code: '42501', message: 'x' }, status: 403 }), 'query_failed'],
    ['sale query throws', () => detailMock(new Error('boom')), 'query_failed'],
    ['sale data not a list', () => detailMock(ok({})), 'malformed'],
    ['items query error', () => detailMock(ok([saleRow()]), { data: null, error: { code: '57014', message: 'x' }, status: 500 }), 'query_failed'],
    ['no items', () => detailMock(ok([saleRow()]), ok([])), 'malformed'],
    ['missing a line', () => detailMock(ok([saleRow()]), ok(itemRows().slice(0, 1))), 'malformed'],
    ['item for another sale', () => detailMock(ok([saleRow()]), ok(itemRows().map((r, i) => (i === 0 ? { ...r, sale_id: 'c0ffee00-0000-4000-8000-000000000009' } : r)))), 'malformed'],
    ['item for another business', () => detailMock(ok([saleRow()]), ok(itemRows().map((r, i) => (i === 0 ? { ...r, business_id: OTHER_BUSINESS } : r)))), 'malformed'],
    ['line numbers with a gap', () => detailMock(ok([saleRow()]), ok(itemRows().map((r, i) => (i === 1 ? { ...r, line_number: 3 } : r)))), 'malformed'],
    ['duplicate product', () => detailMock(ok([saleRow()]), ok(itemRows().map((r) => ({ ...r, product_id: P3 })))), 'malformed'],
    ['line total not round(q x price)', () => detailMock(ok([saleRow()]), ok(itemRows().map((r, i) => (i === 1 ? { ...r, line_total: 112.5 } : r)))), 'malformed'],
    ['line cost not round(q x cost)', () => detailMock(ok([saleRow()]), ok(itemRows().map((r, i) => (i === 1 ? { ...r, line_cost: 74 } : r)))), 'malformed'],
    ['lines do not add up to the total', () => detailMock(ok([saleRow({ total_amount: 250 })]), ok(itemRows())), 'malformed'],
    ['costs do not add up to the total cost', () => detailMock(ok([saleRow({ total_cost: 176 })]), ok(itemRows())), 'malformed'],
    ['quantity with four decimals', () => detailMock(ok([saleRow()]), ok(itemRows().map((r, i) => (i === 0 ? { ...r, quantity: '2.5001' } : r)))), 'malformed'],
    ['empty sku', () => detailMock(ok([saleRow()]), ok(itemRows().map((r, i) => (i === 0 ? { ...r, sku_snapshot: '' } : r)))), 'malformed'],
    ['items data not a list', () => detailMock(ok([saleRow()]), ok(null)), 'malformed'],
  ]
  for (const [label, make, reason] of failures) {
    it(`${label}: ${reason}`, async () => {
      const mock = make()
      const result = await getSaleDetail(mock.asClient(), BUSINESS, SALE_ID)
      assert.equal(result.ok, false)
      if (result.ok) return
      assert.equal(result.reason, reason)
      assert.ok(result.message.length > 0)
      assert.deepEqual(mock.writes, [])
    })
  }

  it('invalid ids or no client: no query', async () => {
    assert.equal((await getSaleDetail(null, BUSINESS, SALE_ID)).ok, false)
    const mock = new MockClient()
    const result = await getSaleDetail(mock.asClient(), BUSINESS, 'nope')
    assert.ok(!result.ok && result.reason === 'invalid_argument')
    assert.equal(mock.queries.length, 0)
  })
})

describe('sale row validation (shared by lookup and detail)', () => {
  const bad: Array<[string, Record<string, unknown>]> = [
    ['invoice_seq zero', { invoice_seq: 0, invoice_number: 'INV-000000' }],
    ['invoice_seq as string', { invoice_seq: '7' }],
    ['unknown payment method', { payment_method: 'cheque' }],
    ['paid cash with amount_paid below total', { payment_method: 'cash', payment_status: 'paid', amount_paid: 1 }],
    ['credit without a name', { customer_name: null }],
    ['name over 120 characters', { customer_name: 'a'.repeat(121) }],
    ['bad phone', { customer_phone: '98765' }],
    ['note over 300 characters', { note: 'n'.repeat(301) }],
    ['line_count 0', { line_count: 0 }],
    ['bad created_at', { created_at: 'today' }],
    ['bad created_by', { created_by: 'me' }],
    ['negative total', { total_amount: -1 }],
  ]
  for (const [label, overrides] of bad) {
    it(`rejects ${label}`, async () => {
      const mock = new MockClient()
      mock.tableResponses.sales = [ok([saleRow(overrides)])]
      const result = await lookupSaleByIdempotencyKey(mock.asClient(), BUSINESS, KEY)
      assert.notEqual(result.status, 'found')
    })
  }

  it('accepts a paid cash sale with no customer details', async () => {
    const mock = new MockClient()
    mock.tableResponses.sales = [
      ok([saleRow({ payment_method: 'cash', payment_status: 'paid', amount_paid: 249.99, customer_name: null, customer_phone: null, created_by: null })]),
    ]
    const result = await lookupSaleByIdempotencyKey(mock.asClient(), BUSINESS, KEY)
    assert.ok(result.status === 'found' && result.sale.amountPaidPaise === 24999n)
  })
})
