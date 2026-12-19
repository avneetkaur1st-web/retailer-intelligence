// Local-only unit tests for Checkpoint 3B isolated provisioning & Track A seeding
// (ZERO database or network connections; uses mocks and temp files only).
//
// Run with Node's built-in test runner:
//   node --test tests/unit/stage9Phase7Provisioning.test.ts

import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, it } from 'node:test'
import {
  CACHE_FILE_NAME,
  generateProvisioningAttemptId,
  generateStrongPassword,
  isCacheReadyForTrackB,
  prepareAndVerifyCredentialCache,
  PROVISIONING_ATTEMPT_METADATA_KEY,
  promptServiceRoleKeyNonEchoed,
  runCheckpoint3BProvisioning,
  type Phase7CredentialCache,
} from '../../supabase/tests/stage9-phase7/provisionFixtures.ts'
import {
  DIRECT_POSTGRES_HOST,
  EXPECTED_SERVER_IDENTITY,
  FORBIDDEN_LIVE_PROJECT_REF,
  ISOLATED_PROJECT_REF,
} from '../../supabase/tests/stage9-phase7/safetyGuards.ts'
import {
  buildTrackASeedSql,
  PHASE7_ACCOUNT_SPECS,
  TRACK_A_BUSINESS_A_ID,
  TRACK_A_BUSINESS_B_ID,
  TRACK_A_PRODUCTS,
} from '../../supabase/tests/stage9-phase7/trackAFixtures.ts'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

after(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function makePgEnv(dir: string): Record<string, string> {
  const sslCert = join(dir, 'ca.crt')
  const pgPass = join(dir, 'stage9.pgpass')
  writeFileSync(sslCert, '-----BEGIN CERTIFICATE-----\nFIXTURE\n-----END CERTIFICATE-----\n', { mode: 0o600 })
  writeFileSync(pgPass, `${DIRECT_POSTGRES_HOST}:5432:postgres:postgres:synthetic_nonsecret\n`, { mode: 0o600 })
  chmodSync(pgPass, 0o600)
  return {
    PGHOST: DIRECT_POSTGRES_HOST,
    PGPORT: '5432',
    PGUSER: 'postgres',
    PGDATABASE: 'postgres',
    PGPASSFILE: pgPass,
    PGSSLMODE: 'verify-full',
    PGSSLROOTCERT: sslCert,
  }
}

describe('Track A manifest & guarded SQL seed', () => {
  it('defines 7 Track A products with exactly 6 positive-stock initial_imports and 0 stock on P7A_ZERO', () => {
    assert.equal(TRACK_A_PRODUCTS.length, 7)
    const positive = TRACK_A_PRODUCTS.filter((p) => p.hasInitialMovement)
    const zero = TRACK_A_PRODUCTS.filter((p) => !p.hasInitialMovement)
    assert.equal(positive.length, 6)
    assert.equal(zero.length, 1)
    assert.equal(zero[0].alias, 'P7A_ZERO')
    assert.equal(zero[0].currentStock, '0.000')
    assert.equal(zero[0].movementId, null)

    const sql = buildTrackASeedSql({
      u7a: '9a1e700a-0000-4000-8000-010000000001',
      u7b: '9a1e700a-0000-4000-8000-010000000002',
      u7i: '9a1e700a-0000-4000-8000-010000000003',
    })
    assert.match(sql, new RegExp(EXPECTED_SERVER_IDENTITY))
    assert.match(sql, new RegExp(TRACK_A_BUSINESS_A_ID))
    assert.match(sql, new RegExp(TRACK_A_BUSINESS_B_ID))
    assert.equal(sql.includes('9a1e5000-'), false)
    assert.equal(sql.toLowerCase().includes('delights'), false)
  })
})

describe('Checkpoint 3B credential cache & pre-flight safety', () => {
  it('generates unique high-entropy passwords and enforces 0700/0600 non-symlink cache', () => {
    const p1 = generateStrongPassword()
    const p2 = generateStrongPassword()
    assert.notEqual(p1, p2)
    assert.ok(p1.length >= 32)

    const runtimeDir = join(makeTempDir('p7-cache-'), 'auth-cache')
    const { cachePath, cache } = prepareAndVerifyCredentialCache(runtimeDir)

    const dirStat = lstatSync(runtimeDir)
    assert.equal(dirStat.mode & 0o777, 0o700)
    const fileStat = lstatSync(cachePath)
    assert.equal(fileStat.isSymbolicLink(), false)
    assert.equal(fileStat.mode & 0o777, 0o600)

    assert.equal(cache.projectRef, ISOLATED_PROJECT_REF)
    assert.deepEqual(Object.keys(cache).sort(), ['accounts', 'projectRef'])
    assert.deepEqual(Object.keys(cache.accounts).sort(), ['u7a', 'u7b', 'u7i'])

    // Subsequent call preserves the exact generated passwords instead of overwriting them.
    const second = prepareAndVerifyCredentialCache(runtimeDir)
    assert.equal(second.cache.accounts.u7a.password, cache.accounts.u7a.password)
    assert.equal(cache.accounts.u7a.state, 'password_generated')
    assert.equal(cache.accounts.u7a.createAttemptedAt, null)
    assert.equal(cache.accounts.u7a.createAttemptId, null)
    assert.equal(cache.accounts.u7a.verifiedAt, null)
    assert.equal(isCacheReadyForTrackB(cache), false)

    const a1 = generateProvisioningAttemptId()
    const a2 = generateProvisioningAttemptId()
    assert.notEqual(a1, a2)
    assert.ok(a1.length >= 16)

    // Insecure cache file permissions, symlinks, or corrupt provenance fail closed before any Auth API call.
    chmodSync(cachePath, 0o644)
    assert.throws(() => prepareAndVerifyCredentialCache(runtimeDir), /0600/)
    chmodSync(cachePath, 0o600)

    const savedValidRaw = readFileSync(cachePath, 'utf8')
    writeFileSync(cachePath, '{not valid json', { mode: 0o600 })
    assert.throws(() => prepareAndVerifyCredentialCache(runtimeDir))

    const badProvenance = JSON.parse(savedValidRaw) as {
      projectRef: string
      accounts: Record<string, Record<string, unknown>>
    }
    badProvenance.accounts.u7a.state = 'provisioned_verified'
    badProvenance.accounts.u7a.userId = null
    writeFileSync(cachePath, `${JSON.stringify(badProvenance, null, 2)}\n`, { mode: 0o600 })
    assert.throws(() => prepareAndVerifyCredentialCache(runtimeDir), /provenance/)
    writeFileSync(cachePath, savedValidRaw, { mode: 0o600 })

    // Pre-existing runtime directory with wrong permissions fails closed WITHOUT chmodding it.
    const badPermDir = join(makeTempDir('p7-bad-dir-'), 'existing-0755')
    mkdirSync(badPermDir, { mode: 0o755 })
    chmodSync(badPermDir, 0o755)
    assert.throws(() => prepareAndVerifyCredentialCache(badPermDir), /0700/)
    assert.equal(lstatSync(badPermDir).mode & 0o777, 0o755)

    const symDir = makeTempDir('p7-sym-')
    const realFile = join(symDir, 'real.json')
    writeFileSync(realFile, '{}', { mode: 0o600 })
    const linkDir = join(symDir, 'runtime')
    mkdirSync(linkDir, { mode: 0o700 })
    symlinkSync(realFile, join(linkDir, CACHE_FILE_NAME))
    assert.throws(() => prepareAndVerifyCredentialCache(linkDir), /not a regular non-symlink/)
  })

  it('refuses wrong server identity or live project config before creating cache or calling Auth Admin API', async () => {
    const dir = makeTempDir('p7-bad-sysid-')
    const pgEnv = makePgEnv(dir)
    const runtimeDir = join(dir, 'runtime')
    let fetchCalled = false
    let promptCalled = false

    await assert.rejects(
      () =>
        runCheckpoint3BProvisioning({
          runtimeDir,
          postgresEnv: pgEnv,
          readServiceRoleKey: async () => {
            promptCalled = true
            return 'synthetic-key'
          },
          fetchImpl: async () => {
            fetchCalled = true
            throw new Error('must not be called')
          },
          runPsql: async () => ({
            exitCode: 0,
            stdout: '9999999999999999999\n',
            stderr: '',
          }),
        }),
      /system_identifier mismatch/,
    )

    assert.equal(fetchCalled, false)
    assert.equal(promptCalled, false)

    await assert.rejects(
      () =>
        runCheckpoint3BProvisioning({
          runtimeDir,
          postgresEnv: { ...pgEnv, PGHOST: `db.${FORBIDDEN_LIVE_PROJECT_REF}.supabase.co` },
        }),
      /live project/,
    )
  })
})

describe('Checkpoint 3B mocked end-to-end provisioning & failure recovery', () => {
  it('writes 0600 cache first, creates U7A/U7B/U7I, seeds Track A, and omits secrets from report', async () => {
    const dir = makeTempDir('p7-ok-')
    const pgEnv = makePgEnv(dir)
    const runtimeDir = join(dir, 'runtime')
    const createdEmails: string[] = []
    const seenSeedSqls: string[] = []
    const syntheticIds: Record<string, string> = {
      'phase7-retailer-a@ri-phase7.example.test': '9a1e700a-0000-4000-8000-010000000001',
      'phase7-retailer-b@ri-phase7.example.test': '9a1e700a-0000-4000-8000-010000000002',
      'phase7-investor@ri-phase7.example.test': '9a1e700a-0000-4000-8000-010000000003',
    }
    const existingServerUsers: Array<Record<string, unknown>> = []
    let sawCacheBeforeFirstPost = false

    const report = await runCheckpoint3BProvisioning({
      runtimeDir,
      postgresEnv: pgEnv,
      readServiceRoleKey: async () => 'synthetic-service-role-key-fixture',
      fetchImpl: async (url, init) => {
        if (init.method === 'GET' && url.includes('/auth/v1/admin/users')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ users: existingServerUsers }),
            text: async () => '',
          }
        }
        if (init.method === 'POST' && url.endsWith('/auth/v1/admin/users')) {
          assert.equal(init.redirect, 'error')
          assert.ok(init.signal instanceof AbortSignal)
          const body = JSON.parse(init.body ?? '{}') as {
            email: string
            email_confirm: boolean
            user_metadata: {
              role: string
              full_name: string
              [PROVISIONING_ATTEMPT_METADATA_KEY]?: string
            }
          }
          // Every account MUST have persisted its create_attempted marker AND CSPRNG attempt ID BEFORE its POST is sent.
          const cacheRaw = readFileSync(join(runtimeDir, CACHE_FILE_NAME), 'utf8')
          const parsed = JSON.parse(cacheRaw) as Phase7CredentialCache
          const matchingSpec = PHASE7_ACCOUNT_SPECS.find((s) => s.email === body.email)
          assert.ok(matchingSpec)
          const cachedEntry = parsed.accounts[matchingSpec.alias]
          assert.equal(cachedEntry.state, 'create_attempted')
          assert.ok(cachedEntry.createAttemptedAt !== null)
          assert.ok(cachedEntry.createAttemptId !== null)
          assert.equal(body.user_metadata[PROVISIONING_ATTEMPT_METADATA_KEY], cachedEntry.createAttemptId)
          if (createdEmails.length === 0) {
            sawCacheBeforeFirstPost = cachedEntry.password.length >= 24
          }
          assert.equal(body.email_confirm, true)
          createdEmails.push(body.email)
          const record = {
            id: syntheticIds[body.email],
            email: body.email,
            email_confirmed_at: '2026-12-18T08:45:00Z',
            user_metadata: body.user_metadata,
          }
          existingServerUsers.push(record)
          return {
            ok: true,
            status: 201,
            json: async () => ({ user: record }),
            text: async () => '',
          }
        }
        throw new Error(`Unexpected fetch ${init.method} ${url}`)
      },
      runPsql: async (sql) => {
        if (sql.includes('default_transaction_read_only') && sql.includes('pg_control_system()')) {
          return { exitCode: 0, stdout: `${EXPECTED_SERVER_IDENTITY}\n`, stderr: '' }
        }
        if (sql.includes('ORDER BY pf.email;')) {
          const lines = PHASE7_ACCOUNT_SPECS.map(
            (s) => `${syntheticIds[s.email]}|${s.email}|${s.role}|true`,
          ).join('\n')
          return { exitCode: 0, stdout: `${lines}\n`, stderr: '' }
        }
        seenSeedSqls.push(sql)
        return { exitCode: 0, stdout: '', stderr: '' }
      },
    })

    assert.equal(sawCacheBeforeFirstPost, true)
    assert.deepEqual(createdEmails, PHASE7_ACCOUNT_SPECS.map((s) => s.email))
    assert.equal(seenSeedSqls.length, 1)
    assert.deepEqual(report.trackASeed, {
      businesses: 2,
      products: 7,
      initialImports: 6,
      sales: 0,
      counters: 0,
    })

    const cacheAfter = JSON.parse(readFileSync(report.credentialCachePath, 'utf8')) as Phase7CredentialCache
    assert.equal(report.passwordProvenanceVerified, true)
    assert.equal(isCacheReadyForTrackB(cacheAfter), true)
    const serializedReport = JSON.stringify(report)
    assert.equal(serializedReport.includes('synthetic-service-role-key-fixture'), false)
    assert.equal(serializedReport.includes(cacheAfter.accounts.u7a.password), false)
    assert.equal(serializedReport.includes(cacheAfter.accounts.u7b.password), false)
    assert.equal(serializedReport.includes(cacheAfter.accounts.u7i.password), false)
  })

  it('reconciles existing user when prior creation-attempt marker exists and rejects ambiguous blind retries', async () => {
    const dir = makeTempDir('p7-reconcile-')
    const pgEnv = makePgEnv(dir)
    const runtimeDir = join(dir, 'runtime')

    const { cachePath, cache: initialCache } = prepareAndVerifyCredentialCache(runtimeDir)
    const originalU7aPassword = initialCache.accounts.u7a.password
    const originalU7bPassword = initialCache.accounts.u7b.password

    const u7aId = '9a1e700a-0000-4000-8000-010000000001'
    const u7bId = '9a1e700a-0000-4000-8000-010000000002'
    const u7iId = '9a1e700a-0000-4000-8000-010000000003'

    const u7aAttemptId = generateProvisioningAttemptId()

    // Persist a valid prior creation-attempt marker + attemptId for u7a (matching server metadata).
    const seededCache: Phase7CredentialCache = {
      ...initialCache,
      accounts: {
        ...initialCache.accounts,
        u7a: {
          ...initialCache.accounts.u7a,
          state: 'create_attempted',
          createAttemptedAt: '2026-12-18T08:40:00Z',
          createAttemptId: u7aAttemptId,
          verifiedAt: null,
        },
      },
    }
    writeFileSync(cachePath, `${JSON.stringify(seededCache, null, 2)}\n`, { mode: 0o600 })

    const serverUsers: Array<Record<string, unknown>> = [
      {
        id: u7aId,
        email: PHASE7_ACCOUNT_SPECS[0].email,
        email_confirmed_at: '2026-12-18T08:45:00Z',
        user_metadata: {
          role: 'retailer',
          full_name: 'Phase 7 Retailer A',
          [PROVISIONING_ATTEMPT_METADATA_KEY]: u7aAttemptId,
        },
      },
    ]

    let u7aPostAttempts = 0
    let u7bPostAttempts = 0

    const report = await runCheckpoint3BProvisioning({
      runtimeDir,
      postgresEnv: pgEnv,
      readServiceRoleKey: async () => 'synthetic-service-role-key-fixture',
      fetchImpl: async (url, init) => {
        assert.equal(init.redirect, 'error')
        assert.ok(init.signal instanceof AbortSignal)
        if (init.method === 'GET') {
          return {
            ok: true,
            status: 200,
            json: async () => ({ users: serverUsers }),
            text: async () => '',
          }
        }
        const body = JSON.parse(init.body ?? '{}') as {
          email: string
          password: string
          user_metadata: { role: string; full_name: string }
        }
        if (body.email === PHASE7_ACCOUNT_SPECS[0].email) {
          u7aPostAttempts += 1
          throw new Error('must not POST u7a when prior marker allows safe reconciliation')
        }
        if (body.email === PHASE7_ACCOUNT_SPECS[1].email) {
          u7bPostAttempts += 1
          assert.equal(body.password, originalU7bPassword)
          // Simulate ambiguous network drop AFTER server committed user creation.
          serverUsers.push({
            id: u7bId,
            email: body.email,
            email_confirmed_at: '2026-12-18T08:46:00Z',
            user_metadata: body.user_metadata,
          })
          throw new Error('ECONNRESET after server created u7b')
        }
        const rec = {
          id: u7iId,
          email: body.email,
          email_confirmed_at: '2026-12-18T08:47:00Z',
          user_metadata: body.user_metadata,
        }
        serverUsers.push(rec)
        return {
          ok: true,
          status: 201,
          json: async () => ({ user: rec }),
          text: async () => '',
        }
      },
      runPsql: async (sql) => {
        if (sql.includes('default_transaction_read_only') && sql.includes('pg_control_system()')) {
          return { exitCode: 0, stdout: `${EXPECTED_SERVER_IDENTITY}\n`, stderr: '' }
        }
        if (sql.includes('ORDER BY pf.email;')) {
          return {
            exitCode: 0,
            stdout: [
              `${u7aId}|${PHASE7_ACCOUNT_SPECS[0].email}|retailer|true`,
              `${u7bId}|${PHASE7_ACCOUNT_SPECS[1].email}|retailer|true`,
              `${u7iId}|${PHASE7_ACCOUNT_SPECS[2].email}|investor|true`,
            ].join('\n'),
            stderr: '',
          }
        }
        return { exitCode: 0, stdout: '', stderr: '' }
      },
    })

    assert.equal(u7aPostAttempts, 0)
    assert.equal(u7bPostAttempts, 1)
    assert.deepEqual(
      report.accounts.map((a) => [a.alias, a.action]),
      [
        ['u7a', 'reconciled_existing'],
        ['u7b', 'reconciled_existing'],
        ['u7i', 'created'],
      ],
    )
    const afterCache = JSON.parse(readFileSync(report.credentialCachePath, 'utf8')) as Phase7CredentialCache
    assert.equal(afterCache.accounts.u7a.password, originalU7aPassword)
    assert.equal(afterCache.accounts.u7b.password, originalU7bPassword)
    assert.equal(afterCache.accounts.u7b.userId, u7bId)
    assert.equal(isCacheReadyForTrackB(afterCache), true)
  })

  it('stops for manual reconciliation when existing user has NO creation-attempt marker (including fresh cache)', async () => {
    for (const preInitializeCache of [true, false]) {
      const dir = makeTempDir('p7-no-marker-')
      const pgEnv = makePgEnv(dir)
      const runtimeDir = join(dir, 'runtime')
      if (preInitializeCache) {
        prepareAndVerifyCredentialCache(runtimeDir)
      }

      let postAttempts = 0
      let seedAttempted = false
      const u7aId = '9a1e700a-0000-4000-8000-010000000001'

      await assert.rejects(
        () =>
          runCheckpoint3BProvisioning({
            runtimeDir,
            postgresEnv: pgEnv,
            readServiceRoleKey: async () => 'synthetic-service-role-key-fixture',
            fetchImpl: async (url, init) => {
              if (init.method === 'GET' && url.includes('/auth/v1/admin/users')) {
                return {
                  ok: true,
                  status: 200,
                  json: async () => ({
                    users: [
                      {
                        id: u7aId,
                        email: PHASE7_ACCOUNT_SPECS[0].email,
                        email_confirmed_at: '2026-12-18T08:45:00Z',
                        user_metadata: { role: 'retailer', full_name: 'Phase 7 Retailer A' },
                      },
                    ],
                  }),
                  text: async () => '',
                }
              }
              postAttempts += 1
              throw new Error('must never POST when existing user lacks marker')
            },
            runPsql: async (sql) => {
              if (sql.includes('pg_control_system()') && sql.includes('default_transaction_read_only')) {
                return { exitCode: 0, stdout: `${EXPECTED_SERVER_IDENTITY}\n`, stderr: '' }
              }
              seedAttempted = true
              return { exitCode: 0, stdout: '', stderr: '' }
            },
          }),
        /no matching prior creation-attempt marker/,
      )

      assert.equal(postAttempts, 0)
      assert.equal(seedAttempted, false)
      const savedCache = JSON.parse(readFileSync(join(runtimeDir, CACHE_FILE_NAME), 'utf8')) as Phase7CredentialCache
      assert.equal(savedCache.accounts.u7a.state, 'password_generated')
      assert.equal(isCacheReadyForTrackB(savedCache), false)
    }
  })

  it('stops when recorded userId in cache mismatches existing Auth userId', async () => {
    const dir = makeTempDir('p7-id-mismatch-')
    const pgEnv = makePgEnv(dir)
    const runtimeDir = join(dir, 'runtime')
    const { cachePath, cache } = prepareAndVerifyCredentialCache(runtimeDir)

    const u7aAttemptId = generateProvisioningAttemptId()
    const mismatchCache: Phase7CredentialCache = {
      ...cache,
      accounts: {
        ...cache.accounts,
        u7a: {
          ...cache.accounts.u7a,
          userId: '9a1e700a-0000-4000-8000-010000000099',
          state: 'create_attempted',
          createAttemptedAt: '2026-12-18T08:40:00Z',
          createAttemptId: u7aAttemptId,
          verifiedAt: null,
        },
      },
    }
    writeFileSync(cachePath, `${JSON.stringify(mismatchCache, null, 2)}\n`, { mode: 0o600 })

    let postCount = 0
    await assert.rejects(
      () =>
        runCheckpoint3BProvisioning({
          runtimeDir,
          postgresEnv: pgEnv,
          readServiceRoleKey: async () => 'synthetic-service-role-key-fixture',
          fetchImpl: async (_url, init) => {
            if (init.method === 'GET') {
              return {
                ok: true,
                status: 200,
                json: async () => ({
                  users: [
                    {
                      id: '9a1e700a-0000-4000-8000-010000000001',
                      email: PHASE7_ACCOUNT_SPECS[0].email,
                      email_confirmed_at: '2026-12-18T08:45:00Z',
                      user_metadata: {
                        role: 'retailer',
                        full_name: 'Phase 7 Retailer A',
                        [PROVISIONING_ATTEMPT_METADATA_KEY]: u7aAttemptId,
                      },
                    },
                  ],
                }),
                text: async () => '',
              }
            }
            postCount += 1
            throw new Error('must not POST on recorded userId mismatch')
          },
          runPsql: async () => ({ exitCode: 0, stdout: `${EXPECTED_SERVER_IDENTITY}\n`, stderr: '' }),
        }),
      /Recorded user ID mismatch/,
    )
    assert.equal(postCount, 0)
  })

  it('stops on crash before POST followed by an unrelated existing user (missing or different attempt ID)', async () => {
    for (const serverMetadataMarker of [undefined, generateProvisioningAttemptId()]) {
      const dir = makeTempDir('p7-crash-before-post-')
      const pgEnv = makePgEnv(dir)
      const runtimeDir = join(dir, 'runtime')
      const { cachePath, cache } = prepareAndVerifyCredentialCache(runtimeDir)

      // Simulate crash right after persisting create_attempted + createAttemptId BEFORE sending POST.
      const prePostAttemptId = generateProvisioningAttemptId()
      const crashedCache: Phase7CredentialCache = {
        ...cache,
        accounts: {
          ...cache.accounts,
          u7a: {
            ...cache.accounts.u7a,
            state: 'create_attempted',
            createAttemptedAt: '2026-12-18T08:40:00Z',
            createAttemptId: prePostAttemptId,
            verifiedAt: null,
          },
        },
      }
      writeFileSync(cachePath, `${JSON.stringify(crashedCache, null, 2)}\n`, { mode: 0o600 })

      let postAttempts = 0
      const unrelatedUserId = '9a1e700a-0000-4000-8000-010000000077'

      await assert.rejects(
        () =>
          runCheckpoint3BProvisioning({
            runtimeDir,
            postgresEnv: pgEnv,
            readServiceRoleKey: async () => 'synthetic-service-role-key-fixture',
            fetchImpl: async (_url, init) => {
              if (init.method === 'GET') {
                return {
                  ok: true,
                  status: 200,
                  json: async () => ({
                    users: [
                      {
                        id: unrelatedUserId,
                        email: PHASE7_ACCOUNT_SPECS[0].email,
                        email_confirmed_at: '2026-12-18T08:45:00Z',
                        user_metadata:
                          serverMetadataMarker === undefined
                            ? { role: 'retailer', full_name: 'Unrelated User' }
                            : {
                                role: 'retailer',
                                full_name: 'Unrelated User',
                                [PROVISIONING_ATTEMPT_METADATA_KEY]: serverMetadataMarker,
                              },
                      },
                    ],
                  }),
                  text: async () => '',
                }
              }
              postAttempts += 1
              throw new Error('must never POST, reset password, or retry on missing/mismatched marker')
            },
            runPsql: async () => ({ exitCode: 0, stdout: `${EXPECTED_SERVER_IDENTITY}\n`, stderr: '' }),
          }),
        serverMetadataMarker === undefined ? /missing custom metadata marker/ : /metadata attempt ID mismatch/,
      )

      assert.equal(postAttempts, 0)
      const cacheAfter = JSON.parse(readFileSync(cachePath, 'utf8')) as Phase7CredentialCache
      assert.equal(cacheAfter.accounts.u7a.password, cache.accounts.u7a.password)
      assert.equal(cacheAfter.accounts.u7a.userId, null)
      assert.equal(cacheAfter.accounts.u7a.state, 'create_attempted')
      assert.equal(isCacheReadyForTrackB(cacheAfter), false)
    }
  })

  it('stops when an ambiguous POST resolves to an existing user with a different or missing metadata marker', async () => {
    const dir = makeTempDir('p7-ambiguous-mismatch-')
    const pgEnv = makePgEnv(dir)
    const runtimeDir = join(dir, 'runtime')
    let lookupCount = 0
    let postCount = 0

    await assert.rejects(
      () =>
        runCheckpoint3BProvisioning({
          runtimeDir,
          postgresEnv: pgEnv,
          readServiceRoleKey: async () => 'synthetic-service-role-key-fixture',
          fetchImpl: async (_url, init) => {
            if (init.method === 'GET') {
              lookupCount += 1
              if (lookupCount === 1) {
                return { ok: true, status: 200, json: async () => ({ users: [] }), text: async () => '' }
              }
              return {
                ok: true,
                status: 200,
                json: async () => ({
                  users: [
                    {
                      id: '9a1e700a-0000-4000-8000-010000000088',
                      email: PHASE7_ACCOUNT_SPECS[0].email,
                      email_confirmed_at: '2026-12-18T08:45:00Z',
                      user_metadata: {
                        role: 'retailer',
                        full_name: 'Different Attempt Owner',
                        [PROVISIONING_ATTEMPT_METADATA_KEY]: generateProvisioningAttemptId(),
                      },
                    },
                  ],
                }),
                text: async () => '',
              }
            }
            postCount += 1
            throw new Error('ambiguous timeout after POST')
          },
          runPsql: async () => ({ exitCode: 0, stdout: `${EXPECTED_SERVER_IDENTITY}\n`, stderr: '' }),
        }),
      /metadata attempt ID mismatch/,
    )

    assert.equal(postCount, 1)
    assert.equal(lookupCount, 2)
  })

  it('supports partial provisioning failure followed by safe restart without regenerating passwords or duplicating users', async () => {
    const dir = makeTempDir('p7-partial-restart-')
    const pgEnv = makePgEnv(dir)
    const runtimeDir = join(dir, 'runtime')

    const u7aId = '9a1e700a-0000-4000-8000-010000000001'
    const u7bId = '9a1e700a-0000-4000-8000-010000000002'
    const u7iId = '9a1e700a-0000-4000-8000-010000000003'
    const serverUsers: Array<Record<string, unknown>> = []
    let seedRuns = 0

    // Run 1: u7a succeeds, u7b POST fails before server creation, u7i is never touched.
    await assert.rejects(
      () =>
        runCheckpoint3BProvisioning({
          runtimeDir,
          postgresEnv: pgEnv,
          readServiceRoleKey: async () => 'synthetic-service-role-key-fixture',
          fetchImpl: async (_url, init) => {
            if (init.method === 'GET') {
              return {
                ok: true,
                status: 200,
                json: async () => ({ users: serverUsers }),
                text: async () => '',
              }
            }
            const body = JSON.parse(init.body ?? '{}') as {
              email: string
              password: string
              user_metadata: { role: string; full_name: string }
            }
            if (body.email === PHASE7_ACCOUNT_SPECS[0].email) {
              const rec = {
                id: u7aId,
                email: body.email,
                email_confirmed_at: '2026-12-18T08:45:00Z',
                user_metadata: body.user_metadata,
              }
              serverUsers.push(rec)
              return { ok: true, status: 201, json: async () => ({ user: rec }), text: async () => '' }
            }
            throw new Error('Transient upstream 502 before creating u7b')
          },
          runPsql: async (sql) => {
            if (sql.includes('default_transaction_read_only') && sql.includes('pg_control_system()')) {
              return { exitCode: 0, stdout: `${EXPECTED_SERVER_IDENTITY}\n`, stderr: '' }
            }
            seedRuns += 1
            return { exitCode: 0, stdout: '', stderr: '' }
          },
        }),
      /Preserving credential cache with creation-attempt marker/,
    )

    assert.equal(seedRuns, 0)
    const midCache = JSON.parse(readFileSync(join(runtimeDir, CACHE_FILE_NAME), 'utf8')) as Phase7CredentialCache
    assert.equal(midCache.accounts.u7a.state, 'provisioned_verified')
    assert.equal(midCache.accounts.u7a.userId, u7aId)
    assert.ok(midCache.accounts.u7a.createAttemptId !== null)
    assert.equal(midCache.accounts.u7b.state, 'create_attempted')
    assert.equal(midCache.accounts.u7b.userId, null)
    assert.ok(midCache.accounts.u7b.createAttemptId !== null)
    assert.equal(midCache.accounts.u7i.state, 'password_generated')
    assert.equal(midCache.accounts.u7i.createAttemptId, null)
    assert.equal(isCacheReadyForTrackB(midCache), false)

    // Run 2: safe restart reuses exact passwords + u7b attemptId, reconciles u7a, creates u7b and u7i, and seeds Track A.
    const report = await runCheckpoint3BProvisioning({
      runtimeDir,
      postgresEnv: pgEnv,
      readServiceRoleKey: async () => 'synthetic-service-role-key-fixture',
      fetchImpl: async (_url, init) => {
        if (init.method === 'GET') {
          return {
            ok: true,
            status: 200,
            json: async () => ({ users: serverUsers }),
            text: async () => '',
          }
        }
        const body = JSON.parse(init.body ?? '{}') as {
          email: string
          password: string
          user_metadata: {
            role: string
            full_name: string
            [PROVISIONING_ATTEMPT_METADATA_KEY]?: string
          }
        }
        assert.notEqual(body.email, PHASE7_ACCOUNT_SPECS[0].email)
        const expectedPw =
          body.email === PHASE7_ACCOUNT_SPECS[1].email ? midCache.accounts.u7b.password : midCache.accounts.u7i.password
        assert.equal(body.password, expectedPw)
        if (body.email === PHASE7_ACCOUNT_SPECS[1].email) {
          assert.equal(body.user_metadata[PROVISIONING_ATTEMPT_METADATA_KEY], midCache.accounts.u7b.createAttemptId)
        }
        const id = body.email === PHASE7_ACCOUNT_SPECS[1].email ? u7bId : u7iId
        const rec = {
          id,
          email: body.email,
          email_confirmed_at: '2026-12-18T08:48:00Z',
          user_metadata: body.user_metadata,
        }
        serverUsers.push(rec)
        return { ok: true, status: 201, json: async () => ({ user: rec }), text: async () => '' }
      },
      runPsql: async (sql) => {
        if (sql.includes('default_transaction_read_only') && sql.includes('pg_control_system()')) {
          return { exitCode: 0, stdout: `${EXPECTED_SERVER_IDENTITY}\n`, stderr: '' }
        }
        if (sql.includes('ORDER BY pf.email;')) {
          return {
            exitCode: 0,
            stdout: [
              `${u7aId}|${PHASE7_ACCOUNT_SPECS[0].email}|retailer|true`,
              `${u7bId}|${PHASE7_ACCOUNT_SPECS[1].email}|retailer|true`,
              `${u7iId}|${PHASE7_ACCOUNT_SPECS[2].email}|investor|true`,
            ].join('\n'),
            stderr: '',
          }
        }
        seedRuns += 1
        return { exitCode: 0, stdout: '', stderr: '' }
      },
    })

    assert.equal(seedRuns, 1)
    assert.deepEqual(
      report.accounts.map((a) => [a.alias, a.action]),
      [
        ['u7a', 'reconciled_existing'],
        ['u7b', 'created'],
        ['u7i', 'created'],
      ],
    )
    const finalCache = JSON.parse(readFileSync(report.credentialCachePath, 'utf8')) as Phase7CredentialCache
    assert.equal(finalCache.accounts.u7a.password, midCache.accounts.u7a.password)
    assert.equal(finalCache.accounts.u7b.password, midCache.accounts.u7b.password)
    assert.equal(finalCache.accounts.u7i.password, midCache.accounts.u7i.password)
    assert.equal(isCacheReadyForTrackB(finalCache), true)
  })

  it('handles psql SET tags and rejects malformed profile verification rows without TypeError', async () => {
    const dir = makeTempDir('p7-set-tag-')
    const pgEnv = makePgEnv(dir)
    const runtimeDir = join(dir, 'runtime')
    const ids: Record<string, string> = {
      'phase7-retailer-a@ri-phase7.example.test': '9a1e700a-0000-4000-8000-010000000001',
      'phase7-retailer-b@ri-phase7.example.test': '9a1e700a-0000-4000-8000-010000000002',
      'phase7-investor@ri-phase7.example.test': '9a1e700a-0000-4000-8000-010000000003',
    }
    const users: Array<Record<string, unknown>> = []
    let seedExecuted = false

    const report = await runCheckpoint3BProvisioning({
      runtimeDir,
      postgresEnv: pgEnv,
      readServiceRoleKey: async () => 'synthetic-service-role-key-fixture',
      fetchImpl: async (_url, init) => {
        if (init.method === 'GET') {
          return { ok: true, status: 200, json: async () => ({ users }), text: async () => '' }
        }
        const body = JSON.parse(init.body ?? '{}') as {
          email: string
          user_metadata: { role: string; full_name: string }
        }
        const rec = {
          id: ids[body.email],
          email: body.email,
          email_confirmed_at: '2026-12-18T09:17:26Z',
          user_metadata: body.user_metadata,
        }
        users.push(rec)
        return { ok: true, status: 201, json: async () => ({ user: rec }), text: async () => '' }
      },
      runPsql: async (sql) => {
        if (sql.includes('default_transaction_read_only') && sql.includes('pg_control_system()')) {
          return { exitCode: 0, stdout: `SET\n${EXPECTED_SERVER_IDENTITY}\n`, stderr: '' }
        }
        if (sql.includes('ORDER BY pf.email;')) {
          const rows = PHASE7_ACCOUNT_SPECS.map((s) => `${ids[s.email]}|${s.email}|${s.role}|true`).join('\n')
          return { exitCode: 0, stdout: `SET\n${rows}\n`, stderr: '' }
        }
        seedExecuted = true
        return { exitCode: 0, stdout: '', stderr: '' }
      },
    })

    assert.equal(report.ok, true)
    assert.equal(seedExecuted, true)

    // Re-running with malformed profile output fails with explicit structured validation error, never TypeError.
    await assert.rejects(
      () =>
        runCheckpoint3BProvisioning({
          runtimeDir,
          postgresEnv: pgEnv,
          readServiceRoleKey: async () => 'synthetic-service-role-key-fixture',
          fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ users }), text: async () => '' }),
          runPsql: async (sql) => {
            if (sql.includes('default_transaction_read_only') && sql.includes('pg_control_system()')) {
              return { exitCode: 0, stdout: `${EXPECTED_SERVER_IDENTITY}\n`, stderr: '' }
            }
            return { exitCode: 0, stdout: 'UNEXPECTED_SINGLE_TOKEN\n', stderr: '' }
          },
        }),
      /Unexpected profile verification output format/,
    )

    await assert.rejects(
      () =>
        runCheckpoint3BProvisioning({
          runtimeDir,
          postgresEnv: pgEnv,
          readServiceRoleKey: async () => 'synthetic-service-role-key-fixture',
          fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ users }), text: async () => '' }),
          runPsql: async (sql) => {
            if (sql.includes('default_transaction_read_only') && sql.includes('pg_control_system()')) {
              return { exitCode: 0, stdout: `${EXPECTED_SERVER_IDENTITY}\n`, stderr: '' }
            }
            return { exitCode: 0, stdout: `${ids['phase7-retailer-a@ri-phase7.example.test']}||retailer|true\n`, stderr: '' }
          },
        }),
      /Unexpected empty field/,
    )
  })
})

describe('Interactive TTY prompt raw-mode and SIGINT restoration', () => {
  it('restores raw mode and removes listeners on completion, Ctrl+C, and SIGINT', async () => {
    function createMockIo(initialRaw = false) {
      const stdin = new EventEmitter() as EventEmitter & {
        isTTY: boolean
        isRaw: boolean
        paused: boolean
        rawHistory: boolean[]
        resume: () => void
        pause: () => void
        setRawMode: (mode: boolean) => void
      }
      stdin.isTTY = true
      stdin.isRaw = initialRaw
      stdin.paused = false
      stdin.rawHistory = []
      stdin.resume = () => {
        stdin.paused = false
      }
      stdin.pause = () => {
        stdin.paused = true
      }
      stdin.setRawMode = (mode: boolean) => {
        stdin.isRaw = mode
        stdin.rawHistory.push(mode)
      }
      const signals = new EventEmitter()
      const stderr = { write: () => true }
      return { stdin, stderr, signals }
    }

    // 1. Normal completion
    const okIo = createMockIo(false)
    const okPromise = promptServiceRoleKeyNonEchoed(okIo)
    okIo.stdin.emit('data', Buffer.from('my-secret-value\r', 'utf8'))
    assert.equal(await okPromise, 'my-secret-value')
    assert.deepEqual(okIo.stdin.rawHistory, [true, false])
    assert.equal(okIo.stdin.paused, true)
    assert.equal(okIo.stdin.listenerCount('data'), 0)
    assert.equal(okIo.signals.listenerCount('SIGINT'), 0)

    // 2. Keyboard Ctrl+C (\u0003)
    const ctrlCIo = createMockIo(false)
    const ctrlCPromise = promptServiceRoleKeyNonEchoed(ctrlCIo)
    ctrlCIo.stdin.emit('data', Buffer.from('\u0003', 'utf8'))
    await assert.rejects(() => ctrlCPromise, /cancelled/)
    assert.deepEqual(ctrlCIo.stdin.rawHistory, [true, false])
    assert.equal(ctrlCIo.stdin.paused, true)
    assert.equal(ctrlCIo.stdin.listenerCount('data'), 0)
    assert.equal(ctrlCIo.signals.listenerCount('SIGINT'), 0)

    // 3. Process SIGINT
    const sigintIo = createMockIo(true)
    const sigintPromise = promptServiceRoleKeyNonEchoed(sigintIo)
    sigintIo.signals.emit('SIGINT')
    await assert.rejects(() => sigintPromise, /SIGINT/)
    assert.deepEqual(sigintIo.stdin.rawHistory, [true, true])
    assert.equal(sigintIo.stdin.paused, true)
    assert.equal(sigintIo.stdin.listenerCount('data'), 0)
    assert.equal(sigintIo.signals.listenerCount('SIGINT'), 0)
  })
})
