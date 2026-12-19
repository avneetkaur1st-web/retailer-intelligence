// Unit tests for src/utils/saleErrors.ts.
// Run with Node's built-in test runner (no extra dependencies):
//   node --test tests/unit/

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { SaleErrorKind } from '../../src/types/sales.ts'
import {
  classifyKeyLookup,
  classifyRecordSaleResponse,
  classifyRecordSaleThrown,
  parseRecordSaleSuccess,
  saleErrorMessage,
  type RecordSaleOutcome,
  type RpcResponseLike,
  type SaleErrorClassification,
  type SaleErrorReason,
  type SaleNextStep,
} from '../../src/utils/saleErrors.ts'

const SALE_ID = 'c0ffee00-0000-4000-8000-000000000001'
const BUSINESS = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const KEY = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

function successData(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    sale_id: SALE_ID,
    invoice_number: 'INV-000001',
    invoice_seq: 1,
    total_amount: 199.94,
    amount_paid: 199.94,
    payment_method: 'cash',
    payment_status: 'paid',
    line_count: 1,
    created_at: '2026-12-18T10:15:30.123456+00:00',
    replayed: false,
    ...overrides,
  }
}

function pgError(code: string, hint: string | null = null, message = 'raw database message', status = 400) {
  return { data: null, error: { code, hint, message, details: 'raw details' }, status }
}

function failureOf(outcome: RecordSaleOutcome): SaleErrorClassification {
  if (outcome.kind !== 'failure') assert.fail('expected a failure outcome')
  return outcome.error
}

function expectFailure(
  response: RpcResponseLike,
  reason: SaleErrorReason,
  kind: SaleErrorKind,
  nextStep: SaleNextStep,
  autoRetry: boolean,
): SaleErrorClassification {
  const error = failureOf(classifyRecordSaleResponse(response))
  assert.equal(error.reason, reason, 'reason')
  assert.equal(error.kind, kind, 'kind')
  assert.equal(error.nextStep, nextStep, 'nextStep')
  assert.equal(error.autoRetry, autoRetry, 'autoRetry')
  return error
}

// ---------------------------------------------------------------------------

describe('success and replay', () => {
  it('a new sale consumes the key', () => {
    const outcome = classifyRecordSaleResponse({ data: successData(), error: null, status: 200 })
    assert.equal(outcome.kind, 'success')
    if (outcome.kind !== 'success') return
    assert.equal(outcome.keyEffect, 'retire')
    assert.deepEqual(outcome.result, {
      saleId: SALE_ID,
      invoiceNumber: 'INV-000001',
      invoiceSeq: 1,
      totalPaise: 19994n,
      amountPaidPaise: 19994n,
      paymentMethod: 'cash',
      paymentStatus: 'paid',
      lineCount: 1,
      createdAt: '2026-12-18T10:15:30.123456+00:00',
      replayed: false,
    })
  })

  it('a replay consumes the key and is marked replayed', () => {
    const outcome = classifyRecordSaleResponse({ data: successData({ replayed: true }), error: null, status: 200 })
    assert.equal(outcome.kind, 'success')
    if (outcome.kind === 'success') {
      assert.equal(outcome.result.replayed, true)
      assert.equal(outcome.keyEffect, 'retire')
    }
  })

  it('credit (khata) success is unpaid with amount_paid 0', () => {
    const outcome = classifyRecordSaleResponse({
      data: successData({ payment_method: 'credit', payment_status: 'unpaid', amount_paid: 0 }),
      error: null,
      status: 200,
    })
    assert.equal(outcome.kind, 'success')
    if (outcome.kind === 'success') {
      assert.equal(outcome.result.amountPaidPaise, 0n)
      assert.equal(outcome.result.totalPaise, 19994n)
    }
  })

  for (const method of ['upi', 'card'] as const) {
    it(`${method} success is paid in full`, () => {
      const outcome = classifyRecordSaleResponse({ data: successData({ payment_method: method }), error: null, status: 200 })
      assert.equal(outcome.kind, 'success')
    })
  }

  it('accepts amounts as strings, a seven-digit invoice and the maximum total', () => {
    const result = parseRecordSaleSuccess(
      successData({
        invoice_seq: 1234567,
        invoice_number: 'INV-1234567',
        total_amount: '999999999999.99',
        amount_paid: 999999999999.99,
        line_count: 200,
        created_at: '2026-12-18T10:15:30Z',
      }),
    )
    assert.ok(result)
    assert.equal(result.totalPaise, 99999999999999n)
    assert.equal(result.amountPaidPaise, 99999999999999n)
  })

  it('amounts are converted exactly (0.29 and 110.00)', () => {
    assert.equal(parseRecordSaleSuccess(successData({ total_amount: 0.29, amount_paid: 0.29 }))?.totalPaise, 29n)
    assert.equal(
      parseRecordSaleSuccess(successData({ total_amount: JSON.parse('110.00'), amount_paid: 110 }))?.totalPaise,
      11000n,
    )
  })
})

describe('malformed or unreadable success is uncertain, never a failure', () => {
  const malformed: Array<[string, unknown]> = [
    ['null data', null],
    ['undefined data', undefined],
    ['array data', [successData()]],
    ['string data', 'ok'],
    ['missing sale_id', successData({ sale_id: undefined })],
    ['invalid sale_id', successData({ sale_id: 'x' })],
    ['missing invoice_number', successData({ invoice_number: undefined })],
    ['invoice_number not matching seq', successData({ invoice_number: 'INV-000002' })],
    ['invoice_seq zero', successData({ invoice_seq: 0, invoice_number: 'INV-000000' })],
    ['invoice_seq as string', successData({ invoice_seq: '1' })],
    ['unknown payment method', successData({ payment_method: 'cheque' })],
    ['unknown payment status', successData({ payment_status: 'partial' })],
    ['paid sale with amount_paid below total', successData({ amount_paid: 100 })],
    ['cash marked unpaid', successData({ payment_status: 'unpaid' })],
    ['credit marked paid', successData({ payment_method: 'credit', payment_status: 'paid' })],
    ['credit with amount_paid', successData({ payment_method: 'credit', payment_status: 'unpaid', amount_paid: 1 })],
    ['missing total', successData({ total_amount: undefined })],
    ['total with three decimals', successData({ total_amount: 1.005, amount_paid: 1.005 })],
    ['negative total', successData({ total_amount: -1, amount_paid: -1 })],
    ['total above cap', successData({ total_amount: 1e12, amount_paid: 1e12 })],
    ['total as boolean', successData({ total_amount: true })],
    ['line_count zero', successData({ line_count: 0 })],
    ['line_count 201', successData({ line_count: 201 })],
    ['line_count fractional', successData({ line_count: 1.5 })],
    ['created_at missing', successData({ created_at: undefined })],
    ['created_at not a timestamp', successData({ created_at: 'yesterday' })],
    ['replayed missing', successData({ replayed: undefined })],
    ['replayed as string', successData({ replayed: 'false' })],
  ]
  for (const [label, data] of malformed) {
    it(label, () => {
      const error = expectFailure({ data, error: null, status: 200 }, 'malformed_success', 'unexpected_response', 'retry_same_key', true)
      assert.equal(error.keyEffect, 'keep')
      assert.equal(error.evidence, 'none')
    })
  }

  it('2xx reply whose body could not be parsed (postgrest-js error with status 200)', () => {
    const error = expectFailure(
      { data: null, error: { message: '<html>ok</html>' }, status: 200 },
      'unreadable_success_body',
      'unexpected_response',
      'retry_same_key',
      true,
    )
    assert.equal(error.keyEffect, 'keep')
    assert.equal(error.diagnostics.message, '<html>ok</html>')
  })

  it('204 No Content (empty body) is uncertain', () => {
    expectFailure({ data: null, error: null, status: 204 }, 'malformed_success', 'unexpected_response', 'retry_same_key', true)
  })

  it('valid data with a non-2xx status and no error is not trusted', () => {
    expectFailure({ data: successData(), error: null, status: 500 }, 'http_error', 'no_response', 'retry_same_key', false)
  })
})

describe('database errors from record_sale', () => {
  const cases: Array<[string, string | null, SaleErrorReason, SaleErrorKind, SaleNextStep, boolean]> = [
    ['22023', null, 'payload_rejected', 'payload_rejected', 'fix_cart', false],
    ['22023', '', 'payload_rejected', 'payload_rejected', 'fix_cart', false],
    ['22023', 'idempotency_key_conflict', 'idempotency_conflict', 'idempotency_conflict', 'reconcile', false],
    ['22023', 'product_inactive', 'product_inactive', 'product_inactive', 'fix_cart', false],
    ['22023', 'insufficient_stock', 'insufficient_stock', 'stock', 'fix_cart', false],
    ['22023', 'something_new', 'unknown_hint', 'internal', 'blocked', false],
    ['23503', null, 'product_missing', 'product_missing', 'fix_cart', false],
    ['22003', null, 'amount_cap', 'amount_cap', 'fix_cart', false],
    ['42501', null, 'access_denied', 'access', 'blocked', false],
    ['55P03', null, 'lock_timeout', 'lock_timeout', 'retry_same_key', true],
    ['40001', null, 'serialization_failure', 'transient', 'retry_same_key', true],
    ['40P01', null, 'deadlock', 'transient', 'retry_same_key', true],
    ['57014', null, 'statement_timeout', 'transient', 'retry_same_key', true],
    ['23505', null, 'unique_violation', 'transient', 'retry_same_key', true],
    ['XX000', null, 'internal_error', 'internal', 'blocked', false],
    ['42883', null, 'function_missing', 'not_deployed', 'blocked', false],
    ['42P01', null, 'function_missing', 'not_deployed', 'blocked', false],
    ['P0001', null, 'unknown_sqlstate', 'internal', 'blocked', false],
    ['22P02', null, 'unknown_sqlstate', 'internal', 'blocked', false],
  ]
  for (const [code, hint, reason, kind, nextStep, autoRetry] of cases) {
    it(`${code}${hint ? ` / ${hint}` : hint === '' ? ' / empty hint' : ''} -> ${reason}`, () => {
      const error = expectFailure(pgError(code, hint), reason, kind, nextStep, autoRetry)
      assert.equal(error.sqlstate, code)
      assert.equal(error.responded, true)
    })
  }

  it('hint matching is exact (case and spacing)', () => {
    expectFailure(pgError('22023', 'Insufficient_Stock'), 'unknown_hint', 'internal', 'blocked', false)
    expectFailure(pgError('22023', ' insufficient_stock'), 'unknown_hint', 'internal', 'blocked', false)
  })

  it('a known hint on another code does not change the classification', () => {
    expectFailure(pgError('22003', 'insufficient_stock'), 'amount_cap', 'amount_cap', 'fix_cart', false)
    expectFailure(pgError('55P03', 'idempotency_key_conflict'), 'lock_timeout', 'lock_timeout', 'retry_same_key', true)
  })

  it('42501 with HTTP 403 is access denied, with HTTP 401 a session problem', () => {
    expectFailure(pgError('42501', null, 'x', 403), 'access_denied', 'access', 'blocked', false)
    expectFailure(pgError('42501', null, 'x', 401), 'session_invalid', 'session', 'sign_in', false)
  })
})

describe('PostgREST and HTTP errors', () => {
  const cases: Array<[RpcResponseLike, SaleErrorReason, SaleErrorKind, SaleNextStep, boolean]> = [
    [pgError('PGRST301', null, 'JWT expired', 401), 'session_invalid', 'session', 'sign_in', false],
    [pgError('PGRST301', null, 'JWT expired', 400), 'session_invalid', 'session', 'sign_in', false],
    [pgError('PGRST302', null, 'x', 401), 'session_invalid', 'session', 'sign_in', false],
    [pgError('PGRST303', null, 'x', 401), 'session_invalid', 'session', 'sign_in', false],
    [{ data: null, error: { message: 'Unauthorized' }, status: 401 }, 'session_invalid', 'session', 'sign_in', false],
    [pgError('PGRST202', null, 'Could not find the function', 404), 'function_missing', 'not_deployed', 'blocked', false],
    [pgError('PGRST203', null, 'Could not choose the best candidate', 300), 'function_missing', 'not_deployed', 'blocked', false],
    [pgError('PGRST000', null, 'x', 503), 'api_database_unavailable', 'transient', 'retry_same_key', true],
    [pgError('PGRST001', null, 'x', 503), 'api_database_unavailable', 'transient', 'retry_same_key', true],
    [pgError('PGRST002', null, 'x', 503), 'api_database_unavailable', 'transient', 'retry_same_key', true],
    [pgError('PGRST003', null, 'x', 504), 'api_database_unavailable', 'transient', 'retry_same_key', true],
    [pgError('PGRST999', null, 'x', 400), 'unknown_api_error', 'internal', 'blocked', false],
    [pgError('weird', null, 'x', 400), 'http_error', 'no_response', 'retry_same_key', false],
  ]
  for (const [response, reason, kind, nextStep, autoRetry] of cases) {
    const error = response.error as { code?: string }
    it(`${error.code ?? 'no code'} / HTTP ${String(response.status)} -> ${reason}`, () => {
      const result = expectFailure(response, reason, kind, nextStep, autoRetry)
      assert.equal(result.responded, false, 'PostgREST codes are not SQLSTATEs')
    })
  }
})

describe('no SQLSTATE: network, timeout, gateway', () => {
  const cases: Array<[string, RpcResponseLike, SaleErrorReason, boolean]> = [
    [
      'network failure (status 0)',
      { data: null, error: { message: 'TypeError: Failed to fetch', details: 'stack', hint: '', code: '' }, status: 0 },
      'network_failure',
      true,
    ],
    ['network failure (no status)', { data: null, error: { message: 'TypeError: Load failed' } }, 'network_failure', true],
    ['abort (status 0)', { data: null, error: { message: 'AbortError: aborted', code: '' }, status: 0 }, 'aborted', false],
    ['client timeout (status 0)', { data: null, error: { message: 'TimeoutError: signal timed out' }, status: 0 }, 'timeout', true],
    ['HTTP 408', { data: null, error: { message: 'Request Timeout' }, status: 408 }, 'timeout', true],
    ['HTTP 504 HTML body', { data: null, error: { message: '<html>504 Gateway Time-out</html>' }, status: 504 }, 'timeout', true],
    ['HTTP 502 HTML body', { data: null, error: { message: '<html>Bad Gateway</html>' }, status: 502 }, 'gateway_error', true],
    ['HTTP 503 no code', { data: null, error: { message: 'Service Unavailable' }, status: 503 }, 'gateway_error', true],
    ['HTTP 520', { data: null, error: { message: 'x' }, status: 520 }, 'server_error', false],
    ['HTTP 500 no code', { data: null, error: { message: 'x' }, status: 500 }, 'server_error', false],
    ['HTTP 429', { data: null, error: { message: 'Too Many Requests' }, status: 429 }, 'rate_limited', true],
    ['HTTP 404 no code', { data: null, error: { message: 'Not Found' }, status: 404 }, 'http_error', false],
    ['HTTP 400 no code', { data: null, error: { message: 'x' }, status: 400 }, 'http_error', false],
    ['error as plain string', { data: null, error: 'boom', status: 0 }, 'network_failure', true],
    ['error as empty object', { data: null, error: {}, status: 0 }, 'network_failure', true],
    ['error as number', { data: null, error: 42, status: 0 }, 'network_failure', true],
    ['non-numeric status', { data: null, error: { message: 'x' }, status: '500' }, 'network_failure', true],
  ]
  for (const [label, response, reason, autoRetry] of cases) {
    it(label, () => {
      const error = expectFailure(response, reason, 'no_response', 'retry_same_key', autoRetry)
      assert.equal(error.responded, false)
      assert.equal(error.sqlstate, null)
      assert.equal(error.keyEffect, 'keep')
    })
  }

  it('a missing or invalid response object is treated as no response', () => {
    expectFailure(undefined as unknown as RpcResponseLike, 'malformed_success', 'unexpected_response', 'retry_same_key', true)
    expectFailure({}, 'malformed_success', 'unexpected_response', 'retry_same_key', true)
  })

  it('exceptions thrown by the call are classified', () => {
    const abort = new Error('The operation was aborted')
    abort.name = 'AbortError'
    assert.equal(failureOf(classifyRecordSaleThrown(abort)).reason, 'aborted')
    const timeout = new Error('signal timed out')
    timeout.name = 'TimeoutError'
    assert.equal(failureOf(classifyRecordSaleThrown(timeout)).reason, 'timeout')
    const other = failureOf(classifyRecordSaleThrown(new TypeError('Failed to fetch')))
    assert.equal(other.reason, 'network_failure')
    assert.equal(other.keyEffect, 'keep')
    assert.equal(failureOf(classifyRecordSaleThrown('x')).reason, 'network_failure')
    assert.equal(failureOf(classifyRecordSaleThrown(null)).reason, 'network_failure')
  })
})

describe('key safety', () => {
  const everyErrorResponse: RpcResponseLike[] = [
    ...['22023', '23503', '22003', '42501', '55P03', '40001', '40P01', '57014', '23505', 'XX000', '42883', '42P01', 'P0001'].map(
      (code) => pgError(code),
    ),
    pgError('22023', 'product_inactive'),
    pgError('22023', 'insufficient_stock'),
    pgError('22023', 'unknown'),
    ...['PGRST301', 'PGRST202', 'PGRST203', 'PGRST002', 'PGRST999'].map((code) => pgError(code, null, 'x', 404)),
    ...[0, 401, 404, 408, 429, 500, 502, 503, 504].map((status) => ({ data: null, error: { message: 'x' }, status })),
    { data: null, error: { message: 'unparseable' }, status: 200 },
    { data: null, error: null, status: 200 },
    { data: { sale_id: SALE_ID }, error: null, status: 200 },
  ]

  it('no rejection or uncertain outcome retires the key', () => {
    for (const response of everyErrorResponse) {
      const error = failureOf(classifyRecordSaleResponse(response))
      assert.equal(error.keyEffect, 'keep', `${error.reason} must keep the key`)
      assert.equal(error.evidence, 'none', `${error.reason} must carry no evidence`)
      assert.notEqual(error.nextStep, 'reconcile')
    }
  })

  it('only an idempotency conflict marks the key as used, and it leads to reconciliation', () => {
    const error = failureOf(classifyRecordSaleResponse(pgError('22023', 'idempotency_key_conflict')))
    assert.equal(error.keyEffect, 'retire_after_reconcile')
    assert.equal(error.evidence, 'key_consumed')
    assert.equal(error.nextStep, 'reconcile')
    assert.equal(error.autoRetry, false)
  })

  it('missing-function errors prove nothing about earlier attempts', () => {
    for (const code of ['PGRST202', 'PGRST203', '42883', '42P01']) {
      const error = failureOf(classifyRecordSaleResponse(pgError(code)))
      assert.equal(error.keyEffect, 'keep')
      assert.equal(error.evidence, 'none')
      assert.equal(error.autoRetry, false)
    }
  })
})

describe('diagnostics and customer messages', () => {
  it('preserves SQLSTATE, HTTP status, hint, message and details', () => {
    const error = failureOf(
      classifyRecordSaleResponse(
        pgError('22023', 'insufficient_stock', 'Line 1 (SKU-1): insufficient stock (available 2, requested 5).', 400),
      ),
    )
    assert.equal(error.sqlstate, '22023')
    assert.equal(error.hint, 'insufficient_stock')
    assert.equal(error.httpStatus, 400)
    assert.deepEqual(error.diagnostics, {
      code: '22023',
      sqlstate: '22023',
      httpStatus: 400,
      hint: 'insufficient_stock',
      message: 'Line 1 (SKU-1): insufficient stock (available 2, requested 5).',
      details: 'raw details',
    })
  })

  it('never shows raw database text to customers', () => {
    const raw = 'SECRET raw database text'
    for (const code of ['22023', '23503', '42501', 'XX000', 'P0001', 'PGRST202']) {
      const error = failureOf(classifyRecordSaleResponse(pgError(code, null, raw)))
      assert.equal(error.message.includes(raw), false)
      assert.equal(error.message, saleErrorMessage(error.reason))
      assert.ok(error.message.length > 0)
    }
    const network = failureOf(classifyRecordSaleResponse({ data: null, error: { message: raw }, status: 0 }))
    assert.equal(network.message.includes(raw), false)
  })

  it('uncertain outcomes say the sale may have been recorded', () => {
    for (const status of [0, 502, 504]) {
      const error = failureOf(classifyRecordSaleResponse({ data: null, error: { message: 'x' }, status }))
      assert.match(error.message, /may or may not have been recorded/)
    }
  })
})

describe('classifyKeyLookup', () => {
  const row = { id: SALE_ID, business_id: BUSINESS, idempotency_key: KEY, invoice_number: 'INV-000001' }
  const expected = { businessId: BUSINESS, idempotencyKey: KEY }

  it('a matching committed row consumes the key (reconcile first)', () => {
    const outcome = classifyKeyLookup({ data: [row], error: null, status: 200 }, expected)
    assert.equal(outcome.keyEffect, 'retire_after_reconcile')
    if (outcome.keyEffect === 'retire_after_reconcile') assert.equal(outcome.row, row)
  })

  it('matches ids case-insensitively and accepts a single object', () => {
    const outcome = classifyKeyLookup(
      { data: { ...row, business_id: BUSINESS.toUpperCase() }, error: null, status: 200 },
      { businessId: BUSINESS, idempotencyKey: KEY.toUpperCase() },
    )
    assert.equal(outcome.keyEffect, 'retire_after_reconcile')
  })

  it('no row keeps the key', () => {
    for (const data of [[], null]) {
      const outcome = classifyKeyLookup({ data, error: null, status: 200 }, expected)
      assert.equal(outcome.keyEffect, 'keep')
      assert.equal(outcome.reason, 'not_found')
    }
  })

  it('a failed lookup keeps the key and keeps diagnostics', () => {
    const outcome = classifyKeyLookup(pgError('42501', null, 'denied', 403), expected)
    assert.equal(outcome.keyEffect, 'keep')
    assert.equal(outcome.reason, 'lookup_failed')
    if (outcome.keyEffect === 'keep') assert.equal(outcome.diagnostics?.sqlstate, '42501')
  })

  it('a malformed or mismatched result keeps the key', () => {
    assert.equal(classifyKeyLookup({ data: 'x', error: null, status: 200 }, expected).reason, 'malformed')
    for (const bad of [
      { ...row, idempotency_key: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' },
      { ...row, business_id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' },
      { ...row, id: 'not-a-uuid' },
      { business_id: BUSINESS, idempotency_key: KEY },
    ]) {
      const outcome = classifyKeyLookup({ data: [bad], error: null, status: 200 }, expected)
      assert.equal(outcome.keyEffect, 'keep')
      assert.equal(outcome.reason, 'row_mismatch')
    }
  })

  it('more than one matching row (impossible under the unique key) keeps the key', () => {
    const outcome = classifyKeyLookup({ data: [row, { ...row, id: 'c0ffee00-0000-4000-8000-000000000002' }], error: null, status: 200 }, expected)
    assert.equal(outcome.keyEffect, 'keep')
    assert.equal(outcome.reason, 'row_mismatch')
  })
})
