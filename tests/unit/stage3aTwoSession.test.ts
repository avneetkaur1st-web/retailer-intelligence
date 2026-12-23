// Offline tests of the Stage 3A two-session scripts. A stand-in replaces every
// database session; nothing connects.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { alwaysTrue, buildCases, idPrefix, idsFor, installedSql, LOCKING_FUNCTIONS, unusedIdsSql } from '../../supabase/tests/stage3a/two_session/cases.ts'
import { CONFIRM_FLAG, findUnusedRunTag, main, newRunTag, runCase, type OpenSession } from '../../supabase/tests/stage3a/two_session/run.ts'
import { buildReportCases } from '../../supabase/tests/stage3c/two_session/cases_019.ts'

const TAG = '0123456789abcdef'
const cases = buildCases(TAG)
const find = (name: string) => cases.find((c) => c.test.name === name)!

/** A small stand-in for the database: calls that meet a lock wait until it is released. */
function standIn(options: { blocked?: boolean; finalCheck?: string; installed?: string; probeLocked?: boolean; silent?: boolean; unused?: string[]; setup?: string | null } = {}) {
  const log: string[] = []
  const writes: string[] = []
  const unused = [...(options.unused ?? [])]
  let pid = 0
  let release: () => void = () => undefined
  const released = new Promise<void>((resolve) => { release = resolve })
  const open: OpenSession = async (label) => {
    pid += 1
    return {
      pid,
      async queryReadOnly(sql) {
        if (sql.includes('pg_blocking_pids')) {
          log.push('blocked?')
          return [options.blocked === false ? 'f' : 't']
        }
        if (sql.includes('to_regprocedure')) return [options.installed ?? 't']
        if (sql.startsWith('SELECT NOT (')) {
          log.push('unused?')
          return [unused.shift() ?? 't']
        }
        log.push('final check')
        return [options.finalCheck ?? 't']
      },
      async execWrite(sql) {
        writes.push(sql)
        if (label === 'setup' && options.setup !== undefined) {
          return { ok: false, sqlstate: options.setup, hint: null, message: 'refused', exitCode: 3 }
        }
        const step = sql === 'COMMIT;' || sql === 'ROLLBACK;' ? sql : 'sql'
        log.push(`${label}: ${step}`)
        if (step !== 'sql') release()
        if (label === 'probe') return options.probeLocked ? { ok: false, sqlstate: '55P03', hint: null, message: 'locked', exitCode: 3 } : { ok: true, lines: ['product-free'] }
        if (label === 'second') await released
        const asks = /SELECT '(replayed|conflict)='/.exec(sql)
        if (label === 'second' && asks && !options.silent) return { ok: true, lines: [`${asks[1]}=true`] }
        return { ok: true, lines: [] }
      },
      async close() { log.push(`${label}: close`) },
    }
  }
  return { open, log, writes }
}

describe('Stage 3A two-session cases', () => {
  it('cover every locking function in both orders and with a lock timeout', () => {
    const names = cases.map((c) => c.test.name)
    assert.equal(new Set(names).size, names.length)
    assert.equal(cases.length, 26 + 3 * Object.keys(LOCKING_FUNCTIONS).length)
    for (const fn of Object.keys(LOCKING_FUNCTIONS)) {
      assert.ok(names.includes(`account deletion first, ${fn} second`))
      assert.ok(names.includes(`${fn} first, account deletion second`))
      assert.ok(names.includes(`${fn} gives up after 5 seconds`))
    }
  })

  it('excludes the private legacy import from application-callable concurrency cases', () => {
    assert.ok('import_inventory_batch_v2' in LOCKING_FUNCTIONS)
    assert.ok(!('import_inventory_batch' in LOCKING_FUNCTIONS))
    assert.doesNotMatch(JSON.stringify(cases), /public\.import_inventory_batch\(/)
  })

  it('give every case its own ids, in a namespace of its own', () => {
    const all = cases.flatMap((c) => Object.values(c.ids))
    assert.equal(new Set(all).size, all.length)
    for (const id of all) assert.match(id, /^9a1e3a02-0123-4456-8789-abcdef[0-9a-f]{6}$/)
    assert.throws(() => idsFor("x'; --", 1))
    assert.throws(() => idsFor('abcd', 1))
    assert.throws(() => idsFor(TAG, 0))
    assert.throws(() => idsFor(TAG, 0x1000))
  })

  it('never switch a trigger off or delete history', () => {
    const sql = JSON.stringify(cases)
    assert.doesNotMatch(sql, /DISABLE TRIGGER|session_replication_role|TRUNCATE|DELETE FROM public/i)
  })

  it('change reorders only through the functions', () => {
    for (const profile of ['3a', 'combined'] as const) {
      const sql = JSON.stringify(buildCases(TAG, profile))
      assert.doesNotMatch(sql, /(INSERT INTO|UPDATE) public\.reorder_queue_items/)
      for (const fn of ['queue', 'amend', 'transition']) assert.ok(sql.includes(`public.${fn}_reorder_item(`), fn)
    }
  })
})

describe('Stage 3A two-session runner', () => {
  it('refuses to run without the exact confirmation and opens no session', async () => {
    const open: OpenSession = () => { throw new Error('must not connect') }
    for (const args of [[], ['run'], ['run', '--yes'], ['run', CONFIRM_FLAG, 'x'], ['plan', 'x']]) {
      assert.equal(await main(args, { open, log: () => undefined }), 2)
    }
    assert.equal(await main(['plan'], { open, log: () => undefined }), 0)
  })

  it('writes nothing when 013 to 015 are not installed', async () => {
    const db = standIn({ installed: 'f' })
    assert.equal(await main(['run', CONFIRM_FLAG], { open: db.open, log: () => undefined }), 2)
    assert.deepEqual(db.log, ['check: close'])
  })

  it('commits the first call only after the second one is seen waiting', async () => {
    const { ids, test } = find('same stock adjustment twice')
    const db = standIn()
    await runCase(db.open, ids, test)
    const steps = db.log.filter((l) => /^(first|second|blocked)/.test(l) && !l.endsWith('close'))
    assert.deepEqual(steps, ['first: sql', 'second: sql', 'blocked?', 'first: COMMIT;'])
    assert.deepEqual(db.log.slice(-2), ['cleanup: sql', 'cleanup: close'])
  })

  it('opens the gate only after both calls are seen waiting', async () => {
    const { ids, test } = find('adjust_inventory_stock first, account deletion second')
    const db = standIn()
    await runCase(db.open, ids, test)
    const steps = db.log.filter((l) => /^(gate|first|second|blocked)/.test(l) && !l.endsWith('close'))
    assert.deepEqual(steps, ['gate: sql', 'first: sql', 'blocked?', 'second: sql', 'blocked?', 'gate: ROLLBACK;'])
  })

  it('fails when an expected refusal does not happen, and still deletes the test user', async () => {
    const { ids, test } = find('same key, stock of two products')
    const db = standIn()
    await assert.rejects(runCase(db.open, ids, test), /should have failed with 22023/)
    assert.deepEqual(db.log.slice(-2), ['cleanup: sql', 'cleanup: close'])
  })

  it('fails when a late change does not report a conflict', async () => {
    const { ids, test } = find('receipt first, amending second')
    await runCase(standIn().open, ids, test)
    await assert.rejects(runCase(standIn({ silent: true }).open, ids, test), /did not print conflict=true/)
  })

  it('holds the reorder, not the product, for functions that lock only the reorder', async () => {
    for (const fn of Object.keys(LOCKING_FUNCTIONS)) {
      const { ids, test } = find(`${fn} first, account deletion second`)
      const db = standIn()
      await runCase(db.open, ids, test)
      const held = db.writes.find((sql) => sql.includes("SELECT 'locked'"))!
      const table = fn === 'amend_reorder_item' || fn === 'transition_reorder_item' ? 'reorder_queue_items' : 'products'
      assert.ok(held.includes(`FROM public.${table} `), fn)
    }
  })

  it('fails when a final check is false', async () => {
    const { ids, test } = find('two different stock adjustments')
    await assert.rejects(runCase(standIn({ finalCheck: 'f' }).open, ids, test), /should be true at the end/)
  })

  it('deletes nothing when the database refused to create the shop', async () => {
    const { ids, test } = find('same stock adjustment twice')
    const refused = standIn({ setup: '23505' })
    await assert.rejects(runCase(refused.open, ids, test), /was not created/)
    assert.ok(!refused.log.some((l) => l.startsWith('cleanup')))
    // No answer at all: the shop may exist, so its user is deleted.
    const lost = standIn({ setup: null })
    await assert.rejects(runCase(lost.open, ids, test), /was not created/)
    assert.ok(lost.log.includes('cleanup: sql'))
  })
})

describe('Stage 3A run ids', () => {
  it('have 64 random bits and all of them reach the ids', () => {
    const tags = Array.from({ length: 200 }, newRunTag)
    assert.equal(new Set(tags).size, tags.length)
    for (const tag of tags) {
      assert.match(tag, /^[0-9a-f]{16}$/)
      const p = idPrefix(tag).split('-')
      assert.equal(p[1] + p[2].slice(1) + p[3].slice(1) + p[4], tag)
    }
  })

  it('are checked in every table that a run writes ids to', () => {
    const sql = unusedIdsSql(TAG)
    for (const table of ['auth.users', 'public.profiles', 'public.businesses', 'public.products', 'public.reorder_queue_items', 'public.inventory_movements', 'public.inventory_import_batches', 'public.product_cost_changes', 'public.stock_receipts', 'public.sales']) {
      assert.ok(sql.includes(`FROM ${table} AS t`), table)
    }
    assert.ok(sql.includes(`LIKE '${idPrefix(TAG)}%'`))
  })

  it('are replaced after a collision, and every later write uses the new ones', async () => {
    const tags = ['1'.repeat(16), '2'.repeat(16)]
    const db = standIn({ unused: ['f', 't'], finalCheck: 'f' })
    // The false final check stops the run after its first case.
    assert.equal(await main(['run', CONFIRM_FLAG], { open: db.open, log: () => undefined, nextTag: () => tags.shift()! }), 1)
    assert.equal(db.log.filter((l) => l === 'unused?').length, 2)
    const text = db.writes.join()
    assert.ok(text.includes(idPrefix('2'.repeat(16))))
    assert.ok(!text.includes(idPrefix('1'.repeat(16))))
  })

  it('stop the run before any write when they cannot be confirmed as unused', async () => {
    for (const unused of [Array(9).fill('f'), [''], ['error']]) {
      const db = standIn({ unused })
      assert.equal(await main(['run', CONFIRM_FLAG], { open: db.open, log: () => undefined }), 2)
      assert.deepEqual(db.writes, [])
    }
    const db = standIn({ unused: Array(9).fill('f') })
    await assert.rejects(findUnusedRunTag(await db.open('check'), newRunTag), /5 attempts/)
  })
})


describe('Isolated 013–014 profile (offline contracts only)', () => {
  const only = buildCases(TAG, '3a')
  const findOnly = (name: string) => only.find((c) => c.test.name === name)!
  it('generates legacy cases and no queries against Stage 3B objects', () => {
    const sql = JSON.stringify([only, alwaysTrue(only[0].ids, '3a'), unusedIdsSql(TAG, '3a')])
    assert.doesNotMatch(sql, /public\.stock_receipts|public\.receive_reorder_item_v2\(|public\.record_stock_receipt\(|q\.received_quantity/)
    assert.match(sql, /public\.receive_reorder_item\(/)
    assert.ok(findOnly('legacy receipt owns reorder before waiting on product'))
    assert.ok(findOnly('same import key with conflicting payload'))
    assert.match(installedSql('3a'), /to_regclass\('public.stock_receipts'\) IS NULL/)
    assert.match(installedSql('combined'), /to_regclass\('public.stock_receipts'\) IS NOT NULL/)
  })
  it('probes the product while the legacy receipt waits on the reorder', async () => {
    const { ids, test } = findOnly('legacy receipt waits on reorder without owning product')
    const db = standIn()
    await runCase(db.open, ids, test, '3a')
    const steps = db.log.filter((l) => /^(gate|first|probe|blocked)/.test(l) && !l.endsWith('close'))
    assert.deepEqual(steps, ['gate: sql', 'first: sql', 'blocked?', 'probe: sql', 'gate: ROLLBACK;'])
    assert.ok(db.writes.some((sql) => sql.includes('FOR UPDATE NOWAIT')))
    await assert.rejects(runCase(standIn({ probeLocked: true }).open, ids, test, '3a'), /locked the product before acquiring the reorder/)
  })
  it('requires the exact 3a confirmation and refuses an incompatible schema', async () => {
    const open: OpenSession = () => { throw new Error('must not connect') }
    assert.equal(await main(['plan-3a'], { open, log: () => undefined }), 0)
    assert.equal(await main(['run-3a'], { open, log: () => undefined }), 2)
    const db = standIn({ installed: 'f' })
    assert.equal(await main(['run-3a', CONFIRM_FLAG], { open: db.open, log: () => undefined }), 2)
    assert.deepEqual(db.writes, [])
  })
  it('migration 013 source locks profile, business, reorder and product in order before delegating', () => {
    const migration = readFileSync(new URL('../../supabase/migrations/013_stage3a_inventory_hardening.sql', import.meta.url), 'utf8')
    const body = migration.split('CREATE OR REPLACE FUNCTION public.receive_reorder_item(')[1].split('$$;')[0]
    const order = ['FROM public.profiles AS pr', 'FOR SHARE OF b', 'FOR UPDATE OF r', "IF v_reorder.status <> 'ordered'", 'FOR UPDATE OF p', 'public.adjust_inventory_stock(', 'UPDATE public.reorder_queue_items']
    let prev = -1
    for (const check of order) {
      const pos = body.indexOf(check)
      assert.ok(pos > prev, `${check} must follow the previous lock or validation`)
      prev = pos
    }
    assert.match(body, /SET lock_timeout = '5s'/)
  })
})

describe('Profit Report V2 cases (offline contracts only)', () => {
  const reports = buildReportCases(TAG)
  const findReport = (name: string) => reports.find((c) => c.test.name === name)!
  const steps = (log: string[]) => log.filter((l) => /^(first|second|blocked)/.test(l) && !l.endsWith('close'))
  it('have their own names and ids, and never switch a trigger off or write a number', () => {
    assert.equal(new Set(reports.map((c) => c.test.name)).size, reports.length)
    assert.equal(new Set(reports.flatMap((c) => Object.values(c.ids))).size, reports.length * Object.keys(reports[0].ids).length)
    const sql = JSON.stringify(reports)
    assert.doesNotMatch(sql, /DISABLE TRIGGER|session_replication_role|TRUNCATE|DELETE FROM public/i)
    assert.doesNotMatch(sql, /(INSERT INTO|UPDATE) public\.production_/)
  })
  it('roll the first call back only after the second one is seen waiting', async () => {
    const { ids, test } = findReport('a production is undone, the waiting one gets its number')
    const db = standIn()
    await runCase(db.open, ids, test)
    assert.deepEqual(steps(db.log), ['first: sql', 'second: sql', 'blocked?', 'first: ROLLBACK;'])
  })
  it('fail when productions without a shared product do not wait for each other', { timeout: 10_000 }, async () => {
    const { ids, test } = findReport('two more productions, no shared product')
    await assert.rejects(runCase(standIn({ blocked: false }).open, ids, test), /was never blocked as expected/)
  })
  it('commit the first call only after the report has answered', async () => {
    const { ids, test } = findReport('report during an unsaved production')
    // Answers at once, unlike the stand-in above, whose second session always waits.
    const log: string[] = []
    const open: OpenSession = async (label) => ({
      pid: 1,
      async queryReadOnly() { return ['t'] },
      async execWrite(sql) {
        log.push(`${label}: ${sql === 'COMMIT;' ? sql : 'sql'}`)
        return { ok: true, lines: label === 'second' ? ['report 0 1 0 140'] : [] }
      },
      async close() { log.push(`${label}: close`) },
    })
    await runCase(open, ids, test)
    assert.deepEqual(steps(log), ['first: sql', 'second: sql', 'first: COMMIT;'])
  })
  it('need 019, the exact confirmation and nothing else', async () => {
    const open: OpenSession = () => { throw new Error('must not connect') }
    assert.equal(await main(['plan-019'], { open, log: () => undefined }), 0)
    assert.equal(await main(['run-019'], { open, log: () => undefined }), 2)
    const db = standIn({ installed: 'f' })
    assert.equal(await main(['run-019', CONFIRM_FLAG], { open: db.open, log: () => undefined }), 2)
    assert.deepEqual(db.writes, [])
  })
})
