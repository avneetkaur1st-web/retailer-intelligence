// Stage 3A two-session tests.
//
//   node supabase/tests/stage3a/two_session/run.ts plan
//       LOCAL ONLY: prints the cases. Never connects.
//   node supabase/tests/stage3a/two_session/run.ts run --i-accept-permanent-test-rows
//       CONNECTS to the TEST project (ri-stage9-test) and COMMITS test data.
//
// Two sessions can only meet over committed rows, so these tests cannot be rolled
// back like the others. Afterwards every test user is deleted, which archives its
// shop. The archived shops, their products and their history REMAIN in the test
// project: history is append-only, and this script never switches that off.
//
// Every run uses new ids with 64 random bits. Before the first write it checks that
// no row uses them; if that cannot be confirmed, nothing is written.
//
// plan-3c and run-3c do the same for the cases of ../../stage3c/two_session (production),
// plan-017 and run-017 for those of cases_017.ts in that folder (production with wastage),
// plan-018 and run-018 for those of cases_018.ts (production corrections),
// plan-019 and run-019 for those of cases_019.ts (numbers of Profit Report V2).
//
// run-3a needs only 013 and 014 installed; run requires 015 as well, run-3c also 016,
// run-017 also 017, run-018 also 018, run-019 also 005 to 012 and 019. Connections go through the Stage 9 Phase 7
// session helper, which accepts only the test project and checks the server
// identity before sending any SQL.

import { randomBytes } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { VerifiedPsqlSession, type PsqlExecutionResult } from '../../stage9-phase7/psqlSession.ts'
import {
  alwaysTrue, beginAs, buildCases, deleteAccountSql, idPrefix, installedSql, lockRiceSql, lockReorderSql, probeRiceSql, setupSql,
  unusedIdsSql, type Call, type Ids, type TwoSessionCase, type Profile,
} from './cases.ts'
import { buildProductionCases, PRODUCTION_INSTALLED_SQL, unusedProductionIdsSql } from '../../stage3c/two_session/cases.ts'
import { buildWastageCases, WASTAGE_INSTALLED_SQL } from '../../stage3c/two_session/cases_017.ts'
import { buildCorrectionCases, CORRECTION_INSTALLED_SQL, unusedCorrectionIdsSql } from '../../stage3c/two_session/cases_018.ts'
import { buildReportCases, REPORT_INSTALLED_SQL } from '../../stage3c/two_session/cases_019.ts'

export const CONFIRM_FLAG = '--i-accept-permanent-test-rows'

export interface Session {
  readonly pid: number | null
  queryReadOnly(sql: string, signal?: AbortSignal): Promise<readonly string[]>
  execWrite(sql: string, options?: { expectFailure?: boolean; signal?: AbortSignal }): Promise<PsqlExecutionResult>
  close(): Promise<void>
}
export type OpenSession = (label: string) => Promise<Session>

const STEP_MS = 30_000
const LIMITS = `SET statement_timeout = '20s'; SET idle_in_transaction_session_timeout = '30s';`

function checkOutcome(which: string, call: Call, result: PsqlExecutionResult): void {
  if (result.ok) {
    if (call.fails !== undefined) throw new Error(`${which} call succeeded, but should have failed with ${call.fails}.`)
    if (call.prints !== undefined && !result.lines.includes(call.prints)) {
      throw new Error(`${which} call did not print ${call.prints}: ${result.lines.join(' ')}`)
    }
    return
  }
  if (result.sqlstate !== call.fails || (call.hint !== undefined && result.hint !== call.hint)) {
    throw new Error(`${which} call: got ${result.sqlstate} ${result.hint ?? ''} (wanted ${call.fails ?? 'success'}): ${result.message}`)
  }
}

const now = (): string => new Date().toISOString()

/** What one case saw, kept only to explain a failed wait. Nothing here decides whether a case passes. */
interface Trace {
  readonly checks: string[]
  readonly calls: Map<string, string>
}

function explain(wait: string, trace: Trace): string {
  return [
    '', `  Failed wait: ${wait}`, `  Gave up at ${now()}`,
    ...['first', 'second'].map((label) => `  ${label} call: ${trace.calls.get(label) ?? 'not sent'}`),
    `  Observer checks in this case: ${trace.checks.length}`, ...trace.checks.map((line) => `    ${line}`),
  ].join('\n')
}

/** Waits until PostgreSQL itself reports that `waiting` is blocked by `holder`. `wait` names the wait in the report. */
async function untilBlocked(observer: Session, waiting: Session, holder: Session, wait: string, trace: Trace): Promise<void> {
  const deadline = Date.now() + 4_000
  while (Date.now() < deadline) {
    const sent = now()
    const note = (answer: string) => trace.checks.push(
      `${wait}: sent ${sent}, answered ${now()}, observer pid ${observer.pid}, waiting pid ${waiting.pid}, holder pid ${holder.pid}, holder in pg_blocking_pids(waiting): ${answer}`)
    let lines: readonly string[]
    try {
      lines = await observer.queryReadOnly(`SELECT ${holder.pid} = ANY (pg_catalog.pg_blocking_pids(${waiting.pid}));`)
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err)
      note(`ERROR ${why}`)
      throw new Error(`${why}${explain(wait, trace)}`, { cause: err })
    }
    note(JSON.stringify(lines))
    if (lines.includes('t')) return
    await sleep(100)
  }
  throw new Error(`The sessions did not meet: the waiting call was never blocked as expected.${explain(wait, trace)}`)
}

export const newRunTag = (): string => randomBytes(8).toString('hex')
const MAX_TAG_ATTEMPTS = 5

/** Returns a run tag whose ids are not used by any row, or throws. Only reads. */
export async function findUnusedRunTag(session: Session, nextTag: () => string, profile: Profile = 'combined', unusedSql = (tag: string) => unusedIdsSql(tag, profile)): Promise<string> {
  for (let attempt = 1; attempt <= MAX_TAG_ATTEMPTS; attempt += 1) {
    const tag = nextTag()
    const answer = (await session.queryReadOnly(unusedSql(tag), AbortSignal.timeout(STEP_MS))).join()
    if (answer === 't') return tag
    if (answer !== 'f') throw new Error(`Could not check whether the test ids are unused (got "${answer}").`)
  }
  throw new Error(`No unused test ids found in ${MAX_TAG_ATTEMPTS} attempts.`)
}

/**
 * Runs one case in its own shop. The test user is deleted at the end, unless the
 * database refused to create it: then the ids are not ours to delete.
 */
export async function runCase(open: OpenSession, ids: Ids, test: TwoSessionCase, profile: Profile = 'combined'): Promise<void> {
  const sessions: Session[] = []
  const labels = new Map<Session, string>()
  const trace: Trace = { checks: [], calls: new Map() }
  const connect = async (label: string) => {
    const session = await open(label)
    sessions.push(session)
    labels.set(session, label)
    return session
  }
  const write = (session: Session, sql: string) => session.execWrite(sql, { signal: AbortSignal.timeout(STEP_MS) })
  const send = (session: Session, call: Call, end: 'COMMIT;' | '') => {
    const running = session.execWrite([LIMITS, beginAs(call.as, ids), call.sql, end].join('\n'), {
      expectFailure: true,
      signal: AbortSignal.timeout(STEP_MS),
    })
    running.catch(() => undefined) // reported where it is awaited
    const label = labels.get(session) ?? 'unknown'
    const sent = `pid ${session.pid}, sent ${now()}`
    trace.calls.set(label, `${sent}, no answer yet`)
    running.then(
      (result) => trace.calls.set(label, `${sent}, ${result.ok ? 'returned without an error' : `failed with ${result.sqlstate}: ${result.message}`} at ${now()}`),
      (err: unknown) => trace.calls.set(label, `${sent}, gave no result: ${err instanceof Error ? err.message : String(err)} at ${now()}`),
    )
    return running
  }

  let failure: unknown
  let mayExist = false
  try {
    const observer = await connect('observer')
    const first = await connect('first')
    const setup = await connect('setup')
    mayExist = true
    const created = await setup.execWrite(test.setup ?? setupSql(ids), { expectFailure: true, signal: AbortSignal.timeout(STEP_MS) })
    if (!created.ok) {
      mayExist = created.sqlstate === null // no answer from the database: it may have been saved
      throw new Error(`The test shop was not created: ${created.message}`)
    }

    if (test.mode === 'hold' || test.mode === 'abort') {
      if (!test.second) throw new Error('A hold case needs a second call.')
      const second = await connect('second')
      checkOutcome('first', test.first, await send(first, test.first, ''))
      const waiting = send(second, test.second, 'COMMIT;')
      await untilBlocked(observer, second, first, 'second call waits for a row held by first', trace)
      await write(first, test.mode === 'abort' ? 'ROLLBACK;' : 'COMMIT;')
      checkOutcome('second', test.second, await waiting)
    } else if (test.mode === 'beside') {
      if (!test.second) throw new Error('A beside case needs a second call.')
      const second = await connect('second')
      checkOutcome('first', test.first, await send(first, test.first, ''))
      // The first call stays uncommitted. If the second one waited for it, it would time out here.
      checkOutcome('second', test.second, await send(second, test.second, 'COMMIT;'))
      await write(first, 'COMMIT;')
    } else if (test.mode === 'reorder-gate') {
      const gate = await connect('gate')
      const probe = await connect('probe')
      await write(gate, lockReorderSql(ids))
      const running = send(first, test.first, 'COMMIT;')
      await untilBlocked(observer, first, gate, 'first call waits for the reorder row held by gate', trace)
      const result = await probe.execWrite(probeRiceSql(ids), { expectFailure: true, signal: AbortSignal.timeout(STEP_MS) })
      if (!result.ok || !result.lines.includes('product-free')) throw new Error('Legacy receipt locked the product before acquiring the reorder.')
      await write(gate, 'ROLLBACK;')
      checkOutcome('first', test.first, await running)
    } else {
      const gate = await connect('gate')
      const second = test.second ? await connect('second') : undefined
      await write(gate, test.gate === 'reorder' ? lockReorderSql(ids) : lockRiceSql(ids))
      const running = send(first, test.first, 'COMMIT;')
      await untilBlocked(observer, first, gate, `first call waits for the ${test.gate === 'reorder' ? 'reorder' : 'product'} row held by gate`, trace)
      if (second && test.second) {
        const waiting = send(second, test.second, 'COMMIT;')
        await untilBlocked(observer, second, first,
          `second call waits for ${test.second.sql.includes('public.reorder_queue_items') ? 'the reorder row' : 'a row'} held by first`, trace)
        await write(gate, 'ROLLBACK;')
        checkOutcome('first', test.first, await running)
        checkOutcome('second', test.second, await waiting)
      } else {
        checkOutcome('first', test.first, await running)
        await write(gate, 'ROLLBACK;')
      }
    }

    for (const condition of [...test.expect, ...alwaysTrue(ids, profile)]) {
      const lines = await observer.queryReadOnly(`SELECT COALESCE((${condition}), false);`)
      if (lines.join() !== 't') throw new Error(`This should be true at the end, but is not: ${condition}`)
    }
  } catch (err) {
    failure = err
  }

  // Closing ends any open transaction, so the cleanup below cannot be blocked by it.
  await Promise.all(sessions.map((s) => s.close()))
  if (!mayExist) throw failure
  try {
    const cleaner = await open('cleanup')
    try {
      await write(cleaner, `${LIMITS}\n${deleteAccountSql(ids)}`)
    } finally {
      await cleaner.close()
    }
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err)
    const before = failure instanceof Error ? ` (after: ${failure.message})` : ''
    throw new Error(`Test user ${ids.user} could not be deleted: ${why}${before}`, { cause: err })
  }
  if (failure !== undefined) throw failure
}

export async function main(
  args: readonly string[],
  deps: { readonly open?: OpenSession; readonly log?: (line: string) => void; readonly nextTag?: () => string } = {},
): Promise<number> {
  const log = deps.log ?? ((line: string) => console.log(line))
  const profile: Profile = args[0] === 'plan-3a' || args[0] === 'run-3a' ? '3a' : 'combined'
  const wastage = args[0] === 'plan-017' || args[0] === 'run-017'
  const correction = args[0] === 'plan-018' || args[0] === 'run-018'
  const report = args[0] === 'plan-019' || args[0] === 'run-019'
  const production = wastage || correction || report || args[0] === 'plan-3c' || args[0] === 'run-3c'
  const build = (tag: string) => report ? buildReportCases(tag) : correction ? buildCorrectionCases(tag) : wastage ? buildWastageCases(tag) : production ? buildProductionCases(tag) : buildCases(tag, profile)
  if ((args[0] === 'plan' || args[0] === 'plan-3a' || args[0] === 'plan-3c' || args[0] === 'plan-017' || args[0] === 'plan-018' || args[0] === 'plan-019') && args.length === 1) {
    const cases = build('0'.repeat(16))
    cases.forEach(({ test }, n) => log(`${String(n + 1).padStart(2)}  ${test.mode.padEnd(7)}  ${test.name}`))
    log(`${cases.length} cases. No database was contacted.`)
    return 0
  }
  if ((args[0] !== 'run' && args[0] !== 'run-3a' && args[0] !== 'run-3c' && args[0] !== 'run-017' && args[0] !== 'run-018' && args[0] !== 'run-019') || args[1] !== CONFIRM_FLAG || args.length !== 2) {
    log(`STOP: use "plan" / "plan-3a" / "plan-3c" / "plan-017" / "plan-018" / "plan-019", or "run" / "run-3a" / "run-3c" / "run-017" / "run-018" / "run-019" with ${CONFIRM_FLAG}. The run leaves archived test shops in the test project.`)
    return 2
  }

  const open: OpenSession =
    deps.open ?? ((label) => VerifiedPsqlSession.open({ postgresEnv: process.env, label: `stage3a-${label}` }))
  let runTag: string
  const check = await open('check')
  try {
    if ((await check.queryReadOnly(report ? REPORT_INSTALLED_SQL : correction ? CORRECTION_INSTALLED_SQL : wastage ? WASTAGE_INSTALLED_SQL : production ? PRODUCTION_INSTALLED_SQL : installedSql(profile))).join() !== 't') {
      log(report ? 'STOP: migrations 005 to 019 are not all installed. Nothing was written.' : correction ? 'STOP: migrations 013 to 018 are not all installed. Nothing was written.' : wastage ? 'STOP: migrations 013 to 017 are not all installed. Nothing was written.' : production ? 'STOP: migrations 013 to 016 are not all installed. Nothing was written.' : profile === '3a' ? 'STOP: expected only migrations 013 and 014; 015 must be absent. Nothing was written.' : 'STOP: migrations 013, 014 and 015 are not all installed. Nothing was written.')
      return 2
    }
    runTag = await findUnusedRunTag(check, deps.nextTag ?? newRunTag, profile, correction || report ? unusedCorrectionIdsSql : production ? unusedProductionIdsSql : undefined)
  } catch (err) {
    log(`STOP: ${err instanceof Error ? err.message : String(err)} Nothing was written.`)
    return 2
  } finally {
    await check.close()
  }

  // From here on every session of the run uses ids built from this one tag.
  const cases = build(runTag)
  log(`Test ids of this run start with ${idPrefix(runTag)}`)
  for (const [n, { ids, test }] of cases.entries()) {
    try {
      await runCase(open, ids, test, profile)
      log(`PASS  ${test.name}`)
    } catch (err) {
      log(`FAIL  ${test.name}: ${err instanceof Error ? err.message : String(err)}`)
      log(`Stopped after ${n} of ${cases.length} cases passed.`)
      return 1
    }
  }
  log(`${cases.length} cases passed. Their archived test shops remain in the test project.`)
  return 0
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(
    (code) => { process.exitCode = code },
    (err: unknown) => {
      console.error(`STOP: ${err instanceof Error ? err.message : String(err)}`)
      process.exitCode = 2
    },
  )
}
