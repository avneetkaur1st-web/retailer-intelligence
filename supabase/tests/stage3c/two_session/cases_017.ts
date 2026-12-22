// Stage 3C two-session cases for production wastage (migration 017): a production that
// wastes material meets another request at the same moment. This file only builds SQL
// text. It never connects to anything.
// ../../stage3a/two_session/run.ts runs these cases as "plan-017" and "run-017".

import { deleteAccountSql, idsFor, type Call, type Ids, type TwoSessionCase } from '../../stage3a/two_session/cases.ts'
import {
  loseRice, productId, PRODUCTION_INSTALLED_SQL, productionSetupSql, reverse, sell, type Key, type Product,
} from './cases.ts'

/** 017 on top of 013 to 016. */
export const WASTAGE_INSTALLED_SQL = `${PRODUCTION_INSTALLED_SQL.replace(/;$/, '')}
  AND to_regprocedure('public.record_production_v2(uuid,uuid,numeric,jsonb,jsonb,numeric,text)') IS NOT NULL
  AND to_regclass('public.production_run_wastage') IS NOT NULL
  AND EXISTS (SELECT 1 FROM pg_catalog.pg_attribute AS a
    WHERE a.attrelid = to_regclass('public.production_runs') AND a.attname = 'wastage_cost' AND NOT a.attisdropped);`

type Waste = ReadonlyArray<readonly [Product, number]>
const recipe = (ids: Ids, product: 'soap' | 'cake') =>
  `(SELECT r.id FROM public.product_recipes AS r WHERE r.product_id = '${productId(ids, product)}')`
const produceV2 = (ids: Ids, product: 'soap' | 'cake', quantity: number, waste: Waste, key: Key = 'key') => {
  const lines = waste.map(([material, wasted]) =>
    `{"product_id":"${productId(ids, material)}","quantity":${wasted},"reason":"Two sessions waste"}`)
  return `SELECT public.record_production_v2('${ids[key]}', ${recipe(ids, product)}, ${quantity}, NULL, '[${lines.join(',')}]'::jsonb);`
}
/** The function of 016, which cannot record wastage. */
const produceV1 = (ids: Ids, product: 'soap' | 'cake', quantity: number, key: Key = 'key') =>
  `SELECT public.record_production('${ids[key]}', ${recipe(ids, product)}, ${quantity});`

/** Rules that must hold after every case, on top of alwaysTrue() of Stage 3A and 3B. */
function wastageAlwaysTrue(ids: Ids): readonly string[] {
  const own = `business_id = '${ids.business}'`
  return [
    `NOT EXISTS (SELECT 1 FROM public.products AS p WHERE p.${own} AND p.current_stock < 0)
      AND NOT EXISTS (SELECT 1 FROM public.inventory_movements AS m WHERE m.${own} AND m.stock_after < 0)`,
    // Each used and each wasted material left the stock exactly once, in the recorded quantity and at the recorded cost.
    `NOT EXISTS (SELECT 1 FROM public.production_run_materials AS l WHERE l.${own} AND 1 <>
      (SELECT count(*) FROM public.inventory_movements AS m WHERE m.reference_type = 'production_run' AND m.reference_id = l.production_run_id
        AND m.product_id = l.product_id AND m.movement_type = 'production_consumption'
        AND m.quantity_delta = -l.actual_quantity AND m.unit_cost_snapshot = l.unit_cost))`,
    `NOT EXISTS (SELECT 1 FROM public.production_run_wastage AS w WHERE w.${own} AND 1 <>
      (SELECT count(*) FROM public.inventory_movements AS m WHERE m.reference_type = 'production_run' AND m.reference_id = w.production_run_id
        AND m.product_id = w.product_id AND m.movement_type = 'production_wastage'
        AND m.quantity_delta = -w.quantity AND m.unit_cost_snapshot = w.unit_cost))`,
    // Each run has one output, two materials and its wastage, no other movements, and its cost adds up.
    `NOT EXISTS (SELECT 1 FROM public.production_runs AS r WHERE r.${own} AND (
      1 <> (SELECT count(*) FROM public.inventory_movements AS m WHERE m.reference_type = 'production_run' AND m.reference_id = r.id
        AND m.product_id = r.product_id AND m.movement_type = 'production_output' AND m.quantity_delta = r.quantity)
      OR 2 <> (SELECT count(*) FROM public.production_run_materials AS l WHERE l.production_run_id = r.id)
      OR (SELECT count(*) FROM public.inventory_movements AS m WHERE m.reference_type = 'production_run' AND m.reference_id = r.id)
        <> 3 + (SELECT count(*) FROM public.production_run_wastage AS w WHERE w.production_run_id = r.id)
      OR r.materials_cost IS DISTINCT FROM (SELECT sum(l.line_cost) FROM public.production_run_materials AS l WHERE l.production_run_id = r.id)
      OR r.wastage_cost <> (SELECT COALESCE(sum(w.line_cost), 0) FROM public.production_run_wastage AS w WHERE w.production_run_id = r.id)
      OR r.total_cost <> r.materials_cost + r.wastage_cost + r.extra_cost))`,
    // No production movement without its run or reversal.
    `NOT EXISTS (SELECT 1 FROM public.inventory_movements AS m WHERE m.${own}
      AND m.movement_type IN ('production_output', 'production_consumption', 'production_wastage', 'production_reversal')
      AND NOT EXISTS (SELECT 1 FROM public.production_runs AS r WHERE r.id = m.reference_id AND m.reference_type = 'production_run')
      AND NOT EXISTS (SELECT 1 FROM public.production_reversals AS v WHERE v.id = m.reference_id AND m.reference_type = 'production_reversal'))`,
    // A reversal undoes every movement of its run exactly once, the wastage included, and has no other movements.
    `NOT EXISTS (SELECT 1 FROM public.production_reversals AS v WHERE v.${own} AND (
      (SELECT count(*) FROM public.inventory_movements AS o WHERE o.reference_type = 'production_run' AND o.reference_id = v.production_run_id)
        <> (SELECT count(DISTINCT o.id) FROM public.inventory_movements AS m JOIN public.inventory_movements AS o ON o.id = m.reverses_movement_id
          WHERE m.reference_type = 'production_reversal' AND m.reference_id = v.id AND o.reference_id = v.production_run_id
            AND m.product_id = o.product_id AND m.quantity_delta = -o.quantity_delta)
      OR (SELECT count(*) FROM public.inventory_movements AS o WHERE o.reference_type = 'production_run' AND o.reference_id = v.production_run_id)
        <> (SELECT count(*) FROM public.inventory_movements AS m WHERE m.reference_type = 'production_reversal' AND m.reference_id = v.id)))`,
  ]
}

/** The shop of the 016 cases: 10 rice, 5 soap, 10 oil, 5 cake. 10 soap or 10 cake need 6 rice and 2 oil. */
export function buildWastageCases(runTag: string): ReadonlyArray<{ readonly ids: Ids; readonly test: TwoSessionCase }> {
  const list: Array<{ ids: Ids; test: TwoSessionCase }> = []
  const add = (build: (i: Ids) => TwoSessionCase, more?: (i: Ids) => string) => {
    const ids = idsFor(runTag, list.length + 1)
    const test = build(ids)
    list.push({ ids, test: { ...test, setup: productionSetupSql(ids, more?.(ids)), expect: [...test.expect, ...wastageAlwaysTrue(ids)] } })
  }
  const owner = (sql: string, fails?: string, hint?: string): Call => ({ as: 'owner', sql, fails, hint })
  const replayed = (sql: string): Call => ({
    ...owner(sql.replace(/^SELECT (.*);$/s, "SELECT 'replayed=' || (($1)->>'replayed');")), prints: 'replayed=true',
  })
  const stock = (i: Ids, rice: number, oil: number, soap: number, cake: number) =>
    `(SELECT string_agg(trim_scale(p.current_stock)::text, ' ' ORDER BY p.id) = '${rice} ${soap} ${oil} ${cake}' FROM public.products AS p WHERE p.business_id = '${i.business}')`
  /** Saved runs, reversals, sales, wastage lines with their total cost, and all stock movements. The setup makes 4 movements. */
  const saved = (i: Ids, runs: number, reversals: number, sales: number, wasteLines: number, wasteCost: number, movements: number) =>
    `(SELECT count(*) = ${runs} AND COALESCE(sum(r.wastage_cost), 0) = ${wasteCost} FROM public.production_runs AS r WHERE r.business_id = '${i.business}')
      AND (SELECT count(*) = ${reversals} FROM public.production_reversals AS v WHERE v.business_id = '${i.business}')
      AND (SELECT count(*) = ${sales} FROM public.sales AS s WHERE s.business_id = '${i.business}')
      AND (SELECT count(*) = ${wasteLines} FROM public.production_run_wastage AS w WHERE w.business_id = '${i.business}')
      AND (SELECT count(*) = ${movements} FROM public.inventory_movements AS m WHERE m.business_id = '${i.business}')`
  const history = (i: Ids, product: Product, rows: string) =>
    `(SELECT COALESCE(string_agg(concat_ws(' ', c.unit_cost_before, c.unit_cost_after, c.change_source), ', ' ORDER BY c.cost_revision_after), '') = '${rows}'
      FROM public.product_cost_changes AS c WHERE c.product_id = '${productId(i, product)}')`
  /** 10 soap that wasted 2 rice: 6 + 2 rice and 2 oil leave the stock. */
  const wasteful = (i: Ids) => produceV2(i, 'soap', 10, [['rice', 2]])
  const onlyWasteful = (i: Ids) => [stock(i, 2, 8, 15, 5), saved(i, 1, 0, 0, 1, 80, 8), history(i, 'soap', '18.50 30.17 production_run')]
  /** 10 soap without wastage. */
  const onlyPlain = (i: Ids) => [stock(i, 4, 8, 15, 5), saved(i, 1, 0, 0, 0, 0, 7), history(i, 'soap', '18.50 24.83 production_run')]

  // --- Two productions share the material. Only the wastage makes it too little.
  add((i) => ({
    name: 'production with wastage first, second production finds too little', mode: 'hold', first: owner(wasteful(i)),
    second: owner(produceV1(i, 'cake', 5, 'otherKey'), '22023', 'insufficient_materials'), expect: onlyWasteful(i),
  }))
  add((i) => ({
    name: 'production first, wastage of the second does not fit', mode: 'hold', first: owner(produceV1(i, 'soap', 10)),
    second: owner(produceV2(i, 'cake', 5, [['rice', 2]], 'otherKey'), '22023', 'insufficient_materials'), expect: onlyPlain(i),
  }))
  add((i) => ({
    name: 'same finished good twice, wastage in the first, material for both', mode: 'hold',
    first: owner(produceV2(i, 'soap', 10, [['rice', 1]])), second: owner(produceV1(i, 'soap', 5, 'otherKey')),
    expect: [stock(i, 0, 7, 20, 5), saved(i, 2, 0, 0, 1, 40, 11), history(i, 'soap', '18.50 27.50 production_run, 27.50 27.63 production_run')],
  }))

  // --- Lock order. Both calls wait half-way, on the rice held by a third session. Recipes and
  // wastage name the materials in opposite order; locking in that order would deadlock here.
  add((i) => ({
    name: 'two finished goods, wastage listed in opposite order', mode: 'gate',
    first: owner(produceV2(i, 'soap', 10, [['oil', 1], ['rice', 1]])), second: owner(produceV2(i, 'cake', 5, [['oil', 1]], 'otherKey')),
    expect: [stock(i, 0, 5, 15, 10), saved(i, 2, 0, 0, 3, 80, 13),
      history(i, 'soap', '18.50 28.83 production_run'), history(i, 'cake', '20.00 26.00 production_run')],
  }))
  const someWaste = (i: Ids) => produceV2(i, 'soap', 10, [['rice', 1]])
  const reversedThenCake = (i: Ids) => [
    stock(i, 7, 8, 5, 10), saved(i, 2, 1, 0, 2, 60, 16),
    history(i, 'soap', '18.50 27.50 production_run, 27.50 18.50 production_reversal'), history(i, 'cake', '20.00 26.00 production_run'),
  ]
  add((i) => ({
    name: 'reversal and another production with wastage meet', mode: 'gate',
    first: owner(reverse(i, 'key')), second: owner(produceV2(i, 'cake', 5, [['oil', 1]], 'otherKey')), expect: reversedThenCake(i),
  }), someWaste)
  add((i) => ({
    name: 'another production with wastage and a reversal meet', mode: 'gate',
    first: owner(produceV2(i, 'cake', 5, [['oil', 1]], 'otherKey')),
    second: owner(reverse(i, 'key').replace("r.business_id = '", `r.product_id = '${i.soap}' AND r.business_id = '`)), expect: reversedThenCake(i),
  }), someWaste)

  // --- The same request sent twice must not consume or waste twice
  add((i) => ({
    name: 'same request with wastage twice', mode: 'hold', first: owner(wasteful(i)), second: replayed(wasteful(i)), expect: onlyWasteful(i),
  }))
  add((i) => ({
    name: 'same key, other wastage', mode: 'hold', first: owner(wasteful(i)),
    second: owner(produceV2(i, 'soap', 10, [['rice', 1]]), '22023', 'idempotency_key_conflict'), expect: onlyWasteful(i),
  }))
  add((i) => ({
    name: 'same key, second request without the wastage', mode: 'hold', first: owner(wasteful(i)),
    second: owner(produceV1(i, 'soap', 10), '22023', 'idempotency_key_conflict'), expect: onlyWasteful(i),
  }))
  add((i) => ({
    name: 'same request without wastage through both functions', mode: 'hold', first: owner(produceV1(i, 'soap', 10)),
    second: replayed(produceV2(i, 'soap', 10, [])), expect: onlyPlain(i),
  }))

  // --- The stock of a material changes at the same moment
  add((i) => ({
    name: 'production with wastage first, too much material lost second', mode: 'hold', first: owner(wasteful(i)),
    second: owner(loseRice(i, 3), '22023'), expect: onlyWasteful(i),
  }))
  add((i) => ({
    name: 'production with wastage first, material lost second', mode: 'hold', first: owner(wasteful(i)), second: owner(loseRice(i, 2)),
    expect: [stock(i, 0, 8, 15, 5), saved(i, 1, 0, 0, 1, 80, 9),
      `(SELECT count(*) = 1 FROM public.inventory_movements AS m WHERE m.business_id = '${i.business}' AND m.movement_type = 'shrinkage' AND m.quantity_delta = -2)`],
  }))
  add((i) => ({
    name: 'material lost first, production with wastage second', mode: 'hold', first: owner(loseRice(i, 3)),
    second: owner(wasteful(i), '22023', 'insufficient_materials'),
    expect: [stock(i, 7, 10, 5, 5), saved(i, 0, 0, 0, 0, 0, 5), history(i, 'soap', '')],
  }))
  add((i) => ({
    name: 'material cost edit first, production with wastage second', mode: 'hold',
    first: owner(`SELECT public.update_product_unit_cost('${i.rice}', '${i.otherKey}', 45, 'Two sessions');`), second: owner(wasteful(i)),
    expect: [stock(i, 2, 8, 15, 5), saved(i, 1, 0, 0, 1, 90, 8), history(i, 'soap', '18.50 32.83 production_run')],
  }))
  add((i) => ({
    name: 'production with wastage first, sale of the finished good second', mode: 'hold', first: owner(wasteful(i)), second: owner(sell(i, 'soap', 12)),
    expect: [stock(i, 2, 8, 3, 5), saved(i, 1, 0, 1, 1, 80, 9), history(i, 'soap', '18.50 30.17 production_run')],
  }))

  // --- A reversal returns the used and the wasted material once
  add((i) => ({
    name: 'two reversals of one production with wastage', mode: 'hold',
    first: owner(reverse(i, 'key')), second: owner(reverse(i, 'otherKey'), '22023', 'already_reversed'),
    expect: [stock(i, 10, 10, 5, 5), saved(i, 1, 1, 0, 1, 80, 12), history(i, 'soap', '18.50 30.17 production_run, 30.17 18.50 production_reversal')],
  }), wasteful)
  add((i) => ({
    name: 'same reversal request twice', mode: 'hold', first: owner(reverse(i, 'key')), second: replayed(reverse(i, 'key')),
    expect: [stock(i, 10, 10, 5, 5), saved(i, 1, 1, 0, 1, 80, 12)],
  }), wasteful)
  add((i) => ({
    name: 'material lost first, reversal of a production with wastage second', mode: 'hold', first: owner(loseRice(i, 2)), second: owner(reverse(i, 'key')),
    expect: [stock(i, 8, 10, 5, 5), saved(i, 1, 1, 0, 1, 80, 13), history(i, 'rice', '')],
  }), wasteful)
  add((i) => ({
    name: 'sale of the finished good first, reversal second', mode: 'hold', first: owner(sell(i, 'soap', 1)),
    second: owner(reverse(i, 'key'), '22023', 'finished_goods_used'), expect: [stock(i, 2, 8, 14, 5), saved(i, 1, 0, 1, 1, 80, 9)],
  }), wasteful)

  // --- Account deletion in both orders, and a lock that is not released
  const nothingMade = (i: Ids) => [stock(i, 10, 10, 5, 5), saved(i, 0, 0, 0, 0, 0, 4), history(i, 'soap', '')]
  const noUserLeft = (i: Ids) =>
    `NOT EXISTS (SELECT 1 FROM auth.users AS u WHERE u.id = '${i.user}')
      AND (SELECT b.owner_user_id IS NULL AND NOT b.is_active FROM public.businesses AS b WHERE b.id = '${i.business}')
      AND NOT EXISTS (SELECT 1 FROM public.inventory_movements AS m WHERE m.business_id = '${i.business}' AND m.created_by IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM public.production_runs AS r WHERE r.business_id = '${i.business}' AND r.created_by IS NOT NULL)`
  add((i) => ({
    name: 'account deletion first, production with wastage second', mode: 'hold', first: { as: 'postgres', sql: deleteAccountSql(i) },
    second: owner(wasteful(i), '42501'), expect: [noUserLeft(i), ...nothingMade(i)],
  }))
  add((i) => ({
    name: 'production with wastage first, account deletion second', mode: 'gate', first: owner(wasteful(i)),
    second: { as: 'postgres', sql: deleteAccountSql(i) }, expect: [noUserLeft(i), ...onlyWasteful(i)],
  }))
  add((i) => ({
    name: 'production with wastage gives up after 5 seconds', mode: 'timeout', first: owner(wasteful(i), '55P03'), expect: nothingMade(i),
  }))
  return list
}
