// Stage 3C two-session cases for production corrections (migration 018): a correction of the
// used material meets another request at the same moment. This file only builds SQL text.
// It never connects to anything.
// ../../stage3a/two_session/run.ts runs these cases as "plan-018" and "run-018".

import { deleteAccountSql, idPrefix, idsFor, type Call, type Ids, type TwoSessionCase } from '../../stage3a/two_session/cases.ts'
import {
  loseRice, productId, productionSetupSql, reverse, sell, unusedProductionIdsSql, type Key, type Product,
} from './cases.ts'
import { WASTAGE_INSTALLED_SQL } from './cases_017.ts'

/** 018 on top of 013 to 017. */
export const CORRECTION_INSTALLED_SQL = `${WASTAGE_INSTALLED_SQL.replace(/;$/, '')}
  AND to_regprocedure('public.correct_production(uuid,uuid,jsonb,text)') IS NOT NULL
  AND to_regclass('public.production_corrections') IS NOT NULL
  AND to_regclass('public.production_correction_materials') IS NOT NULL;`

/** True only when no row anywhere uses an id of this run. */
export function unusedCorrectionIdsSql(runTag: string): string {
  return `${unusedProductionIdsSql(runTag).replace(/;$/, '')}
  AND NOT EXISTS (SELECT 1 FROM public.production_corrections AS t WHERE t.idempotency_key::text LIKE '${idPrefix(runTag)}%');`
}

type Quantities = ReadonlyArray<readonly [Product, number]>
const lines = (ids: Ids, quantities: Quantities, more = '') =>
  `'[${quantities.map(([product, quantity]) => `{"product_id":"${productId(ids, product)}","quantity":${quantity}${more}}`).join(',')}]'::jsonb`
const produce = (ids: Ids, product: 'soap' | 'cake', quantity: number, waste: Quantities, key: Key = 'key') =>
  `SELECT public.record_production_v2('${ids[key]}', (SELECT r.id FROM public.product_recipes AS r WHERE r.product_id = '${productId(ids, product)}'), ${quantity}, NULL, ${lines(ids, waste, ',"reason":"Two sessions waste"')});`
/** Corrects the first production of soap. */
const correct = (ids: Ids, use: Quantities, key: Key = 'key') =>
  `SELECT public.correct_production('${ids[key]}', (SELECT r.id FROM public.production_runs AS r WHERE r.product_id = '${ids.soap}' ORDER BY r.created_at LIMIT 1), ${lines(ids, use)}, 'Two sessions');`

/** Rules that must hold after every case, on top of alwaysTrue() of Stage 3A and 3B. */
function correctionAlwaysTrue(ids: Ids): readonly string[] {
  const own = `business_id = '${ids.business}'`
  const ofRun = (movement: string, run: string) =>
    `((${movement}.reference_type = 'production_run' AND ${movement}.reference_id = ${run})
        OR (${movement}.reference_type = 'production_correction' AND ${movement}.reference_id IN
          (SELECT x.id FROM public.production_corrections AS x WHERE x.production_run_id = ${run})))`
  return [
    `NOT EXISTS (SELECT 1 FROM public.products AS p WHERE p.${own} AND p.current_stock < 0)
      AND NOT EXISTS (SELECT 1 FROM public.inventory_movements AS m WHERE m.${own} AND m.stock_after < 0)`,
    // The original record of each run is complete and unchanged: output, use, wastage and cost.
    `NOT EXISTS (SELECT 1 FROM public.production_run_materials AS l WHERE l.${own} AND 1 <>
      (SELECT count(*) FROM public.inventory_movements AS m WHERE m.reference_type = 'production_run' AND m.reference_id = l.production_run_id
        AND m.product_id = l.product_id AND m.movement_type = 'production_consumption'
        AND m.quantity_delta = -l.actual_quantity AND m.unit_cost_snapshot = l.unit_cost))`,
    `NOT EXISTS (SELECT 1 FROM public.production_runs AS r WHERE r.${own} AND (
      1 <> (SELECT count(*) FROM public.inventory_movements AS m WHERE m.reference_type = 'production_run' AND m.reference_id = r.id
        AND m.product_id = r.product_id AND m.movement_type = 'production_output' AND m.quantity_delta = r.quantity)
      OR 2 <> (SELECT count(*) FROM public.production_run_materials AS l WHERE l.production_run_id = r.id)
      OR (SELECT count(*) FROM public.inventory_movements AS m WHERE m.reference_type = 'production_run' AND m.reference_id = r.id)
        <> 3 + (SELECT count(*) FROM public.production_run_wastage AS w WHERE w.production_run_id = r.id)
      OR r.materials_cost IS DISTINCT FROM (SELECT sum(l.line_cost) FROM public.production_run_materials AS l WHERE l.production_run_id = r.id)
      OR r.total_cost <> r.materials_cost + r.wastage_cost + r.extra_cost))`,
    // Each corrected material moved exactly once, by the difference and at the cost of the run.
    `NOT EXISTS (SELECT 1 FROM public.production_correction_materials AS l WHERE l.${own} AND 1 <>
      (SELECT count(*) FROM public.inventory_movements AS m WHERE m.reference_type = 'production_correction' AND m.reference_id = l.production_correction_id
        AND m.product_id = l.product_id AND m.movement_type = 'production_correction'
        AND m.quantity_delta = l.quantity_before - l.quantity_after AND m.unit_cost_snapshot = l.unit_cost))`,
    // Each correction has lines and no other movements, is numbered without a gap, and continues from the state before it.
    `NOT EXISTS (SELECT 1 FROM public.production_corrections AS c JOIN public.production_runs AS r ON r.id = c.production_run_id WHERE c.${own} AND (
      1 > (SELECT count(*) FROM public.production_correction_materials AS l WHERE l.production_correction_id = c.id)
      OR (SELECT count(*) FROM public.production_correction_materials AS l WHERE l.production_correction_id = c.id)
        <> (SELECT count(*) FROM public.inventory_movements AS m WHERE m.reference_type = 'production_correction' AND m.reference_id = c.id)
      OR c.correction_number <> (SELECT count(*) FROM public.production_corrections AS e WHERE e.production_run_id = r.id AND e.correction_number <= c.correction_number)
      OR c.materials_cost_after <> r.materials_cost + (SELECT sum(l.cost_change) FROM public.production_correction_materials AS l
        JOIN public.production_corrections AS e ON e.id = l.production_correction_id
        WHERE e.production_run_id = r.id AND e.correction_number <= c.correction_number)))`,
    `NOT EXISTS (SELECT 1 FROM public.production_correction_materials AS l
      JOIN public.production_corrections AS c ON c.id = l.production_correction_id
      JOIN public.production_run_materials AS o ON o.production_run_id = l.production_run_id AND o.product_id = l.product_id
      WHERE l.${own} AND l.quantity_before <> o.actual_quantity + (SELECT COALESCE(sum(x.quantity_after - x.quantity_before), 0)
        FROM public.production_correction_materials AS x JOIN public.production_corrections AS e ON e.id = x.production_correction_id
        WHERE x.production_run_id = l.production_run_id AND x.product_id = l.product_id AND e.correction_number < c.correction_number))`,
    // No production movement without its run, correction or reversal.
    `NOT EXISTS (SELECT 1 FROM public.inventory_movements AS m WHERE m.${own} AND m.movement_type LIKE 'production_%'
      AND NOT EXISTS (SELECT 1 FROM public.production_runs AS r WHERE r.id = m.reference_id AND m.reference_type = 'production_run')
      AND NOT EXISTS (SELECT 1 FROM public.production_corrections AS c WHERE c.id = m.reference_id AND m.reference_type = 'production_correction')
      AND NOT EXISTS (SELECT 1 FROM public.production_reversals AS v WHERE v.id = m.reference_id AND m.reference_type = 'production_reversal'))`,
    // A reversal undoes every movement of its run and of the corrections exactly once, and has no other movements.
    `NOT EXISTS (SELECT 1 FROM public.production_reversals AS v WHERE v.${own} AND (
      (SELECT count(*) FROM public.inventory_movements AS o WHERE ${ofRun('o', 'v.production_run_id')})
        <> (SELECT count(DISTINCT o.id) FROM public.inventory_movements AS m JOIN public.inventory_movements AS o ON o.id = m.reverses_movement_id
          WHERE m.reference_type = 'production_reversal' AND m.reference_id = v.id AND m.product_id = o.product_id
            AND m.quantity_delta = -o.quantity_delta AND ${ofRun('o', 'v.production_run_id')})
      OR (SELECT count(*) FROM public.inventory_movements AS o WHERE ${ofRun('o', 'v.production_run_id')})
        <> (SELECT count(*) FROM public.inventory_movements AS m WHERE m.reference_type = 'production_reversal' AND m.reference_id = v.id)))`,
  ]
}

/**
 * The shop of the 016 cases, where 10 soap were made and 1 rice was wasted: 3 rice, 15 soap,
 * 8 oil and 5 cake are left. The production used 6 rice (cost 40) and 2 oil (cost 20).
 */
export function buildCorrectionCases(runTag: string): ReadonlyArray<{ readonly ids: Ids; readonly test: TwoSessionCase }> {
  const list: Array<{ ids: Ids; test: TwoSessionCase }> = []
  const add = (build: (i: Ids) => TwoSessionCase) => {
    const ids = idsFor(runTag, list.length + 1)
    const test = build(ids)
    const setup = productionSetupSql(ids, produce(ids, 'soap', 10, [['rice', 1]]))
    list.push({ ids, test: { ...test, setup, expect: [...test.expect, ...correctionAlwaysTrue(ids)] } })
  }
  const owner = (sql: string, fails?: string, hint?: string): Call => ({ as: 'owner', sql, fails, hint })
  const replayed = (sql: string): Call => ({
    ...owner(sql.replace(/^SELECT (.*);$/s, "SELECT 'replayed=' || (($1)->>'replayed');")), prints: 'replayed=true',
  })
  const stock = (i: Ids, rice: number, oil: number, soap: number, cake: number) =>
    `(SELECT string_agg(trim_scale(p.current_stock)::text, ' ' ORDER BY p.id) = '${rice} ${soap} ${oil} ${cake}' FROM public.products AS p WHERE p.business_id = '${i.business}')`
  /** Saved runs, reversals, sales, corrections with their total cost change, and all stock movements. The setup makes 8 movements. */
  const saved = (i: Ids, runs: number, reversals: number, sales: number, corrections: number, costChange: number, movements: number) =>
    `(SELECT count(*) = ${runs} FROM public.production_runs AS r WHERE r.business_id = '${i.business}')
      AND (SELECT count(*) = ${reversals} FROM public.production_reversals AS v WHERE v.business_id = '${i.business}')
      AND (SELECT count(*) = ${sales} FROM public.sales AS s WHERE s.business_id = '${i.business}')
      AND (SELECT count(*) = ${corrections} FROM public.production_corrections AS c WHERE c.business_id = '${i.business}')
      AND (SELECT COALESCE(sum(l.cost_change), 0) = ${costChange} FROM public.production_correction_materials AS l WHERE l.business_id = '${i.business}')
      AND (SELECT count(*) = ${movements} FROM public.inventory_movements AS m WHERE m.business_id = '${i.business}')`
  const history = (i: Ids, product: Product, rows: string) =>
    `(SELECT COALESCE(string_agg(concat_ws(' ', c.unit_cost_before, c.unit_cost_after, c.change_source), ', ' ORDER BY c.cost_revision_after), '') = '${rows}'
      FROM public.product_cost_changes AS c WHERE c.product_id = '${productId(i, product)}')`
  const made = '18.50 27.50 production_run'
  /** 7 rice were used, not 6. */
  const moreRice = (i: Ids, key: Key = 'key') => correct(i, [['rice', 7]], key)
  const corrected = `${made}, 27.50 30.17 production_correction`
  const onlyMoreRice = (i: Ids) => [stock(i, 2, 8, 15, 5), saved(i, 1, 0, 0, 1, 40, 9), history(i, 'soap', corrected), history(i, 'rice', '')]
  const notCorrected = (i: Ids) => [stock(i, 3, 8, 15, 5), saved(i, 1, 0, 0, 0, 0, 8), history(i, 'soap', made)]

  // --- Two corrections of one production: the second starts from the result of the first
  add((i) => ({
    name: 'two different corrections of one production', mode: 'hold', first: owner(moreRice(i)), second: owner(correct(i, [['rice', 8]], 'otherKey')),
    expect: [stock(i, 1, 8, 15, 5), saved(i, 1, 0, 0, 2, 80, 10), history(i, 'soap', `${corrected}, 30.17 32.83 production_correction`)],
  }))
  add((i) => ({
    name: 'two people enter the same correction', mode: 'hold', first: owner(moreRice(i)),
    second: owner(moreRice(i, 'otherKey'), '22023', 'nothing_to_correct'), expect: onlyMoreRice(i),
  }))
  add((i) => ({
    name: 'same correction request twice', mode: 'hold', first: owner(moreRice(i)), second: replayed(moreRice(i)), expect: onlyMoreRice(i),
  }))
  add((i) => ({
    name: 'same key, other quantity', mode: 'hold', first: owner(moreRice(i)),
    second: owner(correct(i, [['rice', 8]]), '22023', 'idempotency_key_conflict'), expect: onlyMoreRice(i),
  }))

  // --- A correction and another production share the material
  add((i) => ({
    name: 'correction first, another production finds too little', mode: 'hold', first: owner(moreRice(i)),
    second: owner(produce(i, 'cake', 5, [], 'otherKey'), '22023', 'insufficient_materials'), expect: onlyMoreRice(i),
  }))
  add((i) => ({
    name: 'another production first, correction finds too little', mode: 'hold', first: owner(produce(i, 'cake', 5, [], 'otherKey')),
    second: owner(moreRice(i), '22023', 'insufficient_materials'),
    expect: [stock(i, 0, 7, 15, 10), saved(i, 2, 0, 0, 0, 0, 11), history(i, 'soap', made)],
  }))
  add((i) => ({
    name: 'correction returns material first, another production uses it', mode: 'hold', first: owner(correct(i, [['rice', 4]])),
    second: owner(produce(i, 'cake', 5, [['rice', 2]], 'otherKey')),
    expect: [stock(i, 0, 7, 15, 10), saved(i, 2, 0, 0, 1, -80, 13),
      history(i, 'soap', `${made}, 27.50 22.17 production_correction`), history(i, 'cake', '20.00 32.00 production_run')],
  }))
  add((i) => ({
    name: 'same finished good made again first, correction second', mode: 'hold', first: owner(produce(i, 'soap', 5, [], 'otherKey')),
    second: owner(correct(i, [['rice', 5]])),
    expect: [stock(i, 1, 7, 20, 5), saved(i, 2, 0, 0, 1, -40, 12),
      history(i, 'soap', `${made}, 27.50 27.63 production_run, 27.63 25.63 production_correction`)],
  }))

  // --- Lock order. Both calls wait half-way, on the rice held by a third session. The correction
  // names the materials in opposite order; locking in that order would deadlock here.
  const lessRiceMoreOil = (i: Ids) => correct(i, [['oil', 3], ['rice', 5]])
  const correctedAndCake = (i: Ids) => [
    stock(i, 1, 6, 15, 10), saved(i, 2, 0, 0, 1, -20, 13),
    history(i, 'soap', `${made}, 27.50 26.17 production_correction`), history(i, 'cake', '20.00 24.00 production_run'),
  ]
  add((i) => ({
    name: 'correction and another production meet', mode: 'gate', first: owner(lessRiceMoreOil(i)),
    second: owner(produce(i, 'cake', 5, [], 'otherKey')), expect: correctedAndCake(i),
  }))
  add((i) => ({
    name: 'another production and a correction meet', mode: 'gate', first: owner(produce(i, 'cake', 5, [], 'otherKey')),
    second: owner(lessRiceMoreOil(i)), expect: correctedAndCake(i),
  }))

  // --- A correction and the full reversal of the same production
  add((i) => ({
    name: 'correction first, reversal second', mode: 'hold', first: owner(moreRice(i)), second: owner(reverse(i, 'otherKey')),
    expect: [stock(i, 10, 10, 5, 5), saved(i, 1, 1, 0, 1, 40, 14), history(i, 'soap', `${corrected}, 30.17 18.50 production_reversal`), history(i, 'rice', '')],
  }))
  add((i) => ({
    name: 'reversal first, correction second', mode: 'hold', first: owner(reverse(i, 'otherKey')), second: owner(moreRice(i), '22023', 'already_reversed'),
    expect: [stock(i, 10, 10, 5, 5), saved(i, 1, 1, 0, 0, 0, 12), history(i, 'soap', `${made}, 27.50 18.50 production_reversal`)],
  }))

  // --- The material changes at the same moment
  add((i) => ({
    name: 'material lost first, correction second', mode: 'hold', first: owner(loseRice(i, 3)),
    second: owner(moreRice(i), '22023', 'insufficient_materials'),
    expect: [stock(i, 0, 8, 15, 5), saved(i, 1, 0, 0, 0, 0, 9), history(i, 'soap', made)],
  }))
  add((i) => ({
    name: 'correction first, too much material lost second', mode: 'hold', first: owner(moreRice(i)), second: owner(loseRice(i, 3), '22023'),
    expect: onlyMoreRice(i),
  }))
  add((i) => ({
    name: 'material cost edit first, correction second', mode: 'hold',
    first: owner(`SELECT public.update_product_unit_cost('${i.rice}', '${i.otherKey}', 60, 'Two sessions');`), second: owner(moreRice(i)),
    expect: [stock(i, 2, 8, 15, 5), saved(i, 1, 0, 0, 1, 40, 9), history(i, 'soap', corrected),
      history(i, 'rice', '40.00 60.00 update_product_unit_cost, 60.00 70.00 production_correction')],
  }))

  // --- The finished good is sold at the same moment: a saved sale never gets another cost
  const saleCost = (i: Ids, cost: string) =>
    `(SELECT count(*) = 1 AND bool_and(s.unit_cost = ${cost}) FROM public.sale_items AS s WHERE s.business_id = '${i.business}')`
  add((i) => ({
    name: 'sale of the finished good first, correction second', mode: 'hold', first: owner(sell(i, 'soap', 1)),
    second: owner(moreRice(i), '22023', 'finished_goods_used'),
    expect: [stock(i, 3, 8, 14, 5), saved(i, 1, 0, 1, 0, 0, 9), history(i, 'soap', made), saleCost(i, '27.50')],
  }))
  add((i) => ({
    name: 'correction first, sale of the finished good second', mode: 'hold', first: owner(moreRice(i)), second: owner(sell(i, 'soap', 12)),
    expect: [stock(i, 2, 8, 3, 5), saved(i, 1, 0, 1, 1, 40, 10), history(i, 'soap', corrected), saleCost(i, '30.17')],
  }))

  // --- Account deletion in both orders, and a lock that is not released
  const noUserLeft = (i: Ids) =>
    `NOT EXISTS (SELECT 1 FROM auth.users AS u WHERE u.id = '${i.user}')
      AND (SELECT b.owner_user_id IS NULL AND NOT b.is_active FROM public.businesses AS b WHERE b.id = '${i.business}')
      AND NOT EXISTS (SELECT 1 FROM public.inventory_movements AS m WHERE m.business_id = '${i.business}' AND m.created_by IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM public.production_corrections AS c WHERE c.business_id = '${i.business}' AND c.created_by IS NOT NULL)`
  add((i) => ({
    name: 'account deletion first, correction second', mode: 'hold', first: { as: 'postgres', sql: deleteAccountSql(i) },
    second: owner(moreRice(i), '42501'), expect: [noUserLeft(i), ...notCorrected(i)],
  }))
  add((i) => ({
    name: 'correction first, account deletion second', mode: 'gate', first: owner(moreRice(i)),
    second: { as: 'postgres', sql: deleteAccountSql(i) }, expect: [noUserLeft(i), ...onlyMoreRice(i)],
  }))
  add((i) => ({
    name: 'correction gives up after 5 seconds', mode: 'timeout', first: owner(moreRice(i), '55P03'), expect: notCorrected(i),
  }))
  return list
}
