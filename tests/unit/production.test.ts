// Recipes, production, corrections and reversals (Stage 4): form rules, reading,
// saving and wiring. The database side is covered by supabase/tests/stage3c.
//   node --test tests/unit/
//
// The load hook replaces src/lib/supabase.ts with a stand-in, and every request
// goes to a fake client, so these tests can never reach a real database.

import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { describe, it } from 'node:test'
import type { StaffClient } from '../../src/services/staffService.ts'
import type { ProductionRun, Recipe } from '../../src/types/production.ts'

registerHooks({
  load(url, context, nextLoad) {
    if (!url.endsWith('/src/lib/supabase.ts')) return nextLoad(url, context)
    return { format: 'module', shortCircuit: true, source: 'export const supabase = null' }
  },
})
const service = await import('../../src/services/productionService.ts')
const rules = await import('../../src/utils/production.ts')

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')
const SQL = readdirSync(new URL('../../supabase/migrations/', import.meta.url))
  .filter((name) => /^01[678]_/.test(name))
  .sort()
  .map((name) => read(`supabase/migrations/${name}`).replace(/--.*/g, ''))
  .join('\n')

type Data = Record<string, unknown>
const B = 'b-1'
const AT = '2026-12-20T06:00:00.123456+00:00'

/** In-memory tables with equality filters and ordering, and a fixed answer for saves. */
function fakeClient(tables: Record<string, Data[]>, answer: { data?: unknown; error?: unknown; status?: number } | Error = {}) {
  const selects: { table: string; columns: string[] }[] = []
  const used: { table: string; column: string; value: unknown }[] = []
  const calls: { name: string; args: Data }[] = []
  const client = {
    from(table: string) {
      let rows = [...(tables[table] ?? [])]
      const order: string[] = []
      const query = {
        select(columns: string) {
          selects.push({ table, columns: columns.split(',').map((c) => c.trim()) })
          return query
        },
        eq(column: string, value: unknown) {
          used.push({ table, column, value })
          rows = rows.filter((row) => row[column] === value)
          return query
        },
        order(column: string) {
          used.push({ table, column, value: 'order' })
          order.push(column)
          return query
        },
        range(from: number, to: number) {
          const sorted = rows.sort((a, b) => {
            for (const c of order) if (a[c] !== b[c]) return (a[c] as string) < (b[c] as string) ? -1 : 1
            return 0
          })
          // At most two rows a page, so paging is always used.
          return Promise.resolve({ data: sorted.slice(from, Math.min(to + 1, from + 2)), error: null, status: 200 })
        },
      }
      return query
    },
    rpc(name: string, args: Data) {
      calls.push({ name, args })
      return answer instanceof Error
        ? Promise.reject(answer)
        : Promise.resolve({ data: answer.data ?? null, error: answer.error ?? null, status: answer.status ?? (answer.error ? 400 : 200) })
    },
  }
  return { client: client as unknown as StaffClient, selects, used, calls }
}

function ok<T>(result: { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error?: { readonly message: string }; readonly errors?: unknown }): T {
  if (!result.ok) assert.fail(result.error?.message ?? JSON.stringify(result.errors))
  return result.value
}

const recipeRow = (id: string, version: number, extra: Data = {}) => ({
  id, business_id: B, product_id: 'bread', version, output_quantity: 10, stock_unit_label: 'loaf', created_at: `2026-12-0${version}T06:00:00+00:00`, ...extra,
})
const materialRow = (recipe_id: string, line_number: number, product_id: string, amount: number, extra: Data = {}) => ({
  recipe_id, business_id: B, product_id, line_number, entered_quantity: amount, entered_unit_label: 'kg', stock_quantity: amount, stock_unit_label: 'kg', ...extra,
})
const recipeTables = () => ({
  product_recipes: [recipeRow('r1', 1), recipeRow('r2', 2), recipeRow('other', 3, { business_id: 'b-2' })],
  product_recipe_materials: [
    materialRow('r1', 1, 'flour', 4),
    materialRow('r2', 2, 'salt', 5, { entered_unit_label: 'g', stock_quantity: 0.005 }),
    materialRow('r2', 1, 'flour', 5),
  ],
})
const RECIPE: Recipe = {
  id: 'r2', productId: 'bread', version: 2, outputMilli: 10_000n, unit: 'loaf', createdAt: AT,
  materials: [
    { productId: 'flour', enteredMilli: 5_000n, enteredUnit: 'kg', stockMicro: 5_000_000n, stockUnit: 'kg' },
    { productId: 'salt', enteredMilli: 5_000n, enteredUnit: 'g', stockMicro: 5_000n, stockUnit: 'kg' },
  ],
}

/** 20 loaves: 10 kg flour at 40.00 and 0.010 kg salt at 25.55, then 0.5 kg flour wasted. */
const runRow = (id: string, extra: Data = {}) => ({
  id, business_id: B, product_id: 'bread', recipe_version: 2, quantity: 20, stock_unit_label: 'loaf',
  materials_cost: 400.2555, wastage_cost: 20, extra_cost: 15.5, note: null, created_at: AT, ...extra,
})
const productionTables = () => ({
  production_runs: [runRow('p1'), runRow('p2', { created_at: '2026-12-21T06:00:00+00:00' }), runRow('px', { business_id: 'b-2' })],
  production_run_materials: [
    { production_run_id: 'p1', business_id: B, product_id: 'flour', line_number: 1, expected_quantity: 10, actual_quantity: 10, stock_unit_label: 'kg', unit_cost: 40 },
    { production_run_id: 'p1', business_id: B, product_id: 'salt', line_number: 2, expected_quantity: 0.01, actual_quantity: 0.01, stock_unit_label: 'kg', unit_cost: 25.55 },
  ],
  production_run_wastage: [
    { production_run_id: 'p1', business_id: B, product_id: 'flour', quantity: 0.5, stock_unit_label: 'kg', unit_cost: 40, line_cost: 20, reason: 'Spilled on the floor' },
  ],
  production_corrections: [
    { id: 'c2', business_id: B, production_run_id: 'p1', correction_number: 2, reason: 'Checked the scale', materials_cost_before: 440.2555, materials_cost_after: 360.2555, created_at: '2026-12-20T08:00:00+00:00' },
    { id: 'c1', business_id: B, production_run_id: 'p1', correction_number: 1, reason: 'Counted again', materials_cost_before: 400.2555, materials_cost_after: 440.2555, created_at: '2026-12-20T07:00:00+00:00' },
  ],
  production_correction_materials: [
    { production_correction_id: 'c1', production_run_id: 'p1', business_id: B, product_id: 'flour', quantity_before: 10, quantity_after: 11 },
    { production_correction_id: 'c2', production_run_id: 'p1', business_id: B, product_id: 'flour', quantity_before: 11, quantity_after: 9 },
  ],
  production_reversals: [{ id: 'v1', business_id: B, production_run_id: 'p2', reason: 'Wrong product', created_at: '2026-12-21T07:00:00+00:00' }],
})
const loadRuns = async (tables: Record<string, Data[]> = productionTables()) => ok(await service.fetchProductionRuns(fakeClient(tables).client, B))

describe('recipes and their versions', () => {
  it('reads every version of this business only, with the materials in order', async () => {
    const recipes = ok(await service.fetchRecipes(fakeClient(recipeTables()).client, B))
    assert.deepEqual(recipes.map((r) => [r.id, r.version]), [['r1', 1], ['r2', 2]])
    assert.deepEqual(recipes[1].materials, RECIPE.materials)
  })

  it('uses the highest version of each product, whatever the order', () => {
    const v = (id: string, productId: string, version: number): Recipe => ({ ...RECIPE, id, productId, version })
    assert.deepEqual(rules.currentRecipes([v('a', 'x', 1), v('c', 'x', 3), v('b', 'x', 2), v('d', 'y', 1)]).map((r) => r.id), ['c', 'd'])
    assert.deepEqual(rules.currentRecipes([]), [])
  })

  it('shows no recipe at all when one has lost its materials or has a wrong value', async () => {
    const lost = recipeTables()
    lost.product_recipe_materials.shift()
    const wrong = recipeTables()
    wrong.product_recipes[0].output_quantity = 1.2345
    for (const tables of [lost, wrong]) {
      const result = await service.fetchRecipes(fakeClient(tables).client, B)
      assert.equal(result.ok, false)
      assert.match(result.ok ? '' : result.error.message, /^Production records could not be loaded/)
    }
  })

  it('a changed recipe is sent whole, and keeps a line entered in another unit as it was', async () => {
    const lines = rules.recipeLines(RECIPE).map((l) => (l.productId === 'flour' ? { ...l, quantity: '5.25' } : l))
    const payload = ok(rules.checkRecipe({ productId: 'bread', output: '10', lines }, new Set(['flour', 'salt'])))
    const { client, calls } = fakeClient({}, { data: { recipe_id: 'r3', product_id: 'bread', version: 3, replayed: false } })
    assert.deepEqual(ok(await service.saveRecipe(client, payload)), { version: 3, unchanged: false })
    assert.deepEqual(calls, [{
      name: 'save_product_recipe',
      args: {
        p_product_id: 'bread', p_output_quantity: '10.000',
        p_materials: [{ product_id: 'flour', quantity: '5.250' }, { product_id: 'salt', quantity: '5.000', unit: 'g' }],
      },
    }])
  })

  it('says so when saving changed nothing', async () => {
    const { client } = fakeClient({}, { data: { recipe_id: 'r2', product_id: 'bread', version: 2, replayed: true } })
    assert.deepEqual(ok(await service.saveRecipe(client, { productId: 'bread', outputMilli: 1n, materials: [] })), { version: 2, unchanged: true })
  })

  it('checks the form: product, quantities, and each active raw material once', () => {
    const line = (id: number, productId: string, quantity = '1') => ({ id, productId, quantity, unit: null })
    const check = (lines: ReturnType<typeof line>[], productId = 'bread', output = '1') => {
      const result = rules.checkRecipe({ productId, output, lines }, new Set(['flour', 'salt']))
      return result.ok ? {} : result.errors
    }
    assert.deepEqual(check([line(1, 'flour'), line(2, 'salt')]), {})
    assert.deepEqual(Object.keys(check([line(1, 'flour')], '', '0')), ['product', 'output'])
    assert.match(check([line(1, 'flour'), line(2, 'flour')])['material-2'], /already in the recipe/)
    assert.match(check([line(1, 'archived')])['material-1'], /no longer an active raw material/)
    assert.match(check([line(1, '', '1.0001')])['quantity-1'], /3 decimal/)
    assert.ok(check([]).lines)
    assert.ok(check(Array.from({ length: 51 }, (_, i) => line(i + 1, `m${i}`))).lines)
    assert.equal(rules.recipeLines(null).length, 1)
  })
})

describe('recording production', () => {
  const form = (values: Partial<Parameters<typeof rules.checkProduction>[1]> = {}) => ({ quantity: '20', extraCost: '', note: '', use: {}, ...values })

  it('fills in the recipe amount, rounded like the database', () => {
    const need = (stockMicro: bigint, quantityMilli: bigint, outputMilli = 10_000n) => rules.expectedUse({ outputMilli }, { stockMicro }, quantityMilli)
    assert.equal(need(5_000_000n, 20_000n), 10_000n)
    assert.equal(need(5_000n, 20_000n), 10n)
    assert.equal(need(1_000_000n, 1_000n, 3_000n), 333n)
    assert.equal(need(2_000_000n, 1_000n, 3_000n), 667n)
    assert.equal(need(500n, 1_000n, 1_000n), 1n) // 0.0005 rounds up
    assert.equal(need(499n, 1_000n, 1_000n), 0n)
  })

  it('sends what was shown: recipe amounts, changed use, wastage with its reason, extra cost and note', async () => {
    const payload = ok(rules.checkProduction(RECIPE, form({
      extraCost: '15.50', note: ' Morning batch ', use: { flour: { actual: '10.5', wasted: '0.5', reason: ' Spilled on the floor ' } },
    })))
    const { client, calls } = fakeClient({}, { data: { production_run_id: 'p1', total_cost: 435.7555 } })
    assert.deepEqual(ok(await service.recordProduction(client, 'key-1', payload)), { runId: 'p1', totalCost: 43_575_550n })
    assert.deepEqual(calls, [{
      name: 'record_production_v2',
      args: {
        p_idempotency_key: 'key-1', p_recipe_id: 'r2', p_quantity: '20.000',
        p_actual_materials: [{ product_id: 'flour', quantity: '10.500' }, { product_id: 'salt', quantity: '0.010' }],
        p_wastage: [{ product_id: 'flour', quantity: '0.500', reason: 'Spilled on the floor' }],
        p_extra_cost: '15.50', p_note: 'Morning batch',
      },
    }])
  })

  it('sends no wastage, no extra cost and no note when there is none', () => {
    const payload = ok(rules.checkProduction(RECIPE, form()))
    assert.deepEqual([payload.wastage, payload.extraCostPaise, payload.note], [[], 0n, null])
    const { client, calls } = fakeClient({}, { data: {} })
    void service.recordProduction(client, 'k', payload)
    assert.deepEqual([calls[0].args.p_wastage, calls[0].args.p_extra_cost, calls[0].args.p_note], [null, '0.00', null])
  })

  it('refuses incomplete wastage and bad amounts before anything is sent', () => {
    const errors = (values: Parameters<typeof form>[0]) => {
      const result = rules.checkProduction(RECIPE, form(values))
      return result.ok ? {} : result.errors
    }
    assert.deepEqual(Object.keys(errors({ use: { flour: { wasted: '1' } } })), ['reason-flour'])
    assert.deepEqual(Object.keys(errors({ use: { flour: { reason: 'Spilled' } } })), ['wasted-flour'])
    assert.deepEqual(Object.keys(errors({ use: { flour: { wasted: '1', reason: 'oops' } } })), ['reason-flour'])
    assert.deepEqual(Object.keys(errors({ use: { flour: { actual: '0' }, salt: { actual: '' } } })), ['actual-flour', 'actual-salt'])
    assert.match(errors({ quantity: '0.001' }).quantity, /too small for the recipe/)
    assert.ok(errors({ quantity: '' }).quantity)
    assert.ok(errors({ extraCost: '-1' }).extraCost)
    assert.ok(errors({ extraCost: '1.001' }).extraCost)
    assert.ok(errors({ note: 'x'.repeat(301) }).note)
  })
})

describe('reading production', () => {
  it('lists this business only, newest first, with corrections in order and reversals', async () => {
    const runs = await loadRuns()
    assert.deepEqual(runs.map((r) => r.id), ['p2', 'p1'])
    assert.deepEqual(runs[1].corrections.map((c) => c.number), [1, 2])
    assert.deepEqual(runs.map((r) => rules.productionStatus(r).label), ['Reversed', 'Corrected'])
    assert.equal(rules.productionStatus({ ...runs[1], corrections: [] }).label, 'Recorded')
  })

  it('shows the cost after the last correction; wastage and extra cost stay', async () => {
    const [, run] = await loadRuns()
    assert.deepEqual(rules.productionCosts(run), {
      materialsPaise: 36026n, wastagePaise: 2000n, extraPaise: 1550n, totalPaise: 39576n, unitPaise: 1979n, // 395.7555 / 20 = 19.787775
    })
    assert.equal(rules.productionCosts({ ...run, corrections: [] }).totalPaise, 43576n)
  })

  it('shows the use after every correction, and checks it against the cost', async () => {
    const [, run] = await loadRuns()
    const details = ok(await service.fetchProductionDetails(fakeClient(productionTables()).client, B, run))
    assert.deepEqual(details.materials.map((m) => [m.productId, m.expectedMilli, m.actualMilli]), [['flour', 10_000n, 9_000n], ['salt', 10n, 10n]])
    assert.deepEqual(details.wastage.map((w) => [w.productId, w.quantityMilli, w.cost, w.reason]), [['flour', 500n, 2_000_000n, 'Spilled on the floor']])
    // The list was read before the second correction.
    const stale: ProductionRun = { ...run, corrections: run.corrections.slice(0, 1) }
    const result = await service.fetchProductionDetails(fakeClient(productionTables()).client, B, stale)
    assert.equal(result.ok, false)
  })

  it('every table and column used is in migrations 016 to 018 and limited to the business', async () => {
    const fake = fakeClient({ ...recipeTables(), ...productionTables() })
    ok(await service.fetchRecipes(fake.client, B))
    const [, run] = ok(await service.fetchProductionRuns(fake.client, B))
    ok(await service.fetchProductionDetails(fake.client, B, run))
    const columns = [...fake.selects.flatMap((s) => s.columns.map((c) => [s.table, c])), ...fake.used.map((u) => [u.table, u.column])]
    assert.equal(new Set(columns.map(([table]) => table)).size, 8)
    for (const [table, column] of columns) {
      const body = new RegExp(`CREATE TABLE public\\.${table} \\(([\\s\\S]*?)\\n\\);`).exec(SQL)?.[1]
      assert.ok(body, table)
      const added = [...SQL.matchAll(new RegExp(`ALTER TABLE public\\.${table}\\b[^;]*;`, 'g'))].map((m) => m[0]).join('\n')
      assert.ok(new RegExp(`^  ${column} `, 'm').test(body) || new RegExp(`ADD COLUMN ${column}\\b`).test(added), `${table}.${column}`)
      assert.ok(fake.used.some((u) => u.table === table && u.column === 'business_id' && u.value === B), table)
    }
  })
})

describe('corrections and reversals', () => {
  const details = {
    materials: [
      { productId: 'flour', expectedMilli: 10_000n, actualMilli: 9_000n, unit: 'kg', unitCostPaise: 4000n },
      { productId: 'salt', expectedMilli: 10n, actualMilli: 10n, unit: 'kg', unitCostPaise: 2555n },
    ],
    wastage: [],
  }

  it('sends only the changed materials, as the right total, with a reason', async () => {
    const payload = ok(rules.checkCorrection('p1', details, { actual: { flour: '9.5', salt: '0.010' }, reason: ' Counted again ' }))
    const { client, calls } = fakeClient({}, { data: { correction_number: 3, total_cost_after: 415.7555 } })
    assert.deepEqual(ok(await service.correctProduction(client, 'key-2', payload)), { number: 3, totalCost: 41_575_550n })
    assert.deepEqual(calls, [{
      name: 'correct_production',
      args: { p_idempotency_key: 'key-2', p_production_run_id: 'p1', p_actual_materials: [{ product_id: 'flour', quantity: '9.500' }], p_reason: 'Counted again' },
    }])
  })

  it('refuses a correction without a change, amount or reason', () => {
    const errors = (actual: Record<string, string>, reason = 'Counted again') => {
      const result = rules.checkCorrection('p1', details, { actual, reason })
      return result.ok ? [] : Object.keys(result.errors)
    }
    assert.deepEqual(errors({}), ['form'])
    assert.deepEqual(errors({ flour: '9' }), ['form'])
    assert.deepEqual(errors({ flour: '0' }), ['actual-flour'])
    assert.deepEqual(errors({ flour: '8' }, 'no'), ['reason'])
  })

  it('reverses one production with a reason', async () => {
    const { client, calls } = fakeClient({}, { data: { production_reversal_id: 'v1', production_run_id: 'p1', products: [], replayed: false } })
    assert.deepEqual(ok(await service.reverseProduction(client, 'key-3', 'p1', 'Wrong product')), { reversalId: 'v1' })
    assert.deepEqual(calls, [{ name: 'reverse_production', args: { p_idempotency_key: 'key-3', p_production_run_id: 'p1', p_reason: 'Wrong product' } }])
    assert.equal(rules.checkProductionReason(' four ').ok, false)
    assert.equal(rules.checkProductionReason('12345').ok, true)
    assert.equal(rules.checkProductionReason('x'.repeat(301)).ok, false)
  })

  it('calls the database functions with the parameters they have', async () => {
    const { client, calls } = fakeClient({}, { data: {} })
    await service.saveRecipe(client, { productId: 'x', outputMilli: 1n, materials: [] })
    await service.recordProduction(client, 'k', { recipeId: 'r', quantityMilli: 1n, actual: [], wastage: [], extraCostPaise: 0n, note: null })
    await service.correctProduction(client, 'k', { runId: 'p', actual: [], reason: 'r' })
    await service.reverseProduction(client, 'k', 'p', 'r')
    for (const { name, args } of calls) {
      const list = new RegExp(`CREATE FUNCTION public\\.${name}\\(([\\s\\S]*?)\\n\\)`).exec(SQL)?.[1] ?? assert.fail(name)
      assert.deepEqual(Object.keys(args), [...list.matchAll(/^\s+(p_\w+)/gm)].map((m) => m[1]), name)
    }
  })
})

describe('production errors', () => {
  const attempt = async (answer: Parameters<typeof fakeClient>[1]) => {
    const result = await service.reverseProduction(fakeClient({}, answer).client, 'k', 'p1', 'Wrong product')
    return result.ok ? assert.fail('saved') : result.error
  }

  it('shows the sentence of a refusal, and reloads when the screen may be out of date', async () => {
    const message = 'Not enough material. Flour: needs 10 kg, has 4'
    assert.deepEqual(await attempt({ error: { code: '22023', hint: 'insufficient_materials', message } }), { kind: 'state_conflict', message })
    assert.deepEqual(await attempt({ error: { code: '22023', message: 'A reason of 5 to 300 characters is required.' } }), {
      kind: 'validation', message: 'A reason of 5 to 300 characters is required.',
    })
  })

  it('knows every hint of the production functions', () => {
    const hints = new Set([...SQL.matchAll(/HINT = '([a-z_]+)'/g)].map((m) => m[1]))
    for (const hint of ['already_reversed', 'cost_changed', 'finished_goods_used', 'insufficient_materials', 'nothing_to_correct', 'recipe_outdated']) {
      assert.ok(hints.delete(hint), hint)
      assert.equal(service.mapProductionError({ code: '22023', hint, message: 'Text.' }, 400, 'write').kind, 'state_conflict')
    }
    assert.ok(hints.delete('idempotency_key_conflict'))
    assert.deepEqual([...hints], [])
    assert.equal(service.mapProductionError({ code: '22023', hint: 'idempotency_key_conflict', message: 'x' }, 400, 'write').kind, 'already_submitted')
  })

  it('never calls a lost or unreadable answer a failure: it may have been saved', async () => {
    for (const answer of [new Error('Failed to fetch'), { error: { message: 'Failed to fetch', code: '' }, status: 0 }, { data: {} }, { error: { code: '08006', message: 'x' } }]) {
      const error = await attempt(answer)
      assert.equal(error.kind, 'unconfirmed')
      assert.match(error.message, /will not be saved twice/)
    }
  })

  it('shows no other server text', async () => {
    for (const [code, kind] of [['55P03', 'busy'], ['42501', 'access_denied'], ['PGRST202', 'not_installed'], ['PGRST301', 'session'], ['23514', 'validation'], ['XX000', 'unknown']]) {
      const error = await attempt({ error: { code, message: 'secret detail' } })
      assert.equal(error.kind, kind, code)
      assert.ok(!error.message.includes('secret'), code)
    }
    assert.equal((await service.reverseProduction(null, 'k', 'p', 'r')).ok, false)
  })
})

describe('production page wiring', () => {
  it('has one route inside the retailer guard and business setup, and one item in the retailer menu', () => {
    const app = read('src/App.tsx')
    const route = app.indexOf('path="/production"')
    assert.ok(route > app.indexOf('<RequireBusinessSetup') && route < app.indexOf("allowedRoles={['investor']}"))
    assert.equal(app.split('path="/production"').length, 2)
    const nav = read('src/data/navigation.ts')
    assert.equal(nav.split("to: '/production'").length, 2)
    assert.ok(nav.indexOf("to: '/production'") < nav.indexOf('INVESTOR_NAV_ITEMS'))
  })
})
