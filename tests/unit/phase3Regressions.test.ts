import '../fixtures/tsxLoader.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import {
  INVESTOR_SHELL_CONFIG,
  RETAILER_SHELL_CONFIG,
} from '../../src/data/navigation.ts'
import {
  extractProductFeatures,
  forecastProductsWithMl,
  type TrainedModelsBundle,
} from '../../src/ml/mlInference.ts'
import {
  buildMovementRefreshSignature,
  fetchMlWeeklySalesHistoryWithClient,
} from '../../src/services/mlWeeklyHistoryService.ts'
import { computePayrollDraft } from '../../src/services/staffPayrollService.ts'
import { readAll, type StaffClient } from '../../src/services/staffService.ts'
import type { CopilotLiveContext } from '../../src/types/copilot.ts'
import type {
  InventoryMovementRecord,
  ProductRecord,
} from '../../src/types/inventory.ts'
import {
  getAuthEmailPlaceholder,
  isPathAllowedForRole,
} from '../../src/utils/authValidation.ts'
import { generateCopilotReply } from '../../src/utils/copilotEngine.ts'

const { ChatMessageBubble } = await import(
  '../../src/components/copilot/ChatMessageBubble.tsx'
)
const { PayrollDraftBlockerBanner, SelectField } = await import(
  '../../src/components/staff/StaffPageParts.tsx'
)
const { useVoiceRecognition } = await import(
  '../../src/hooks/useVoiceRecognition.ts'
)
const trainedModels = JSON.parse(
  readFileSync('src/ml/models/trainedModels.json', 'utf8'),
) as TrainedModelsBundle

function makeProduct(overrides: Partial<ProductRecord> = {}): ProductRecord {
  return {
    id: 'prod-1',
    businessId: 'biz-1',
    sku: 'SKU-101',
    productName: 'Aged Masala Pack',
    category: 'Spices',
    unitLabel: 'pack',
    unitCost: 80,
    sellingPrice: 120,
    currentStock: 25,
    reorderThreshold: 5,
    importedUnsoldDays: null,
    unsoldDays: 95,
    unsoldDaysSource: 'stock_baseline',
    isActive: true,
    isSampleData: false,
    productKind: 'resale',
    posEligible: true,
    createdAt: '2026-09-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    ...overrides,
  }
}

describe('Step 3.2 — Co-Pilot voice & bilingual regression fixes', () => {
  it('routes all Sales History action links to valid retailer route /sales (never /sales-history)', () => {
    const ctx: CopilotLiveContext = {
      businessId: 'biz-1',
      storeName: 'Kaveri Mart',
      todaySalesStatus: 'ready',
      todaySales: {
        istDate: '2026-12-26',
        saleCount: 2,
        totalRevenuePaise: 45000n,
        paidAmountPaise: 45000n,
        creditAmountPaise: 0n,
        grossProfitPaise: 9000n,
      },
      products: [makeProduct()],
    }

    const replies = [
      generateCopilotReply('How much did I sell today?', 'en', ctx),
      generateCopilotReply('आज मेरी कितनी बिक्री हुई?', 'hi', ctx),
      generateCopilotReply('Show me my best-selling products', 'en', ctx),
      generateCopilotReply('सबसे ज़्यादा बिकने वाले उत्पाद दिखाओ', 'hi', ctx),
      generateCopilotReply('How much did I sell today?', 'en', undefined),
    ]

    for (const reply of replies) {
      if (reply.actionLink) {
        assert.notEqual(reply.actionLink.to, '/sales-history')
        assert.equal(isPathAllowedForRole(reply.actionLink.to, 'retailer'), true)
      }
    }
  })

  it('uses live ProductRecord.unsoldDays when importedUnsoldDays is null', () => {
    const ctx: CopilotLiveContext = {
      businessId: 'biz-1',
      storeName: 'Kaveri Mart',
      todaySalesStatus: 'ready',
      todaySales: null,
      products: [makeProduct({ importedUnsoldDays: null, unsoldDays: 95 })],
    }

    const reply = generateCopilotReply('Show my dead stock', 'en', ctx)
    assert.match(reply.text, /1 products? are currently classified as Dead Stock/)
    assert.match(reply.text, /₹2,000/)
  })

  it('routes reorder-today, Hindi margin improvement, hyphenated dead-stock, and nukta best-selling accurately', () => {
    const ctx: CopilotLiveContext = {
      businessId: 'biz-1',
      storeName: 'Kaveri Mart',
      todaySalesStatus: 'ready',
      todaySales: {
        istDate: '2026-12-26',
        saleCount: 1,
        totalRevenuePaise: 10000n,
        paidAmountPaise: 10000n,
        creditAmountPaise: 0n,
        grossProfitPaise: 2000n,
      },
      products: [makeProduct({ currentStock: 2, reorderThreshold: 10 })],
    }

    const reorderToday = generateCopilotReply(
      'What should I reorder today?',
      'en',
      ctx,
    )
    assert.equal(reorderToday.actionLink?.to, '/inventory')

    const hiMargin = generateCopilotReply('मैं अपना मुनाफा कैसे बढ़ाऊँ?', 'hi', ctx)
    assert.match(hiMargin.text, /मार्जिन/)

    const hiDeadStock = generateCopilotReply('डेड-स्टॉक दिखाओ', 'hi', ctx)
    assert.equal(hiDeadStock.actionLink?.to, '/inventory')

    const hiBestSellingNukta = generateCopilotReply(
      'सबसे ज़्यादा बिकने वाले उत्पाद कौन से हैं?',
      'hi',
      ctx,
    )
    assert.equal(hiBestSellingNukta.actionLink?.to, '/sales')
  })

  it('renders localized assistant footer without "Simulated demo answer"', () => {
    const hiHtml = renderToStaticMarkup(
      h(
        MemoryRouter,
        null,
        h(ChatMessageBubble, {
          message: {
            id: 'm1',
            role: 'assistant',
            language: 'hi',
            text: 'नमस्ते',
            timestampLabel: '10:00 AM',
          },
        }),
      ),
    )
    assert.match(hiHtml, /स्थानीय स्टोर सहायक/)
    assert.equal(hiHtml.includes('Simulated demo answer'), false)
  })
})

describe('Step 3.3 — Payroll finalization blockers & stale-draft safety', () => {
  it('preserves conflicts and open_shifts returned by compute_payroll_draft', async () => {
    const mockClient = {
      rpc: async () => ({
        data: {
          run_id: 'run-1',
          period_month: '2026-11-01',
          status: 'draft',
          conflicts: [{ employee_id: 'emp-1', work_date: '2026-11-12' }],
          open_shifts: [{ employee_id: 'emp-2', work_date: '2026-11-18' }],
        },
        error: null,
        status: 200,
      }),
    } as unknown as StaffClient

    const res = await computePayrollDraft(mockClient, 'biz-1', '2026-11-01')
    assert.equal(res.ok, true)
    if (res.ok) {
      assert.equal(res.value.id, 'run-1')
      assert.deepEqual(res.value.conflicts, [
        { employeeId: 'emp-1', date: '2026-11-12' },
      ])
      assert.deepEqual(res.value.openShifts, [
        { employeeId: 'emp-2', date: '2026-11-18' },
      ])
    }
  })
})

describe('Step 3.4 — Expense readAll single-round-trip exit when exact count is returned', () => {
  it('stops after page 1 when PostgREST exact count matches loaded rows', async () => {
    let calls = 0
    const res = await readAll(
      async () => {
        calls += 1
        return {
          data: [{ id: 'exp-1' }, { id: 'exp-2' }],
          error: null,
          status: 200,
          count: 2,
        }
      },
      (row) => String(row.id),
    )
    assert.equal(res.ok, true)
    assert.equal(calls, 1)
    if (res.ok) assert.deepEqual(res.value, ['exp-1', 'exp-2'])
  })

  it('paginates cleanly across 3 pages for count = 1200 (PAGE_SIZE = 500) and stops without a 4th call', async () => {
    const ranges: Array<readonly [number, number]> = []
    const totalRows = 1200
    const res = await readAll(
      async (from, to) => {
        ranges.push([from, to])
        const end = Math.min(to, totalRows - 1)
        const slice: Array<{ id: string }> = []
        for (let i = from; i <= end; i += 1) {
          slice.push({ id: `exp-${i + 1}` })
        }
        return { data: slice, error: null, status: 200, count: totalRows }
      },
      (row) => String(row.id),
    )

    assert.equal(res.ok, true)
    assert.deepEqual(ranges, [
      [0, 499],
      [500, 999],
      [1000, 1499],
    ])
    if (res.ok) {
      assert.equal(res.value.length, 1200)
      assert.equal(res.value[0], 'exp-1')
      assert.equal(res.value[1199], 'exp-1200')
    }
  })

  it('falls back to empty-page termination when count is undefined', async () => {
    let calls = 0
    const res = await readAll(
      async (from) => {
        calls += 1
        if (from === 0) {
          return { data: [{ id: 'a' }, { id: 'b' }], error: null, status: 200 }
        }
        return { data: [], error: null, status: 200 }
      },
      (row) => String(row.id),
    )

    assert.equal(res.ok, true)
    assert.equal(calls, 2)
    if (res.ok) assert.deepEqual(res.value, ['a', 'b'])
  })
})

describe('Step 3.5 — ML Migration 024 RPC client with graceful fallback', () => {
  it('falls back cleanly with supported: false and no error when Migration 024 RPC is missing (PGRST202 / 42883)', async () => {
    const missingClient = {
      rpc: async () => ({
        data: null,
        error: {
          code: 'PGRST202',
          message: 'Could not find the function public.get_ml_weekly_sales_history',
        },
      }),
    }

    const res = await fetchMlWeeklySalesHistoryWithClient(missingClient, 'biz-1', 26)
    assert.equal(res.supported, false)
    assert.equal(res.error, null)
    assert.deepEqual(res.buckets, [])
  })

  it('maps valid Migration 024 weekly sales buckets cleanly', async () => {
    const okClient = {
      rpc: async () => ({
        data: [
          {
            product_id: 'prod-1',
            week_offset: 0,
            qty_sold: '12.500',
            tx_count: 4,
            had_stockout: true,
            last_sale_at: '2026-12-25T10:00:00Z',
          },
        ],
        error: null,
      }),
    }

    const res = await fetchMlWeeklySalesHistoryWithClient(okClient, 'biz-1', 26)
    assert.equal(res.supported, true)
    assert.equal(res.error, null)
    assert.equal(res.buckets.length, 1)
    assert.equal(res.buckets[0]?.qtySold, 12.5)
    assert.equal(res.buckets[0]?.hadStockout, true)
  })

  it('gives zero-sale SKU B an authoritative empty weekly bucket instead of mixing raw movements', () => {
    const refDate = new Date('2026-12-26T12:00:00Z')
    const skuA = makeProduct({
      id: 'sku-a',
      sku: 'SKU-A',
      productName: 'Fast Moving Rice',
      currentStock: 40,
      unsoldDays: 2,
    })
    const skuB = makeProduct({
      id: 'sku-b',
      sku: 'SKU-B',
      productName: 'Zero Sale Spice',
      currentStock: 30,
      unsoldDays: 90,
    })

    const rawMovements: InventoryMovementRecord[] = [
      {
        id: 'mv-old-b',
        businessId: 'biz-1',
        productId: 'sku-b',
        movementType: 'sale',
        quantityDelta: -50,
        stockBefore: 80,
        stockAfter: 30,
        reason: null,
        referenceId: null,
        createdBy: 'u-1',
        createdAt: '2026-12-20T10:00:00Z',
      },
    ]

    // Direct feature extraction with authoritative empty weeklyBuckets ignores rawMovements
    const featuresB = extractProductFeatures(skuB, rawMovements, refDate, {
      observedWindowWeeks: 26,
      isHistoryTruncated: false,
      weeklyBuckets: [],
    })
    assert.equal(featuresB.rollMean4w, 0)
    assert.equal(featuresB.observedSaleEvents, 0)

    // Full forecastProductsWithMl passes authoritative [] for SKU B when server weeklyHistory is present
    const preds = forecastProductsWithMl(
      trainedModels,
      [skuA, skuB],
      rawMovements,
      refDate,
      {
        weeklyHistory: [
          {
            productId: 'sku-a',
            weekOffset: 0,
            qtySold: 25,
            txCount: 6,
            hadStockout: false,
            lastSaleAt: '2026-12-25T10:00:00Z',
          },
        ],
      },
    )
    const predB = preds.find((p) => p.product.id === 'sku-b')
    assert.ok(predB)
    assert.equal(predB.isHistoryTruncated, false)
    assert.equal(predB.observedSaleEvents, 0)
    assert.equal(predB.hasVerifiedSalesHistory, false)
  })

  it('changes movement refresh signature when a new movement arrives at the 200-item cap and guards stale responses', () => {
    const cappedBefore = Array.from({ length: 200 }, (_, i) => ({
      id: `mv-${200 - i}`,
      createdAt: `2026-12-25T10:${String(i % 60).padStart(2, '0')}:00Z`,
    }))
    const cappedAfterNewSale = [
      { id: 'mv-201', createdAt: '2026-12-26T12:00:00Z' },
      ...cappedBefore.slice(0, 199),
    ]

    assert.equal(cappedBefore.length, 200)
    assert.equal(cappedAfterNewSale.length, 200)
    assert.notEqual(
      buildMovementRefreshSignature(cappedBefore),
      buildMovementRefreshSignature(cappedAfterNewSale),
    )
    assert.equal(
      buildMovementRefreshSignature(cappedBefore),
      buildMovementRefreshSignature([...cappedBefore]),
    )
    assert.equal(buildMovementRefreshSignature([]), 'empty')

    const pageSrc = readFileSync('src/pages/InventoryManagementPage.tsx', 'utf8')
    assert.match(pageSrc, /weeklyHistoryReqSeqRef/)
    assert.match(pageSrc, /reqId !== weeklyHistoryReqSeqRef\.current/)
    assert.match(pageSrc, /movementRefreshSignature/)
  })
})

describe('Phase 4B — Voice recognition, Payroll UI & Expense label regression tests', () => {
  it('handles unsupported browser safely in useVoiceRecognition and cleans up status/ref on abort or start exception', () => {
    let observedEn: ReturnType<typeof useVoiceRecognition> | null = null
    let observedHi: ReturnType<typeof useVoiceRecognition> | null = null

    function Probe({ lang, onRead }: { lang: 'en' | 'hi'; onRead: (v: ReturnType<typeof useVoiceRecognition>) => void }) {
      const value = useVoiceRecognition({ language: lang, onTranscript: () => {} })
      onRead(value)
      return null
    }

    renderToStaticMarkup(h(Probe, { lang: 'en', onRead: (v) => { observedEn = v } }))
    renderToStaticMarkup(h(Probe, { lang: 'hi', onRead: (v) => { observedHi = v } }))

    assert.ok(observedEn)
    assert.ok(observedHi)
    const enState = observedEn as ReturnType<typeof useVoiceRecognition>
    const hiState = observedHi as ReturnType<typeof useVoiceRecognition>
    assert.equal(enState.isSupported, false)
    assert.equal(enState.status, 'unsupported')
    assert.match(enState.statusDetail ?? '', /not supported/i)
    assert.match(hiState.statusDetail ?? '', /उपलब्ध नहीं/)

    const voiceSrc = readFileSync('src/hooks/useVoiceRecognition.ts', 'utf8')
    assert.match(
      voiceSrc,
      /recognitionRef\.current\.abort\(\)\s+recognitionRef\.current = null\s+setStatus\(\(prev\) => \(prev === 'listening' \? 'idle' : prev\)\)\s+setStatusDetail\(null\)/,
    )
    assert.match(
      voiceSrc,
      /catch \{\s+recognitionRef\.current = null\s+setStatus\('error'\)/,
    )
  })

  it('renders PayrollDraftBlockerBanner for conflicts/open shifts and closes stale Finalize modal with a single reload', () => {
    const html = renderToStaticMarkup(
      h(PayrollDraftBlockerBanner, {
        conflicts: [{ label: 'Asha (12 Nov 2026)' }],
        openShifts: [{ label: 'Ravi (18 Nov 2026)' }],
      }),
    )
    assert.match(html, /Resolve attendance issues before finalizing/)
    assert.match(html, /Asha \(12 Nov 2026\)/)
    assert.match(html, /Ravi \(18 Nov 2026\)/)

    const emptyHtml = renderToStaticMarkup(
      h(PayrollDraftBlockerBanner, { conflicts: [], openShifts: [] }),
    )
    assert.equal(emptyHtml, '')

    const payrollSrc = readFileSync('src/pages/StaffPayrollPage.tsx', 'utf8')
    const finalizeBlock = payrollSrc.slice(
      payrollSrc.indexOf("dialog?.kind === 'finalize'"),
      payrollSrc.indexOf("dialog?.kind === 'discard'"),
    )
    assert.match(finalizeBlock, /res\.error\.kind === 'stale_draft'/)
    assert.match(finalizeBlock, /setDialog\(null\)/)
    // Reload is triggered once by ConfirmDialog's onStale (useStaffSubmit), never duplicated inside send()
    assert.equal(finalizeBlock.includes('reload()'), false)
  })

  it('associates every RecordOperatingExpenseDialog input label with an explicit htmlFor/id pair', () => {
    const dlgSrc = readFileSync(
      'src/components/expenses/OperatingExpenseDialogs.tsx',
      'utf8',
    )
    const recordDialogBlock = dlgSrc.slice(
      dlgSrc.indexOf('export function RecordOperatingExpenseDialog'),
      dlgSrc.indexOf('export function OperatingExpenseDetailsDialog'),
    )
    assert.equal(
      recordDialogBlock.includes('<label className={LABEL_CLS}>'),
      false,
      'No unassociated <label className={LABEL_CLS}> should remain in RecordOperatingExpenseDialog',
    )
    assert.match(recordDialogBlock, /const fieldId = useId\(\)/)
  })
})

describe('Step 3.6 & 3.7 — Dropdown accessibility & Investor persona cleanup', () => {
  it('links SelectField error text via aria-describedby', () => {
    const html = renderToStaticMarkup(
      h(SelectField, {
        label: 'Category',
        value: 'other',
        onChange: () => {},
        options: [{ value: 'other', label: 'Other' }],
        error: 'Category is required',
      }),
    )
    assert.match(html, /aria-invalid="true"/)
    assert.match(html, /aria-describedby="[^"]+"/)
    assert.match(html, /Category is required/)
  })

  it('removes legacy demo investor and store persona strings from shell configs', () => {
    assert.equal(INVESTOR_SHELL_CONFIG.contextCard.dotAriaLabel, 'Investor account active')
    assert.equal(RETAILER_SHELL_CONFIG.contextCard.dotAriaLabel, 'Store account active')
    assert.equal(
      JSON.stringify(INVESTOR_SHELL_CONFIG).includes('Bharat Kirana Ventures'),
      false,
    )
    assert.equal(
      JSON.stringify(INVESTOR_SHELL_CONFIG).includes('Arjun Mehta'),
      false,
    )
    assert.equal(
      JSON.stringify(RETAILER_SHELL_CONFIG).includes('Shree Ganesh Supermart'),
      false,
    )
    assert.equal(getAuthEmailPlaceholder('signup', 'investor'), 'you@fund.in')
    assert.equal(getAuthEmailPlaceholder('signup', 'retailer'), 'you@store.in')
    assert.equal(getAuthEmailPlaceholder('login', 'investor'), 'you@example.com')
  })
})
