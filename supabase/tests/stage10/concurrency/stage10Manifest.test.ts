import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { manifestHash, migrationHash, prepare, readManifest, reconcile, record, removalPlan,
  type Session, type Journal } from './stage10Manifest.ts'

const file = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const hash = (s: string) => createHash('sha256').update(s).digest('hex')
const sql = file('../../../migrations/005_stage10_employees_payroll.sql')
const { objects } = readManifest()
const profile = objects.map(e => [hash('ddl/' + e.name), hash('edges/' + e.name)])
const clear: Journal = { state: 'clear' }
function baseline(): Session {
  return {
    run: '9a1e5100-0000-4000-8000-000000000001',
    target: { project: 'wpqhaudrhvbulfejmvkk', system: '7719508020808222182',
      database: 'postgres', role: 'postgres', tls: 'verify-full' },
    migrationHash, manifestHash, reference: hash(JSON.stringify(profile)), baseline: hash('protected'),
    extension: { schema: 'extensions', name: 'btree_gist', uuidGist: true, oid: 22 },
    locked: true, leaseHeld: true, complete: true, workers: [], unexpected: [],
    objects: [], rows: {}, marker: null,
  }
}
function installed() {
  const s = baseline()
  const pending = prepare(clear, s)
  s.objects = structuredClone(objects).map((e,i) => ({
    ...e, oid: i+100, definition: profile[i][0], closure: profile[i][1], childIdentities: hash(String(i)),
  }))
  for (const e of objects) if (e.kind === 'table') s.rows[e.name] = 0
  const captured = record(pending, s)
  assert.equal(captured.state, 'recorded')
  s.marker = structuredClone(captured.receipt)
  const j: Journal = { state: 'installed', receipt: captured.receipt }
  return { s, j, pending, captured }
}

test('exact CREATE inventory, source fingerprints, signatures and parents', () => {
  const declarations = [...sql.matchAll(/^CREATE (?:UNIQUE )?(TABLE|VIEW|INDEX|TRIGGER|POLICY|FUNCTION) (?:public\.)?(\w+)/gm)]
  assert.equal(declarations.length, 98)
  assert.equal(objects.length, declarations.length)
  const counts: Record<string,number> = {}
  const names = new Set([...readManifest().prerequisites, ...objects.map(e => e.name)])
  for (const [i,e] of objects.entries()) {
    const m = declarations[i]
    counts[e.kind] = (counts[e.kind] ?? 0) + 1
    assert.equal(e.kind, m[1].toLowerCase())
    assert.equal(e.name.split('(')[0], 'public.' + m[2])
    const section = sql.slice(m.index, declarations[i+1]?.index)
    const end = e.kind === 'function' ? /^\$fn\$;$/m : /;$/m
    const match = section.match(end)!
    const ddl = section.slice(0, match.index! + match[0].length)
    assert.equal(hash(ddl), e.sourceSha256, e.name)
    assert.equal(e.owner, 'postgres')
    if (e.kind === 'function') assert.ok(sql.includes('ALTER FUNCTION ' + e.name + ' OWNER TO postgres;'))
    if (['index','policy','trigger'].includes(e.kind)) assert.equal(e.parent, ddl.match(/ON (public\.\w+)/)![1])
    for (const d of e.dependencies) assert.ok(names.has(d))
    for (const fk of e.foreignKeys ?? []) assert.ok(ddl.replace(/\s+/g,' ').includes(fk))
  }
  assert.deepEqual(counts, { table:15, view:4, function:21, trigger:16, policy:14, index:28 })
  assert.equal(objects.flatMap(e => e.constraintIndexes ?? []).length, 61)
  assert.equal(objects.flatMap(e => e.foreignKeys ?? []).length, 50)
})
test('manifest modification fails and runner pins both files', () => {
  const bytes = file('../lib/stage10_object_manifest.json')
  assert.throws(() => readManifest(Buffer.from(bytes + ' ')), /manifest bytes/)
  const runner = file('../run_tests.sh')
  assert.ok(runner.includes('PIN_MANIFEST="' + hash(bytes) + '"'))
  const interlock = file('../teardown_005_test_only.sql')
  assert.ok(runner.includes('PIN_TEARDOWN="' + hash(interlock) + '"'))
  assert.doesNotMatch(interlock, /\b(drop|cascade|execute|delete|truncate)\b/i)
  assert.match(interlock, /RAISE EXCEPTION/)
})
test('only verified roots in reverse dependency order, preserving unrelated names', () => {
  const {s,j} = installed()
  assert.equal(reconcile(j,s), 'installed')
  const plan = removalPlan(j,s)
  assert.equal(plan.length,40)
  assert.ok(plan.every(e => e.behavior === 'RESTRICT'))
  const names = plan.map(e => e.name)
  for (const n of [...readManifest().prerequisites, 'public.anonymize_staff_on_business_archive',
    'public._stage10_other()', 'public.stage10_payroll_create()']) assert.ok(!names.includes(n))
  for (const e of objects.filter(e => e.kind === 'table')) {
    for (const d of e.dependencies) if (names.includes(d) && d !== e.name)
      assert.ok(names.indexOf(e.name) < names.indexOf(d))
  }
})
const mutations: Record<string, (s: Session) => void> = {
  project: s => { s.target.project = 'other' },
  system: s => { s.target.system = '0' },
  role: s => { s.target.role = 'other' },
  'missing run': s => { s.run = '' },
  'wrong run': s => { s.run = s.run.slice(0,-1)+'2' },
  'missing marker': s => { s.marker = null },
  'wrong marker': s => { s.marker!.run = '' },
  migration: s => { s.migrationHash = hash('other') },
  manifest: s => { s.manifestHash = hash('other') },
  baseline: s => { s.baseline = hash('drift') },
  'recreated extension': s => { s.extension.oid++ },
  'missing extension': s => { Reflect.deleteProperty(s,'extension') },
  'incompatible extension': s => { s.extension.uuidGist = false },
  'other schema': s => { s.extension.schema = 'public' },
  'unlocked snapshot': s => { s.locked = false },
  'missing lease': s => { s.leaseHeld = false },
  'incomplete scan': s => { s.complete = false },
  'active worker': s => { s.workers.push(111) },
  'new dependent': s => { s.unexpected.push('external view') },
  'new overload': s => { s.objects.push({...s.objects.find(e=>e.kind==='function')!,name:'public._stage10_begin(text)'}) },
  'changed signature': s => { s.objects.find(e=>e.kind==='function')!.name='public._stage10_begin(text)' },
  'same name replacement': s => { s.objects[0].oid = 991 },
  'duplicate oid': s => { s.objects[1].oid = s.objects[0].oid },
  'wrong owner': s => { s.objects[0].owner = 'other' },
  'trigger parent': s => { s.objects.find(e=>e.kind==='trigger')!.parent='public.businesses' },
  'dependency drift': s => { s.objects[0].dependencies.push('public.other') },
  'replaced child': s => { s.objects[0].childIdentities = hash('other') },
  'child drift': s => { s.objects[0].closure = hash('drift') },
  'definition drift': s => { s.objects[0].definition = hash('drift') },
  'missing object': s => { s.objects.pop() },
  'unexpected row': s => { s.rows['public.employees'] = 1 },
  'missing count': s => { delete s.rows['public.employees'] },
}
for (const [name, mutate] of Object.entries(mutations)) test('refuse before dispatch: '+name, () => {
  const {s,j} = installed()
  mutate(s)
  const sent: unknown[] = []
  assert.throws(() => sent.push(...removalPlan(j,s)), /Stage 10 refused/)
  assert.equal(sent.length,0)
})
test('no adoption of existing objects, absent extension or unreviewed definitions', () => {
  const {s,pending} = installed()
  assert.throws(() => prepare(clear,{...baseline(),objects:[s.objects[0]]}))
  const missing = baseline()
  Reflect.deleteProperty(missing,'extension')
  assert.throws(() => prepare(clear,missing))
  s.marker = null
  s.objects[0].definition = hash('unapproved')
  assert.throws(() => record(pending,s), /catalog profile/)
})
test('interruption requires review, no automatic retry or journal reset', () => {
  const {s,j,pending,captured} = installed()
  const removing: Journal = { ...j, state:'removing' }
  assert.equal(reconcile(clear,baseline()), 'clean')
  assert.equal(reconcile(pending,baseline()), 'review-clean-baseline')
  assert.equal(reconcile(captured,baseline()), 'review-clean-baseline')
  assert.equal(reconcile(removing,baseline()), 'review-clean-baseline')
  assert.throws(() => reconcile(j,baseline()))
  assert.throws(() => reconcile(clear,s))
  assert.throws(() => reconcile(pending,s))
  for (const state of [captured,removing]) assert.equal(reconcile(state,s),'review-interrupted')
  for (const state of [pending,captured,removing,clear]) assert.throws(() => removalPlan(state,s))
  for (const state of [pending,captured,removing,j]) assert.throws(() => prepare(state,baseline()))
})
