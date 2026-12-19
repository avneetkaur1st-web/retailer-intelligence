// Unit tests for src/components/pos/posReceipt.ts.
// Run with Node's built-in test runner (no extra dependencies):
//   node --test tests/unit/

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  computeReceiptFinancials,
  createPosReceiptDetailController,
  extractReceiptBusinessInfo,
} from '../../src/components/pos/posReceipt.ts'
import type { PostgrestResponseLike, SalesClient, SalesFilterBuilder } from '../../src/services/salesService.ts'
import type { BusinessRecord } from '../../src/types/business.ts'
import type { RecordSaleResult, SaleRecord } from '../../src/types/sales.ts'

const BUSINESS_A = 'b0b0b0b0-0000-4000-8000-000000000001'
const BUSINESS_B = 'b0b0b0b0-0000-4000-8000-000000000002'
const SALE_1 = 'c0ffee00-0000-4000-8000-000000000001'
const SALE_2 = 'c0ffee00-0000-4000-8000-000000000002'
const P1 = '11111111-1111-4111-8111-111111111111'
const P2 = '22222222-2222-4222-8222-222222222222'
const ITEM_1 = 'dddddddd-0000-4000-8000-000000000001'
const ITEM_2 = 'dddddddd-0000-4000-8000-000000000002'
const KEY_1 = 'cccccccc-0000-4000-8000-000000000001'

interface Deferred {
  readonly promise: Promise<PostgrestResponseLike>
  resolve(value: PostgrestResponseLike): void
}

function deferred(): Deferred {
  let resolve!: (value: PostgrestResponseLike) => void
  const promise = new Promise<PostgrestResponseLike>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

type Reply = PostgrestResponseLike | Deferred

class MockSalesClient {
  readonly queries: Array<{ table: string; filters: Record<string, string> }> = []
  readonly replies: Reply[] = []

  from(table: 'sales' | 'sale_items') {
    const filters: Record<string, string> = {}
    const builder: SalesFilterBuilder = {
      eq: (column: string, value: string) => {
        filters[column] = value
        return builder
      },
      order: () => builder,
      limit: () => builder,
      then: <TResult1 = PostgrestResponseLike, TResult2 = never>(
        onfulfilled?: ((value: PostgrestResponseLike) => TResult1 | PromiseLike<TResult1>) | null,
        onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
      ) => {
        this.queries.push({ table, filters: { ...filters } })
        const next = this.replies.shift()
        const promise =
          next && 'promise' in next
            ? next.promise
            : Promise.resolve(next ?? { data: [], error: null, status: 200 })
        return promise.then(onfulfilled, onrejected)
      },
    }
    return { select: () => builder }
  }

  rpc(): PromiseLike<PostgrestResponseLike> {
    throw new Error('rpc must not be called by receipt detail loader')
  }

  asClient(): SalesClient {
    return this as unknown as SalesClient
  }
}

function saleRow(businessId = BUSINESS_A, saleId = SALE_1) {
  return {
    id: saleId,
    business_id: businessId,
    invoice_seq: 12,
    invoice_number: 'INV-000012',
    idempotency_key: KEY_1,
    status: 'completed',
    payment_method: 'credit',
    payment_status: 'unpaid',
    total_amount: 150.5,
    amount_paid: 0,
    total_cost: 110,
    line_count: 2,
    customer_name: 'Sita Devi',
    customer_phone: '+919876543210',
    note: 'Pay next week',
    created_by: null,
    created_at: '2026-12-18T09:30:00.000Z',
  }
}

function itemRows(businessId = BUSINESS_A, saleId = SALE_1) {
  return [
    {
      id: ITEM_1,
      sale_id: saleId,
      business_id: businessId,
      line_number: 1,
      product_id: P1,
      sku_snapshot: 'SKU-1',
      product_name_snapshot: 'Sugar',
      unit_label_snapshot: 'kg',
      quantity: '2.500',
      unit_price: 40.2,
      unit_cost: 30,
      line_total: 100.5,
      line_cost: 75,
      created_at: '2026-12-18T09:30:00.000Z',
    },
    {
      id: ITEM_2,
      sale_id: saleId,
      business_id: businessId,
      line_number: 2,
      product_id: P2,
      sku_snapshot: 'SKU-2',
      product_name_snapshot: 'Tea Pack',
      unit_label_snapshot: 'pcs',
      quantity: '1.000',
      unit_price: 50,
      unit_cost: 35,
      line_total: 50,
      line_cost: 35,
      created_at: '2026-12-18T09:30:00.000Z',
    },
  ]
}

async function flush(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

describe('createPosReceiptDetailController', () => {
  it('loads authoritative sale header and line snapshots scoped to (businessId, saleId)', async () => {
    const client = new MockSalesClient()
    client.replies.push(
      { data: [saleRow()], error: null, status: 200 },
      { data: itemRows(), error: null, status: 200 },
    )
    const controller = createPosReceiptDetailController({ client: client.asClient() })
    assert.equal(controller.getSnapshot().status, 'idle')

    controller.setTarget(BUSINESS_A.toUpperCase(), SALE_1.toUpperCase())
    assert.equal(controller.getSnapshot().status, 'loading')

    // Repeating same target in another case does not re-query.
    controller.setTarget(BUSINESS_A, SALE_1)

    await flush()
    assert.equal(client.queries.length, 2)
    const snap = controller.getSnapshot()
    assert.equal(snap.status, 'loaded')
    if (snap.status === 'loaded') {
      assert.equal(snap.sale.invoiceNumber, 'INV-000012')
      assert.equal(snap.sale.customerName, 'Sita Devi')
      assert.equal(snap.items.length, 2)
      assert.equal(snap.items[0].productNameSnapshot, 'Sugar')
      assert.equal(snap.items[0].unitPricePaise, 4020n)
      assert.equal(snap.items[1].lineTotalPaise, 5000n)
    }
    assert.deepEqual(client.queries, [
      { table: 'sales', filters: { business_id: BUSINESS_A, id: SALE_1 } },
      { table: 'sale_items', filters: { business_id: BUSINESS_A, sale_id: SALE_1 } },
    ])
  })

  it('handles detail load failures safely and recovers on reload()', async () => {
    const client = new MockSalesClient()
    client.replies.push(
      { data: null, error: { message: 'raw pg error', code: '42P01' }, status: 500 },
      { data: [saleRow()], error: null, status: 200 },
      { data: itemRows(), error: null, status: 200 },
    )
    const controller = createPosReceiptDetailController({ client: client.asClient() })

    controller.setTarget(BUSINESS_A, SALE_1)
    await flush()

    const failed = controller.getSnapshot()
    assert.equal(failed.status, 'error')
    if (failed.status === 'error') {
      assert.equal(failed.errorMessage, 'The sale could not be loaded. Try again.')
      assert.doesNotMatch(failed.errorMessage, /raw pg error|42P01/)
    }

    const ok = await controller.reload()
    assert.equal(ok, true)
    assert.equal(controller.getSnapshot().status, 'loaded')
  })

  it('discards stale responses after business switch or dismissal', async () => {
    const firstSaleQuery = deferred()
    const client = new MockSalesClient()
    client.replies.push(
      firstSaleQuery,
      { data: [], error: null, status: 200 },
      { data: [saleRow(BUSINESS_B, SALE_2)], error: null, status: 200 },
      { data: itemRows(BUSINESS_B, SALE_2), error: null, status: 200 },
    )
    const controller = createPosReceiptDetailController({ client: client.asClient() })

    controller.setTarget(BUSINESS_A, SALE_1)
    assert.equal(controller.getSnapshot().status, 'loading')

    // Switch business before SALE_1 finishes loading.
    controller.setTarget(BUSINESS_B, null)
    assert.equal(controller.getSnapshot().status, 'idle')

    firstSaleQuery.resolve({ data: [saleRow(BUSINESS_A, SALE_1)], error: null, status: 200 })
    await flush()
    assert.equal(controller.getSnapshot().status, 'idle')

    // Start loading SALE_2 for BUSINESS_B.
    controller.setTarget(BUSINESS_B, SALE_2)
    await flush()
    const snap = controller.getSnapshot()
    assert.equal(snap.status, 'loaded')
    if (snap.status === 'loaded') {
      assert.equal(snap.businessId, BUSINESS_B)
      assert.equal(snap.sale.id, SALE_2)
    }
  })
})

describe('computeReceiptFinancials & extractReceiptBusinessInfo', () => {
  const baseReceipt: RecordSaleResult = {
    saleId: SALE_1,
    invoiceNumber: 'INV-000012',
    invoiceSeq: 12,
    totalPaise: 15050n,
    amountPaidPaise: 0n,
    paymentMethod: 'credit',
    paymentStatus: 'unpaid',
    lineCount: 2,
    createdAt: '2026-12-18T09:30:00.000Z',
    replayed: false,
  }

  it('computes outstanding balance for Credit/Khata and omits cost until sale detail loads', () => {
    const beforeDetail = computeReceiptFinancials(baseReceipt, null)
    assert.equal(beforeDetail.totalPaise, 15050n)
    assert.equal(beforeDetail.amountPaidPaise, 0n)
    assert.equal(beforeDetail.outstandingPaise, 15050n)
    assert.equal(beforeDetail.isCredit, true)
    assert.equal(beforeDetail.isUnpaid, true)
    assert.equal(beforeDetail.retailerCostPaise, null)
    assert.equal(beforeDetail.retailerProfitPaise, null)

    const loadedSale: SaleRecord = {
      id: SALE_1,
      businessId: BUSINESS_A,
      invoiceSeq: 12,
      invoiceNumber: 'INV-000012',
      idempotencyKey: KEY_1,
      paymentMethod: 'credit',
      paymentStatus: 'unpaid',
      totalPaise: 15050n,
      amountPaidPaise: 0n,
      totalCostPaise: 11000n,
      lineCount: 2,
      customerName: 'Sita Devi',
      customerPhone: '+919876543210',
      note: null,
      createdBy: null,
      createdAt: '2026-12-18T09:30:00.000Z',
    }
    const withDetail = computeReceiptFinancials(baseReceipt, loadedSale)
    assert.equal(withDetail.outstandingPaise, 15050n)
    assert.equal(withDetail.retailerCostPaise, 11000n)
    assert.equal(withDetail.retailerProfitPaise, 4050n)
  })

  it('computes zero outstanding balance for paid sales', () => {
    const paidReceipt: RecordSaleResult = {
      ...baseReceipt,
      paymentMethod: 'upi',
      paymentStatus: 'paid',
      amountPaidPaise: 15050n,
    }
    const fin = computeReceiptFinancials(paidReceipt, null)
    assert.equal(fin.outstandingPaise, 0n)
    assert.equal(fin.isCredit, false)
    assert.equal(fin.isUnpaid, false)
  })

  it('extracts business header fields cleanly without inventing missing data', () => {
    const business: BusinessRecord = {
      id: BUSINESS_A,
      ownerUserId: '0e0e0e0e-0000-4000-8000-000000000001',
      storeName: 'Shree Ganesh Supermart',
      legalName: 'Shree Ganesh Retail Pvt Ltd',
      ownerName: 'Rajesh Kulkarni',
      businessCategory: 'fmcg_kirana',
      enterpriseStage: 'existing_unit',
      city: 'Pune',
      state: 'MH',
      annualTurnoverBand: 'under_40l',
      nicCode: null,
      udyamRegistered: false,
      fssaiApplicable: true,
      contactEmail: 'store@example.com',
      contactPhone: ' ',
      defaultReorderThreshold: 10,
      deadStockMinDays: 30,
      healthyBarMultiplier: 3,
      isActive: true,
      archivedAt: null,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    }

    assert.deepEqual(extractReceiptBusinessInfo(business), {
      storeName: 'Shree Ganesh Supermart',
      legalName: 'Shree Ganesh Retail Pvt Ltd',
      location: 'Pune, MH',
      contactPhone: null,
      contactEmail: 'store@example.com',
    })
    assert.equal(extractReceiptBusinessInfo(null), null)
  })
})
