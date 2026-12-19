import { spawn } from 'node:child_process'
import { fixture } from './stage10TestFixture.ts'
import { withJournal } from './stage10Journal.ts'
import { barriers, validWorkers, known } from './stage10Registry.ts'
// Local-only safety tests for stage10Runner.ts.
//
// NO database and NO real psql: every test injects a FAKE psql process (an
// in-memory object that answers the identity query with scripted text). Each
// test also checks the fake was used exactly when expected. Credentials are
// fake placeholders in a private temp directory.
// Run: node --test supabase/tests/stage10/concurrency/

import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, it } from 'node:test'
import { PSQL_INTERACTIVE_ARGS, type PsqlChildProcess, type PsqlSpawnFn } from '../../stage9-phase7/psqlSession.ts'
import {
  checkIdentityFile,
  guardedSpawn,
  preflightStage10,
  runStage10Case,
  runStage10Cases,
  STAGE10_APP_NAME,
  type Stage10RunnerConfig,
} from './stage10Runner.ts'

const LIVE = 'fsodvvnifhnnsdkblvhf'
const TEST_REF = 'wpqhaudrhvbulfejmvkk'
const HOST = `db.${TEST_REF}.supabase.co`
const SYSID = '7719508020808222182'
const PSQL = '/opt/homebrew/opt/libpq@17/bin/psql'
const FAKE_PASSWORD = 'not-a-real-password'

const dir = mkdtempSync(join(tmpdir(), 'ri-stage10-runner-'))
after(() => rmSync(dir, { recursive: true, force: true }))

const passFile = join(dir, 'pgpass')
writeFileSync(passFile, `${HOST}:5432:postgres:postgres:${FAKE_PASSWORD}\n`)
chmodSync(passFile, 0o600)
const certFile = join(dir, 'ca.crt')
writeFileSync(certFile, 'not a real certificate\n')
const idFile = join(dir, 'identity.txt')
writeFileSync(idFile, `${SYSID}\n`)

const timeouts = {
  connectTimeoutSeconds: 15,
  statementTimeoutMs: 30_000,
  lockTimeoutMs: 5_000,
  idleInTransactionSessionTimeoutMs: 60_000,
}

function baseEnv(overrides: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return {
    PGHOST: HOST,
    PGPORT: '5432',
    PGUSER: 'postgres',
    PGDATABASE: 'postgres',
    PGPASSFILE: passFile,
    PGSSLMODE: 'verify-full',
    PGSSLROOTCERT: certFile,
    ...overrides,
  }
}

// ---------------------------------------------------------------------------
// Fake psql process
// ---------------------------------------------------------------------------

interface FakeScript {
  mismatch?:boolean
  stale?:boolean
  missing?:boolean
  fail?:boolean
  hang?:boolean
  holdFirst?:boolean
  interrupt?: AbortController
  onProbe?: () => void
  /** Text returned for the identity query: pid|system_identifier|current_user. */
  identityRow?: string
  /** Text returned for the Stage 10 database / read-only check. */
  dbRow?: string
  /** Exit with this code (and stderr) instead of answering the identity query. */
  exitOnIdentity?: { code: number; stderr: string }
}

interface FakeLog {
  spawns: Array<{ command: string; args: readonly string[]; env: Readonly<Record<string, string>> }>
  sql: string[]
  killed: number
  quit: number
}

let nextPid = 4000

function makeFakeSpawn(script: FakeScript = {}): { spawnImpl: PsqlSpawnFn; log: FakeLog } {
  let held=false
  const active=new Set<number>()
  const log: FakeLog = { spawns: [], sql: [], killed: 0, quit: 0 }
  const spawnImpl: PsqlSpawnFn = (command, args, env) => {
    log.spawns.push({ command, args, env })
    const pid = nextPid++
    active.add(pid)
    const proc = new EventEmitter()
    const stdout = new EventEmitter()
    const stderr = new EventEmitter()
    let closed = false
    const close = (code: number | null) => {
      if (closed) return
      closed = true
      if (!script.stale) active.delete(pid)
      setImmediate(() => proc.emit('close', code))
    }
    const out = (text: string) => setImmediate(() => stdout.emit('data', Buffer.from(text)))
    const child: PsqlChildProcess = {
      stdin: {
        write: (chunk: string) => {
          if (closed) return false
          if (chunk.startsWith('\\q')) {
            log.quit += 1
            close(0)
            return true
          }
          log.sql.push(chunk)
          const sentinel = /SELECT '(__P7_STEP_[0-9]+__)';/.exec(chunk)?.[1] ?? ''
          if (chunk.includes('pg_control_system')) {
            if (script.exitOnIdentity) {
              const { code, stderr: errText } = script.exitOnIdentity
              setImmediate(() => stderr.emit('data', Buffer.from(errText)))
              close(code)
              return true
            }
            out(`${script.identityRow ?? `${pid}|${SYSID}|postgres`}\n${sentinel}\n`)
          } else if (chunk.includes('pg_stat_activity')) {
            const id=Number(/WHERE pid = (\d+)/.exec(chunk)?.[1]??pid)
            const stamp=active.has(id)?String(id+100):script.missing?'unknown':'absent'
            out((script.mismatch && id!==pid?'1':stamp)+'\n'+sentinel+'\n')
          } else if (chunk.startsWith('SELECT pg_catalog.pg_backend_pid()')) {
            script.onProbe?.()
            if (script.interrupt) setImmediate(()=>script.interrupt!.abort())
            if (script.holdFirst && !held) { held=true; return true }
            if (!script.hang) out((script.fail?FAKE_PASSWORD:String(pid))+'\n'+sentinel+'\n')
          } else if (chunk.includes('current_database')) {
            out(`${script.dbRow ?? 'postgres|on'}\n${sentinel}\n`)
          } else {
            out(`${sentinel}\n`)
          }
          return true
        },
        end: () => undefined,
      },
      stdout: { on: (_e: 'data', l: (c: Buffer) => void) => void stdout.on('data', l) },
      stderr: { on: (_e: 'data', l: (c: Buffer) => void) => void stderr.on('data', l) },
      on: ((event: 'error' | 'close', listener: (...args: unknown[]) => void) => {
        proc.on(event, listener)
      }) as PsqlChildProcess['on'],
      kill: () => {
        log.killed += 1
        close(null)
        return true
      },
    }
    return child
  }
  return { spawnImpl, log }
}

function config(
  spawnImpl: PsqlSpawnFn,
  overrides: Partial<Stage10RunnerConfig> = {},
  envOverrides: Record<string, string | undefined> = {},
): Stage10RunnerConfig {
  return {
    env: baseEnv(envOverrides),
    timeouts,
    confirmTestProjectRef: TEST_REF,
    psqlPath: PSQL,
    identityFilePath: idFile,
    spawnImpl,
    ...overrides,
  }
}

function assertNoSecret(text: string): void {
  assert.ok(!text.includes(FAKE_PASSWORD), 'fake password leaked into output')
}

// ---------------------------------------------------------------------------

describe('preflight: nothing starts unless configuration and identity pin pass', () => {
  const refusals: Array<[string, Partial<Stage10RunnerConfig>, Record<string, string | undefined>]> = [
    ['missing test-project confirmation', { confirmTestProjectRef: '' }, {}],
    ['live ref as confirmation', { confirmTestProjectRef: LIVE }, {}],
    ['live direct host', {}, { PGHOST: `db.${LIVE}.supabase.co` }],
    ['live host upper case', {}, { PGHOST: `DB.${LIVE.toUpperCase()}.SUPABASE.CO` }],
    ['live pooler user', {}, { PGHOST: 'aws-1-ap-south-1.pooler.supabase.com', PGUSER: `postgres.${LIVE}` }],
    ['other host', {}, { PGHOST: 'db.example.com' }],
    ['PGPASSWORD set', {}, { PGPASSWORD: FAKE_PASSWORD }],
    ['PGHOSTADDR set', {}, { PGHOSTADDR: '10.0.0.1' }],
    ['sslmode require', {}, { PGSSLMODE: 'require' }],
    ['live ref in psql path', { psqlPath: `/opt/${LIVE}/psql` }, {}],
    ['relative psql path', { psqlPath: 'psql' }, {}],
    ['identity file missing', { identityFilePath: join(dir, 'none.txt') }, {}],
    ['already aborted', { signal: AbortSignal.abort() }, {}],
  ]
  for (const [label, over, envOver] of refusals) {
    it(`refuses and never spawns: ${label}`, async () => {
      const { spawnImpl, log } = makeFakeSpawn()
      const cfg = config(spawnImpl, over, envOver)
      assert.equal(preflightStage10(cfg).ok, false)
      const c = 'L02_pair'
      const r = await runStage10Case(cfg, c)
      assert.equal(r.status, over.signal?'cancelled':'refused')
      assert.equal(log.spawns.length, 0, 'psql must not be started')
      assertNoSecret(r.detail)
    })
  }

  it('accepts the isolated test project', () => {
    const { spawnImpl } = makeFakeSpawn()
    assert.deepEqual(preflightStage10(config(spawnImpl)), { ok: true })
  })
})

describe('identity file (read only)', () => {
  it('accepts the pinned value', () => {
    assert.deepEqual(checkIdentityFile(idFile), { ok: true })
  })
  it('refuses UNSET, a different value, and a symlink', () => {
    const unset = join(dir, 'unset.txt')
    writeFileSync(unset, 'UNSET\n')
    const other = join(dir, 'other.txt')
    writeFileSync(other, '1234567890123456789\n')
    const link = join(dir, 'link.txt')
    symlinkSync(idFile, link)
    for (const p of [unset, other, link]) {
      assert.equal(checkIdentityFile(p).ok, false, p)
    }
  })
  it('defaults to the Stage 9 identity file, which holds the pinned value', () => {
    const { spawnImpl } = makeFakeSpawn()
    const cfg = config(spawnImpl)
    const withDefault: Stage10RunnerConfig = { ...cfg, identityFilePath: undefined }
    assert.deepEqual(preflightStage10(withDefault), { ok: true })
  })
})

describe('case definitions', () => {
  for (const [label, c] of [
    ['bad name', { name: 'probe', workers: 1, run: async () => undefined }],
    ['zero workers', { name: 'C01_x', workers: 0, run: async () => undefined }],
    ['too many workers', { name: 'C01_x', workers: 9, run: async () => undefined }],
    ['fractional workers', { name: 'C01_x', workers: 1.5, run: async () => undefined }],
  ] as const) {
    it(`refuses ${label} before any spawn`, async () => {
      assert.equal(validWorkers(c.workers) && known(c.name), false)
      const { spawnImpl, log } = makeFakeSpawn()
      const r = await runStage10Case(config(spawnImpl), c as unknown as string)
      assert.equal(r.status, 'refused')
      assert.equal(log.spawns.length, 0)
    })
  }
})

describe('per-connection identity gate (Phase 7 gate + Stage 10 checks)', () => {
  const bad: Array<[string, FakeScript]> = [
    ['wrong system identifier', { identityRow: '4001|1234567890123456789|postgres' }],
    ['empty system identifier', { identityRow: '4001||postgres' }],
    ['wrong role', { identityRow: `4001|${SYSID}|authenticator` }],
    ['malformed identity row', { identityRow: 'garbage' }],
    ['connection fails at identity step', { exitOnIdentity: { code: 2, stderr: `psql: error: password=${FAKE_PASSWORD} rejected` } }],
    ['wrong database', { dbRow: 'other|on' }],
    ['session not read-only by default', { dbRow: 'postgres|off' }],
  ]
  for (const [label, script] of bad) {
    it(`refuses the case, runs no case SQL, closes every connection: ${label}`, async () => {
      const { spawnImpl, log } = makeFakeSpawn(script)
      const c = 'L03_trio'
      const r = await runStage10Case(config(spawnImpl), c)
      assert.equal(r.status, 'refused')
      assert.equal(log.spawns.length, 1)
      assert.equal(log.killed + log.quit >= 1 || script.exitOnIdentity !== undefined, true)
      assert.ok(!log.sql.some((s) => s.includes('BEGIN READ ONLY')))
      assertNoSecret(r.detail)
    })
  }

  it('one bad connection out of three refuses the whole case', async () => {
    const good = makeFakeSpawn()
    const badOne = makeFakeSpawn({ identityRow: '4001|1234567890123456789|postgres' })
    let n = 0
    const mixed: PsqlSpawnFn = (cmd, args, env) => (++n === 2 ? badOne.spawnImpl : good.spawnImpl)(cmd, args, env)
    const c = 'L03_trio'
    const r = await runStage10Case(config(mixed), c)
    assert.equal(r.status, 'refused')
    assert.equal(good.log.spawns.length + badOne.log.spawns.length, 2)
  })
})

describe('accepted run (fake psql only)', () => {
  it('opens N verified sessions, applies timeouts, runs the body, closes all', async () => {
    const { spawnImpl, log } = makeFakeSpawn()
    const r = await runStage10Case(config(spawnImpl),'L03_trio')
    assert.equal(r.status,'passed',r.detail)
    assert.equal(log.spawns.length,4)
    assert.equal(log.quit,4)
    assert.equal(log.sql.filter(x=>x.startsWith('ROLLBACK')).length,3)
    for (const s of log.spawns) {
      assert.equal(s.command, PSQL)
      assert.deepEqual([...s.args], [...PSQL_INTERACTIVE_ARGS])
      assert.equal(s.env.PGAPPNAME, STAGE10_APP_NAME)
      assert.equal(s.env.PGPASSWORD, undefined)
      assert.equal(s.env.PGCONNECT_TIMEOUT,'15')
    }
    // Order on every connection: identity first, then the Stage 10 checks, and
    // the case SQL only after all of that.
    const idxIdentity = log.sql.findIndex((x) => x.includes('pg_control_system'))
    const idxCase = log.sql.findIndex((x) => x.includes('BEGIN READ ONLY'))
    assert.ok(idxIdentity >= 0 && idxCase > idxIdentity)
    assert.equal(log.sql.filter((x) => x.includes('pg_control_system')).length, 4)
    assert.equal(log.sql.filter((x) => x.includes('current_database')).length, 4)
    assert.equal(log.sql.filter((x) => x.includes('SET lock_timeout = 5000')).length, 4)
  })

  it('a failing body is reported as failed (redacted) and sessions are still closed', async () => {
    const { spawnImpl, log } = makeFakeSpawn({fail:true})
    const [r,next]=await runStage10Cases(config(spawnImpl),['L02_pair','L01_single'])
    assert.equal(next.status,'not_run')
    assert.equal(r.status,'failed')
    assertNoSecret(JSON.stringify(r))
    assert.equal(log.spawns.length,3)
    assert.equal(log.killed+log.quit,3)
  })

  it('a refusal stops the run: later cases are not_run and never spawn', async () => {
    const { spawnImpl, log } = makeFakeSpawn({ identityRow: '4001|1234567890123456789|postgres' })
    const a = 'L01_single'
    const b = 'L02_pair'
    const results = await runStage10Cases(config(spawnImpl), [a, b])
    assert.deepEqual(results.map((x) => x.status), ['refused', 'not_run'])
    assert.equal(log.spawns.length, 1)
  })
})

describe('spawn-time gate (guardedSpawn)', () => {
  const okEnv: Record<string, string> = {
    PGHOST: HOST,
    PGPORT: '5432',
    PGUSER: 'postgres',
    PGDATABASE: 'postgres',
    PGPASSFILE: passFile,
    PGSSLMODE: 'verify-full',
    PGSSLROOTCERT: certFile,
  }
  const cases: Array<[string, string, readonly string[], Record<string, string>]> = [
    ['different psql path', '/usr/bin/psql', PSQL_INTERACTIVE_ARGS, okEnv],
    ['extra argument', PSQL, [...PSQL_INTERACTIVE_ARGS, '-c', 'SELECT 1'], okEnv],
    ['live host', PSQL, PSQL_INTERACTIVE_ARGS, { ...okEnv, PGHOST: `db.${LIVE}.supabase.co` }],
    ['password variable', PSQL, PSQL_INTERACTIVE_ARGS, { ...okEnv, PGPASSWORD: FAKE_PASSWORD }],
    ['non-PG variable', PSQL, PSQL_INTERACTIVE_ARGS, { ...okEnv, HOME: '/tmp' }],
    ['live ref in another value', PSQL, PSQL_INTERACTIVE_ARGS, { ...okEnv, PGSSLROOTCERT: `/x/${LIVE}.crt` }],
    ['wrong TLS mode', PSQL, PSQL_INTERACTIVE_ARGS, { ...okEnv, PGSSLMODE: 'require' }],
  ]
  for (const [label, cmd, args, env] of cases) {
    it(`refuses: ${label}`, () => {
      const { spawnImpl, log } = makeFakeSpawn()
      assert.throws(() => guardedSpawn(PSQL, spawnImpl)(cmd, args, env), (e: Error) => {
        assertNoSecret(e.message)
        return e.name === 'Stage10GuardError'
      })
      assert.equal(log.spawns.length, 0)
    })
  }
  it('passes the approved call through with the Stage 10 app name', () => {
    const { spawnImpl, log } = makeFakeSpawn()
    guardedSpawn(PSQL, spawnImpl)(PSQL, PSQL_INTERACTIVE_ARGS, okEnv)
    assert.equal(log.spawns.length, 1)
    assert.equal(log.spawns[0].env.PGAPPNAME, STAGE10_APP_NAME)
  })
})

describe('bounded simulation',()=>{
  it('refuses unknown IDs anywhere without echoing inputs or executing callbacks',async()=>{
    const f=makeFakeSpawn()
    let invoked=false
    for(const id of [FAKE_PASSWORD,{name:'L01_single',run:()=>{invoked=true}},'constructor','SELECT 1']) {
      const results=await runStage10Cases(config(f.spawnImpl),['L02_pair',id as string])
      assert.deepEqual(results.map(r=>r.status),['not_run','refused'])
      assertNoSecret(JSON.stringify(results))
    }
    assert.equal(invoked,false)
    assert.equal(f.log.spawns.length,0)
  })
  it('no implicit real transport',async()=>{
    const cfg=config(makeFakeSpawn().spawnImpl,{spawnImpl:undefined})
    assert.equal((await runStage10Case(cfg,'L01_single')).status,'refused')
  })
  it('eight workers and a separate observer',async()=>{
    const f=makeFakeSpawn()
    assert.equal((await runStage10Case(config(f.spawnImpl),'L08_limit')).status,'passed')
    assert.equal(f.log.quit,9)
    for (const n of [0,9,1.5,NaN]) assert.throws(()=>barriers(['a'],n,100,new AbortController().signal))
  })
  it('rejects duplicate names and missing or duplicate participants',async()=>{
    const signal=new AbortController().signal
    assert.throws(()=>barriers(['a','a'],2,100,signal))
    const b=barriers(['a','b'],2,100,signal)
    const first=b.wait('a',1)
    await assert.rejects(b.wait('a',1))
    await assert.rejects(b.wait('a',3))
    await assert.rejects(b.wait('c',1))
    await Promise.all([first,b.wait('a',2)])
    assert.throws(()=>b.complete())
    b.stop()
  })
  it('bounded barrier rejects all waiting participants',async()=>{
    const b=barriers(['ready'],3,10,new AbortController().signal)
    const results=await Promise.allSettled([b.wait('ready',1),b.wait('ready',2)])
    assert.ok(results.every(r=>r.status==='rejected'))
    assert.throws(()=>b.complete())
  })
  for(const key of ['caseMs','watchdogMs'] as const) it(key+' stops hung work and later probes',async()=>{
    const f=makeFakeSpawn({hang:true})
    // The budget also covers opening three sessions. It must leave room for
    // that on a busy machine, or it expires before the work hangs.
    const r=await runStage10Cases(config(f.spawnImpl,{[key]:2000}),['L02_pair','L01_single'])
    assert.deepEqual(r.map(x=>x.status),['timed_out','not_run'])
    assert.equal(f.log.killed,2)
    assert.equal(f.log.quit,1)
  })
  it('cancellation reaches both active workers and stops the run',async()=>{
    const interrupt=new AbortController()
    const f=makeFakeSpawn({hang:true,interrupt})
    const r=await runStage10Cases(config(f.spawnImpl,{signal:interrupt.signal}),['L02_pair','L01_single'])
    assert.deepEqual(r.map(x=>x.status),['cancelled','not_run'])
    assert.equal(f.log.killed,2)
    assert.equal(f.log.spawns.length,3)
  })
  it('starts no worker after cancellation during opening',async()=>{
    const ac=new AbortController()
    const f=makeFakeSpawn()
    const cfg=config((...args)=>{
      const child=f.spawnImpl(...args)
      if(f.log.spawns.length===2) queueMicrotask(()=>ac.abort())
      return child
    },{signal:ac.signal})
    assert.equal((await runStage10Case(cfg,'L08_limit')).status,'cancelled')
    assert.equal(f.log.spawns.length,2)
  })
  for (const flag of ['stale','missing','mismatch'] as const) it('refuses backend evidence '+flag,async()=>{
    const f=makeFakeSpawn({[flag]:true})
    const r=await runStage10Cases(config(f.spawnImpl),['L02_pair','L01_single'])
    assert.deepEqual(r.map(x=>x.status),['refused','not_run'])
    if(flag==='mismatch') assert.equal(f.log.spawns.length,2)
    else assert.equal(f.log.sql.filter(q=>q.startsWith('ROLLBACK')).length,2)
  })
  it('connection budgets are validated and reach the final spawn boundary',async()=>{
    const f=makeFakeSpawn()
    for(const seconds of [0,1,1.5,31]) {
      const cfg=config(f.spawnImpl,{timeouts:{...timeouts,connectTimeoutSeconds:seconds}})
      assert.equal((await runStage10Case(cfg,'L01_single')).status,'refused')
    }
    await runStage10Case(config(f.spawnImpl,{},{PGCONNECT_TIMEOUT:'7'}),'L01_single')
    assert.equal(f.log.spawns.length,0)
    const cfg=config(f.spawnImpl,{timeouts:{...timeouts,connectTimeoutSeconds:7}})
    assert.equal((await runStage10Case(cfg,'L01_single')).status,'passed')
    assert.ok(f.log.spawns.every(p=>p.env.PGCONNECT_TIMEOUT==='7'))
  })
  it('drops arbitrary transport errors from diagnostics',async()=>{
    const cfg=config(()=>{throw new Error('postgresql://'+FAKE_PASSWORD)})
    const result=await runStage10Case(cfg,'L01_single')
    assert.equal(result.status,'refused')
    assertNoSecret(JSON.stringify(result))
    assert.doesNotMatch(JSON.stringify(result),/postgresql:/)
  })
  it('cancels a real local child stalled at the fake protocol boundary',async()=>{
    const ac=new AbortController()
    const f=makeFakeSpawn()
    let exited=false
    const cfg=config((...args)=>{
      if(!f.log.spawns.length) return f.spawnImpl(...args)
      const child=spawn(process.execPath,['-e',"process.stdin.once('data',()=>process.stdout.write('waiting\\n'));process.stdin.resume()"],{env:{}})
      child.stdout.once('data',()=>ac.abort())
      child.once('close',()=>{exited=true})
      return child
    },{signal:ac.signal,watchdogMs:4000})
    assert.equal((await runStage10Case(cfg,'L01_single')).status,'cancelled')
    assert.equal(exited,true)
  })
})

describe('journal-bound simulations',()=>{
  for(const mode of ['success','cancel','interrupt'] as const) it(mode+' preserves installed lifecycle',async t=>{
    const j=fixture(t)
    const ac=new AbortController()
    const f=makeFakeSpawn({interrupt:mode==='cancel'?ac:undefined,hang:mode==='cancel',
      onProbe:()=>{if(mode==='interrupt') writeFileSync(join(j.dir,'pending'),'interrupted',{mode:0o600})}})
    await withJournal(j.root,j.head,async access=>{
      const trustedHead=j.install(access)
      const journal=Object.freeze({access,trustedHead})
      const r=await runStage10Case(config(f.spawnImpl,{journal,signal:ac.signal}),'L01_single')
      assert.equal(r.status,mode==='success'?'passed':mode==='cancel'?'cancelled':'refused')
      assert.equal(f.log.spawns.length,2)
      if(mode==='interrupt') {
        assert.throws(()=>access.read())
        return
      }
      const current=access.read()
      assert.equal(trustedHead,journal.trustedHead)
      assert.equal(r.candidateHead,mode==='success'?current.head:undefined)
      assert.notEqual(current.head,trustedHead)
      assert.equal(current.snapshot.state,'installed')
      assert.equal(current.snapshot.event?.action,'closed')
      if(mode==='cancel') assert.throws(()=>j.advance(access,'removing',j.full()))
      else assert.throws(()=>j.advance(access,'removing',{...j.full(),workersVerified:false}))
    })
  })
  it('refuses stale trusted head before transport',async t=>{
    const j=fixture(t)
    const f=makeFakeSpawn()
    await withJournal(j.root,j.head,async access=>{
      j.install(access)
      const r=await runStage10Case(config(f.spawnImpl,{journal:{access,trustedHead:j.head}}),'L01_single')
      assert.equal(r.status,'refused')
      assert.equal(f.log.spawns.length,0)
    })
  })
})

it('barrier timeout disconnects the stalled worker and rolls back the waiting transaction',async()=>{
  const f=makeFakeSpawn({holdFirst:true})
  const cfg=config(f.spawnImpl,{barrierMs:40})
  const result=await runStage10Case(cfg,'L02_pair')
  assert.equal(result.status,'timed_out')
  assert.equal(f.log.sql.filter(x=>x.startsWith('BEGIN READ ONLY')).length,2)
  assert.equal(f.log.sql.filter(x=>x.startsWith('ROLLBACK')).length,1)
  assert.equal(f.log.killed,1)
  assert.equal(result.detail,'closure verified')
})
it('overlapping runs cannot multiply the worker cap',async()=>{
  const a=makeFakeSpawn()
  const b=makeFakeSpawn()
  const first=runStage10Case(config(a.spawnImpl),'L08_limit')
  const second=await runStage10Case(config(b.spawnImpl),'L08_limit')
  assert.equal(second.status,'refused')
  assert.equal(b.log.spawns.length,0)
  assert.equal((await first).status,'passed')
})
