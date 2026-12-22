// Stage 3C two-session cases: production (migration 016) meeting another request
// at the same moment. This file only builds SQL text. It never connects to anything.
// ../../stage3a/two_session/run.ts runs these cases as "plan-3c" and "run-3c".

import {
  deleteAccountSql, idPrefix, idsFor, installedSql, unusedIdsSql, type Call, type Ids, type TwoSessionCase,
} from '../../stage3a/two_session/cases.ts'

/** Products by id, which is also the lock order: rice and oil are materials, soap and cake finished goods. */
export type Product = 'rice' | 'soap' | 'oil' | 'cake'
export function productId(ids: Ids, product: Product): string {
  if (product === 'rice' || product === 'soap') return ids[product]
  return `${ids.user.slice(0, -3)}${product === 'oil' ? '008' : '009'}`
}

/** 016 on top of 013 to 015. */
export const PRODUCTION_INSTALLED_SQL = `${installedSql('combined').replace(/;$/, '')}
  AND to_regprocedure('public.save_product_recipe(uuid,numeric,jsonb)') IS NOT NULL
  AND to_regprocedure('public.record_production(uuid,uuid,numeric,jsonb,numeric,text)') IS NOT NULL
  AND to_regprocedure('public.reverse_production(uuid,uuid,text)') IS NOT NULL
  AND to_regclass('public.production_runs') IS NOT NULL
  AND to_regclass('public.production_reversals') IS NOT NULL;`

/** True only when no row anywhere uses an id of this run. */
export function unusedProductionIdsSql(runTag: string): string {
  const prefix = idPrefix(runTag)
  return `${unusedIdsSql(runTag, 'combined').replace(/;$/, '')}
  AND NOT EXISTS (SELECT 1 FROM public.production_runs AS t WHERE t.idempotency_key::text LIKE '${prefix}%')
  AND NOT EXISTS (SELECT 1 FROM public.production_reversals AS t WHERE t.idempotency_key::text LIKE '${prefix}%');`
}

/**
 * A manufacturing shop. Rice: cost 40, stock 10. Oil: cost 20, stock 10.
 * Soap: cost 18.50, stock 5. Cake: cost 20, stock 5.
 * 10 soap or 10 cake need 6 rice and 2 oil. The recipes list the materials in opposite order.
 */
export function productionSetupSql(ids: Ids, more = ''): string {
  const id = (product: Product) => productId(ids, product)
  const material = (product: Product, quantity: number) => `{"product_id":"${id(product)}","quantity":${quantity}}`
  return `BEGIN;
INSERT INTO auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
VALUES ('${ids.user}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
  '${ids.user}@ri-stage3a.example.test', '{"provider":"email","providers":["email"]}'::jsonb,
  '{"role":"retailer","full_name":"Test Stage 3C"}'::jsonb, now(), now());
INSERT INTO public.businesses (id, owner_user_id, store_name, legal_name, owner_name, business_category, city, state, business_model)
VALUES ('${ids.business}', '${ids.user}', 'Test Stage 3C', 'Test Stage 3C', 'Test Stage 3C', 'fmcg_kirana', 'Testville', 'Teststate', 'manufacturing');
INSERT INTO public.products (id, business_id, sku, product_name, category, unit_label, unit_cost, selling_price, current_stock, product_classification)
VALUES ('${id('rice')}', '${ids.business}', 'TEST-RICE', 'Test Rice', 'Test Grocery', 'kg', 40, 55, 10, 'raw_material'),
       ('${id('soap')}', '${ids.business}', 'TEST-SOAP', 'Test Soap', 'Test Grocery', 'units', 18.50, 25, 5, 'finished_good'),
       ('${id('oil')}', '${ids.business}', 'TEST-OIL', 'Test Oil', 'Test Grocery', 'L', 20, 30, 10, 'raw_material'),
       ('${id('cake')}', '${ids.business}', 'TEST-CAKE', 'Test Cake', 'Test Grocery', 'units', 20, 45, 5, 'finished_good');
INSERT INTO public.inventory_movements (business_id, product_id, movement_type, quantity_delta, stock_before, stock_after, unit_cost_snapshot, created_by)
VALUES ('${ids.business}', '${id('rice')}', 'manual_adjustment', 10, 0, 10, 40, '${ids.user}'),
       ('${ids.business}', '${id('soap')}', 'manual_adjustment', 5, 0, 5, 18.50, '${ids.user}'),
       ('${ids.business}', '${id('oil')}', 'manual_adjustment', 10, 0, 10, 20, '${ids.user}'),
       ('${ids.business}', '${id('cake')}', 'manual_adjustment', 5, 0, 5, 20, '${ids.user}');
SET LOCAL request.jwt.claims = '{"sub":"${ids.user}","role":"authenticated"}';
SET LOCAL ROLE authenticated;
SELECT public.save_product_recipe('${id('soap')}', 10, '[${material('rice', 6)},${material('oil', 2)}]'::jsonb);
SELECT public.save_product_recipe('${id('cake')}', 10, '[${material('oil', 2)},${material('rice', 6)}]'::jsonb);
${more}
COMMIT;`
}

/** Rules that must hold after every case, on top of alwaysTrue() of Stage 3A and 3B. */
function productionAlwaysTrue(ids: Ids): readonly string[] {
  return [
    `NOT EXISTS (SELECT 1 FROM public.products AS p WHERE p.business_id = '${ids.business}' AND p.current_stock < 0)
      AND NOT EXISTS (SELECT 1 FROM public.inventory_movements AS m WHERE m.business_id = '${ids.business}' AND m.stock_after < 0)`,
    // Each material of a run left the stock exactly once, in the recorded quantity and at the recorded cost.
    `NOT EXISTS (SELECT 1 FROM public.production_run_materials AS l WHERE l.business_id = '${ids.business}' AND 1 <>
      (SELECT count(*) FROM public.inventory_movements AS m WHERE m.reference_type = 'production_run' AND m.reference_id = l.production_run_id
        AND m.product_id = l.product_id AND m.movement_type = 'production_consumption'
        AND m.quantity_delta = -l.actual_quantity AND m.unit_cost_snapshot = l.unit_cost))`,
    // Each run brought its goods in exactly once, has no other movements, and its cost adds up.
    `NOT EXISTS (SELECT 1 FROM public.production_runs AS r WHERE r.business_id = '${ids.business}' AND (
      1 <> (SELECT count(*) FROM public.inventory_movements AS m WHERE m.reference_type = 'production_run' AND m.reference_id = r.id
        AND m.product_id = r.product_id AND m.movement_type = 'production_output' AND m.quantity_delta = r.quantity)
      OR 3 <> (SELECT count(*) FROM public.inventory_movements AS m WHERE m.reference_type = 'production_run' AND m.reference_id = r.id)
      OR 2 <> (SELECT count(*) FROM public.production_run_materials AS l WHERE l.production_run_id = r.id)
      OR r.materials_cost IS DISTINCT FROM (SELECT sum(l.line_cost) FROM public.production_run_materials AS l WHERE l.production_run_id = r.id)
      OR r.total_cost <> r.materials_cost + r.extra_cost))`,
    // No production movement without its run or reversal.
    `NOT EXISTS (SELECT 1 FROM public.inventory_movements AS m WHERE m.business_id = '${ids.business}'
      AND m.movement_type IN ('production_output', 'production_consumption', 'production_reversal')
      AND NOT EXISTS (SELECT 1 FROM public.production_runs AS r WHERE r.id = m.reference_id AND m.reference_type = 'production_run')
      AND NOT EXISTS (SELECT 1 FROM public.production_reversals AS v WHERE v.id = m.reference_id AND m.reference_type = 'production_reversal'))`,
    // A reversal undoes each of the three movements of its run exactly once.
    `NOT EXISTS (SELECT 1 FROM public.production_reversals AS v WHERE v.business_id = '${ids.business}' AND 3 <>
      (SELECT count(DISTINCT o.id) FROM public.inventory_movements AS m JOIN public.inventory_movements AS o ON o.id = m.reverses_movement_id
        WHERE m.reference_type = 'production_reversal' AND m.reference_id = v.id AND o.reference_id = v.production_run_id
          AND m.product_id = o.product_id AND m.quantity_delta = -o.quantity_delta))`,
  ]
}

export type Key = 'key' | 'otherKey'
const produce = (ids: Ids, product: 'soap' | 'cake', quantity: number, key: Key = 'key') =>
  `SELECT public.record_production('${ids[key]}', (SELECT r.id FROM public.product_recipes AS r WHERE r.product_id = '${productId(ids, product)}'), ${quantity});`
export const reverse = (ids: Ids, key: Key) =>
  `SELECT public.reverse_production('${ids[key]}', (SELECT r.id FROM public.production_runs AS r WHERE r.business_id = '${ids.business}'), 'Two sessions');`
export const sell = (ids: Ids, product: Product, quantity: number) =>
  `SELECT public.record_sale('${ids.business}', '${ids.otherKey}', 'cash', '[{"product_id":"${productId(ids, product)}","quantity":"${quantity}"}]'::jsonb);`
export const loseRice = (ids: Ids, quantity: number) =>
  `SELECT public.adjust_inventory_stock_v2('${ids.otherKey}', '${ids.rice}', -${quantity}, 'shrinkage', 'Two sessions');`

export function buildProductionCases(runTag: string): ReadonlyArray<{ readonly ids: Ids; readonly test: TwoSessionCase }> {
  const list: Array<{ ids: Ids; test: TwoSessionCase }> = []
  const add = (build: (i: Ids) => TwoSessionCase, more?: (i: Ids) => string) => {
    const ids = idsFor(runTag, list.length + 1)
    const test = build(ids)
    list.push({ ids, test: { ...test, setup: productionSetupSql(ids, more?.(ids)), expect: [...test.expect, ...productionAlwaysTrue(ids)] } })
  }
  const owner = (sql: string, fails?: string, hint?: string): Call => ({ as: 'owner', sql, fails, hint })
  const stock = (i: Ids, rice: number, oil: number, soap: number, cake: number) =>
    `(SELECT string_agg(trim_scale(p.current_stock)::text, ' ' ORDER BY p.id) = '${rice} ${soap} ${oil} ${cake}' FROM public.products AS p WHERE p.business_id = '${i.business}')`
  /** Saved runs, reversals, sales and all stock movements. The setup makes 4 movements. */
  const saved = (i: Ids, runs: number, reversals: number, sales: number, movements: number) =>
    `(SELECT count(*) = ${runs} FROM public.production_runs AS r WHERE r.business_id = '${i.business}')
      AND (SELECT count(*) = ${reversals} FROM public.production_reversals AS v WHERE v.business_id = '${i.business}')
      AND (SELECT count(*) = ${sales} FROM public.sales AS s WHERE s.business_id = '${i.business}')
      AND (SELECT count(*) = ${movements} FROM public.inventory_movements AS m WHERE m.business_id = '${i.business}')`
  const history = (i: Ids, product: Product, rows: string) =>
    `(SELECT COALESCE(string_agg(concat_ws(' ', c.unit_cost_before, c.unit_cost_after, c.change_source), ', ' ORDER BY c.cost_revision_after), '') = '${rows}'
      FROM public.product_cost_changes AS c WHERE c.product_id = '${productId(i, product)}')`
  /** 10 soap were made once and nothing else changed. */
  const onlySoapRun = (i: Ids) => [stock(i, 4, 8, 15, 5), saved(i, 1, 0, 0, 7), history(i, 'soap', '18.50 24.83 production_run')]

  // --- Two people produce from the same limited material: 10 rice, each run needs 6
  add((i) => ({
    name: 'same finished good twice, material for one', mode: 'hold', first: owner(produce(i, 'soap', 10)),
    second: owner(produce(i, 'soap', 10, 'otherKey'), '22023', 'insufficient_materials'), expect: onlySoapRun(i),
  }))
  add((i) => ({
    name: 'two finished goods, material for one', mode: 'hold', first: owner(produce(i, 'soap', 10)),
    second: owner(produce(i, 'cake', 10, 'otherKey'), '22023', 'insufficient_materials'), expect: onlySoapRun(i),
  }))
  add((i) => ({
    name: 'same finished good twice, material for both', mode: 'hold', first: owner(produce(i, 'soap', 10)), second: owner(produce(i, 'soap', 5, 'otherKey')),
    expect: [stock(i, 1, 7, 20, 5), saved(i, 2, 0, 0, 10), history(i, 'soap', '18.50 24.83 production_run, 24.83 25.62 production_run')],
  }))
  const bothMade = (i: Ids) => [
    stock(i, 1, 7, 15, 10), saved(i, 2, 0, 0, 10), history(i, 'soap', '18.50 24.83 production_run'), history(i, 'cake', '20.00 24.00 production_run'),
  ]
  add((i) => ({
    name: 'two finished goods, material for both', mode: 'hold', first: owner(produce(i, 'soap', 10)), second: owner(produce(i, 'cake', 5, 'otherKey')),
    expect: bothMade(i),
  }))
  // Both wait half-way. A run that locked its materials in recipe order would deadlock here.
  add((i) => ({
    name: 'two finished goods, materials listed in opposite order', mode: 'gate', first: owner(produce(i, 'soap', 10)), second: owner(produce(i, 'cake', 5, 'otherKey')),
    expect: bothMade(i),
  }))

  // --- The same request sent twice must not consume twice
  add((i) => ({
    name: 'same production request twice', mode: 'hold', first: owner(produce(i, 'soap', 10)),
    second: { ...owner(produce(i, 'soap', 10).replace(/^SELECT (.*);$/s, "SELECT 'replayed=' || (($1)->>'replayed');")), prints: 'replayed=true' },
    expect: onlySoapRun(i),
  }))
  add((i) => ({
    name: 'same key, different production', mode: 'hold', first: owner(produce(i, 'soap', 10)),
    second: owner(produce(i, 'soap', 5), '22023', 'idempotency_key_conflict'), expect: onlySoapRun(i),
  }))

  // --- Stock of the same material goes out. A raw material cannot be sold (015), so that
  // sale must be refused; a stock adjustment is how a material leaves besides production.
  add((i) => ({
    name: 'production first, sale of the material second', mode: 'hold', first: owner(produce(i, 'soap', 10)),
    second: owner(sell(i, 'rice', 1), '22023', 'product_not_sellable'), expect: onlySoapRun(i),
  }))
  add((i) => ({
    name: 'production first, too much material lost second', mode: 'hold', first: owner(produce(i, 'soap', 10)),
    second: owner(loseRice(i, 5), '22023'), expect: onlySoapRun(i),
  }))
  add((i) => ({
    name: 'production first, material lost second', mode: 'hold', first: owner(produce(i, 'soap', 10)), second: owner(loseRice(i, 3)),
    expect: [stock(i, 1, 8, 15, 5), saved(i, 1, 0, 0, 8)],
  }))
  add((i) => ({
    name: 'material lost first, production second', mode: 'hold', first: owner(loseRice(i, 5)),
    second: owner(produce(i, 'soap', 10), '22023', 'insufficient_materials'),
    expect: [stock(i, 5, 10, 5, 5), saved(i, 0, 0, 0, 5), history(i, 'soap', '')],
  }))

  // --- A sale of the finished good, and a new cost of a material
  add((i) => ({
    name: 'production first, sale of the finished good second', mode: 'hold', first: owner(produce(i, 'soap', 10)), second: owner(sell(i, 'soap', 12)),
    expect: [stock(i, 4, 8, 3, 5), saved(i, 1, 0, 1, 8), history(i, 'soap', '18.50 24.83 production_run')],
  }))
  add((i) => ({
    name: 'sale of the finished good first, production second', mode: 'hold', first: owner(sell(i, 'soap', 4)), second: owner(produce(i, 'soap', 10)),
    expect: [stock(i, 4, 8, 11, 5), saved(i, 1, 0, 1, 8), history(i, 'soap', '18.50 27.14 production_run')],
  }))
  add((i) => ({
    name: 'material cost edit first, production second', mode: 'hold',
    first: owner(`SELECT public.update_product_unit_cost('${i.rice}', '${i.otherKey}', 45, 'Two sessions');`), second: owner(produce(i, 'soap', 10)),
    expect: [stock(i, 4, 8, 15, 5), saved(i, 1, 0, 0, 7), history(i, 'soap', '18.50 26.83 production_run'),
      `(SELECT r.materials_cost = 310 FROM public.production_runs AS r WHERE r.business_id = '${i.business}')`],
  }))

  // --- A reversal must not return stock twice, or take back goods that were sold
  const made = (i: Ids) => produce(i, 'soap', 10)
  add((i) => ({
    name: 'two reversals of one production', mode: 'hold', first: owner(reverse(i, 'key')), second: owner(reverse(i, 'otherKey'), '22023', 'already_reversed'),
    expect: [stock(i, 10, 10, 5, 5), saved(i, 1, 1, 0, 10), history(i, 'soap', '18.50 24.83 production_run, 24.83 18.50 production_reversal')],
  }), made)
  add((i) => ({
    name: 'sale of the finished good first, reversal second', mode: 'hold', first: owner(sell(i, 'soap', 1)),
    second: owner(reverse(i, 'key'), '22023', 'finished_goods_used'), expect: [stock(i, 4, 8, 14, 5), saved(i, 1, 0, 1, 8)],
  }), made)

  // --- Account deletion in both orders, and a lock that is not released
  const noUserLeft = (i: Ids) =>
    `NOT EXISTS (SELECT 1 FROM auth.users AS u WHERE u.id = '${i.user}')
      AND (SELECT b.owner_user_id IS NULL AND NOT b.is_active FROM public.businesses AS b WHERE b.id = '${i.business}')
      AND NOT EXISTS (SELECT 1 FROM public.inventory_movements AS m WHERE m.business_id = '${i.business}' AND m.created_by IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM public.product_cost_changes AS c WHERE c.business_id = '${i.business}' AND c.created_by IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM public.product_recipes AS r WHERE r.business_id = '${i.business}' AND r.created_by IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM public.production_runs AS r WHERE r.business_id = '${i.business}' AND r.created_by IS NOT NULL)`
  const nothingMade = (i: Ids) => [stock(i, 10, 10, 5, 5), saved(i, 0, 0, 0, 4), history(i, 'soap', '')]
  add((i) => ({
    name: 'account deletion first, production second', mode: 'hold', first: { as: 'postgres', sql: deleteAccountSql(i) },
    second: owner(produce(i, 'soap', 10), '42501'), expect: [noUserLeft(i), ...nothingMade(i)],
  }))
  add((i) => ({
    name: 'production first, account deletion second', mode: 'gate', first: owner(produce(i, 'soap', 10)),
    second: { as: 'postgres', sql: deleteAccountSql(i) }, expect: [noUserLeft(i), ...onlySoapRun(i)],
  }))
  add((i) => ({
    name: 'production gives up after 5 seconds', mode: 'timeout', first: owner(produce(i, 'soap', 10), '55P03'), expect: nothingMade(i),
  }))
  return list
}
