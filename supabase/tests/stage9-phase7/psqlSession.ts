// Verified, fail-closed PostgreSQL psql session adapter and barrier helpers for
// Stage 9 Phase 7 Track A concurrency testing.
//
// Invariants enforced fail-closed on every connection:
// - Environment scrubbed to ALLOWED_PG_ENV_VARS after validatePostgresConnectionConfig
//   (requires isolated host wpqhaudrhvbulfejmvkk, PGSSLMODE=verify-full, 0600 PGPASSFILE).
// - Every new backend connection starts read-only and MUST pass
//   system_identifier === 7719508020808222182 and current_user === 'postgres'
//   BEFORE any read-only or read-write SQL is transmitted on that connection.
// - Interactive steps use unique sentinel framing and verbose SQLSTATE/HINT parsing.

import { spawn } from 'node:child_process'
import {
  buildScrubbedPgEnv,
  DEFAULT_PSQL_PATH,
} from './provisionFixtures.ts'
import {
  redactSensitiveText,
  validateServerIdentity,
} from './safetyGuards.ts'

export const PSQL_INTERACTIVE_ARGS = [
  '-X',
  '-q',
  '-n',
  '-w',
  '-t',
  '-A',
  '-P',
  'pager=off',
  '-v',
  'ON_ERROR_STOP=1',
  '-v',
  'VERBOSITY=verbose',
] as const

export interface PsqlChildProcess {
  readonly stdin: {
    write: (chunk: string) => boolean
    end: () => void
  }
  readonly stdout: {
    on: (event: 'data', listener: (chunk: Buffer) => void) => void
  }
  readonly stderr: {
    on: (event: 'data', listener: (chunk: Buffer) => void) => void
  }
  readonly on: {
    (event: 'error', listener: (err: Error) => void): void
    (event: 'close', listener: (code: number | null) => void): void
  }
  readonly kill: (signal?: NodeJS.Signals) => boolean
}

export type PsqlSpawnFn = (
  command: string,
  args: readonly string[],
  env: Readonly<Record<string, string>>,
) => PsqlChildProcess

export interface ParsedPsqlError {
  readonly sqlstate: string | null
  readonly hint: string | null
  readonly message: string
}

export function parsePsqlVerboseError(stderr: string): ParsedPsqlError {
  const safeStderr = redactSensitiveText(stderr).trim()
  const verboseMatch = safeStderr.match(/\bERROR:\s+([0-9A-Z]{5}):/i)
  const fallbackMatch = safeStderr.match(/\bSQLSTATE[:=\s]+([0-9A-Z]{5})\b/i)
  const sqlstate = (verboseMatch?.[1] ?? fallbackMatch?.[1] ?? null)?.toUpperCase() ?? null
  const hintMatch = safeStderr.match(/^\s*HINT:\s+(.+)$/im)
  const hint = hintMatch ? hintMatch[1].trim() : null
  return {
    sqlstate,
    hint,
    message: safeStderr || 'PostgreSQL command failed without diagnostic stderr.',
  }
}

export class PsqlQueryError extends Error {
  readonly sqlstate: string | null
  readonly hint: string | null
  readonly exitCode: number

  constructor(message: string, details: { sqlstate: string | null; hint: string | null; exitCode: number }) {
    super(message)
    this.name = 'PsqlQueryError'
    this.sqlstate = details.sqlstate
    this.hint = details.hint
    this.exitCode = details.exitCode
  }
}

export type PsqlExecutionResult =
  | { readonly ok: true; readonly lines: readonly string[] }
  | { readonly ok: false; readonly sqlstate: string | null; readonly hint: string | null; readonly message: string; readonly exitCode: number }

export interface PsqlSessionOpenOptions {
  readonly postgresEnv: Readonly<Record<string, string | undefined>>
  readonly psqlPath?: string
  readonly spawnImpl?: PsqlSpawnFn
  readonly signal?: AbortSignal
  readonly label?: string
}

interface PendingStep {
  readonly sentinel: string
  readonly lines: string[]
  readonly stderrStart: number
  readonly resolve: (outcome: { exited: false; lines: string[] } | { exited: true; exitCode: number; lines: string[]; stderrSlice: string }) => void
  readonly reject: (err: Error) => void
}

function defaultSpawnPsql(
  command: string,
  args: readonly string[],
  env: Readonly<Record<string, string>>,
): PsqlChildProcess {
  return spawn(command, [...args], {
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
  })
}

/**
 * Long-lived psql backend session that refuses ALL caller SQL until the exact
 * connection passes pg_control_system().system_identifier verification.
 */
export class VerifiedPsqlSession {
  private readonly child: PsqlChildProcess
  private readonly label: string
  private identityVerified = false
  private readWriteEnabled = false
  private backendPid: number | null = null
  private stepSeq = 0
  private closed = false
  private closeCode: number | null = null
  private stdoutBuffer = ''
  private stderrAll = ''
  private activeStep: PendingStep | null = null
  private queue: Promise<void> = Promise.resolve()
  private closeWaiters: Array<() => void> = []

  private constructor(child: PsqlChildProcess, label: string) {
    this.child = child
    this.label = label

    child.stdout.on('data', (chunk: Buffer) => {
      this.stdoutBuffer += chunk.toString('utf8')
      const parts = this.stdoutBuffer.split(/\r?\n/)
      this.stdoutBuffer = parts.pop() ?? ''
      for (const line of parts) {
        this.handleStdoutLine(line)
      }
    })

    child.stderr.on('data', (chunk: Buffer) => {
      this.stderrAll += chunk.toString('utf8')
    })

    child.on('error', (err: Error) => {
      this.closed = true
      this.closeCode = 1
      const step = this.activeStep
      this.activeStep = null
      if (step) {
        step.reject(new Error(`${this.label}: psql process error: ${redactSensitiveText(err.message)}`))
      }
      this.flushCloseWaiters()
    })

    child.on('close', (code: number | null) => {
      if (this.stdoutBuffer !== '') {
        this.handleStdoutLine(this.stdoutBuffer)
        this.stdoutBuffer = ''
      }
      this.closed = true
      this.closeCode = code ?? 1
      const step = this.activeStep
      this.activeStep = null
      if (step) {
        step.resolve({
          exited: true,
          exitCode: this.closeCode,
          lines: step.lines,
          stderrSlice: this.stderrAll.slice(step.stderrStart),
        })
      }
      this.flushCloseWaiters()
    })
  }

  private flushCloseWaiters(): void {
    const waiters = this.closeWaiters
    this.closeWaiters = []
    for (const resolve of waiters) {
      resolve()
    }
  }

  private handleStdoutLine(line: string): void {
    const step = this.activeStep
    if (!step) return
    if (line === step.sentinel) {
      this.activeStep = null
      step.resolve({ exited: false, lines: step.lines })
      return
    }
    step.lines.push(line)
  }

  static async open(options: PsqlSessionOpenOptions): Promise<VerifiedPsqlSession> {
    if (options.signal?.aborted) {
      throw new Error(`${options.label ?? 'psql'}: aborted before opening connection.`)
    }
    const cleanEnv = buildScrubbedPgEnv(options.postgresEnv)
    const psqlPath = options.psqlPath ?? DEFAULT_PSQL_PATH
    const spawnFn = options.spawnImpl ?? defaultSpawnPsql
    const label = options.label ?? 'psql-session'

    const child = spawnFn(psqlPath, PSQL_INTERACTIVE_ARGS, cleanEnv)
    const session = new VerifiedPsqlSession(child, label)

    try {
      await session.verifyIdentityGate(options.signal)
      return session
    } catch (err) {
      await session.terminateAndWait()
      throw err
    }
  }

  get isIdentityVerified(): boolean {
    return this.identityVerified
  }

  get pid(): number | null {
    return this.backendPid
  }

  get isClosed(): boolean {
    return this.closed
  }

  private async verifyIdentityGate(signal?: AbortSignal): Promise<void> {
    const sql = [
      'SET SESSION default_transaction_read_only = on;',
      "SELECT pg_catalog.pg_backend_pid()::text || '|' || c.system_identifier::text || '|' || current_user",
      'FROM pg_catalog.pg_control_system() AS c;',
    ].join('\n')

    const res = await this.enqueueStep(sql, { allowUnverified: true, signal })
    if (res.exited) {
      const parsedErr = parsePsqlVerboseError(res.stderrSlice)
      throw new Error(`${this.label}: server identity check exited (${res.exitCode}): ${parsedErr.message}`)
    }

    const dataLines = res.lines.map((l) => l.trim()).filter((l) => l !== '' && l !== 'SET')
    if (dataLines.length !== 1) {
      throw new Error(`${this.label}: expected 1 server identity row, got ${dataLines.length}.`)
    }
    const parts = dataLines[0].split('|')
    if (parts.length !== 3) {
      throw new Error(`${this.label}: malformed server identity output.`)
    }
    const [pidText, sysId, currentUser] = parts
    const pidNum = Number.parseInt(pidText, 10)
    if (!Number.isInteger(pidNum) || pidNum <= 0) {
      throw new Error(`${this.label}: invalid PostgreSQL backend PID "${pidText}".`)
    }

    const idCheck = validateServerIdentity(sysId)
    if (!idCheck.ok) {
      throw new Error(`${this.label}: ${idCheck.reasons.join(' ')}`)
    }
    if (currentUser !== 'postgres') {
      throw new Error(`${this.label}: expected PostgreSQL role postgres, got "${currentUser}".`)
    }

    this.backendPid = pidNum
    this.identityVerified = true
  }

  /**
   * Executes a read-only SQL step after verifying connection identity.
   */
  async queryReadOnly(sql: string, signal?: AbortSignal): Promise<readonly string[]> {
    if (!this.identityVerified) {
      throw new Error(`${this.label}: REFUSED SQL before server identity verification completed.`)
    }
    const res = await this.enqueueStep(sql, { allowUnverified: false, signal })
    if (res.exited) {
      const err = parsePsqlVerboseError(res.stderrSlice)
      throw new PsqlQueryError(`${this.label}: query failed: ${err.message}`, {
        sqlstate: err.sqlstate,
        hint: err.hint,
        exitCode: res.exitCode,
      })
    }
    return res.lines
  }

  /**
   * Executes a read-write SQL step strictly gated on identityVerified === true.
   * When expectFailure is false (default), SQL errors throw PsqlQueryError.
   * When expectFailure is true, top-level SQL/RPC aborts under ON_ERROR_STOP=1
   * return { ok: false, sqlstate, hint, message, exitCode }.
   */
  async execWrite(
    sql: string,
    options: { readonly expectFailure?: boolean; readonly signal?: AbortSignal } = {},
  ): Promise<PsqlExecutionResult> {
    if (!this.identityVerified || this.backendPid === null) {
      throw new Error(`${this.label}: REFUSED write SQL before server identity verification completed.`)
    }
    const prefix = this.readWriteEnabled ? '' : 'RESET default_transaction_read_only;\n'
    this.readWriteEnabled = true
    const res = await this.enqueueStep(`${prefix}${sql}`, {
      allowUnverified: false,
      signal: options.signal,
    })
    if (!res.exited) {
      return { ok: true, lines: res.lines }
    }
    const parsedErr = parsePsqlVerboseError(res.stderrSlice)
    if (options.expectFailure) {
      return {
        ok: false,
        sqlstate: parsedErr.sqlstate,
        hint: parsedErr.hint,
        message: parsedErr.message,
        exitCode: res.exitCode,
      }
    }
    throw new PsqlQueryError(`${this.label}: write failed: ${parsedErr.message}`, {
      sqlstate: parsedErr.sqlstate,
      hint: parsedErr.hint,
      exitCode: res.exitCode,
    })
  }

  private enqueueStep(
    sql: string,
    opts: { readonly allowUnverified: boolean; readonly signal?: AbortSignal },
  ): Promise<{ exited: false; lines: string[] } | { exited: true; exitCode: number; lines: string[]; stderrSlice: string }> {
    const run = this.queue.then(() => this.runSingleStep(sql, opts))
    this.queue = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  private runSingleStep(
    sql: string,
    opts: { readonly allowUnverified: boolean; readonly signal?: AbortSignal },
  ): Promise<{ exited: false; lines: string[] } | { exited: true; exitCode: number; lines: string[]; stderrSlice: string }> {
    if (!opts.allowUnverified && !this.identityVerified) {
      return Promise.reject(
        new Error(`${this.label}: SECURITY GATE blocked SQL execution on unverified connection.`),
      )
    }
    if (this.closed) {
      return Promise.reject(new Error(`${this.label}: psql session is already closed.`))
    }
    if (opts.signal?.aborted) {
      return Promise.reject(new Error(`${this.label}: step aborted before dispatch.`))
    }
    if (sql.includes('__P7_STEP_')) {
      return Promise.reject(new Error(`${this.label}: SQL payload must not contain sentinel prefix.`))
    }

    this.stepSeq += 1
    const sentinel = `__P7_STEP_${this.stepSeq}__`
    const trimmed = sql.trim()
    const normalizedSql = trimmed.endsWith(';') ? trimmed : `${trimmed};`

    return new Promise((resolve, reject) => {
      let aborted = false
      const onAbort = () => {
        aborted = true
        this.activeStep = null
        try {
          this.child.kill('SIGTERM')
        } catch {
          // ignore if process already exited
        }
        reject(new Error(`${this.label}: SQL step aborted by signal.`))
      }

      if (opts.signal) {
        opts.signal.addEventListener('abort', onAbort, { once: true })
      }

      this.activeStep = {
        sentinel,
        lines: [],
        stderrStart: this.stderrAll.length,
        resolve: (outcome) => {
          opts.signal?.removeEventListener('abort', onAbort)
          if (!aborted) resolve(outcome)
        },
        reject: (err) => {
          opts.signal?.removeEventListener('abort', onAbort)
          if (!aborted) reject(err)
        },
      }

      this.child.stdin.write(`${normalizedSql}\nSELECT '${sentinel}';\n`)
    })
  }

  /**
   * Sends SIGTERM to cancel any running query/session and waits for process exit.
   */
  async terminateAndWait(): Promise<void> {
    if (this.closed) return
    try {
      this.child.kill('SIGTERM')
    } catch {
      // ignore if exited
    }
    await this.waitForClose(2_000)
    if (!this.closed) {
      try {
        this.child.kill('SIGKILL')
      } catch {
        // ignore if exited
      }
      await this.waitForClose(1_000)
    }
  }

  async close(): Promise<void> {
    if (this.closed) return
    try {
      this.child.stdin.write('\\q\n')
      this.child.stdin.end()
    } catch {
      // ignore broken pipe
    }
    await this.waitForClose(2_000)
    if (!this.closed) {
      await this.terminateAndWait()
    }
  }

  private waitForClose(timeoutMs: number): Promise<void> {
    if (this.closed) return Promise.resolve()
    return new Promise((resolve) => {
      let done = false
      const timer = setTimeout(() => {
        if (done) return
        done = true
        resolve()
      }, timeoutMs)
      this.closeWaiters.push(() => {
        if (done) return
        done = true
        clearTimeout(timer)
        resolve()
      })
    })
  }
}

/**
 * Synchronizes N concurrent workers so all hold verified connections BEFORE
 * releasing their SQL calls together. Rejects cleanly if aborted.
 */
export function createStepBarrier(partyCount: number): {
  readonly arriveAndWait: (signal?: AbortSignal) => Promise<void>
} {
  if (!Number.isInteger(partyCount) || partyCount < 1) {
    throw new RangeError('partyCount must be a positive integer.')
  }
  let arrived = 0
  let broken: Error | null = null
  const waiters: Array<{ resolve: () => void; reject: (err: Error) => void }> = []

  const breakBarrier = (reason: Error) => {
    if (broken) return
    broken = reason
    while (waiters.length > 0) {
      waiters.shift()!.reject(reason)
    }
  }

  return {
    arriveAndWait(signal?: AbortSignal): Promise<void> {
      if (broken) return Promise.reject(broken)
      if (signal?.aborted) {
        const err = new Error('Barrier wait aborted before arrival.')
        breakBarrier(err)
        return Promise.reject(err)
      }
      arrived += 1
      if (arrived === partyCount) {
        while (waiters.length > 0) {
          waiters.shift()!.resolve()
        }
        return Promise.resolve()
      }
      return new Promise<void>((resolve, reject) => {
        const entry = {
          resolve: () => {
            signal?.removeEventListener('abort', onAbort)
            resolve()
          },
          reject: (err: Error) => {
            signal?.removeEventListener('abort', onAbort)
            reject(err)
          },
        }
        const onAbort = () => {
          breakBarrier(new Error('Barrier wait aborted by signal.'))
        }
        signal?.addEventListener('abort', onAbort, { once: true })
        waiters.push(entry)
      })
    },
  }
}
