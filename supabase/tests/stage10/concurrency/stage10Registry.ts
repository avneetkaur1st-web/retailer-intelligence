import { catalogue, isCase } from './stage10Catalogue.ts'
import { createStepBarrier } from '../../stage9-phase7/psqlSession.ts'

export const MAX_STAGE10_WORKERS = 8
export function validWorkers(n: number) {
  return Number.isInteger(n) && n >= 1 && n <= MAX_STAGE10_WORKERS
}
function probe(workers: number) {
  if (!validWorkers(workers)) throw new Error('Invalid worker count')
  return Object.freeze({workers, timeoutMs: 15000, fixtures:'none', cleanup:'rollback-close-observe',
    expected:'all participants acknowledged', barriers:Object.freeze(['ready','finished'])})
}
// Fixed local probes and transport-free synthetic schedules.
const registry = Object.freeze({
  ...catalogue,
  L01_single:probe(1), L02_pair:probe(2), L03_trio:probe(3), L08_limit:probe(8),
})
export type Probe = keyof typeof registry
export function known(id: unknown): id is Probe {
  return typeof id === 'string' && Object.hasOwn(registry,id)
}
export function adapterProbe(id: unknown): id is Exclude<Probe,keyof typeof catalogue> {
  return known(id) && !isCase(id)
}
export function definition(id: Probe) { return registry[id] }

export class Deadline extends Error {}
export function barriers(names: readonly string[], workers: number, ms: number, signal: AbortSignal) {
  if (!validWorkers(workers) || !names.length || new Set(names).size !== names.length ||
      !Number.isInteger(ms) || ms < 1 || ms > 60000 ||
      names.some(n=>!/^\w{1,32}$/.test(n))) throw new Error('Invalid barrier')
  const groups = new Map(names.map(name=>[name,{
    gate:createStepBarrier(workers), seen:new Set<number>(), cancel:new AbortController(),
    timer:undefined as NodeJS.Timeout | undefined, expired:false,
  }]))
  return {
    async wait(name:string, worker:number) {
      const g=groups.get(name)
      if (!g || !Number.isInteger(worker) || worker<1 || worker>workers || g.seen.has(worker))
        throw new Error('Invalid participant')
      g.seen.add(worker)
      if (!g.timer) g.timer=setTimeout(()=>{g.expired=true;g.cancel.abort()},ms)
      const combined=AbortSignal.any([signal,g.cancel.signal])
      try { await g.gate.arriveAndWait(combined); combined.throwIfAborted() }
      catch { if (g.expired) throw new Deadline(); throw new Error('Barrier cancelled') }
      finally { clearTimeout(g.timer) }
    },
    complete() {
      for (const g of groups.values()) if (g.seen.size!==workers || g.expired || signal.aborted || g.cancel.signal.aborted)
        throw new Error('Incomplete barrier')
    },
    stop() { for (const g of groups.values()) {clearTimeout(g.timer);g.cancel.abort()} },
  }
}
