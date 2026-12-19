// Offline decision model only. No SQL transport or durable storage in this checkpoint.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual as same } from 'node:util'

export const manifestHash = '354937587b9e2f3a310c8686b39b7e87bf3999e6066f13def4277dfc557fc01c'
export const migrationHash = 'f5153eb9d421ef66bae4f3f6b4eaddcec755bd18b2c2d3abadb46b797796a53e'
const target = {
  project: 'wpqhaudrhvbulfejmvkk', system: '7719508020808222182',
  database: 'postgres', role: 'postgres', tls: 'verify-full',
}
const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
function requireProof(ok: boolean, reason: string): asserts ok {
  if (!ok) throw new Error('Stage 10 refused: ' + reason)
}
function validHash(value: string) {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
}

type Entry = {
  kind: 'table' | 'view' | 'function' | 'trigger' | 'policy' | 'index'
  name: string
  owner: string
  sourceSha256: string
  parent?: string
  dependencies: string[]
  constraintIndexes?: string[]
  foreignKeys?: string[]
}
export function readManifest(bytes = readFileSync(new URL('../lib/stage10_object_manifest.json', import.meta.url))) {
  requireProof(digest(bytes) === manifestHash, 'manifest bytes')
  const data = JSON.parse(bytes.toString('utf8')) as {
    migrationSha256: string, prerequisites: string[], objects: Entry[]
  }
  requireProof(data.migrationSha256 === migrationHash &&
    digest(readFileSync(new URL('../../../migrations/005_stage10_employees_payroll.sql', import.meta.url))) === migrationHash,
  'migration bytes')
  return data
}

// The future catalog reader must normalize entries into manifest order, including
// all collisions and overloads. Definition and closure are catalog fingerprints,
// distinct from the migration source digest. Never accept a caller's SQL name.
export type Observation = Entry & {
  oid: number
  definition: string
  closure: string
  childIdentities: string
}
type Proof = {
  run: string
  target: typeof target
  migrationHash: string
  manifestHash: string
  reference: string
  baseline: string
  extension: { schema: string, name: string, uuidGist: boolean, oid: number }
}
type Receipt = Proof & { inventory: string }
export type Session = Proof & {
  leaseHeld: boolean
  locked: boolean
  complete: boolean
  workers: number[]
  unexpected: string[]
  objects: Observation[]
  rows: Record<string, number>
  marker: Receipt | null
}
export type Journal =
  | { state: 'clear' }
  | { state: 'prepared', proof: Proof }
  | { state: 'recorded' | 'installed' | 'removing', receipt: Receipt }

function proof(s: Session): Proof {
  readManifest()
  requireProof(s.leaseHeld === true && s.locked === true && s.complete === true, 'incomplete locked snapshot')
  requireProof(same(s.workers, []) && same(s.unexpected, []), 'workers or unclassified dependencies')
  requireProof(same(s.target, target), 'target')
  requireProof(typeof s.run === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(s.run), 'run ID')
  requireProof(validHash(s.reference) && validHash(s.baseline) && s.migrationHash === migrationHash && s.manifestHash === manifestHash,
    'baseline or pin')
  const ext = s.extension
  requireProof(ext?.schema === 'extensions' && ext.name === 'btree_gist' && ext.uuidGist === true &&
    Number.isSafeInteger(ext.oid) && ext.oid > 0, 'extension prerequisite')
  return structuredClone({ target, run: s.run, migrationHash, manifestHash, reference: s.reference, baseline: s.baseline, extension: ext })
}

function empty(s: Session) {
  return s.marker === null && same(s.objects, []) && same(s.rows, {})
}
export function prepare(j: Journal, s: Session): Journal {
  requireProof(same(j, { state: 'clear' }) && empty(s), 'unresolved installation or name collision')
  return { state: 'prepared', proof: proof(s) }
}

function fingerprint(s: Session): Receipt {
  const base = proof(s)
  const expected = readManifest().objects
  const addresses = new Set<string>()
  requireProof(Array.isArray(s.objects) && s.objects.length === expected.length, 'catalog count')
  const records = expected.map((entry, i) => {
    const { oid, definition, closure, childIdentities, ...shape } = s.objects[i]
    const catalog = ['table','view','index'].includes(entry.kind) ? 'class' : entry.kind
    const key = catalog + '/' + oid
    requireProof(Number.isSafeInteger(oid) && oid > 0 && oid <= 4294967295 && !addresses.has(key), 'object identity')
    addresses.add(key)
    requireProof(same(shape, entry) && validHash(definition) && validHash(closure) && validHash(childIdentities), 'object shape or evidence')
    return [key, definition, closure, childIdentities]
  })
  // Independent, pre-reviewed OID-free canonical definition and dependency profile.
  const profile = records.map(([, definition, closure]) => [definition, closure])
  requireProof(digest(JSON.stringify(profile)) === base.reference, 'unapproved catalog profile')
  const zeros = Object.fromEntries(expected.filter(e => e.kind === 'table').map(e => [e.name, 0]))
  requireProof(same(s.rows, zeros), 'nonempty table or missing count')
  return { ...base, inventory: digest(JSON.stringify(records)) }
}

// Capture inside the installation transaction before publishing the marker.
// This state alone never permits removal, even if a COMMIT acknowledgement is lost.
export function record(j: Journal, s: Session): Journal {
  requireProof(j.state === 'prepared' && s.marker === null && same(j.proof, proof(s)), 'installation baseline')
  return { state: 'recorded', receipt: fingerprint(s) }
}

function verify(j: Journal, s: Session) {
  requireProof(j.state === 'recorded' || j.state === 'installed' || j.state === 'removing', 'missing receipt')
  requireProof(same(j.receipt, s.marker) && same(j.receipt, fingerprint(s)), 'journal, marker or catalog drift')
}

// Advisory classifications only. None clears a lease or advances a journal.
export function reconcile(j: Journal, s: Session) {
  const live = proof(s)
  if (j.state === 'clear') {
    requireProof(empty(s), 'orphan installation')
    return 'clean'
  }
  if (empty(s)) {
    requireProof(j.state === 'prepared' ? same(j.proof, live) :
      (j.state === 'recorded' || j.state === 'removing') &&
      validHash(j.receipt.inventory) && same(j.receipt, { ...live, inventory: j.receipt.inventory }),
    'unexpected absence or changed baseline')
    return 'review-clean-baseline'
  }
  verify(j, s)
  return j.state === 'installed' ? 'installed' : 'review-interrupted'
}

// Inert descriptors, never executable statements. Children disappear through
// their verified parents. Reverse creation order respects FK and helper order.
export function removalPlan(j: Journal, s: Session) {
  requireProof(j.state === 'installed', 'not an acknowledged installation')
  verify(j, s)
  const entries = readManifest().objects
  return Object.freeze(['view', 'table', 'function'].flatMap(kind =>
    entries.map((entry, i) => ({ ...entry, oid: s.objects[i].oid }))
      .filter(e => e.kind === kind).reverse()
      .map(e => Object.freeze({ kind: e.kind, name: e.name, oid: e.oid, behavior: 'RESTRICT' as const }))))
}
