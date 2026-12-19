// Offline protocol. No session factory, SQL, marker location or database transport.
import { isDeepStrictEqual as same } from 'node:util'
import { prepare, record, reconcile, removalPlan, migrationHash, manifestHash,
  type Session, type Journal } from './stage10Manifest.ts'

import { definition, adapterProbe, type Probe } from './stage10Registry.ts'

export type WorkerEvent = {
  probe: Probe, worker: number, pid: number, started: string,
  action: 'starting' | 'opened' | 'completed' | 'cancelled' | 'closed' | 'unverified'
}
type Receipt = NonNullable<Session['marker']>
type Base = Omit<Receipt, 'inventory'>
export type Phase = Journal['state']
export type Snapshot = Base & { state: Phase, inventory: string | null, observer: string, event?: WorkerEvent }
export type Evidence = {
  session: Session
  observer: string // fresh observation session UUID, never a connection string
  markers: unknown[]
  workersVerified: boolean
  insideInstall?: boolean
  committed?: boolean
  residue?: { run: string, baseline: string, objects: number, syntheticRows: number, independent: boolean }
}
const target = { project: 'wpqhaudrhvbulfejmvkk', system: '7719508020808222182',
  database: 'postgres', role: 'postgres', tls: 'verify-full' }
const next = { clear:'prepared', prepared:'recorded', recorded:'installed',
  installed:'removing', removing:'clear' } as const
export function check(ok: boolean): asserts ok {
  if (!ok) throw new Error('Stage 10 lifecycle refused')
}
const uuid = (v: string) => typeof v === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v)
const hash = (v: unknown) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)

// Rebuild from an allowlist. Never persist caller observations or arbitrary metadata.
function base(s: Base): Base {
  const { run, baseline, reference, extension } = s
  check(uuid(run) && hash(baseline) && hash(reference) && same(s.target,target) &&
    s.manifestHash === manifestHash && s.migrationHash === migrationHash)
  const ext = { schema:'extensions', name:'btree_gist', uuidGist:true, oid:extension.oid }
  check(same(ext,extension) && Number.isSafeInteger(ext.oid) && ext.oid > 0 && ext.oid <= 4294967295)
  return { run, baseline, reference, extension:ext, target:{...target}, migrationHash, manifestHash }
}

// A missing participant leaves no event to check individually. Require the
// entire registered cohort before accepting another probe or a clean inspection.
export function workersSettled(events: WorkerEvent[]) {
  return events.every(e => e.action !== 'cancelled' && e.action !== 'unverified' &&
    Array.from({length:definition(e.probe).workers},(_,i)=>i+1).every(worker =>
      events.some(x=>x.probe===e.probe && x.worker===worker && x.action==='closed')))
}

// Replay the same structural invariants for every historical entry.
export function validate(history: Snapshot[], current: Snapshot) {
  const prev = history.at(-1)
  const { state, inventory, observer } = current
  const event=current.event
  check(same(current,{ ...base(current), state, inventory, observer, ...(event ? {event} : {}) }) && uuid(observer))
  check(!history.some(e => e.observer === observer))
  if (event || state==='removing') {
    const events=history.filter(h=>h.run===current.run && h.event).map(h=>h.event!)
    if (event) {
      check(prev?.state==='installed' && state==='installed' && inventory===prev.inventory &&
        same(base(current),base(prev)))
      const {probe,worker,pid,started,action}=event
      check(same(event,{probe,worker,pid,started,action}) && adapterProbe(probe) &&
        Number.isInteger(worker) && worker>=1 && worker<=definition(probe).workers)
      const last=events.findLast(e=>e.probe===probe && e.worker===worker)
      if (action==='starting') {
        check(workersSettled(events.filter(e=>e.probe!==probe)))
        check(!last && pid===0 && started==='0' && !events.some(e=>e.action==='cancelled'||e.action==='unverified'))
      } else if (action==='opened') {
        check(!events.some(e=>e.action==='opened' && e.pid===pid && e.started===started))
        check(last?.action==='starting' && Number.isInteger(pid) && pid>0 && pid<=2147483647 &&
          typeof started==='string' && /^[1-9][0-9]{0,18}$/.test(started))
      } else {
        check(!!last && pid===last.pid && started===last.started)
        check((action==='completed' && last.action==='opened') ||
          (action==='cancelled' && (last.action==='starting'||last.action==='opened'||last.action==='completed')) ||
          ((action==='closed'||action==='unverified') && (last.action==='completed'||last.action==='cancelled') &&
            (action!=='closed'||pid>0)))
      }
      return
    }
    check(workersSettled(events))
  }
  check(state === (prev ? next[prev.state] : 'clear'))
  if (!prev || state === 'prepared') {
    check(inventory === null && !history.some(e => e.run === current.run))
    if (prev) check(same(base(current),{ ...base(prev), run:current.run }))
  } else {
    check(same(base(prev),base(current)) && hash(inventory))
    if (state !== 'recorded') check(prev.inventory === inventory)
  }
}

function receipt(s: Snapshot): Receipt {
  check(hash(s.inventory) && s.inventory !== null)
  return {...base(s), inventory:s.inventory}
}
function common(e: Evidence) {
  check(e.workersVerified === true && uuid(e.observer))
  base(e.session)
}
function absent(e: Evidence) {
  check(same(e.markers,[]) && e.session.marker === null)
}
function matching(s: Snapshot, e: Evidence) {
  const r = receipt(s)
  check(same(e.markers,[{ version:1, receipt:r }]) && same(e.session.marker,r))
  return r
}
function clean(e: Evidence) {
  absent(e)
  const s = e.session
  check(same(e.residue,{ run:s.run, baseline:s.baseline, objects:0, syntheticRows:0, independent:true }))
  prepare({state:'clear'},s)
}

// Reopening never promotes interrupted work. Even an exact match remains review-only.
export function inspect(s: Snapshot, e: Evidence) {
  common(e)
  check(same(base(s),base(e.session)))
  if (s.state === 'clear') {
    clean(e)
    return 'clean'
  }
  check(s.state !== 'prepared')
  const r = matching(s,e)
  return reconcile({state:s.state,receipt:r},e.session)
}

export function transition(history: Snapshot[], state: Phase, e: Evidence): Snapshot {
  common(e)
  const prev = history.at(-1)
  check(state === (prev ? next[prev.state] : 'clear'))
  const s = e.session
  let inventory: string | null = null
  if (state === 'clear' || state === 'prepared') {
    clean(e)
    if (prev && state === 'clear') {
      check(e.committed === true)
      inventory = receipt(prev).inventory
    }
  } else {
    check(!!prev)
    if (state === 'recorded') {
      absent(e)
      check(e.insideInstall === true)
      const j = record({state:'prepared', proof:base(prev)},s)
      check(j.state === 'recorded')
      inventory = j.receipt.inventory
    } else {
      const r = matching(prev,e)
      if (state === 'installed') {
        check(e.committed === true)
        reconcile({state:'recorded',receipt:r},s)
      } else {
        // Validate every live object. Never expose the returned plan to an executor.
        removalPlan({state:'installed',receipt:r},s)
      }
      inventory = r.inventory
    }
  }
  const result = {...base(s), state, inventory, observer:e.observer}
  validate(history,result)
  return result
}
