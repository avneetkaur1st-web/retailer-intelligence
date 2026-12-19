// Shared strictly read-only final-state verification helpers for Stage 9 Phase 7 Track A.
//
// Accepts only ReadOnlyPsqlSession (exposing queryReadOnly + close, without execWrite),
// so callers and tests cannot issue read-write SQL through this module.

import {
  sqlTextLiteral,
  TRACK_A_BUSINESS_A_ID,
  TRACK_A_BUSINESS_B_ID,
  TRACK_A_PRODUCTS,
} from './trackAFixtures.ts'

export const TRACK_A_PERSISTENT_BOUNDS = {
  businesses: 2,
  products: 7,
  counters: 2,
  expectedSeqB7A: 15,
  expectedSeqB7B: 2,
  maxSales: 17,
  maxSaleItems: 18,
  initialImports: 6,
  restockMovements: 1,
  saleMovements: 18,
  maxTotalMovements: 25,
} as const

export const PRODUCT_BY_ALIAS = Object.fromEntries(TRACK_A_PRODUCTS.map((p) => [p.alias, p])) as Record<
  (typeof TRACK_A_PRODUCTS)[number]['alias'],
  (typeof TRACK_A_PRODUCTS)[number]
>

export interface ReadOnlyPsqlSession {
  readonly isIdentityVerified: boolean
  readonly pid: number | null
  readonly isClosed: boolean
  readonly queryReadOnly: (sql: string, signal?: AbortSignal) => Promise<readonly string[]>
  readonly close: () => Promise<void>
}

export function parseSingleTextLine(lines: readonly string[], label: string): string {
  const data = lines
    .map((l) => l.trim())
    .filter((l) => l !== '' && l !== 'SET' && l !== 'RESET' && l !== 'BEGIN' && l !== 'COMMIT')
  if (data.length !== 1) {
    throw new Error(`${label}: expected 1 text output line, got ${data.length} (${data.join(' | ')}).`)
  }
  return data[0]
}

export async function verifyFinalTrackAState(
  openReadOnlySession: (label: string, signal?: AbortSignal) => Promise<ReadOnlyPsqlSession>,
  winningConflictQty: 1 | 2,
): Promise<string> {
  const expectedBulkStock = (89 - winningConflictQty).toFixed(3)
  const session = await openReadOnlySession('track-a-final-verify')
  try {
    const sql = `
SELECT
  (SELECT pg_catalog.count(*) FROM public.businesses b
   WHERE b.id IN (${sqlTextLiteral(TRACK_A_BUSINESS_A_ID)}, ${sqlTextLiteral(TRACK_A_BUSINESS_B_ID)}))::text
  || '|' ||
  (SELECT pg_catalog.count(*) FROM public.products p
   WHERE p.business_id IN (${sqlTextLiteral(TRACK_A_BUSINESS_A_ID)}, ${sqlTextLiteral(TRACK_A_BUSINESS_B_ID)}))::text
  || '|' ||
  (SELECT pg_catalog.count(*) FROM public.business_invoice_counters c
   WHERE c.business_id IN (${sqlTextLiteral(TRACK_A_BUSINESS_A_ID)}, ${sqlTextLiteral(TRACK_A_BUSINESS_B_ID)}))::text
  || '|' ||
  (SELECT last_invoice_seq::text FROM public.business_invoice_counters WHERE business_id = ${sqlTextLiteral(TRACK_A_BUSINESS_A_ID)})
  || '|' ||
  (SELECT last_invoice_seq::text FROM public.business_invoice_counters WHERE business_id = ${sqlTextLiteral(TRACK_A_BUSINESS_B_ID)})
  || '|' ||
  (SELECT pg_catalog.count(*) FROM public.sales s
   WHERE s.business_id IN (${sqlTextLiteral(TRACK_A_BUSINESS_A_ID)}, ${sqlTextLiteral(TRACK_A_BUSINESS_B_ID)}))::text
  || '|' ||
  (SELECT pg_catalog.count(*) FROM public.sale_items si
   WHERE si.business_id IN (${sqlTextLiteral(TRACK_A_BUSINESS_A_ID)}, ${sqlTextLiteral(TRACK_A_BUSINESS_B_ID)}))::text
  || '|' ||
  (SELECT pg_catalog.count(*) FROM public.inventory_movements m
   WHERE m.business_id IN (${sqlTextLiteral(TRACK_A_BUSINESS_A_ID)}, ${sqlTextLiteral(TRACK_A_BUSINESS_B_ID)}))::text
  || '|' ||
  (SELECT current_stock::text FROM public.products WHERE id = ${sqlTextLiteral(PRODUCT_BY_ALIAS.P7A_BULK.id)})
  || '|' ||
  (SELECT current_stock::text FROM public.products WHERE id = ${sqlTextLiteral(PRODUCT_BY_ALIAS.P7A_SCARCE.id)})
  || '|' ||
  (SELECT current_stock::text FROM public.products WHERE id = ${sqlTextLiteral(PRODUCT_BY_ALIAS.P7A_REV_1.id)})
  || '|' ||
  (SELECT current_stock::text FROM public.products WHERE id = ${sqlTextLiteral(PRODUCT_BY_ALIAS.P7A_REV_2.id)})
  || '|' ||
  (SELECT current_stock::text FROM public.products WHERE id = ${sqlTextLiteral(PRODUCT_BY_ALIAS.P7A_INACTIVE.id)})
  || '|' ||
  (SELECT current_stock::text FROM public.products WHERE id = ${sqlTextLiteral(PRODUCT_BY_ALIAS.P7A_ZERO.id)})
  || '|' ||
  (SELECT current_stock::text FROM public.products WHERE id = ${sqlTextLiteral(PRODUCT_BY_ALIAS.P7B_ITEM.id)})
  || '|' ||
  (SELECT pg_catalog.count(*) FROM public.products p
   WHERE p.business_id IN (${sqlTextLiteral(TRACK_A_BUSINESS_A_ID)}, ${sqlTextLiteral(TRACK_A_BUSINESS_B_ID)})
     AND p.current_stock <> COALESCE(
       (SELECT pg_catalog.sum(m.quantity_delta) FROM public.inventory_movements m WHERE m.product_id = p.id),
       0
     ))::text
  || '|' ||
  (SELECT pg_catalog.count(*) FROM public.sales s
   WHERE s.business_id IN (${sqlTextLiteral(TRACK_A_BUSINESS_A_ID)}, ${sqlTextLiteral(TRACK_A_BUSINESS_B_ID)})
     AND (
       s.total_amount <> COALESCE((SELECT pg_catalog.sum(si.line_total) FROM public.sale_items si WHERE si.sale_id = s.id), -1)
       OR s.total_cost <> COALESCE((SELECT pg_catalog.sum(si.line_cost) FROM public.sale_items si WHERE si.sale_id = s.id), -1)
     ))::text
  || '|' ||
  (SELECT pg_catalog.count(*) FROM public.inventory_movements m WHERE m.product_id = ${sqlTextLiteral(PRODUCT_BY_ALIAS.P7A_ZERO.id)})::text;
`
    const line = parseSingleTextLine(await session.queryReadOnly(sql), 'track-a-final-verify')
    const [
      bizCount,
      prodCount,
      counterCount,
      seqA,
      seqB,
      salesCount,
      itemsCount,
      movementsCount,
      bulkStock,
      scarceStock,
      rev1Stock,
      rev2Stock,
      inactiveStock,
      zeroStock,
      bItemStock,
      stockMismatch,
      saleTotalMismatch,
      zeroMovements,
    ] = line.split('|')

    if (
      bizCount !== String(TRACK_A_PERSISTENT_BOUNDS.businesses) ||
      prodCount !== String(TRACK_A_PERSISTENT_BOUNDS.products) ||
      counterCount !== String(TRACK_A_PERSISTENT_BOUNDS.counters) ||
      seqA !== String(TRACK_A_PERSISTENT_BOUNDS.expectedSeqB7A) ||
      seqB !== String(TRACK_A_PERSISTENT_BOUNDS.expectedSeqB7B) ||
      salesCount !== String(TRACK_A_PERSISTENT_BOUNDS.maxSales) ||
      itemsCount !== String(TRACK_A_PERSISTENT_BOUNDS.maxSaleItems) ||
      movementsCount !== String(TRACK_A_PERSISTENT_BOUNDS.maxTotalMovements) ||
      bulkStock !== expectedBulkStock ||
      scarceStock !== '2.000' ||
      rev1Stock !== '53.000' ||
      rev2Stock !== '49.000' ||
      inactiveStock !== '5.000' ||
      zeroStock !== '0.000' ||
      bItemStock !== '96.000' ||
      stockMismatch !== '0' ||
      saleTotalMismatch !== '0' ||
      zeroMovements !== '0'
    ) {
      throw new Error(
        `Track A final invariant check failed: biz=${bizCount}, prod=${prodCount}, counters=${counterCount}, seqA=${seqA}, seqB=${seqB}, sales=${salesCount}, items=${itemsCount}, mov=${movementsCount}, bulk=${bulkStock} (expected ${expectedBulkStock}), scarce=${scarceStock}, rev1=${rev1Stock}, rev2=${rev2Stock}, inactive=${inactiveStock}, zero=${zeroStock}/${zeroMovements}, bItem=${bItemStock}, stockMismatch=${stockMismatch}, saleTotalMismatch=${saleTotalMismatch}.`,
      )
    }
    return bulkStock
  } finally {
    await session.close()
  }
}
