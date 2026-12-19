// Local simulation only. No CLI or default process launcher.
import { completeCase, isCase, catalogue, faults, type Fault } from './stage10Catalogue.ts'
import { model } from './stage10Model.ts'
import { barriers, Deadline, definition, known, type Probe } from './stage10Registry.ts'
import type { Access } from './stage10Journal.ts'
import type { WorkerEvent } from './stage10Lifecycle.ts'
export { MAX_STAGE10_WORKERS } from './stage10Registry.ts'
import { lstatSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  PSQL_INTERACTIVE_ARGS,
  VerifiedPsqlSession,
  type PsqlSpawnFn,
} from '../../stage9-phase7/psqlSession.ts'
import type { SafetyCheckResult, TimeoutBudgetConfig } from '../../stage9-phase7/safetyGuards.ts'
import {
  EXPECTED_SERVER_IDENTITY,
  FORBIDDEN_LIVE_PROJECT_REF,
  ISOLATED_PROJECT_REF,
  redactStage10Text,
  validateStage10PreConnection,
} from './stage10Guards.ts'

export const DEFAULT_STAGE10_PSQL_PATH = '/opt/homebrew/opt/libpq@17/bin/psql'
export const DEFAULT_STAGE10_IDENTITY_FILE = fileURLToPath(
  new URL('../../stage9/expected_server_identity.txt', import.meta.url),
)

export const STAGE10_APP_NAME = 'ri-stage10-concurrency'

const ALLOWED_HOSTS: ReadonlyArray<[string, string]> = [
  [`db.${ISOLATED_PROJECT_REF}.supabase.co`, 'postgres'],
]
const POOLER_HOST_RE = /^aws-[0-9]+-[a-z0-9-]+\.pooler\.supabase\.com$/

export interface Stage10RunnerConfig {
  /** libpq settings (PGHOST, PGUSER, ...). Validated before any process starts. */
  readonly env: Readonly<Record<string, string | undefined>>
  readonly timeouts: TimeoutBudgetConfig
  /** Must be exactly the isolated test project ref. */
  readonly confirmTestProjectRef: string
  readonly psqlPath?: string
  /** Read-only. Its value must equal the pinned identity whatever the path. */
  readonly identityFilePath?: string
  /** Local fake transport only. No default. */
  readonly spawnImpl?: PsqlSpawnFn
  readonly syntheticFault?: Fault
  readonly watchdogMs?: number
  readonly caseMs?: number
  readonly barrierMs?: number
  readonly journal?: { readonly access: Access, readonly trustedHead: string }
  readonly signal?: AbortSignal
}

export type Stage10CaseStatus = 'passed' | 'failed' | 'refused' | 'cancelled' | 'timed_out' | 'not_run'

export interface Stage10CaseResult {
  readonly name: string
  readonly status: Stage10CaseStatus
  /** Always redacted. */
  readonly detail: string
  readonly candidateHead?: string
  readonly evidence?: ReturnType<ReturnType<typeof model>['verify']>
}

export class Stage10GuardError extends Error {
  readonly reasons: readonly string[]

  constructor(reasons: readonly string[]) {
    super(redactStage10Text(`Stage 10 guard refused: ${reasons.join(' ')}`))
    this.name = 'Stage10GuardError'
    this.reasons = reasons.map((r) => redactStage10Text(r))
  }
}

function result(reasons: readonly string[]): SafetyCheckResult {
  return reasons.length === 0 ? { ok: true } : { ok: false, reasons }
}

/** The identity file is only read: regular file, not a symlink, pinned value. */
export function checkIdentityFile(path: string): SafetyCheckResult {
  const reasons: string[] = []
  try {
    const st = lstatSync(path)
    if (st.isSymbolicLink()) {
      reasons.push('Server identity file must not be a symlink.')
    } else if (!st.isFile()) {
      reasons.push('Server identity file must be a regular file.')
    } else {
      const first = (readFileSync(path, 'utf8').split(/\r?\n/)[0] ?? '').trim()
      if (!/^[0-9]{10,20}$/.test(first)) {
        reasons.push('Server identity is not pinned (expected a 10-20 digit system identifier).')
      } else if (first !== EXPECTED_SERVER_IDENTITY) {
        reasons.push('Server identity file does not match the Stage 10 pinned identity.')
      }
    }
  } catch {
    reasons.push('Server identity file is missing or unreadable.')
  }
  return result(reasons)
}

/**
 * Everything that must hold before ANY psql process may start. Called before
 * every connection, so each connection is held to the same protections.
 */
export function preflightStage10(config: Stage10RunnerConfig): SafetyCheckResult {
  const reasons: string[] = []
  if (typeof config.spawnImpl !== 'function') reasons.push('Local transport required.')
  const seconds=config.timeouts.connectTimeoutSeconds
  if (seconds<2 || (config.env.PGCONNECT_TIMEOUT!==undefined && config.env.PGCONNECT_TIMEOUT!==String(seconds)))
    reasons.push('Invalid connection timeout.')
  if (config.signal?.aborted) {
    reasons.push('Run was aborted before connecting.')
  }
  if (config.confirmTestProjectRef !== ISOLATED_PROJECT_REF) {
    reasons.push(`confirmTestProjectRef must be exactly ${ISOLATED_PROJECT_REF}.`)
  }
  const pre = validateStage10PreConnection(
    { env: config.env, timeouts: config.timeouts },
    config.psqlPath ?? DEFAULT_STAGE10_PSQL_PATH,
  )
  if (!pre.ok) reasons.push(...pre.reasons)
  const id = checkIdentityFile(config.identityFilePath ?? DEFAULT_STAGE10_IDENTITY_FILE)
  if (!id.ok) reasons.push(...id.reasons)
  return result(reasons.length ? ['Connection preflight refused.'] : [])
}

/**
 * Last gate, run at the moment a psql process would start (after Phase 7 has
 * scrubbed the environment): the command must be the validated psql path, the
 * arguments exactly Phase 7's interactive arguments, the target the test
 * project, no password variable, and no live ref anywhere. Sets the Stage 10
 * application name. Refuses by throwing; nothing is started.
 */
export function guardedSpawn(expectedPsqlPath: string, inner: PsqlSpawnFn, seconds = 15): PsqlSpawnFn {
  return (command, args, env) => {
    const reasons: string[] = []
    if (!Number.isInteger(seconds) || seconds<2 || seconds>30 ||
      (env.PGCONNECT_TIMEOUT!==undefined && env.PGCONNECT_TIMEOUT!==String(seconds)))
      reasons.push('Invalid connection timeout.')
    if (command !== expectedPsqlPath) reasons.push('psql command differs from the validated path.')
    if (args.length !== PSQL_INTERACTIVE_ARGS.length || args.some((a, i) => a !== PSQL_INTERACTIVE_ARGS[i])) {
      reasons.push('psql arguments differ from the approved interactive arguments.')
    }
    const host = env.PGHOST ?? ''
    const user = env.PGUSER ?? ''
    const direct = ALLOWED_HOSTS.some(([h, u]) => h === host && u === user)
    const pooler = POOLER_HOST_RE.test(host) && user === `postgres.${ISOLATED_PROJECT_REF}`
    if (!direct && !pooler) reasons.push('spawn target is not the isolated test project.')
    if (env.PGPORT !== '5432' || env.PGDATABASE !== 'postgres' || env.PGSSLMODE !== 'verify-full') {
      reasons.push('spawn port, database or TLS mode differs from the approved settings.')
    }
    for (const key of Object.keys(env)) {
      if (!key.startsWith('PG')) reasons.push(`unexpected variable ${key} in the psql environment.`)
      if (key === 'PGPASSWORD' || key === 'PGHOSTADDR' || key === 'PGSERVICE' || key === 'PGOPTIONS') {
        reasons.push(`${key} must not reach psql.`)
      }
    }
    const everything = [command, ...args, ...Object.values(env)].join('\n').toLowerCase()
    if (everything.includes(FORBIDDEN_LIVE_PROJECT_REF)) reasons.push('live project ref reached the spawn gate.')
    if (reasons.length > 0) throw new Stage10GuardError(['Spawn validation failed.'])
    try {
      return inner(command, args, { ...env, PGCONNECT_TIMEOUT:String(seconds), PGAPPNAME: STAGE10_APP_NAME })
    } catch { throw new Stage10GuardError(['Spawn failed.']) }
  }
}

function dataLines(lines: readonly string[]): string[] {
  return lines.map((l) => l.trim()).filter((l) => l !== '' && l !== 'SET')
}

/**
 * Opens ONE connection: Stage 10 preflight, then Phase 7's verified session
 * (identity + postgres role gate), then the Stage 10 per-connection checks.
 * On any failure the psql process is terminated and a Stage10GuardError thrown.
 */
async function openStage10Session(config: Stage10RunnerConfig, label: string): Promise<VerifiedPsqlSession> {
  const pre = preflightStage10(config)
  if (!pre.ok) throw new Stage10GuardError(pre.reasons)

  const psqlPath = config.psqlPath ?? DEFAULT_STAGE10_PSQL_PATH
  let session: VerifiedPsqlSession
  try {
    session = await VerifiedPsqlSession.open({
      postgresEnv: {...config.env, PGCONNECT_TIMEOUT:String(config.timeouts.connectTimeoutSeconds)},
      psqlPath,
      spawnImpl: guardedSpawn(psqlPath, config.spawnImpl!,config.timeouts.connectTimeoutSeconds),
      signal: config.signal,
      label,
    })
  } catch {
    throw new Stage10GuardError(['Connection verification failed.'])
  }

  try {
    if (!session.isIdentityVerified) {
      throw new Error('identity gate did not complete')
    }
    const check = dataLines(
      await session.queryReadOnly(
        "SELECT pg_catalog.current_database() || '|' || pg_catalog.current_setting('transaction_read_only')",
        config.signal,
      ),
    )
    if (check.length !== 1 || check[0] !== 'postgres|on') {
      throw new Error('connected database must be postgres with a read-only default session')
    }
    const t = config.timeouts
    await session.queryReadOnly(
      [
        `SET statement_timeout = ${Math.trunc(t.statementTimeoutMs)}`,
        `SET lock_timeout = ${Math.trunc(t.lockTimeoutMs)}`,
        `SET idle_in_transaction_session_timeout = ${Math.trunc(t.idleInTransactionSessionTimeoutMs)}`,
      ].join(';\n'),
      config.signal,
    )
    return session
  } catch {
    await session.terminateAndWait()
    throw new Stage10GuardError(['Connection verification failed.'])
  }
}

type Worker = { worker:number, session?:VerifiedPsqlSession, pid:number, started:string }
type Status = Stage10CaseStatus
const refusal = () => new Stage10GuardError(['Evidence refused.'])
const backend = "pg_catalog.trunc(extract(epoch from backend_start)*1000000)::bigint::text"
async function sample(session:VerifiedPsqlSession, query:string, signal:AbortSignal) {
  signal.throwIfAborted()
  const lines=dataLines(await session.queryReadOnly(query,signal))
  if (lines.length!==1) throw refusal()
  return lines[0]
}
async function observe(observer:VerifiedPsqlSession,w:Worker,signal:AbortSignal) {
  if (!Number.isInteger(w.pid) || w.pid<=0 || w.pid===observer.pid) throw refusal()
  return sample(observer,
    "SELECT coalesce((SELECT "+backend+" FROM pg_catalog.pg_stat_activity WHERE pid = "+w.pid+"), 'absent')",signal)
}

async function simulate(config:Stage10RunnerConfig,name:Probe,deadline:number,
  journal:{access:Access, cursor:string}|undefined):Promise<Stage10CaseResult> {
  const spec=definition(name)
  const controller=new AbortController()
  const signal=controller.signal
  const end=Math.min(deadline,performance.now()+Math.min(config.caseMs??spec.timeoutMs,spec.timeoutMs))
  function stop(status:Status) { if (!signal.aborted) controller.abort(status) }
  function check() {
    if (performance.now()>=end) stop('timed_out')
    signal.throwIfAborted()
  }
  const cancel=()=>stop('cancelled')
  config.signal?.addEventListener('abort',cancel,{once:true})
  if (config.signal?.aborted) cancel()
  const timer=setTimeout(()=>stop('timed_out'),Math.max(1,end-performance.now()))
  const gates=barriers(spec.barriers,spec.workers,config.barrierMs??5000,signal)
  const workers:Worker[]=[]
  let observer:VerifiedPsqlSession|undefined
  let clean=true
  let ready=false
  let evidence:Stage10CaseResult['evidence']
  let rollbackVerified=true
  function note(w:Worker,action:WorkerEvent['action']) {
    if (!journal) return
    try {
      journal.cursor=journal.access.worker(journal.cursor,{
        probe:name,worker:w.worker,pid:w.pid,started:w.started,action,
      })
    } catch { clean=false; stop('refused'); throw refusal() }
  }
  async function open(label:string) {
    check()
    if (!preflightStage10(config).ok) throw refusal()
    const timeout=AbortSignal.timeout(config.timeouts.connectTimeoutSeconds*1000)
    try {
      return await openStage10Session({...config,signal:AbortSignal.any([timeout,signal])},label)
    } catch {
      if (timeout.aborted) stop('timed_out')
      throw refusal()
    }
  }
  try {
    check()
    if (isCase(name)) {
      // Never open a transport or publish synthetic backend evidence.
      ready=true
      const db=model(name,config.syntheticFault && faults[config.syntheticFault]===name?config.syntheticFault:undefined)
      try {
        await Promise.all(([1,2] as const).map(async worker=>{
          try {
            for(const [i,[actor]] of catalogue[name].steps.entries()) {
              check()
              if (actor===worker) db.step(worker)
              await gates.wait(spec.barriers[i],worker)
            }
          } catch(err) { stop(err instanceof Deadline?'timed_out':'failed') }
        }))
        check()
        gates.complete()
        evidence=db.verify()
      } finally { db.dispose() }
    } else {
      if (journal) {
        const saved=journal.access.read()
        if (!journal.access.canStart(journal.cursor,name) || saved.head!==journal.cursor || saved.snapshot.state!=='installed') throw refusal()
      }
      observer=await open('observer')
      for (let i=1;i<=spec.workers;i++) {
        check()
        const w:Worker={worker:i,pid:0,started:'0'}
        note(w,'starting')
        workers.push(w)
        w.session=await open('worker')
        const pid=w.session.pid
        if (!pid || workers.some(other=>other.pid===pid)) throw refusal()
        const stamp=await sample(w.session,
          'SELECT '+backend+' FROM pg_catalog.pg_stat_activity WHERE pid = pg_catalog.pg_backend_pid()',signal)
        if (!/^[1-9][0-9]{0,18}$/.test(stamp)) throw refusal()
        if (await observe(observer,{...w,pid},signal)!==stamp) throw refusal()
        w.pid=pid
        w.started=stamp
        note(w,'opened')
      }
      ready=true
      await Promise.all(workers.map(async w=>{
        try {
          check()
          await w.session!.queryReadOnly('BEGIN READ ONLY',signal)
          await gates.wait('ready',w.worker)
          check()
          if (await sample(w.session!,'SELECT pg_catalog.pg_backend_pid()::text',signal)!==String(w.pid))
            throw new Error('Probe mismatch')
          await gates.wait('finished',w.worker)
          check()
          note(w,'completed')
        } catch (err) {
          stop(err instanceof Deadline?'timed_out':err instanceof Stage10GuardError?'refused':'failed')
        }
      }))
      check()
      gates.complete()
    }
  } catch {
    stop(ready?'failed':'refused')
    if (!ready) clean=false
  } finally {
    gates.stop()
    // A separate cleanup budget survives cancellation. Phase 7 kills a process
    // aborted in flight. Only independent disappearance can confirm disconnect.
    const cleanup=AbortSignal.timeout(5000)
    await Promise.all(workers.map(async w=>{
      const s=w.session
      if (!s) return
      try {
        if (!s.isClosed) await s.queryReadOnly('ROLLBACK',cleanup)
        else if (!signal.aborted) rollbackVerified=false
        await s.close()
      } catch {
        if (!signal.aborted) rollbackVerified=false
        await s.terminateAndWait()
      }
      if (!s.isClosed) clean=false
    }))
    if (!rollbackVerified) clean=false
    for (const w of workers) {
      let gone:boolean
      try {
        gone=!!observer && !!w.session?.isClosed && w.pid>0 &&
          await observe(observer,w,cleanup)==='absent'
      } catch { gone=false }
      if (!gone) clean=false
      try {
        if (signal.aborted) note(w,'cancelled')
        note(w,gone && rollbackVerified?'closed':'unverified')
      } catch { clean=false }
    }
    if (observer) {
      await observer.close().catch(()=>observer!.terminateAndWait())
      if (!observer.isClosed) clean=false
    }
    clearTimeout(timer)
    config.signal?.removeEventListener('abort',cancel)
  }
  if (performance.now()>=end) stop('timed_out')
  const status:Status=signal.aborted?signal.reason:clean?'passed':'refused'
  if(isCase(name)) return status==='passed' && evidence
    ? {name,status,detail:'synthetic schedule verified',evidence}
    : {name,status,detail:'synthetic schedule stopped'}
  return {name,status,detail:clean?'closure verified':'closure or evidence unverified'}
}

let running=false
export async function runStage10Cases(config:Stage10RunnerConfig,ids:readonly string[]):Promise<Stage10CaseResult[]> {
  const names=Array.from(ids)
  const results:Stage10CaseResult[]=names.map(id=>({name:known(id)?id:'unknown',status:'not_run',detail:'not run'}))
  const bad=names.findIndex((id,i)=>!known(id)||names.indexOf(id)!==i ||
    isCase(id)!==isCase(names[0]) || (isCase(id) && (!completeCase(id,definition(id)) || !!config.journal)))
  const valid=(n:number)=>Number.isInteger(n)&&n>0&&n<=120000
  const budget=config.watchdogMs??60000
  const fault=config.syntheticFault
  const invalidFault=fault!==undefined && (typeof fault!=='string' || !Object.hasOwn(faults,fault) || !names.includes(faults[fault]))
  if (running || invalidFault || bad>=0 || !valid(budget) || !valid(config.caseMs??15000) ||
      !valid(config.barrierMs??5000) || (config.barrierMs??5000)>60000) {
    const i=Math.max(0,bad)
    if (results[i]) results[i]={name:results[i].name,status:'refused',detail:'invalid plan'}
    return results
  }
  running=true
  try {
    // Never overwrite the supplied external anchor with local evidence.
    const journal=config.journal ? {access:config.journal.access,cursor:config.journal.trustedHead} : undefined
    const end=performance.now()+budget
    for (const [i,id] of names.entries()) {
      if (!known(id)) break
      try {
        const result=await simulate(config,id,end,journal)
        results[i]=journal && result.status==='passed'
          ? {...result,candidateHead:journal.cursor} : result
      }
      catch { results[i]={name:id,status:'refused',detail:'orchestration refused'} }
      if (results[i].status!=='passed') break
    }
    return results
  } finally { running=false }
}
export async function runStage10Case(config:Stage10RunnerConfig,id:string) {
  return (await runStage10Cases(config,[id]))[0]
}

// No transport parameter or database configuration. Unregistered and adapter
// probe IDs are rejected as a whole before the schedule can start.
export function runSyntheticCases(ids:readonly string[],signal?:AbortSignal,syntheticFault?:Fault) {
  const plan=Array.from(ids)
  return runStage10Cases({
    signal,syntheticFault,env:{},confirmTestProjectRef:'',
    timeouts:{connectTimeoutSeconds:2,statementTimeoutMs:1000,lockTimeoutMs:1000,idleInTransactionSessionTimeoutMs:5000},
  },plan.map(id=>isCase(id)?id:'unknown'))
}
