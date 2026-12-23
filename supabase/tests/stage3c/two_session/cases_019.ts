// Stage 3C two-session cases for Profit Report V2 (migration 019): the numbers of productions,
// corrections and reversals that are saved at the same moment. This file only builds SQL text.
// It never connects to anything.
// ../../stage3a/two_session/run.ts runs these cases as "plan-019" and "run-019".

import { deleteAccountSql, idsFor, type Call, type Ids, type TwoSessionCase } from '../../stage3a/two_session/cases.ts'
import { productId, productionSetupSql, sell, type Product } from './cases.ts'
import { CORRECTION_INSTALLED_SQL } from './cases_018.ts'

/** 019 and the Stage 10 report function that it needs, on top of 013 to 018. */
export const REPORT_INSTALLED_SQL = `${CORRECTION_INSTALLED_SQL.replace(/;$/, '')}
  AND to_regprocedure('public.get_report_watermark(uuid)') IS NOT NULL
  AND to_regprocedure('public.get_report_watermark_v2(uuid)') IS NOT NULL
  AND to_regprocedure('public.get_production_cost_breakdown(uuid,date,date,bigint,bigint)') IS NOT NULL
  AND to_regclass('public.production_report_counters') IS NOT NULL
  AND to_regclass('public.production_report_numbers') IS NOT NULL;`

type Good = 'soap' | 'cake' | 'bread'
/** More ids of a case: flour and bread, and the keys of its requests. */
const own = (ids: Ids, last: '00a' | '00b' | '00c' | '00d' | '00e' | '00f') => `${ids.user.slice(0, -3)}${last}`
const goodId = (ids: Ids, product: Product | 'bread') => product === 'bread' ? own(ids, '00b') : productId(ids, product)
type RequestKey = '00c' | '00d' | '00e' | '00f'

const produce = (ids: Ids, product: Good, key: RequestKey) =>
  `SELECT public.record_production('${own(ids, key)}', (SELECT r.id FROM public.product_recipes AS r WHERE r.product_id = '${goodId(ids, product)}'), 5);`
const theRun = (ids: Ids, product: Good) =>
  `(SELECT r.id FROM public.production_runs AS r WHERE r.product_id = '${goodId(ids, product)}')`
const correctSoap = (ids: Ids) =>
  `SELECT public.correct_production('${ids.key}', ${theRun(ids, 'soap')}, '[{"product_id":"${ids.rice}","quantity":4}]'::jsonb, 'Two sessions');`
const reverse = (ids: Ids, product: Good) =>
  `SELECT public.reverse_production('${ids.key}', ${theRun(ids, product)}, 'Two sessions');`
/** What a report sees: sales, production and correction numbers, then the production cost at that cutoff. */
const report = (ids: Ids) =>
  `SELECT concat_ws(' ', 'report', w->>'sales_seq', w->>'production_seq', w->>'correction_seq',
  trim_scale((public.get_production_cost_breakdown('${ids.business}', current_date - 2, current_date + 2, (w->>'production_seq')::bigint, (w->>'correction_seq')::bigint)->>'total_cost')::numeric))
  FROM (SELECT public.get_report_watermark_v2('${ids.business}') AS w) AS x;`

/**
 * The shop of the 016 cases, plus flour (cost 30, stock 10) and bread (cost 10, stock 5).
 * 10 bread need 4 flour, so bread shares no product with soap and cake. Those productions
 * can meet only at the counter of 019. 5 soap cost 140 and 5 bread cost 60.
 */
function setupSql(ids: Ids, more: string): string {
  const flour = own(ids, '00a')
  const bread = own(ids, '00b')
  return productionSetupSql(ids, `RESET ROLE;
SET LOCAL request.jwt.claims = '';
INSERT INTO public.products (id, business_id, sku, product_name, category, unit_label, unit_cost, selling_price, current_stock, product_classification)
VALUES ('${flour}', '${ids.business}', 'TEST-FLOUR', 'Test Flour', 'Test Grocery', 'kg', 30, 40, 10, 'raw_material'),
       ('${bread}', '${ids.business}', 'TEST-BREAD', 'Test Bread', 'Test Grocery', 'units', 10, 25, 5, 'finished_good');
INSERT INTO public.inventory_movements (business_id, product_id, movement_type, quantity_delta, stock_before, stock_after, unit_cost_snapshot, created_by)
VALUES ('${ids.business}', '${flour}', 'manual_adjustment', 10, 0, 10, 30, '${ids.user}'),
       ('${ids.business}', '${bread}', 'manual_adjustment', 5, 0, 5, 10, '${ids.user}');
SET LOCAL request.jwt.claims = '{"sub":"${ids.user}","role":"authenticated"}';
SET LOCAL ROLE authenticated;
SELECT public.save_product_recipe('${bread}', 10, '[{"product_id":"${flour}","quantity":4}]'::jsonb);
${more}`)
}

/** Rules that must hold after every case, on top of alwaysTrue() of Stage 3A and 3B. */
function numbersAlwaysTrue(ids: Ids): readonly string[] {
  const shop = `business_id = '${ids.business}'`
  return [
    // Each run, correction and reversal has exactly one number, and there is no other number.
    `NOT EXISTS (SELECT 1 FROM public.production_runs AS r WHERE r.${shop} AND 1 <>
      (SELECT count(*) FROM public.production_report_numbers AS n WHERE n.production_run_id = r.id AND n.sequence_name = 'production'))
      AND NOT EXISTS (SELECT 1 FROM public.production_corrections AS c WHERE c.${shop} AND 1 <>
      (SELECT count(*) FROM public.production_report_numbers AS n WHERE n.production_correction_id = c.id))
      AND NOT EXISTS (SELECT 1 FROM public.production_reversals AS v WHERE v.${shop} AND 1 <>
      (SELECT count(*) FROM public.production_report_numbers AS n WHERE n.production_reversal_id = v.id))
      AND (SELECT count(*) FROM public.production_report_numbers AS n WHERE n.${shop})
        = (SELECT count(*) FROM public.production_runs AS r WHERE r.${shop})
        + (SELECT count(*) FROM public.production_corrections AS c WHERE c.${shop})
        + (SELECT count(*) FROM public.production_reversals AS v WHERE v.${shop})`,
    // Both sequences are 1, 2, 3 ... and the counter shows the last number.
    `(SELECT count(*) = COALESCE(max(n.seq), 0) AND count(*) = COALESCE((SELECT c.last_production_seq FROM public.production_report_counters AS c WHERE c.${shop}), 0)
      FROM public.production_report_numbers AS n WHERE n.${shop} AND n.sequence_name = 'production')
      AND (SELECT count(*) = COALESCE(max(n.seq), 0) AND count(*) = COALESCE((SELECT c.last_correction_seq FROM public.production_report_counters AS c WHERE c.${shop}), 0)
      FROM public.production_report_numbers AS n WHERE n.${shop} AND n.sequence_name = 'correction')`,
    // The numbers follow the order in which the stock moved.
    `NOT EXISTS (SELECT 1 FROM (
      SELECT m.first_seq, lag(m.first_seq) OVER (PARTITION BY n.sequence_name ORDER BY n.seq) AS previous
      FROM public.production_report_numbers AS n
      CROSS JOIN LATERAL (SELECT min(i.movement_seq) AS first_seq FROM public.inventory_movements AS i
        WHERE i.reference_type LIKE 'production_%' AND i.reference_id = COALESCE(n.production_correction_id, n.production_reversal_id, n.production_run_id)) AS m
      WHERE n.${shop}) AS o WHERE o.first_seq IS NULL OR o.first_seq <= o.previous)`,
  ]
}

export function buildReportCases(runTag: string): ReadonlyArray<{ readonly ids: Ids; readonly test: TwoSessionCase }> {
  const list: Array<{ ids: Ids; test: TwoSessionCase }> = []
  /** `made` was produced and saved before the case starts. */
  const add = (made: readonly Good[], build: (i: Ids) => TwoSessionCase) => {
    const ids = idsFor(runTag, list.length + 1)
    const test = build(ids)
    const keys: readonly RequestKey[] = ['00c', '00d']
    const setup = setupSql(ids, made.map((product, n) => produce(ids, product, keys[n])).join('\n'))
    list.push({ ids, test: { ...test, setup, expect: [...test.expect, ...numbersAlwaysTrue(ids)] } })
  }
  const owner = (sql: string, fails?: string, hint?: string): Call => ({ as: 'owner', sql, fails, hint })
  /** All numbers of the shop, for example 'correction 1 SOAP corrected, production 1 SOAP made'. */
  const numbers = (i: Ids, rows: string) =>
    `(SELECT COALESCE(string_agg(concat_ws(' ', n.sequence_name, n.seq, replace(p.sku, 'TEST-', ''),
        CASE WHEN n.production_correction_id IS NOT NULL THEN 'corrected' WHEN n.production_reversal_id IS NOT NULL THEN 'reversed' ELSE 'made' END),
        ', ' ORDER BY n.sequence_name, n.seq), '') = '${rows}'
      FROM public.production_report_numbers AS n
      JOIN public.production_runs AS r ON r.id = n.production_run_id
      JOIN public.products AS p ON p.id = r.product_id
      WHERE n.business_id = '${i.business}')`
  const soap1 = 'production 1 SOAP made'

  // --- Productions that share no product wait for each other at the counter only
  add([], (i) => ({
    name: 'first two productions of a shop, no shared product', mode: 'hold', first: owner(produce(i, 'bread', '00e')), second: owner(produce(i, 'soap', '00f')),
    expect: [numbers(i, 'production 1 BREAD made, production 2 SOAP made')],
  }))
  add([], (i) => ({
    name: 'very first production is undone, the other one gets number 1', mode: 'abort', first: owner(produce(i, 'bread', '00e')), second: owner(produce(i, 'soap', '00f')),
    expect: [numbers(i, soap1)],
  }))
  add(['soap'], (i) => ({
    name: 'two more productions, no shared product', mode: 'hold', first: owner(produce(i, 'bread', '00e')), second: owner(produce(i, 'cake', '00f')),
    expect: [numbers(i, `${soap1}, production 2 BREAD made, production 3 CAKE made`)],
  }))
  add(['soap'], (i) => ({
    name: 'a production is undone, the waiting one gets its number', mode: 'abort', first: owner(produce(i, 'bread', '00e')), second: owner(produce(i, 'cake', '00f')),
    expect: [numbers(i, `${soap1}, production 2 CAKE made`)],
  }))

  // --- Corrections and reversals share one sequence
  const both = `${soap1}, production 2 BREAD made`
  add(['soap', 'bread'], (i) => ({
    name: 'correction first, reversal of another production second', mode: 'hold', first: owner(correctSoap(i)), second: owner(reverse(i, 'bread')),
    expect: [numbers(i, `correction 1 SOAP corrected, correction 2 BREAD reversed, ${both}`)],
  }))
  add(['soap', 'bread'], (i) => ({
    name: 'reversal first, correction of another production second', mode: 'hold', first: owner(reverse(i, 'bread')), second: owner(correctSoap(i)),
    expect: [numbers(i, `correction 1 BREAD reversed, correction 2 SOAP corrected, ${both}`)],
  }))
  add(['soap', 'bread'], (i) => ({
    name: 'a correction is undone, the waiting reversal gets its number', mode: 'abort', first: owner(correctSoap(i)), second: owner(reverse(i, 'bread')),
    expect: [numbers(i, `correction 1 BREAD reversed, ${both}`)],
  }))
  add(['soap'], (i) => ({
    name: 'correction first, another production second', mode: 'hold', first: owner(correctSoap(i)), second: owner(produce(i, 'bread', '00e')),
    expect: [numbers(i, `correction 1 SOAP corrected, ${both}`)],
  }))

  // --- The same request twice, and requests that also share products
  add([], (i) => ({
    name: 'same production request twice', mode: 'hold', first: owner(produce(i, 'soap', '00e')),
    second: { ...owner(produce(i, 'soap', '00e').replace(/^SELECT (.*);$/s, "SELECT 'replayed=' || (($1)->>'replayed');")), prints: 'replayed=true' },
    expect: [numbers(i, soap1)],
  }))
  add([], (i) => ({
    name: 'two productions meet at a shared material', mode: 'gate', first: owner(produce(i, 'soap', '00e')), second: owner(produce(i, 'cake', '00f')),
    expect: [numbers(i, `${soap1}, production 2 CAKE made`)],
  }))
  add(['soap'], (i) => ({
    name: 'a correction and a production meet at a shared material', mode: 'gate', first: owner(correctSoap(i)), second: owner(produce(i, 'cake', '00e')),
    expect: [numbers(i, `correction 1 SOAP corrected, ${soap1}, production 2 CAKE made`)],
  }))

  // --- A report neither waits for an unsaved change nor counts it. Its number is above the cutoff.
  const oldReport = (i: Ids): Call => ({ ...owner(report(i)), prints: 'report 0 1 0 140' })
  add(['soap'], (i) => ({
    name: 'report during an unsaved production', mode: 'beside', first: owner(produce(i, 'bread', '00e')), second: oldReport(i),
    expect: [numbers(i, both)],
  }))
  add(['soap'], (i) => ({
    name: 'report during an unsaved correction', mode: 'beside', first: owner(correctSoap(i)), second: oldReport(i),
    expect: [numbers(i, `correction 1 SOAP corrected, ${soap1}`)],
  }))
  add(['soap'], (i) => ({
    name: 'report during an unsaved reversal', mode: 'beside', first: owner(reverse(i, 'soap')), second: oldReport(i),
    expect: [numbers(i, `correction 1 SOAP reversed, ${soap1}`)],
  }))

  // --- What does and does not wait for the counter
  add(['soap'], (i) => ({
    name: 'sale of another product during an unsaved production', mode: 'beside', first: owner(produce(i, 'bread', '00e')), second: owner(sell(i, 'cake', 1)),
    expect: [numbers(i, both), `(SELECT count(*) = 1 FROM public.sales AS s WHERE s.business_id = '${i.business}')`],
  }))
  add([], (i) => ({
    name: 'production gives up after 5 seconds at the counter', mode: 'beside', first: owner(produce(i, 'bread', '00e')),
    second: owner(produce(i, 'soap', '00f'), '55P03'), expect: [numbers(i, 'production 1 BREAD made')],
  }))

  // --- Account deletion in both orders
  add([], (i) => ({
    name: 'production first, account deletion second', mode: 'gate', first: owner(produce(i, 'soap', '00e')),
    second: { as: 'postgres', sql: deleteAccountSql(i) },
    expect: [numbers(i, soap1), `NOT EXISTS (SELECT 1 FROM auth.users AS u WHERE u.id = '${i.user}')`],
  }))
  add(['soap'], (i) => ({
    name: 'account deletion first, production second', mode: 'hold', first: { as: 'postgres', sql: deleteAccountSql(i) },
    second: owner(produce(i, 'bread', '00e'), '42501'), expect: [numbers(i, soap1)],
  }))
  return list
}
