// Local-only unit tests for Stage 9 Phase 7 Track B zero-write runner.
//
// ZERO network, Auth, PostgREST, or database calls; verifies project isolation,
// secret/JWT redaction, read-only cache + UID checks, RLS & RPC denials,
// ambiguous HTTP recovery, baseline immutability, dispatched accuracy, and
// Track A registry isolation.

import assert from 'node:assert/strict'
import {
  chmodSync,
  existsSync,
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
import { CACHE_FILE_NAME, type Phase7CredentialCache } from '../../supabase/tests/stage9-phase7/provisionFixtures.ts'
import {
  EXPECTED_POSTGREST_ORIGIN,
  FORBIDDEN_LIVE_PROJECT_REF,
  ISOLATED_PROJECT_REF,
} from '../../supabase/tests/stage9-phase7/safetyGuards.ts'
import {
  PHASE7_ACCOUNT_SPECS,
  TRACK_A_BUSINESS_A_ID,
  TRACK_A_BUSINESS_B_ID,
  TRACK_A_PRODUCTS,
} from '../../supabase/tests/stage9-phase7/trackAFixtures.ts'
import {
  allocateNextTrackBSequentialRunId,
  assertNotServiceRoleCredential,
  classifyNegativeRecordSaleViaFrontend,
  classifyNegativeRestWriteOutcome,
  createTrackBGuardedFetch,
  loadIsolatedStage9PostgrestEnv,
  NONEXISTENT_PHASE7_SALE_ID,
  parseTrackBCliArgs,
  readAndValidateTrackBRegistryStates,
  readVerifiedCredentialCacheReadOnly,
  runPhase7TrackBReadOnly,
  runTrackBCli,
  TrackBHarnessError,
  validateOutboundTrackBRequest,
  type TrackBExecutionScope,
  type TrackBHttpRequest,
  type TrackBHttpResponse,
} from '../../supabase/tests/stage9-phase7/trackBRunner.ts'
import { DEFAULT_TRACK_A_REGISTRY_DIR } from '../../supabase/tests/stage9-phase7/verifyTrackAReadOnly.ts'
import {
  INITIALIZATION_LOCK_FILE_NAME,
  Phase7RunRegistry,
  resolveAmbiguousCommit,
} from '../../supabase/tests/stage9-phase7/workerAndRecovery.ts'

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

function makeJwt(claims: Record<string, unknown>, sig = 'synthetic_sig_value_01'): string {
  const enc = (v: unknown) => Buffer.from(JSON.stringify(v), 'utf8').toString('base64url')
  return `${enc({ alg: 'HS256', typ: 'JWT' })}.${enc(claims)}.${sig}`
}

const TEST_UIDS = {
  u7a: '5c939e76-68cc-4f65-b16b-f41e36cbc2ed',
  u7b: '8d9e59ee-3969-4d75-9bf8-39132b233344',
  u7i: '26238807-1621-4db1-b755-d8ac398991be',
} as const

function setupStage9EnvAndCache(rootDir: string): {
  envFilePath: string
  runtimeDir: string
  cachePath: string
  cacheSnapshot: string
  registryDir: string
  anonKey: string
} {
  const envDir = join(rootDir, 'env')
  mkdirSync(envDir, { recursive: true, mode: 0o700 })
  const envFilePath = join(envDir, '.env.stage9.local')
  const anonKey = 'sb_publishable_synthetic_stage9_public_anon_key_123456'
  writeFileSync(
    envFilePath,
    `VITE_SUPABASE_URL=${EXPECTED_POSTGREST_ORIGIN}\nVITE_SUPABASE_ANON_KEY=${anonKey}\n`,
    { mode: 0o600 },
  )

  const runtimeDir = join(rootDir, 'auth')
  mkdirSync(runtimeDir, { recursive: true, mode: 0o700 })
  chmodSync(runtimeDir, 0o700)
  const cache: Phase7CredentialCache = {
    projectRef: ISOLATED_PROJECT_REF,
    accounts: {
      u7a: {
        email: PHASE7_ACCOUNT_SPECS[0].email,
        userId: TEST_UIDS.u7a,
        password: 'SyntheticPasswordU7A_0123456789_secure',
        state: 'provisioned_verified',
        createAttemptedAt: '2026-12-18T09:17:25.000Z',
        createAttemptId: '11111111-1111-4111-8111-111111111111',
        verifiedAt: '2026-12-18T09:17:26.000Z',
      },
      u7b: {
        email: PHASE7_ACCOUNT_SPECS[1].email,
        userId: TEST_UIDS.u7b,
        password: 'SyntheticPasswordU7B_0123456789_secure',
        state: 'provisioned_verified',
        createAttemptedAt: '2026-12-18T09:17:26.000Z',
        createAttemptId: '22222222-2222-4222-8222-222222222222',
        verifiedAt: '2026-12-18T09:17:27.000Z',
      },
      u7i: {
        email: PHASE7_ACCOUNT_SPECS[2].email,
        userId: TEST_UIDS.u7i,
        password: 'SyntheticPasswordU7I_0123456789_secure',
        state: 'provisioned_verified',
        createAttemptedAt: '2026-12-18T09:17:28.000Z',
        createAttemptId: '33333333-3333-4333-8333-333333333333',
        verifiedAt: '2026-12-18T09:17:28.500Z',
      },
    },
  }
  const cachePath = join(runtimeDir, CACHE_FILE_NAME)
  const cacheSnapshot = `${JSON.stringify(cache, null, 2)}\n`
  writeFileSync(cachePath, cacheSnapshot, { mode: 0o600 })
  chmodSync(cachePath, 0o600)

  const registryDir = join(rootDir, 'trackb-runs')
  return { envFilePath, runtimeDir, cachePath, cacheSnapshot, registryDir, anonKey }
}

function jsonResp(status: number, body: unknown): TrackBHttpResponse {
  return {
    ok: status >= 200 && status <= 299,
    status,
    text: async () => JSON.stringify(body),
  }
}

const VALID_COMMITTED_SALE_JSON = {
  sale_id: '9a1e700b-0001-4000-8000-000000000999',
  invoice_number: 'INV-000099',
  invoice_seq: 99,
  total_amount: 55,
  amount_paid: 55,
  payment_method: 'cash',
  payment_status: 'paid',
  line_count: 1,
  created_at: '2026-12-18T11:00:00Z',
  replayed: false,
}

function createMockPostgrestFetch(options: {
  readonly mutateBulkAfterProbes?: boolean
  readonly mutateMovementsAfterProbes?: boolean
  readonly leakInvestorRow?: boolean
  readonly leakDelightsRow?: boolean
  readonly leakCrossTenantProduct?: boolean
  readonly failDelightsGet?: boolean
  readonly failInvestorGet?: boolean
  readonly exceedRowCap?: boolean
  readonly failAuthU7A?: boolean
  readonly anonRpcMode?: '401_pgrst301' | '403_42501'
  readonly restWrite503OnPath?: string
  readonly rpcTimeoutOnNote?: string
  readonly unexpected200OnPath?: string
  readonly unexpected200OnBadGetJwt?: boolean
  readonly unexpected200OnBadRpcJwt?: boolean
  readonly unexpectedCommitOnInactiveProduct?: boolean
  readonly unexpectedSuccessOnAdjustStock?: boolean
  readonly adjustStock503?: boolean
  readonly adjustStockTimeout?: boolean
  readonly badJwtIss?: boolean
  readonly badJwtSub?: boolean
  readonly badJwtRole?: boolean
} = {}) {
  const seenRequests: { url: string; method: string; role: string; body?: string }[] = []
  let writeAttemptCount = 0
  let bulkStock = '87.000'

  const futureExp = Math.floor(Date.now() / 1000) + 3600
  const tokens = {
    u7a: makeJwt({
      iss: options.badJwtIss ? 'https://evil.example.com/auth/v1' : `${EXPECTED_POSTGREST_ORIGIN}/auth/v1`,
      sub: options.badJwtSub ? TEST_UIDS.u7b : TEST_UIDS.u7a,
      role: options.badJwtRole ? 'investor' : 'authenticated',
      exp: futureExp,
    }),
    u7b: makeJwt({ iss: `${EXPECTED_POSTGREST_ORIGIN}/auth/v1`, sub: TEST_UIDS.u7b, role: 'authenticated', exp: futureExp }),
    u7i: makeJwt({ iss: `${EXPECTED_POSTGREST_ORIGIN}/auth/v1`, sub: TEST_UIDS.u7i, role: 'authenticated', exp: futureExp }),
  }

  const roleForAuth = (headers: Readonly<Record<string, string>>): string => {
    const auth = headers.Authorization ?? ''
    if (auth === `Bearer ${tokens.u7a}`) return 'u7a'
    if (auth === `Bearer ${tokens.u7b}`) return 'u7b'
    if (auth === `Bearer ${tokens.u7i}`) return 'u7i'
    if (auth.startsWith('Bearer ')) return 'invalid_jwt'
    return 'anon'
  }

  const b7aProducts = TRACK_A_PRODUCTS.filter((p) => p.businessId === TRACK_A_BUSINESS_A_ID)
  const b7bProducts = TRACK_A_PRODUCTS.filter((p) => p.businessId === TRACK_A_BUSINESS_B_ID)

  const fetchImpl = async (url: string, init: TrackBHttpRequest): Promise<TrackBHttpResponse> => {
    const parsed = new URL(url)
    const role = roleForAuth(init.headers)
    seenRequests.push({ url: `${parsed.pathname}${parsed.search}`, method: init.method, role, body: init.body })

    if (parsed.pathname.includes('/auth/v1/admin/')) {
      throw new Error('SECURITY VIOLATION: Track B called Auth Admin API!')
    }

    if (parsed.pathname === '/auth/v1/token') {
      const payload = JSON.parse(init.body ?? '{}') as { email: string }
      if (payload.email === PHASE7_ACCOUNT_SPECS[0].email) {
        if (options.failAuthU7A) return jsonResp(401, { error_description: 'Simulated Auth failure' })
        return jsonResp(200, { access_token: tokens.u7a, refresh_token: 'rt_u7a_secret' })
      }
      if (payload.email === PHASE7_ACCOUNT_SPECS[1].email) {
        return jsonResp(200, { access_token: tokens.u7b, refresh_token: 'rt_u7b_secret' })
      }
      if (payload.email === PHASE7_ACCOUNT_SPECS[2].email) {
        return jsonResp(200, { access_token: tokens.u7i, refresh_token: 'rt_u7i_secret' })
      }
      return jsonResp(400, { error_description: 'Invalid login' })
    }

    if (role === 'anon' || role === 'invalid_jwt') {
      if (init.method === 'GET' && options.unexpected200OnBadGetJwt) {
        return jsonResp(200, [])
      }
      if (parsed.pathname === '/rest/v1/rpc/record_sale' && role === 'invalid_jwt' && options.unexpected200OnBadRpcJwt) {
        return jsonResp(200, VALID_COMMITTED_SALE_JSON)
      }
      if (parsed.pathname === '/rest/v1/rpc/record_sale' && role === 'anon' && options.anonRpcMode === '403_42501') {
        return jsonResp(403, { code: '42501', message: 'permission denied for function record_sale' })
      }
      return jsonResp(401, { code: 'PGRST301', message: 'JWT invalid or missing' })
    }

    if (init.method === 'GET') {
      if (role === 'u7i') {
        if (options.failInvestorGet) return jsonResp(500, { message: 'PostgREST GET failed' })
        return jsonResp(200, options.leakInvestorRow ? [{ id: TRACK_A_BUSINESS_A_ID }] : [])
      }
      if (parsed.pathname === '/rest/v1/businesses') {
        if (parsed.search.includes('delights')) {
          if (options.failDelightsGet) return jsonResp(403, { code: '42501', message: 'failed' })
          return jsonResp(200, options.leakDelightsRow ? [{ id: 'delights-id' }] : [])
        }
        if (role === 'u7a') return jsonResp(200, [{ id: TRACK_A_BUSINESS_A_ID, store_name: 'Phase 7 Store A' }])
        return jsonResp(200, [{ id: TRACK_A_BUSINESS_B_ID, store_name: 'Phase 7 Store B' }])
      }
      if (parsed.pathname === '/rest/v1/products') {
        if (parsed.search.includes(`business_id=eq.${TRACK_A_BUSINESS_B_ID}`)) {
          if (role !== 'u7b') return jsonResp(200, options.leakCrossTenantProduct ? [{ id: b7bProducts[0].id }] : [])
          return jsonResp(
            200,
            b7bProducts.map((p) => ({ id: p.id, current_stock: '96.000', business_id: TRACK_A_BUSINESS_B_ID })),
          )
        }
        if (parsed.search.includes(`business_id=eq.${TRACK_A_BUSINESS_A_ID}`)) {
          if (role !== 'u7a') return jsonResp(200, [])
          if (options.mutateBulkAfterProbes && writeAttemptCount > 0) bulkStock = '86.000'
          return jsonResp(
            200,
            b7aProducts.map((p, idx) => ({
              id: p.id,
              current_stock: idx === 0 ? bulkStock : p.currentStock,
              business_id: TRACK_A_BUSINESS_A_ID,
            })),
          )
        }
        return jsonResp(200, [])
      }
      if (parsed.pathname === '/rest/v1/sales') {
        if (options.exceedRowCap) {
          return jsonResp(
            200,
            Array.from({ length: 501 }, (_, i) => ({
              id: `sale-cap-${i}`,
              invoice_seq: i + 1,
              business_id: TRACK_A_BUSINESS_A_ID,
            })),
          )
        }
        if (parsed.search.includes(`business_id=eq.${TRACK_A_BUSINESS_A_ID}`)) {
          if (role !== 'u7a') return jsonResp(200, [])
          return jsonResp(
            200,
            Array.from({ length: 15 }, (_, i) => ({
              id: `sale-a-${i + 1}`,
              invoice_seq: 15 - i,
              business_id: TRACK_A_BUSINESS_A_ID,
            })),
          )
        }
        if (parsed.search.includes(`business_id=eq.${TRACK_A_BUSINESS_B_ID}`)) {
          if (role !== 'u7b') return jsonResp(200, [])
          return jsonResp(200, [
            { id: 'sale-b-2', invoice_seq: 2, business_id: TRACK_A_BUSINESS_B_ID },
            { id: 'sale-b-1', invoice_seq: 1, business_id: TRACK_A_BUSINESS_B_ID },
          ])
        }
        return jsonResp(200, [])
      }
      if (parsed.pathname === '/rest/v1/sale_items') {
        if (parsed.search.includes(`business_id=eq.${TRACK_A_BUSINESS_A_ID}`) && role === 'u7a') {
          return jsonResp(200, Array.from({ length: 16 }, (_, i) => ({ id: `si-a-${i + 1}` })))
        }
        if (parsed.search.includes(`business_id=eq.${TRACK_A_BUSINESS_B_ID}`) && role === 'u7b') {
          return jsonResp(200, [{ id: 'si-b-1' }, { id: 'si-b-2' }])
        }
        return jsonResp(200, [])
      }
      if (parsed.pathname === '/rest/v1/inventory_movements') {
        if (parsed.search.includes(`business_id=eq.${TRACK_A_BUSINESS_A_ID}`) && role === 'u7a') {
          const count = options.mutateMovementsAfterProbes && writeAttemptCount > 0 ? 23 : 22
          return jsonResp(200, Array.from({ length: count }, (_, i) => ({ id: `mv-a-${i + 1}` })))
        }
        if (parsed.search.includes(`business_id=eq.${TRACK_A_BUSINESS_B_ID}`) && role === 'u7b') {
          return jsonResp(200, [{ id: 'mv-b-1' }, { id: 'mv-b-2' }, { id: 'mv-b-3' }])
        }
        return jsonResp(200, [])
      }
      return jsonResp(200, [])
    }

    writeAttemptCount += 1

    if (options.restWrite503OnPath && parsed.pathname === options.restWrite503OnPath) {
      return jsonResp(503, { message: 'Service temporarily unavailable with secret_leak_guard' })
    }
    if (options.unexpected200OnPath && parsed.pathname === options.unexpected200OnPath) {
      return jsonResp(200, [{ id: 'unexpected-row' }])
    }

    if (parsed.pathname === '/rest/v1/rpc/record_sale') {
      const rpcBody = JSON.parse(init.body ?? '{}') as {
        p_business_id: string
        p_note?: string | null
        p_payment_method: string
        p_customer_name: string | null
        p_items: { product_id: string }[]
      }
      if (options.rpcTimeoutOnNote && rpcBody.p_note?.includes(options.rpcTimeoutOnNote)) {
        const timeoutErr = new Error('Timed out waiting for record_sale')
        timeoutErr.name = 'TimeoutError'
        throw timeoutErr
      }
      if (role === 'u7i' || (role === 'u7b' && rpcBody.p_business_id === TRACK_A_BUSINESS_A_ID)) {
        return jsonResp(403, { code: '42501', message: 'permission denied' })
      }
      if (rpcBody.p_items[0].product_id === TRACK_A_PRODUCTS[4].id) {
        if (options.unexpectedCommitOnInactiveProduct) {
          return jsonResp(200, VALID_COMMITTED_SALE_JSON)
        }
        return jsonResp(400, { code: '22023', hint: 'product_inactive', message: 'inactive' })
      }
      if (rpcBody.p_items[0].product_id === TRACK_A_PRODUCTS[5].id) {
        return jsonResp(400, { code: '22023', hint: 'insufficient_stock', message: 'no stock' })
      }
      if (rpcBody.p_payment_method === 'credit' && !rpcBody.p_customer_name) {
        return jsonResp(400, { code: '22023', hint: null, message: 'credit requires customer' })
      }
      return jsonResp(400, { code: '42501', message: 'rejected' })
    }

    if (parsed.pathname === '/rest/v1/rpc/adjust_inventory_stock') {
      if (options.adjustStockTimeout) {
        const timeoutErr = new Error('Timed out waiting for adjust_inventory_stock')
        timeoutErr.name = 'TimeoutError'
        throw timeoutErr
      }
      if (options.adjustStock503) {
        return jsonResp(503, { message: 'Gateway failure during adjust_inventory_stock' })
      }
      if (options.unexpectedSuccessOnAdjustStock) {
        return jsonResp(200, { product_id: TRACK_A_PRODUCTS[0].id, current_stock: '88.000' })
      }
      return jsonResp(role === 'u7a' ? 400 : 403, { code: role === 'u7a' ? '22023' : '42501', message: 'denied' })
    }

    if (role === 'u7b' && parsed.pathname === '/rest/v1/products') {
      return jsonResp(200, [])
    }
    return jsonResp(403, { code: '42501', message: 'permission denied' })
  }

  return { fetchImpl, seenRequests, tokens }
}

describe('Track B guards, env loading, request guards & read-only cache UID ownership', () => {
  it('rejects .env.local, live project refs, placeholders, symlinks, service-role keys, bad origins, and delights payloads', () => {
    const dir = makeTempDir('p7-tb-guards-')
    assert.throws(() => loadIsolatedStage9PostgrestEnv('.env.local'), /protected environment file/)
    assert.throws(() => loadIsolatedStage9PostgrestEnv('/tmp/.env'), /protected environment file/)

    const liveEnv = join(dir, '.env.stage9.local')
    writeFileSync(
      liveEnv,
      `VITE_SUPABASE_URL=https://${FORBIDDEN_LIVE_PROJECT_REF}.supabase.co\nVITE_SUPABASE_ANON_KEY=sb_publishable_12345\n`,
    )
    assert.throws(() => loadIsolatedStage9PostgrestEnv(liveEnv), /live project/)

    const placeholderEnv = join(dir, '.env.stage9.placeholder')
    writeFileSync(
      placeholderEnv,
      `VITE_SUPABASE_URL=${EXPECTED_POSTGREST_ORIGIN}\nVITE_SUPABASE_ANON_KEY=PASTE_TEST_PROJECT_PUBLIC_KEY_HERE\n`,
    )
    assert.throws(() => loadIsolatedStage9PostgrestEnv(placeholderEnv), /placeholder/)

    const secretKeyEnv = join(dir, '.env.stage9.secret')
    writeFileSync(
      secretKeyEnv,
      `VITE_SUPABASE_URL=${EXPECTED_POSTGREST_ORIGIN}\nVITE_SUPABASE_ANON_KEY=sb_secret_forbidden_123456\n`,
    )
    assert.throws(() => loadIsolatedStage9PostgrestEnv(secretKeyEnv), /secret\/service-role/)

    const symEnv = join(dir, '.env.stage9.sym')
    symlinkSync(liveEnv, symEnv)
    assert.throws(() => loadIsolatedStage9PostgrestEnv(symEnv), /non-symlink/)

    const srJwt = makeJwt({ role: 'service_role', iss: EXPECTED_POSTGREST_ORIGIN })
    assert.throws(() => assertNotServiceRoleCredential(srJwt, 'test'), /service_role/)
    assert.throws(() => assertNotServiceRoleCredential('sb_secret_abc123', 'test'), /secret\/service-role/)

    // Outbound request validation guards (origin, https, live ref, delights payload, mixed-case service-role headers)
    assert.throws(
      () =>
        validateOutboundTrackBRequest('http://wpqhaudrhvbulfejmvkk.supabase.co/rest/v1/sales', EXPECTED_POSTGREST_ORIGIN, {
          method: 'GET',
          headers: {},
        }),
      /non-isolated URL/,
    )
    assert.throws(
      () =>
        validateOutboundTrackBRequest(`https://${FORBIDDEN_LIVE_PROJECT_REF}.supabase.co/rest/v1/sales`, EXPECTED_POSTGREST_ORIGIN, {
          method: 'GET',
          headers: {},
        }),
      /non-isolated URL/,
    )
    assert.throws(
      () =>
        validateOutboundTrackBRequest(`${EXPECTED_POSTGREST_ORIGIN}/rest/v1/rpc/record_sale`, EXPECTED_POSTGREST_ORIGIN, {
          method: 'POST',
          headers: { ApiKey: 'sb_publishable_ok' },
          body: JSON.stringify({ store_name: 'My Delights Store' }),
        }),
      /targets protected store "delights"/,
    )
    assert.throws(
      () =>
        validateOutboundTrackBRequest(`${EXPECTED_POSTGREST_ORIGIN}/rest/v1/sales`, EXPECTED_POSTGREST_ORIGIN, {
          method: 'GET',
          headers: { ApIKey: 'sb_secret_case_variant_key' },
        }),
      /secret\/service-role/,
    )
    assert.throws(
      () =>
        validateOutboundTrackBRequest(`${EXPECTED_POSTGREST_ORIGIN}/rest/v1/sales`, EXPECTED_POSTGREST_ORIGIN, {
          method: 'GET',
          headers: { Authorization: `Bearer ${srJwt}` },
        }),
      /service_role/,
    )
  })

  it('enforces read-only cache, symlink rejection, UID ownership, and missing-getuid fail-closed checks', () => {
    const missingAuth = join(makeTempDir('p7-tb-nocache-'), 'missing-auth')
    assert.throws(() => readVerifiedCredentialCacheReadOnly(missingAuth), /does not exist/)
    assert.equal(existsSync(missingAuth), false)

    const root = makeTempDir('p7-tb-rocache-')
    const { runtimeDir, cachePath, cacheSnapshot } = setupStage9EnvAndCache(root)

    // UID verification fails closed when platform lacks getuid or UID mismatches
    assert.throws(
      () => readVerifiedCredentialCacheReadOnly(runtimeDir, { getUid: () => null }),
      /Cannot verify POSIX UID ownership/,
    )
    assert.throws(
      () => readVerifiedCredentialCacheReadOnly(runtimeDir, { getUid: () => 999999 }),
      /must be owned by the current user/,
    )

    // Symlink cache rejected fail-closed
    const symAuthDir = makeTempDir('p7-tb-symcache-')
    chmodSync(symAuthDir, 0o700)
    symlinkSync(cachePath, join(symAuthDir, CACHE_FILE_NAME))
    assert.throws(
      () => readVerifiedCredentialCacheReadOnly(symAuthDir),
      /regular non-symlink file/,
    )

    const loaded = readVerifiedCredentialCacheReadOnly(runtimeDir)
    assert.equal(loaded.projectRef, ISOLATED_PROJECT_REF)
    assert.equal(readFileSync(cachePath, 'utf8'), cacheSnapshot)
  })
})

describe('Track B zero-write scenarios (P7B-01a through P7B-04)', () => {
  it('executes P7B-01a..P7B-04 (including both anon 401 & 403/42501 RPC denials, RPC bad JWTs, full baseline & registry isolation)', async () => {
    for (const anonMode of ['401_pgrst301', '403_42501'] as const) {
      const root = makeTempDir(`p7-tb-ok-${anonMode}-`)
      const { envFilePath, runtimeDir, cachePath, cacheSnapshot, registryDir, anonKey } = setupStage9EnvAndCache(root)
      const mock = createMockPostgrestFetch({ anonRpcMode: anonMode })

      const report = await runPhase7TrackBReadOnly({
        runId: `test-trackb-${anonMode}`,
        envFilePath,
        runtimeDir,
        registryDir,
        fetchImpl: mock.fetchImpl,
        now: () => '2026-12-18T11:00:00.000Z',
      })

      assert.equal(report.ok, true)
      assert.deepEqual(report.passedCases, ['P7B-01a', 'P7B-01b', 'P7B-02', 'P7B-03', 'P7B-04'])
      assert.equal(report.baselineUnchangedVerified, true)

      const anonProbe = report.probes.find((p) => p.checkName === 'record_sale_anon_rejected')
      assert.ok(anonProbe)
      if (anonMode === '401_pgrst301') {
        assert.equal(anonProbe.httpStatus, 401)
        assert.equal(anonProbe.code, 'PGRST301')
      } else {
        assert.equal(anonProbe.httpStatus, 403)
        assert.equal(anonProbe.code, '42501')
      }

      assert.ok(report.probes.some((p) => p.caseId === 'P7B-01b' && p.checkName === 'rpc_malformed_jwt_rejected'))
      assert.ok(report.probes.some((p) => p.caseId === 'P7B-01b' && p.checkName === 'rpc_tampered_signature_jwt_rejected'))

      const reportJson = JSON.stringify(report)
      const registryStates = new Phase7RunRegistry(registryDir).listRunStates()
      const registryJson = JSON.stringify(registryStates)
      for (const text of [reportJson, registryJson]) {
        assert.equal(text.includes(anonKey), false)
        assert.equal(text.includes('SyntheticPassword'), false)
        assert.equal(text.includes(mock.tokens.u7a), false)
        assert.equal(text.includes('rt_u7a_secret'), false)
        assert.equal(text.includes('@'), false)
      }

      assert.equal(registryStates.length, 1)
      assert.equal(registryStates[0].status, 'completed')
      assert.equal(registryStates[0].workers['trackb-readonly-coordinator']?.dispatched, true)
      assert.equal(readFileSync(cachePath, 'utf8'), cacheSnapshot)
    }
  })

  it('rejects JWT iss/sub/role mismatches, unexpected 200s across P7B-01b/03/04, GET errors/caps, RLS leaks, and baseline mutations', async () => {
    const root = makeTempDir('p7-tb-fail-')
    const { envFilePath, runtimeDir } = setupStage9EnvAndCache(root)

    // 1. Refuse Track A registryDir
    await assert.rejects(
      () =>
        runPhase7TrackBReadOnly({
          runId: 'bad-reg',
          envFilePath,
          runtimeDir,
          registryDir: DEFAULT_TRACK_A_REGISTRY_DIR,
          fetchImpl: createMockPostgrestFetch().fetchImpl,
        }),
      /MUST be separate from Track A registryDir/,
    )

    // 2. Auth failure before P7B-03 records status='failed' AND dispatched=false
    const preAuthRegDir = join(root, 'r-preauth')
    await assert.rejects(
      () =>
        runPhase7TrackBReadOnly({
          runId: 'auth-fail-before-write',
          envFilePath,
          runtimeDir,
          registryDir: preAuthRegDir,
          fetchImpl: createMockPostgrestFetch({ failAuthU7A: true }).fetchImpl,
        }),
      /P7B-01a Auth failed for u7a/,
    )
    const preAuthState = new Phase7RunRegistry(preAuthRegDir).listRunStates()[0]
    assert.equal(preAuthState.status, 'failed')
    assert.equal(preAuthState.workers['trackb-readonly-coordinator']?.dispatched, false)

    // 3. Reject wrong JWT iss, sub, and role
    for (const [label, opts, pattern] of [
      ['iss', { badJwtIss: true }, /unexpected JWT iss claim/],
      ['sub', { badJwtSub: true }, /JWT sub mismatch/],
      ['role', { badJwtRole: true }, /expected JWT role=authenticated/],
    ] as const) {
      await assert.rejects(
        () =>
          runPhase7TrackBReadOnly({
            runId: `bad-${label}`,
            envFilePath,
            runtimeDir,
            registryDir: join(root, `r-${label}`),
            fetchImpl: createMockPostgrestFetch(opts).fetchImpl,
          }),
        pattern,
      )
    }

    // 4. Reject unexpected HTTP 200 in P7B-01b (GET and RPC)
    await assert.rejects(
      () =>
        runPhase7TrackBReadOnly({
          runId: 'p7b01b-get-200',
          envFilePath,
          runtimeDir,
          registryDir: join(root, 'r-01b-get'),
          fetchImpl: createMockPostgrestFetch({ unexpected200OnBadGetJwt: true }).fetchImpl,
        }),
      /P7B-01b missing_jwt_anon_only unexpectedly succeeded with HTTP 200/,
    )
    const rpcRegDir = join(root, 'r-01b-rpc')
    await assert.rejects(
      () =>
        runPhase7TrackBReadOnly({
          runId: 'p7b01b-rpc-200',
          envFilePath,
          runtimeDir,
          registryDir: rpcRegDir,
          fetchImpl: createMockPostgrestFetch({ unexpected200OnBadRpcJwt: true }).fetchImpl,
        }),
      (err) => err instanceof TrackBHarnessError && err.ambiguous && /P7B-01b rpc_malformed_jwt_rejected unexpectedly committed/.test(err.message),
    )
    assert.equal(new Phase7RunRegistry(rpcRegDir).listRunStates()[0].status, 'needs_manual_review')

    // 5. Reject failed GETs on investor / delights (must never pass as empty 0-row isolation) and row-cap breach
    await assert.rejects(
      () =>
        runPhase7TrackBReadOnly({
          runId: 'fail-protected-store-get',
          envFilePath,
          runtimeDir,
          registryDir: join(root, 'r-fail-prot-store'),
          fetchImpl: createMockPostgrestFetch({ failDelightsGet: true }).fetchImpl,
        }),
      /GET .*delights.* failed \(HTTP 403/,
    )
    await assert.rejects(
      () =>
        runPhase7TrackBReadOnly({
          runId: 'fail-investor-get',
          envFilePath,
          runtimeDir,
          registryDir: join(root, 'r-fail-u7i'),
          fetchImpl: createMockPostgrestFetch({ failInvestorGet: true }).fetchImpl,
        }),
      /GET .* failed \(HTTP 500/,
    )
    await assert.rejects(
      () =>
        runPhase7TrackBReadOnly({
          runId: 'row-cap',
          envFilePath,
          runtimeDir,
          registryDir: join(root, 'r-cap'),
          fetchImpl: createMockPostgrestFetch({ exceedRowCap: true }).fetchImpl,
        }),
      /exceeded expected row cap/,
    )

    // 6. Reject RLS leaks across investor, cross-tenant products, and delights
    await assert.rejects(
      () =>
        runPhase7TrackBReadOnly({
          runId: 'leak-u7i',
          envFilePath,
          runtimeDir,
          registryDir: join(root, 'r-u7i'),
          fetchImpl: createMockPostgrestFetch({ leakInvestorRow: true }).fetchImpl,
        }),
      /U7I investor saw 1 row/,
    )
    await assert.rejects(
      () =>
        runPhase7TrackBReadOnly({
          runId: 'leak-prod',
          envFilePath,
          runtimeDir,
          registryDir: join(root, 'r-prod'),
          fetchImpl: createMockPostgrestFetch({ leakCrossTenantProduct: true }).fetchImpl,
        }),
      /U7A cross-tenant isolation failed on products/,
    )
    await assert.rejects(
      () =>
        runPhase7TrackBReadOnly({
          runId: 'leak-protected-store',
          envFilePath,
          runtimeDir,
          registryDir: join(root, 'r-leak-prot-store'),
          fetchImpl: createMockPostgrestFetch({ leakDelightsRow: true }).fetchImpl,
        }),
      /U7A own\/delights RLS assertion failed/,
    )

    // 7. Reject unexpected 200 success in P7B-03 and P7B-04 with needs_manual_review
    await assert.rejects(
      () =>
        runPhase7TrackBReadOnly({
          runId: 'p7b03-unexpected-200',
          envFilePath,
          runtimeDir,
          registryDir: join(root, 'r-03-200'),
          fetchImpl: createMockPostgrestFetch({ unexpected200OnPath: '/rest/v1/sales' }).fetchImpl,
        }),
      (err) => err instanceof TrackBHarnessError && err.ambiguous && /P7B-03 u7a_insert_sales_denied unexpectedly succeeded/.test(err.message),
    )
    await assert.rejects(
      () =>
        runPhase7TrackBReadOnly({
          runId: 'p7b04-unexpected-commit',
          envFilePath,
          runtimeDir,
          registryDir: join(root, 'r-04-200'),
          fetchImpl: createMockPostgrestFetch({ unexpectedCommitOnInactiveProduct: true }).fetchImpl,
        }),
      (err) => err instanceof TrackBHarnessError && err.ambiguous && /P7B-04 record_sale_inactive_product_rejected unexpectedly committed/.test(err.message),
    )

    // 8. Persist needs_manual_review if stock OR inventory_movements count changes after negative probes
    await assert.rejects(
      () =>
        runPhase7TrackBReadOnly({
          runId: 'baseline-mutated-stock',
          envFilePath,
          runtimeDir,
          registryDir: join(root, 'r-stk-mut'),
          fetchImpl: createMockPostgrestFetch({ mutateBulkAfterProbes: true }).fetchImpl,
        }),
      (err) => err instanceof TrackBHarnessError && err.ambiguous && /B7A or B7B baseline changed/.test(err.message),
    )
    await assert.rejects(
      () =>
        runPhase7TrackBReadOnly({
          runId: 'baseline-mutated-mov',
          envFilePath,
          runtimeDir,
          registryDir: join(root, 'r-mv-mut'),
          fetchImpl: createMockPostgrestFetch({ mutateMovementsAfterProbes: true }).fetchImpl,
        }),
      (err) => err instanceof TrackBHarnessError && err.ambiguous && /B7A or B7B baseline changed/.test(err.message),
    )
  })

  it('treats HTTP 5xx, timeouts, and unreadable 2xx bodies as ambiguous, persists manual review, and blocks reruns', async () => {
    const ambig503 = classifyNegativeRestWriteOutcome({
      httpStatus: 503,
      body: { json: { message: 'db down' }, jsonValid: true, rawText: '' },
    })
    assert.equal(ambig503.outcome, 'ambiguous')

    const ambigBad200 = classifyNegativeRestWriteOutcome({
      httpStatus: 200,
      body: { json: null, jsonValid: false, rawText: '<html>502</html>' },
    })
    assert.equal(ambigBad200.outcome, 'ambiguous')

    const rpc502 = classifyNegativeRecordSaleViaFrontend({
      httpStatus: 502,
      body: { json: null, jsonValid: false, rawText: 'Bad Gateway' },
    })
    assert.equal(rpc502.kind, 'failure')
    if (rpc502.kind === 'failure') assert.equal(rpc502.error.nextStep, 'retry_same_key')

    const root = makeTempDir('p7-tb-ambig-')
    const { envFilePath, runtimeDir, registryDir } = setupStage9EnvAndCache(root)
    await assert.rejects(
      () =>
        runPhase7TrackBReadOnly({
          runId: 'tb-503-run',
          envFilePath,
          runtimeDir,
          registryDir,
          fetchImpl: createMockPostgrestFetch({ restWrite503OnPath: '/rest/v1/sales' }).fetchImpl,
          now: () => '2026-12-18T11:05:00.000Z',
        }),
      (err) => err instanceof TrackBHarnessError && err.ambiguous,
    )

    const reg = new Phase7RunRegistry(registryDir)
    const states = reg.listRunStates()
    assert.equal(states.length, 1)
    assert.equal(states[0].status, 'needs_manual_review')
    assert.equal(states[0].workers['trackb-readonly-coordinator']?.dispatched, true)
    const ambigKey = Object.keys(states[0].ambiguousCommits)[0]
    assert.ok(ambigKey)
    assert.equal(states[0].ambiguousCommits[ambigKey].resolutionStatus, 'pending_manual_review')

    let networkCalled = false
    await assert.rejects(
      () =>
        runPhase7TrackBReadOnly({
          runId: 'tb-503-rerun',
          envFilePath,
          runtimeDir,
          registryDir,
          fetchImpl: async () => {
            networkCalled = true
            throw new Error('must remain blocked while manual review pending')
          },
        }),
      /Refusing Track B run/,
    )
    assert.equal(networkCalled, false)

    reg.writeRunState(
      resolveAmbiguousCommit(states[0], ambigKey, {
        kind: 'confirmed_aborted_manual_signoff',
        reviewerNote: 'Verified zero rows written on wpqhaudrhvbulfejmvkk',
      }),
    )

    const rootTo = makeTempDir('p7-tb-to-')
    const toSetup = setupStage9EnvAndCache(rootTo)
    await assert.rejects(
      () =>
        runPhase7TrackBReadOnly({
          runId: 'tb-rpc-timeout',
          envFilePath: toSetup.envFilePath,
          runtimeDir: toSetup.runtimeDir,
          registryDir: toSetup.registryDir,
          fetchImpl: createMockPostgrestFetch({ rpcTimeoutOnNote: 'P7B-04-inactive' }).fetchImpl,
        }),
      (err) => err instanceof TrackBHarnessError && err.ambiguous,
    )
    assert.equal(new Phase7RunRegistry(toSetup.registryDir).listRunStates()[0].status, 'needs_manual_review')
  })

  async function expectManualReviewAndBlockedNewRunId(params: {
    readonly prefix: string
    readonly initialRunId: string
    readonly retryRunId: string
    readonly mockOptions: Parameters<typeof createMockPostgrestFetch>[0]
    readonly expectedErrorPattern: RegExp
    readonly expectedReasonPattern: RegExp
  }) {
    const root = makeTempDir(params.prefix)
    const { envFilePath, runtimeDir, registryDir, anonKey } = setupStage9EnvAndCache(root)
    const mock = createMockPostgrestFetch(params.mockOptions)

    await assert.rejects(
      () =>
        runPhase7TrackBReadOnly({
          runId: params.initialRunId,
          envFilePath,
          runtimeDir,
          registryDir,
          fetchImpl: mock.fetchImpl,
          now: () => '2026-12-18T11:30:00.000Z',
        }),
      (err) => err instanceof TrackBHarnessError && err.ambiguous && params.expectedErrorPattern.test(err.message),
    )

    const states = new Phase7RunRegistry(registryDir).listRunStates()
    assert.equal(states.length, 1)
    assert.equal(states[0].runId, params.initialRunId)
    assert.equal(states[0].status, 'needs_manual_review')
    assert.equal(states[0].workers['trackb-readonly-coordinator']?.status, 'ambiguous')
    assert.equal(states[0].workers['trackb-readonly-coordinator']?.dispatched, true)

    const ambigKeys = Object.keys(states[0].ambiguousCommits)
    assert.ok(ambigKeys.length >= 1)
    const record = states[0].ambiguousCommits[ambigKeys[0]]
    assert.equal(record.resolutionStatus, 'pending_manual_review')
    assert.equal(record.verifiedSaleId, null)
    assert.match(record.reason, params.expectedReasonPattern)

    const serialized = JSON.stringify(states)
    assert.equal(serialized.includes(anonKey), false)
    assert.equal(serialized.includes('SyntheticPassword'), false)
    assert.equal(serialized.includes(mock.tokens.u7a), false)
    assert.equal(serialized.includes('@'), false)

    let secondRunNetworkCalled = false
    await assert.rejects(
      () =>
        runPhase7TrackBReadOnly({
          runId: params.retryRunId,
          envFilePath,
          runtimeDir,
          registryDir,
          fetchImpl: async () => {
            secondRunNetworkCalled = true
            throw new Error('Subsequent run with new runId must remain blocked!')
          },
        }),
      /Refusing Track B run/,
    )
    assert.equal(secondRunNetworkCalled, false)
  }

  it('1. persists needs_manual_review and blocks a new runId on unexpected record_sale success', async () => {
    await expectManualReviewAndBlockedNewRunId({
      prefix: 'p7-tb-reg-rs-',
      initialRunId: 'tb-unexpected-record-sale-1',
      retryRunId: 'tb-unexpected-record-sale-2',
      mockOptions: { unexpectedCommitOnInactiveProduct: true },
      expectedErrorPattern: /unexpectedly committed a sale/,
      expectedReasonPattern: /\/rest\/v1\/rpc\/record_sale/,
    })
  })

  it('2. persists needs_manual_review and blocks a new runId on unexpected direct REST write success', async () => {
    await expectManualReviewAndBlockedNewRunId({
      prefix: 'p7-tb-reg-rest-',
      initialRunId: 'tb-unexpected-rest-1',
      retryRunId: 'tb-unexpected-rest-2',
      mockOptions: { unexpected200OnPath: '/rest/v1/sales' },
      expectedErrorPattern: /unexpectedly succeeded on POST \/rest\/v1\/sales/,
      expectedReasonPattern: /POST \/rest\/v1\/sales/,
    })
  })

  it('3. persists needs_manual_review and blocks a new runId on unexpected adjust_inventory_stock success', async () => {
    await expectManualReviewAndBlockedNewRunId({
      prefix: 'p7-tb-reg-adj-ok-',
      initialRunId: 'tb-unexpected-adjust-1',
      retryRunId: 'tb-unexpected-adjust-2',
      mockOptions: { unexpectedSuccessOnAdjustStock: true },
      expectedErrorPattern: /unexpectedly succeeded on POST \/rest\/v1\/rpc\/adjust_inventory_stock/,
      expectedReasonPattern: /\/rest\/v1\/rpc\/adjust_inventory_stock/,
    })
  })

  it('4. persists needs_manual_review and blocks a new runId on post-probe baseline mismatch', async () => {
    await expectManualReviewAndBlockedNewRunId({
      prefix: 'p7-tb-reg-base-',
      initialRunId: 'tb-baseline-drift-1',
      retryRunId: 'tb-baseline-drift-2',
      mockOptions: { mutateBulkAfterProbes: true },
      expectedErrorPattern: /B7A or B7B baseline changed/,
      expectedReasonPattern: /post_probe_baseline_diff: B7A or B7B baseline changed/,
    })
  })

  it('5. persists needs_manual_review and blocks a new runId on adjust_inventory_stock timeout and 5xx ambiguity', async () => {
    await expectManualReviewAndBlockedNewRunId({
      prefix: 'p7-tb-reg-adj-to-',
      initialRunId: 'tb-adjust-timeout-1',
      retryRunId: 'tb-adjust-timeout-2',
      mockOptions: { adjustStockTimeout: true },
      expectedErrorPattern: /halted for manual review/,
      expectedReasonPattern: /Network or timeout failure/,
    })
    await expectManualReviewAndBlockedNewRunId({
      prefix: 'p7-tb-reg-adj-503-',
      initialRunId: 'tb-adjust-503-1',
      retryRunId: 'tb-adjust-503-2',
      mockOptions: { adjustStock503: true },
      expectedErrorPattern: /halted for manual review/,
      expectedReasonPattern: /Ambiguous HTTP 503 response/,
    })
  })

  it('6. completes cleanly without false manual-review records on normal rejected responses and permits subsequent runs', async () => {
    const root = makeTempDir('p7-tb-clean-seq-')
    const { envFilePath, runtimeDir, registryDir } = setupStage9EnvAndCache(root)

    const report1 = await runPhase7TrackBReadOnly({
      runId: 'tb-clean-run-1',
      envFilePath,
      runtimeDir,
      registryDir,
      fetchImpl: createMockPostgrestFetch().fetchImpl,
      now: () => '2026-12-18T11:35:00.000Z',
    })
    assert.equal(report1.ok, true)
    assert.equal(report1.baselineUnchangedVerified, true)

    const statesAfterFirst = new Phase7RunRegistry(registryDir).listRunStates()
    assert.equal(statesAfterFirst.length, 1)
    assert.equal(statesAfterFirst[0].status, 'completed')
    assert.equal(statesAfterFirst[0].workers['trackb-readonly-coordinator']?.status, 'succeeded')
    assert.equal(Object.keys(statesAfterFirst[0].ambiguousCommits).length, 0)

    const report2 = await runPhase7TrackBReadOnly({
      runId: 'tb-clean-run-2',
      envFilePath,
      runtimeDir,
      registryDir,
      fetchImpl: createMockPostgrestFetch().fetchImpl,
      now: () => '2026-12-18T11:36:00.000Z',
    })
    assert.equal(report2.ok, true)
    assert.equal(new Phase7RunRegistry(registryDir).listRunStates().length, 2)
  })
})

describe('Track B isolated Auth + GET-only scope (--execute-track-b-auth-get-only)', () => {
  it('allows only exact Auth password-grant POST for Phase 7 accounts and isolated PostgREST GET requests', () => {
    const validAuthBody = JSON.stringify({
      email: PHASE7_ACCOUNT_SPECS[0].email,
      password: 'SyntheticPassword01234567',
    })
    const okHeaders = { apikey: 'sb_publishable_public_key', 'Content-Type': 'application/json' }

    assert.doesNotThrow(() =>
      validateOutboundTrackBRequest(
        `${EXPECTED_POSTGREST_ORIGIN}/auth/v1/token?grant_type=password`,
        EXPECTED_POSTGREST_ORIGIN,
        { method: 'POST', headers: okHeaders, body: validAuthBody },
        'auth_and_get_only',
      ),
    )

    assert.doesNotThrow(() =>
      validateOutboundTrackBRequest(
        `${EXPECTED_POSTGREST_ORIGIN}/rest/v1/sales?select=id&limit=1`,
        EXPECTED_POSTGREST_ORIGIN,
        { method: 'GET', headers: { apikey: 'sb_publishable_public_key' } },
        'auth_and_get_only',
      ),
    )

    // Reject non-Phase-7 email, Authorization header on Auth, non-password grants, extra params, extra payload fields, GET bodies, non-isolated hosts
    assert.throws(
      () =>
        validateOutboundTrackBRequest(
          `${EXPECTED_POSTGREST_ORIGIN}/auth/v1/token?grant_type=password`,
          EXPECTED_POSTGREST_ORIGIN,
          {
            method: 'POST',
            headers: okHeaders,
            body: JSON.stringify({ email: 'u7a@example.test', password: 'SyntheticPassword01234567' }),
          },
          'auth_and_get_only',
        ),
      /non-Phase-7 account identity/,
    )
    assert.throws(
      () =>
        validateOutboundTrackBRequest(
          `${EXPECTED_POSTGREST_ORIGIN}/auth/v1/token?grant_type=password`,
          EXPECTED_POSTGREST_ORIGIN,
          {
            method: 'POST',
            headers: { ...okHeaders, Authorization: 'Bearer some_token' },
            body: validAuthBody,
          },
          'auth_and_get_only',
        ),
      /Refusing Authorization header/,
    )
    assert.throws(
      () =>
        validateOutboundTrackBRequest(
          `${EXPECTED_POSTGREST_ORIGIN}/auth/v1/token?grant_type=refresh_token`,
          EXPECTED_POSTGREST_ORIGIN,
          { method: 'POST', headers: okHeaders, body: validAuthBody },
          'auth_and_get_only',
        ),
      /exact \?grant_type=password required/,
    )
    assert.throws(
      () =>
        validateOutboundTrackBRequest(
          `${EXPECTED_POSTGREST_ORIGIN}/auth/v1/token?grant_type=password&extra=1`,
          EXPECTED_POSTGREST_ORIGIN,
          { method: 'POST', headers: okHeaders, body: validAuthBody },
          'auth_and_get_only',
        ),
      /exact \?grant_type=password required/,
    )
    assert.throws(
      () =>
        validateOutboundTrackBRequest(
          `${EXPECTED_POSTGREST_ORIGIN}/auth/v1/token?grant_type=password`,
          EXPECTED_POSTGREST_ORIGIN,
          {
            method: 'POST',
            headers: okHeaders,
            body: JSON.stringify({
              email: PHASE7_ACCOUNT_SPECS[0].email,
              password: 'SyntheticPassword01234567',
              role: 'admin',
            }),
          },
          'auth_and_get_only',
        ),
      /unexpected fields/,
    )
    assert.throws(
      () =>
        validateOutboundTrackBRequest(
          `${EXPECTED_POSTGREST_ORIGIN}/rest/v1/sales?select=id`,
          EXPECTED_POSTGREST_ORIGIN,
          { method: 'GET', headers: okHeaders, body: '{}' },
          'auth_and_get_only',
        ),
      /not allowlisted/,
    )
    assert.throws(
      () =>
        validateOutboundTrackBRequest(
          `https://${FORBIDDEN_LIVE_PROJECT_REF}.supabase.co/rest/v1/sales?select=id`,
          EXPECTED_POSTGREST_ORIGIN,
          { method: 'GET', headers: okHeaders },
          'auth_and_get_only',
        ),
      /non-isolated URL/,
    )
    assert.throws(
      () =>
        validateOutboundTrackBRequest(
          `http://${ISOLATED_PROJECT_REF}.supabase.co/rest/v1/sales?select=id`,
          EXPECTED_POSTGREST_ORIGIN,
          { method: 'GET', headers: okHeaders },
          'auth_and_get_only',
        ),
      /non-isolated URL/,
    )
  })

  it('blocks PostgREST POST/PATCH/PUT/DELETE, all RPCs, and Auth mutations before fetch with zero dispatch', async () => {
    let dispatchedCount = 0
    const guardedFetch = createTrackBGuardedFetch({
      supabaseUrl: EXPECTED_POSTGREST_ORIGIN,
      scope: 'auth_and_get_only',
      requestTimeoutMs: 5_000,
      fetchImpl: async () => {
        dispatchedCount += 1
        throw new Error('fetchImpl must NEVER be invoked for blocked auth_and_get_only requests!')
      },
    })

    const blockedRequests: readonly { readonly url: string; readonly init: Omit<TrackBHttpRequest, 'redirect' | 'signal'> }[] = [
      // Direct REST mutations
      {
        url: `${EXPECTED_POSTGREST_ORIGIN}/rest/v1/sales`,
        init: { method: 'POST', headers: { apikey: 'sb_publishable_k' }, body: '{}' },
      },
      {
        url: `${EXPECTED_POSTGREST_ORIGIN}/rest/v1/products?id=eq.123`,
        init: { method: 'PATCH', headers: { apikey: 'sb_publishable_k' }, body: '{"current_stock":1}' },
      },
      {
        url: `${EXPECTED_POSTGREST_ORIGIN}/rest/v1/products?id=eq.123`,
        init: { method: 'PUT', headers: { apikey: 'sb_publishable_k' }, body: '{"current_stock":1}' },
      },
      {
        url: `${EXPECTED_POSTGREST_ORIGIN}/rest/v1/sales?id=eq.123`,
        init: { method: 'DELETE', headers: { apikey: 'sb_publishable_k' } },
      },
      // RPC endpoints (POST, GET, encoded)
      {
        url: `${EXPECTED_POSTGREST_ORIGIN}/rest/v1/rpc/record_sale`,
        init: { method: 'POST', headers: { apikey: 'sb_publishable_k' }, body: '{}' },
      },
      {
        url: `${EXPECTED_POSTGREST_ORIGIN}/rest/v1/rpc/adjust_inventory_stock`,
        init: { method: 'POST', headers: { apikey: 'sb_publishable_k' }, body: '{}' },
      },
      {
        url: `${EXPECTED_POSTGREST_ORIGIN}/rest/v1/rpc/record_sale`,
        init: { method: 'GET', headers: { apikey: 'sb_publishable_k' } },
      },
      {
        url: `${EXPECTED_POSTGREST_ORIGIN}/rest/v1/rpc%2Frecord_sale`,
        init: { method: 'GET', headers: { apikey: 'sb_publishable_k' } },
      },
      // Other Auth mutation / non-password-grant endpoints
      {
        url: `${EXPECTED_POSTGREST_ORIGIN}/auth/v1/signup`,
        init: { method: 'POST', headers: { apikey: 'sb_publishable_k' }, body: '{"email":"a@b.c","password":"x"}' },
      },
      {
        url: `${EXPECTED_POSTGREST_ORIGIN}/auth/v1/recover`,
        init: { method: 'POST', headers: { apikey: 'sb_publishable_k' }, body: '{"email":"a@b.c"}' },
      },
      {
        url: `${EXPECTED_POSTGREST_ORIGIN}/auth/v1/user`,
        init: { method: 'PUT', headers: { apikey: 'sb_publishable_k' }, body: '{"password":"new"}' },
      },
      {
        url: `${EXPECTED_POSTGREST_ORIGIN}/auth/v1/admin/users`,
        init: { method: 'POST', headers: { apikey: 'sb_publishable_k' }, body: '{"email":"a@b.c"}' },
      },
      {
        url: `${EXPECTED_POSTGREST_ORIGIN}/auth/v1/invite`,
        init: { method: 'POST', headers: { apikey: 'sb_publishable_k' }, body: '{"email":"a@b.c"}' },
      },
    ]

    for (const req of blockedRequests) {
      await assert.rejects(() => guardedFetch(req.url, req.init))
    }
    assert.equal(dispatchedCount, 0)
  })

  it('executes ONLY Auth + GET-only scope via --execute-track-b-auth-get-only, keeps full scope separate, rejects invalid/conflicting args, and redacts secrets', async () => {
    // Reject missing, invalid, and conflicting CLI scope arguments
    assert.throws(() => parseTrackBCliArgs(['node', 'trackBRunner.ts']), /Missing Track B CLI execution scope flag/)
    assert.throws(() => parseTrackBCliArgs(['node', 'trackBRunner.ts', '--unknown-flag']), /Invalid or unsupported/)
    assert.throws(
      () => parseTrackBCliArgs(['node', 'trackBRunner.ts', '--execute-track-b-auth-get-only', '--execute-track-b-readonly']),
      /Conflicting Track B CLI/,
    )

    const root = makeTempDir('p7-tb-auth-get-')
    const { envFilePath, runtimeDir, registryDir, anonKey } = setupStage9EnvAndCache(root)

    // Reject missing/invalid programmatic scope without dispatching network calls
    let blockedScopeDispatch = 0
    const noDispatchFetch = async (): Promise<TrackBHttpResponse> => {
      blockedScopeDispatch += 1
      throw new Error('must not dispatch on invalid scope')
    }
    await assert.rejects(
      () =>
        runPhase7TrackBReadOnly({
          scope: undefined as unknown as TrackBExecutionScope,
          runId: 'tb-undef-scope',
          envFilePath,
          runtimeDir,
          registryDir,
          fetchImpl: noDispatchFetch,
        }),
      /Missing Track B execution scope/,
    )
    await assert.rejects(
      () =>
        runPhase7TrackBReadOnly({
          scope: 'invalid_scope' as TrackBExecutionScope,
          runId: 'tb-bad-scope',
          envFilePath,
          runtimeDir,
          registryDir,
          fetchImpl: noDispatchFetch,
        }),
      /Invalid Track B execution scope/,
    )
    assert.equal(blockedScopeDispatch, 0)

    // 1. New CLI flag executes strictly Auth + GET-only scope
    const authGetMock = createMockPostgrestFetch()
    const authGetReport = await runTrackBCli(
      ['node', 'trackBRunner.ts', '--execute-track-b-auth-get-only'],
      {
        envFilePath,
        runtimeDir,
        registryDir,
        fetchImpl: authGetMock.fetchImpl,
        now: () => '2026-12-18T11:40:00.000Z',
      },
    )

    assert.equal(authGetReport.ok, true)
    assert.equal(authGetReport.mode, 'track_b_auth_and_get_only')
    assert.equal(authGetReport.scope, 'auth_and_get_only')
    assert.equal(authGetReport.writeProbesSkipped, true)
    assert.deepEqual(authGetReport.passedCases, ['P7B-01a', 'P7B-01b-get', 'P7B-02'])
    assert.equal(authGetReport.accountsVerified.length, 3)

    // Prove zero RPC calls and zero REST POST/PATCH/PUT/DELETE requests occurred
    assert.equal(
      authGetMock.seenRequests.every(
        (r) =>
          (r.method === 'POST' && r.url === '/auth/v1/token?grant_type=password') ||
          (r.method === 'GET' && r.url.startsWith('/rest/v1/') && !r.url.includes('/rpc/')),
      ),
      true,
    )
    assert.equal(authGetMock.seenRequests.some((r) => r.url.includes('/rpc/')), false)

    // 2. Existing full CLI flag remains independent and still runs full zero-write checks
    const fullRegistryDir = join(root, 'trackb-runs-full')
    const fullMock = createMockPostgrestFetch()
    const fullReport = await runTrackBCli(
      ['node', 'trackBRunner.ts', '--execute-track-b-readonly'],
      {
        envFilePath,
        runtimeDir,
        registryDir: fullRegistryDir,
        fetchImpl: fullMock.fetchImpl,
        now: () => '2026-12-18T11:41:00.000Z',
      },
    )
    assert.equal(fullReport.mode, 'track_b_zero_write_verification')
    assert.equal(fullReport.scope, 'full_zero_write')
    assert.equal(fullReport.writeProbesSkipped, false)
    assert.deepEqual(fullReport.passedCases, ['P7B-01a', 'P7B-01b', 'P7B-02', 'P7B-03', 'P7B-04'])
    assert.equal(fullMock.seenRequests.some((r) => r.url.includes('/rpc/record_sale')), true)

    // Verify no tokens, passwords, anon key, or emails appear in logs/report or registry records
    const states = new Phase7RunRegistry(registryDir).listRunStates()
    assert.equal(states.length, 1)
    assert.equal(states[0].status, 'completed')
    assert.equal(states[0].workers['trackb-readonly-coordinator']?.dispatched, false)
    for (const serialized of [JSON.stringify(authGetReport), JSON.stringify(states)]) {
      assert.equal(serialized.includes(anonKey), false)
      assert.equal(serialized.includes('SyntheticPassword'), false)
      assert.equal(serialized.includes(authGetMock.tokens.u7a), false)
      assert.equal(serialized.includes(authGetMock.tokens.u7b), false)
      assert.equal(serialized.includes(authGetMock.tokens.u7i), false)
      assert.equal(serialized.includes('rt_u7a_secret'), false)
      assert.equal(serialized.includes('@'), false)
    }
  })
})

describe('Track B negative-security-only scope (--execute-track-b-negative-security-only)', () => {
  it('permits ONLY exact Phase 7 password-grant Auth & approved probes, and blocks unauthorized Auth/GET/persistent-writes before fetch', async () => {
    let dispatchedCount = 0
    const ownerTokens = {
      u7a: makeJwt({ iss: `${EXPECTED_POSTGREST_ORIGIN}/auth/v1`, sub: TEST_UIDS.u7a, role: 'authenticated' }),
      u7b: makeJwt({ iss: `${EXPECTED_POSTGREST_ORIGIN}/auth/v1`, sub: TEST_UIDS.u7b, role: 'authenticated' }),
      u7i: makeJwt({ iss: `${EXPECTED_POSTGREST_ORIGIN}/auth/v1`, sub: TEST_UIDS.u7i, role: 'authenticated' }),
    }
    const validOwnerContext = {
      ownerByBusinessId: {
        [TRACK_A_BUSINESS_A_ID]: TEST_UIDS.u7a,
        [TRACK_A_BUSINESS_B_ID]: TEST_UIDS.u7b,
      },
    }

    // Exact Phase 7 account password-grant Auth requests ARE allowlisted in negative_security_only
    for (const spec of PHASE7_ACCOUNT_SPECS) {
      assert.doesNotThrow(() =>
        validateOutboundTrackBRequest(
          `${EXPECTED_POSTGREST_ORIGIN}/auth/v1/token?grant_type=password`,
          EXPECTED_POSTGREST_ORIGIN,
          {
            method: 'POST',
            headers: { apikey: 'sb_publishable_k', 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: spec.email, password: 'SyntheticPassword01234567' }),
          },
          'negative_security_only',
          validOwnerContext,
        ),
      )
    }

    const guardedFetch = createTrackBGuardedFetch({
      supabaseUrl: EXPECTED_POSTGREST_ORIGIN,
      scope: 'negative_security_only',
      requestTimeoutMs: 5_000,
      validationContext: validOwnerContext,
      fetchImpl: async () => {
        dispatchedCount += 1
        throw new Error('fetchImpl must NOT run for disallowed requests in negative_security_only!')
      },
    })

    const blocked: readonly { readonly url: string; readonly init: Omit<TrackBHttpRequest, 'redirect' | 'signal'> }[] = [
      // Disallowed Auth endpoints / non-test emails / wrong grant_type / extra Auth params or fields
      {
        url: `${EXPECTED_POSTGREST_ORIGIN}/auth/v1/token?grant_type=password`,
        init: {
          method: 'POST',
          headers: { apikey: 'sb_publishable_k', 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'attacker@example.com', password: 'SyntheticPassword01234567' }),
        },
      },
      {
        url: `${EXPECTED_POSTGREST_ORIGIN}/auth/v1/token?grant_type=password`,
        init: {
          method: 'POST',
          headers: {
            apikey: 'sb_publishable_k',
            Authorization: `Bearer ${ownerTokens.u7a}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ email: PHASE7_ACCOUNT_SPECS[0].email, password: 'SyntheticPassword01234567' }),
        },
      },
      {
        url: `${EXPECTED_POSTGREST_ORIGIN}/auth/v1/token?grant_type=refresh_token`,
        init: {
          method: 'POST',
          headers: { apikey: 'sb_publishable_k', 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: PHASE7_ACCOUNT_SPECS[0].email, password: 'SyntheticPassword01234567' }),
        },
      },
      {
        url: `${EXPECTED_POSTGREST_ORIGIN}/auth/v1/token?grant_type=password&extra=1`,
        init: {
          method: 'POST',
          headers: { apikey: 'sb_publishable_k', 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: PHASE7_ACCOUNT_SPECS[0].email, password: 'SyntheticPassword01234567' }),
        },
      },
      {
        url: `${EXPECTED_POSTGREST_ORIGIN}/auth/v1/signup`,
        init: { method: 'POST', headers: { apikey: 'sb_publishable_k' }, body: '{}' },
      },
      {
        url: `${EXPECTED_POSTGREST_ORIGIN}/auth/v1/recover`,
        init: { method: 'POST', headers: { apikey: 'sb_publishable_k' }, body: '{}' },
      },
      {
        url: `${EXPECTED_POSTGREST_ORIGIN}/auth/v1/user`,
        init: { method: 'PUT', headers: { apikey: 'sb_publishable_k', Authorization: `Bearer ${ownerTokens.u7a}` }, body: '{}' },
      },
      {
        url: `${EXPECTED_POSTGREST_ORIGIN}/auth/v1/admin/users`,
        init: { method: 'POST', headers: { apikey: 'sb_publishable_k' }, body: '{}' },
      },
      {
        url: `${EXPECTED_POSTGREST_ORIGIN}/auth/v1/invite`,
        init: { method: 'POST', headers: { apikey: 'sb_publishable_k' }, body: '{}' },
      },
      // All PostgREST GETs
      {
        url: `${EXPECTED_POSTGREST_ORIGIN}/rest/v1/sales?select=id&limit=1`,
        init: { method: 'GET', headers: { apikey: 'sb_publishable_k', Authorization: `Bearer ${ownerTokens.u7a}` } },
      },
      {
        url: `${EXPECTED_POSTGREST_ORIGIN}/rest/v1/businesses?select=id`,
        init: { method: 'GET', headers: { apikey: 'sb_publishable_k', Authorization: `Bearer ${ownerTokens.u7a}` } },
      },
      // Disallowed methods / unfiltered mutations / other RPCs
      {
        url: `${EXPECTED_POSTGREST_ORIGIN}/rest/v1/products?id=eq.${TRACK_A_PRODUCTS[0].id}`,
        init: { method: 'PUT', headers: { apikey: 'sb_publishable_k', Authorization: `Bearer ${ownerTokens.u7a}` }, body: '{}' },
      },
      {
        url: `${EXPECTED_POSTGREST_ORIGIN}/rest/v1/products`,
        init: { method: 'PATCH', headers: { apikey: 'sb_publishable_k', Authorization: `Bearer ${ownerTokens.u7a}` }, body: '{"current_stock":1}' },
      },
      {
        url: `${EXPECTED_POSTGREST_ORIGIN}/rest/v1/rpc/receive_reorder`,
        init: { method: 'POST', headers: { apikey: 'sb_publishable_k', Authorization: `Bearer ${ownerTokens.u7a}` }, body: '{}' },
      },
      // Persistent-write scenarios (P7B-05 / P7B-06 / owner active cash sale / owner positive adjustment)
      {
        url: `${EXPECTED_POSTGREST_ORIGIN}/rest/v1/rpc/record_sale`,
        init: {
          method: 'POST',
          headers: { apikey: 'sb_publishable_k', Authorization: `Bearer ${ownerTokens.u7a}` },
          body: JSON.stringify({
            p_business_id: TRACK_A_BUSINESS_A_ID,
            p_payment_method: 'cash',
            p_items: [{ product_id: TRACK_A_PRODUCTS[0].id, quantity: '1.000' }],
            p_note: 'phase7|case=P7B-05',
          }),
        },
      },
      {
        url: `${EXPECTED_POSTGREST_ORIGIN}/rest/v1/rpc/record_sale`,
        init: {
          method: 'POST',
          headers: { apikey: 'sb_publishable_k', Authorization: `Bearer ${ownerTokens.u7a}` },
          body: JSON.stringify({
            p_business_id: TRACK_A_BUSINESS_A_ID,
            p_payment_method: 'credit',
            p_items: [{ product_id: TRACK_A_PRODUCTS[0].id, quantity: '1.000' }],
            p_customer_name: 'Valid Customer',
            p_note: 'phase7|case=P7B-06',
          }),
        },
      },
      {
        url: `${EXPECTED_POSTGREST_ORIGIN}/rest/v1/rpc/adjust_inventory_stock`,
        init: {
          method: 'POST',
          headers: { apikey: 'sb_publishable_k', Authorization: `Bearer ${ownerTokens.u7a}` },
          body: JSON.stringify({
            p_product_id: TRACK_A_PRODUCTS[0].id,
            p_quantity_delta: 5,
            p_movement_type: 'restock',
          }),
        },
      },
      // Live ref / service-role / delights rejection
      {
        url: `https://${FORBIDDEN_LIVE_PROJECT_REF}.supabase.co/rest/v1/sales`,
        init: { method: 'POST', headers: { apikey: 'sb_publishable_k' }, body: '{}' },
      },
      {
        url: `${EXPECTED_POSTGREST_ORIGIN}/rest/v1/rpc/record_sale`,
        init: {
          method: 'POST',
          headers: {
            apikey: 'sb_publishable_k',
            Authorization: `Bearer ${makeJwt({ role: 'service_role', iss: EXPECTED_POSTGREST_ORIGIN })}`,
          },
          body: JSON.stringify({ p_business_id: TRACK_A_BUSINESS_A_ID }),
        },
      },
    ]

    for (const req of blocked) {
      await assert.rejects(() => guardedFetch(req.url, req.init))
    }
    assert.equal(dispatchedCount, 0)
  })

  it('requires valid ownerValidationContext and rejects extra/unknown/malformed/empty PATCH bodies fail-closed', async () => {
    const validOwnerContext = {
      ownerByBusinessId: {
        [TRACK_A_BUSINESS_A_ID]: TEST_UIDS.u7a,
        [TRACK_A_BUSINESS_B_ID]: TEST_UIDS.u7b,
      },
    }
    const headers = {
      apikey: 'sb_publishable_k',
      Authorization: `Bearer ${makeJwt({
        iss: `${EXPECTED_POSTGREST_ORIGIN}/auth/v1`,
        sub: TEST_UIDS.u7a,
        role: 'authenticated',
        exp: Math.floor(Date.now() / 1000) + 3600,
      })}`,
    }

    // Standalone caller without ownerValidationContext fails closed
    assert.throws(
      () =>
        validateOutboundTrackBRequest(
          `${EXPECTED_POSTGREST_ORIGIN}/rest/v1/products?id=eq.${TRACK_A_PRODUCTS[0].id}`,
          EXPECTED_POSTGREST_ORIGIN,
          { method: 'PATCH', headers, body: JSON.stringify({ current_stock: 999 }) },
          'negative_security_only',
        ),
      /Missing required ownerValidationContext/,
    )
    assert.throws(
      () =>
        createTrackBGuardedFetch({
          supabaseUrl: EXPECTED_POSTGREST_ORIGIN,
          scope: 'negative_security_only',
          requestTimeoutMs: 5_000,
          fetchImpl: async () => {
            throw new Error('must not execute')
          },
        }),
      /Missing required ownerValidationContext/,
    )
    assert.throws(
      () =>
        validateOutboundTrackBRequest(
          `${EXPECTED_POSTGREST_ORIGIN}/rest/v1/products?id=eq.${TRACK_A_PRODUCTS[0].id}`,
          EXPECTED_POSTGREST_ORIGIN,
          { method: 'PATCH', headers, body: JSON.stringify({ current_stock: 999 }) },
          'negative_security_only',
          { ownerByBusinessId: { [TRACK_A_BUSINESS_A_ID]: TEST_UIDS.u7a, [TRACK_A_BUSINESS_B_ID]: TEST_UIDS.u7a } },
        ),
      /Invalid ownerValidationContext/,
    )

    // Valid protected-only PATCH bodies with exact safe filters allowed with ownerValidationContext
    assert.doesNotThrow(() =>
      validateOutboundTrackBRequest(
        `${EXPECTED_POSTGREST_ORIGIN}/rest/v1/products?id=eq.${TRACK_A_PRODUCTS[0].id}&current_stock=eq.-1`,
        EXPECTED_POSTGREST_ORIGIN,
        { method: 'PATCH', headers, body: JSON.stringify({ current_stock: 999 }) },
        'negative_security_only',
        validOwnerContext,
      ),
    )
    assert.doesNotThrow(() =>
      validateOutboundTrackBRequest(
        `${EXPECTED_POSTGREST_ORIGIN}/rest/v1/businesses?id=eq.${TRACK_A_BUSINESS_A_ID}&is_active=eq.false`,
        EXPECTED_POSTGREST_ORIGIN,
        { method: 'PATCH', headers, body: JSON.stringify({ is_active: false }) },
        'negative_security_only',
        validOwnerContext,
      ),
    )

    // Broad, missing, or altered URL filters MUST be rejected before dispatch
    for (const [badUrl, method, body] of [
      [`${EXPECTED_POSTGREST_ORIGIN}/rest/v1/sales?business_id=eq.${TRACK_A_BUSINESS_A_ID}`, 'DELETE', undefined],
      [`${EXPECTED_POSTGREST_ORIGIN}/rest/v1/sales`, 'DELETE', undefined],
      [`${EXPECTED_POSTGREST_ORIGIN}/rest/v1/sales?id=eq.9a1e700b-0001-4000-8000-040000000001`, 'DELETE', undefined],
      [`${EXPECTED_POSTGREST_ORIGIN}/rest/v1/sales?id=eq.${NONEXISTENT_PHASE7_SALE_ID}&extra=1`, 'DELETE', undefined],
      [`${EXPECTED_POSTGREST_ORIGIN}/rest/v1/products?id=eq.${TRACK_A_PRODUCTS[0].id}`, 'PATCH', '{"current_stock":999}'],
      [`${EXPECTED_POSTGREST_ORIGIN}/rest/v1/products?id=eq.${TRACK_A_PRODUCTS[0].id}&current_stock=eq.87`, 'PATCH', '{"current_stock":999}'],
      [`${EXPECTED_POSTGREST_ORIGIN}/rest/v1/products?id=eq.${TRACK_A_PRODUCTS[1].id}&current_stock=eq.-1`, 'PATCH', '{"current_stock":999}'],
      [`${EXPECTED_POSTGREST_ORIGIN}/rest/v1/businesses?id=eq.${TRACK_A_BUSINESS_A_ID}`, 'PATCH', '{"is_active":false}'],
      [`${EXPECTED_POSTGREST_ORIGIN}/rest/v1/businesses?id=eq.${TRACK_A_BUSINESS_A_ID}&is_active=eq.true`, 'PATCH', '{"is_active":false}'],
      [`${EXPECTED_POSTGREST_ORIGIN}/rest/v1/businesses?id=eq.${TRACK_A_BUSINESS_B_ID}&is_active=eq.false`, 'PATCH', '{"is_active":false}'],
      [`${EXPECTED_POSTGREST_ORIGIN}/rest/v1/sales?on_conflict=id`, 'POST', '{}'],
    ] as const) {
      assert.throws(
        () =>
          validateOutboundTrackBRequest(
            badUrl,
            EXPECTED_POSTGREST_ORIGIN,
            { method, headers, body },
            'negative_security_only',
            validOwnerContext,
          ),
        /Refusing /,
      )
    }

    // Rejected product PATCH bodies (keeping exact safe filter)
    for (const badBody of [undefined, '', '   ', '{malformed', '[]', '{}', '{"name":"x"}', '{"current_stock":999,"name":"x"}']) {
      assert.throws(
        () =>
          validateOutboundTrackBRequest(
            `${EXPECTED_POSTGREST_ORIGIN}/rest/v1/products?id=eq.${TRACK_A_PRODUCTS[0].id}&current_stock=eq.-1`,
            EXPECTED_POSTGREST_ORIGIN,
            { method: 'PATCH', headers, body: badBody },
            'negative_security_only',
            validOwnerContext,
          ),
        /Refusing PATCH \/rest\/v1\/products/,
      )
    }

    // Rejected business PATCH bodies (keeping exact safe filter)
    for (const badBody of [undefined, '', '   ', '{malformed', '[]', '{}', '{"store_name":"x"}', '{"is_active":false,"store_name":"x"}']) {
      assert.throws(
        () =>
          validateOutboundTrackBRequest(
            `${EXPECTED_POSTGREST_ORIGIN}/rest/v1/businesses?id=eq.${TRACK_A_BUSINESS_A_ID}&is_active=eq.false`,
            EXPECTED_POSTGREST_ORIGIN,
            { method: 'PATCH', headers, body: badBody },
            'negative_security_only',
            validOwnerContext,
          ),
        /Refusing PATCH \/rest\/v1\/businesses/,
      )
    }
  })

  it('stops before executing any security probe on invalid credentials, missing/corrupt cache, identity/project mismatches, malformed Auth responses, and manual token fallback attempts, while redacting tokens', async () => {
    assert.throws(
      () => parseTrackBCliArgs(['node', 'trackBRunner.ts', '--execute-track-b-negative-security-only', '--execute-track-b-auth-get-only']),
      /Conflicting Track B CLI/,
    )
    assert.throws(
      () => parseTrackBCliArgs(['node', 'trackBRunner.ts', '--execute-track-b-negative-security-only', '--execute-track-b-readonly']),
      /Conflicting Track B CLI/,
    )

    const root = makeTempDir('p7-tb-neg-auth-fail-')
    const { envFilePath, runtimeDir, cachePath, anonKey } = setupStage9EnvAndCache(root)

    // 1. Refuse manual / pre-authenticated token injection even if passed untyped at runtime
    await assert.rejects(
      () =>
        runPhase7TrackBReadOnly({
          scope: 'negative_security_only',
          runId: 'neg-no-manual-tok',
          envFilePath,
          runtimeDir,
          registryDir: join(root, 'r-manual'),
          preAuthenticatedTokens: { u7a: 'tok' },
          fetchImpl: async () => {
            throw new Error('must not dispatch')
          },
        } as unknown as Parameters<typeof runPhase7TrackBReadOnly>[0]),
      /Manual or pre-authenticated token injection is forbidden/,
    )

    // 2. Missing cache / wrong project cache / unverified cache / duplicate userId fail before ANY HTTP call
    let preCacheDispatches = 0
    const countPreCacheFetch = async (): Promise<TrackBHttpResponse> => {
      preCacheDispatches += 1
      throw new Error('must not make HTTP calls when cache or env fails!')
    }
    await assert.rejects(
      () =>
        runPhase7TrackBReadOnly({
          scope: 'negative_security_only',
          runId: 'neg-missing-cache',
          envFilePath,
          runtimeDir: join(root, 'nonexistent-auth-dir'),
          registryDir: join(root, 'r-missing-cache'),
          fetchImpl: countPreCacheFetch,
        }),
      /does not exist/,
    )

    const wrongProjCacheDir = join(root, 'wrong-proj-auth')
    mkdirSync(wrongProjCacheDir, { mode: 0o700 })
    chmodSync(wrongProjCacheDir, 0o700)
    const origCache = JSON.parse(readFileSync(cachePath, 'utf8')) as Record<string, unknown>
    const wrongProjCachePath = join(wrongProjCacheDir, CACHE_FILE_NAME)
    writeFileSync(wrongProjCachePath, JSON.stringify({ ...origCache, projectRef: FORBIDDEN_LIVE_PROJECT_REF }), { mode: 0o600 })
    chmodSync(wrongProjCachePath, 0o600)
    await assert.rejects(
      () =>
        runPhase7TrackBReadOnly({
          scope: 'negative_security_only',
          runId: 'neg-wrong-proj-cache',
          envFilePath,
          runtimeDir: wrongProjCacheDir,
          registryDir: join(root, 'r-wrong-proj-cache'),
          fetchImpl: countPreCacheFetch,
        }),
      /target project or schema is invalid/,
    )

    const dupUidDir = join(root, 'dup-uid-auth')
    mkdirSync(dupUidDir, { mode: 0o700 })
    chmodSync(dupUidDir, 0o700)
    const origAccounts = origCache.accounts as Record<string, Record<string, unknown>>
    const dupUidPath = join(dupUidDir, CACHE_FILE_NAME)
    writeFileSync(
      dupUidPath,
      JSON.stringify({
        ...origCache,
        accounts: {
          ...origAccounts,
          u7b: { ...origAccounts.u7b, userId: origAccounts.u7a.userId },
        },
      }),
      { mode: 0o600 },
    )
    chmodSync(dupUidPath, 0o600)
    await assert.rejects(
      () =>
        runPhase7TrackBReadOnly({
          scope: 'negative_security_only',
          runId: 'neg-dup-uid-cache',
          envFilePath,
          runtimeDir: dupUidDir,
          registryDir: join(root, 'r-dup-uid-cache'),
          fetchImpl: countPreCacheFetch,
        }),
      /duplicate userId across accounts/,
    )

    const liveEnvPath = join(root, '.env.stage9.bad')
    writeFileSync(
      liveEnvPath,
      `VITE_SUPABASE_URL=https://${FORBIDDEN_LIVE_PROJECT_REF}.supabase.co\nVITE_SUPABASE_ANON_KEY=${anonKey}\n`,
    )
    await assert.rejects(
      () =>
        runPhase7TrackBReadOnly({
          scope: 'negative_security_only',
          runId: 'neg-wrong-proj-env',
          envFilePath: liveEnvPath,
          runtimeDir,
          registryDir: join(root, 'r-wrong-env'),
          fetchImpl: countPreCacheFetch,
        }),
      /live project/,
    )
    assert.equal(preCacheDispatches, 0)

    // 3. Invalid credentials on u7a OR u7b stop BEFORE any /rest/v1/ security probe and redact echoed secrets
    const futureExp = Math.floor(Date.now() / 1000) + 3600
    const u7aGoodToken = makeJwt({
      iss: `${EXPECTED_POSTGREST_ORIGIN}/auth/v1`,
      sub: TEST_UIDS.u7a,
      role: 'authenticated',
      email: PHASE7_ACCOUNT_SPECS[0].email,
      exp: futureExp,
    })

    const authFailureCases: readonly {
      readonly name: string
      readonly pattern: RegExp
      readonly u7bResponse: (init: TrackBHttpRequest) => TrackBHttpResponse
    }[] = [
      {
        name: 'invalid-credentials-u7b',
        pattern: /P7B-01a Auth failed for u7b with HTTP 400/,
        u7bResponse: (init) => {
          const parsedBody = JSON.parse(init.body ?? '{}') as { password?: string }
          return jsonResp(400, {
            error_description: `Invalid login credentials pwd=${parsedBody.password ?? ''} key=${anonKey} tok=${u7aGoodToken} rt=rt_secret_leaked`,
          })
        },
      },
      {
        name: 'malformed-nonjson-auth-body',
        pattern: /Malformed Auth JSON response for u7b/,
        u7bResponse: () => ({ ok: true, status: 200, text: async () => '<html>bad gateway</html>' }),
      },
      {
        name: 'array-json-auth-body',
        pattern: /Malformed Auth JSON response for u7b/,
        u7bResponse: () => jsonResp(200, ['not-an-object']),
      },
      {
        name: 'missing-access-token',
        pattern: /missing access_token for u7b/,
        u7bResponse: () => jsonResp(200, { refresh_token: 'rt_u7b_only' }),
      },
      {
        name: 'malformed-jwt-token',
        pattern: /Malformed JWT structure/,
        u7bResponse: () => jsonResp(200, { access_token: 'not-a-valid-jwt', refresh_token: 'rt_u7b_badjwt' }),
      },
      {
        name: 'wrong-token-type',
        pattern: /Unexpected Auth token_type for u7b/,
        u7bResponse: () => jsonResp(200, { access_token: 'header.payload.sig', token_type: 'mac' }),
      },
      {
        name: 'wrong-project-iss',
        pattern: /unexpected JWT iss claim for u7b/,
        u7bResponse: () =>
          jsonResp(200, {
            access_token: makeJwt({
              iss: `https://${FORBIDDEN_LIVE_PROJECT_REF}.supabase.co/auth/v1`,
              sub: TEST_UIDS.u7b,
              role: 'authenticated',
              exp: futureExp,
            }),
            refresh_token: 'rt_u7b_wrong_iss',
          }),
      },
      {
        name: 'wrong-identity-sub',
        pattern: /JWT sub mismatch for u7b/,
        u7bResponse: () =>
          jsonResp(200, {
            access_token: makeJwt({
              iss: `${EXPECTED_POSTGREST_ORIGIN}/auth/v1`,
              sub: TEST_UIDS.u7a,
              role: 'authenticated',
              exp: futureExp,
            }),
          }),
      },
      {
        name: 'wrong-identity-email-claim',
        pattern: /JWT email mismatch for u7b/,
        u7bResponse: () =>
          jsonResp(200, {
            access_token: makeJwt({
              iss: `${EXPECTED_POSTGREST_ORIGIN}/auth/v1`,
              sub: TEST_UIDS.u7b,
              role: 'authenticated',
              email: 'attacker@example.com',
              exp: futureExp,
            }),
          }),
      },
      {
        name: 'wrong-user-object-id',
        pattern: /Auth response user\.id mismatch for u7b/,
        u7bResponse: () =>
          jsonResp(200, {
            access_token: makeJwt({
              iss: `${EXPECTED_POSTGREST_ORIGIN}/auth/v1`,
              sub: TEST_UIDS.u7b,
              role: 'authenticated',
              exp: futureExp,
            }),
            user: { id: TEST_UIDS.u7i, email: PHASE7_ACCOUNT_SPECS[1].email },
          }),
      },
      {
        name: 'wrong-user-object-email',
        pattern: /Auth response user\.email mismatch for u7b/,
        u7bResponse: () =>
          jsonResp(200, {
            access_token: makeJwt({
              iss: `${EXPECTED_POSTGREST_ORIGIN}/auth/v1`,
              sub: TEST_UIDS.u7b,
              role: 'authenticated',
              exp: futureExp,
            }),
            user: { id: TEST_UIDS.u7b, email: 'wrong@example.com' },
          }),
      },
      {
        name: 'service-role-token-rejected',
        pattern: /role="service_role"/,
        u7bResponse: () =>
          jsonResp(200, {
            access_token: makeJwt({
              iss: `${EXPECTED_POSTGREST_ORIGIN}/auth/v1`,
              sub: TEST_UIDS.u7b,
              role: 'service_role',
              exp: futureExp,
            }),
          }),
      },
      {
        name: 'missing-exp-rejected',
        pattern: /valid finite numeric exp claim/,
        u7bResponse: () =>
          jsonResp(200, {
            access_token: makeJwt({
              iss: `${EXPECTED_POSTGREST_ORIGIN}/auth/v1`,
              sub: TEST_UIDS.u7b,
              role: 'authenticated',
            }),
          }),
      },
      {
        name: 'expired-exp-rejected',
        pattern: /is expired/,
        u7bResponse: () =>
          jsonResp(200, {
            access_token: makeJwt({
              iss: `${EXPECTED_POSTGREST_ORIGIN}/auth/v1`,
              sub: TEST_UIDS.u7b,
              role: 'authenticated',
              exp: 1000,
            }),
          }),
      },
    ]

    for (const c of authFailureCases) {
      const regDir = join(root, `reg-${c.name}`)
      const seenPaths: string[] = []
      let thrownError: Error | null = null
      try {
        await runPhase7TrackBReadOnly({
          scope: 'negative_security_only',
          runId: `neg-fail-${c.name}`,
          envFilePath,
          runtimeDir,
          registryDir: regDir,
          fetchImpl: async (url, init) => {
            const p = new URL(url)
            seenPaths.push(p.pathname)
            if (p.pathname !== '/auth/v1/token') {
              throw new Error(`Security probe ${p.pathname} executed after Auth/identity failure!`)
            }
            const body = JSON.parse(init.body ?? '{}') as { email?: string }
            if (body.email === PHASE7_ACCOUNT_SPECS[0].email) {
              return jsonResp(200, {
                access_token: u7aGoodToken,
                token_type: 'bearer',
                refresh_token: 'rt_u7a_should_redact',
                user: { id: TEST_UIDS.u7a, email: PHASE7_ACCOUNT_SPECS[0].email },
              })
            }
            return c.u7bResponse(init)
          },
        })
      } catch (err) {
        thrownError = err instanceof Error ? err : new Error(String(err))
      }

      assert.ok(thrownError, `${c.name} should throw`)
      assert.match(thrownError.message, c.pattern)
      assert.equal(
        seenPaths.every((p) => p === '/auth/v1/token'),
        true,
        `${c.name} must stop before any /rest/v1/ security probe`,
      )

      // Token & credential redaction in thrown error AND persisted registry
      const regStates = new Phase7RunRegistry(regDir).listRunStates()
      assert.equal(regStates.length, 1)
      assert.equal(regStates[0].status, 'failed')
      assert.equal(regStates[0].workers['trackb-readonly-coordinator']?.dispatched, false)
      const serializedReg = JSON.stringify(regStates)
      for (const outputText of [thrownError.message, serializedReg]) {
        assert.equal(outputText.includes(anonKey), false, `${c.name} leaked anonKey`)
        assert.equal(outputText.includes('SyntheticPassword'), false, `${c.name} leaked password`)
        assert.equal(outputText.includes(u7aGoodToken), false, `${c.name} leaked u7a JWT`)
        assert.equal(outputText.includes('rt_u7a_should_redact'), false, `${c.name} leaked refresh token`)
        assert.equal(outputText.includes('rt_u7b_only'), false, `${c.name} leaked u7b refresh token`)
        assert.equal(outputText.includes('rt_u7b_badjwt'), false, `${c.name} leaked u7b badjwt refresh token`)
        assert.equal(outputText.includes('rt_u7b_wrong_iss'), false, `${c.name} leaked u7b wrong_iss refresh token`)
      }
    }
  })

  it('authenticates U7A/U7B/U7I from cache and executes ONLY P7B-03 and P7B-04 via --execute-track-b-negative-security-only with getIsolationSkipped=true and zero GETs', async () => {
    const root = makeTempDir('p7-tb-neg-ok-')
    const { envFilePath, runtimeDir, cachePath, cacheSnapshot, registryDir, anonKey } = setupStage9EnvAndCache(root)
    const mock = createMockPostgrestFetch()

    const report1 = await runTrackBCli(
      ['node', 'trackBRunner.ts', '--execute-track-b-negative-security-only'],
      {
        envFilePath,
        runtimeDir,
        registryDir,
        fetchImpl: mock.fetchImpl,
        now: () => '2026-12-18T11:45:00.000Z',
      },
    )

    assert.equal(report1.ok, true)
    assert.equal(report1.mode, 'track_b_negative_security_only')
    assert.equal(report1.scope, 'negative_security_only')
    assert.equal(report1.getIsolationSkipped, true)
    assert.equal(report1.writeProbesSkipped, false)
    assert.equal(report1.baselineUnchangedVerified, false)
    assert.deepEqual(report1.passedCases, ['P7B-03', 'P7B-04'])
    assert.deepEqual(report1.accountsVerified, ['u7a', 'u7b', 'u7i'])
    assert.equal(report1.probes.every((p) => p.caseId === 'P7B-03' || p.caseId === 'P7B-04'), true)
    assert.equal(report1.probes.some((p) => p.caseId === 'P7B-03'), true)
    assert.equal(report1.probes.some((p) => p.caseId === 'P7B-04'), true)

    // Confirm ONLY the 3 password-grant Auth calls (in order u7a/u7b/u7i), zero other /auth/ calls, and zero GETs occurred
    const authRequests = mock.seenRequests.filter((r) => r.url.startsWith('/auth/'))
    assert.equal(authRequests.length, 3)
    assert.deepEqual(
      authRequests.map((r) => JSON.parse(r.body ?? '{}').email),
      PHASE7_ACCOUNT_SPECS.map((s) => s.email),
    )
    assert.equal(
      authRequests.every((r) => r.method === 'POST' && r.url === '/auth/v1/token?grant_type=password'),
      true,
    )
    assert.equal(mock.seenRequests.some((r) => r.method === 'GET'), false)
    assert.equal(
      mock.seenRequests.every((r) => r.url === '/auth/v1/token?grant_type=password' || r.url.startsWith('/rest/v1/')),
      true,
    )
    // Verify credential cache file on disk was not modified
    assert.equal(readFileSync(cachePath, 'utf8'), cacheSnapshot)

    // Verify exact safe filters, methods, and bodies on the 4 hardened P7B-03 probes (and none match active Track A rows)
    const delSalesReq = mock.seenRequests.find((r) => r.method === 'DELETE' && r.url.startsWith('/rest/v1/sales'))
    assert.deepEqual(delSalesReq, {
      url: `/rest/v1/sales?id=eq.${NONEXISTENT_PHASE7_SALE_ID}`,
      method: 'DELETE',
      role: 'u7a',
      body: undefined,
    })
    assert.equal(NONEXISTENT_PHASE7_SALE_ID.startsWith('9a1e700b-ffff-4000-8000-'), true)

    const patchProdU7A = mock.seenRequests.find(
      (r) => r.method === 'PATCH' && r.url.startsWith('/rest/v1/products') && r.role === 'u7a',
    )
    assert.deepEqual(patchProdU7A, {
      url: `/rest/v1/products?id=eq.${TRACK_A_PRODUCTS[0].id}&current_stock=eq.-1`,
      method: 'PATCH',
      role: 'u7a',
      body: JSON.stringify({ current_stock: 999 }),
    })

    const patchProdU7B = mock.seenRequests.find(
      (r) => r.method === 'PATCH' && r.url.startsWith('/rest/v1/products') && r.role === 'u7b',
    )
    assert.deepEqual(patchProdU7B, {
      url: `/rest/v1/products?id=eq.${TRACK_A_PRODUCTS[0].id}&current_stock=eq.-1`,
      method: 'PATCH',
      role: 'u7b',
      body: JSON.stringify({ current_stock: 999 }),
    })
    // Confirm P7A_BULK initial/current Track A stock is non-negative (cannot match current_stock=-1)
    assert.equal(Number(TRACK_A_PRODUCTS[0].currentStock) >= 0, true)

    const patchBizU7A = mock.seenRequests.find(
      (r) => r.method === 'PATCH' && r.url.startsWith('/rest/v1/businesses') && r.role === 'u7a',
    )
    assert.deepEqual(patchBizU7A, {
      url: `/rest/v1/businesses?id=eq.${TRACK_A_BUSINESS_A_ID}&is_active=eq.false`,
      method: 'PATCH',
      role: 'u7a',
      body: JSON.stringify({ is_active: false }),
    })
    assert.equal(mock.seenRequests.some((r) => r.url.includes(`business_id=eq.${TRACK_A_BUSINESS_A_ID}`) && r.method === 'DELETE'), false)

    // Confirm normal rejections created zero ambiguous records and permit a second run
    const states = new Phase7RunRegistry(registryDir).listRunStates()
    assert.equal(states.length, 1)
    assert.equal(states[0].status, 'completed')
    assert.equal(Object.keys(states[0].ambiguousCommits).length, 0)
    assert.equal(states[0].workers['trackb-readonly-coordinator']?.dispatched, true)

    const report2 = await runPhase7TrackBReadOnly({
      scope: 'negative_security_only',
      runId: 'neg-sec-clean-run-2',
      envFilePath,
      runtimeDir,
      registryDir,
      fetchImpl: mock.fetchImpl,
      now: () => '2026-12-18T11:46:00.000Z',
    })
    assert.equal(report2.ok, true)
    assert.equal(report2.baselineUnchangedVerified, false)
    assert.equal(new Phase7RunRegistry(registryDir).listRunStates().length, 2)

    for (const serialized of [JSON.stringify(report1), JSON.stringify(states)]) {
      assert.equal(serialized.includes(anonKey), false)
      assert.equal(serialized.includes('SyntheticPassword'), false)
      assert.equal(serialized.includes(mock.tokens.u7a), false)
      assert.equal(serialized.includes(mock.tokens.u7b), false)
      assert.equal(serialized.includes(mock.tokens.u7i), false)
      assert.equal(serialized.includes('rt_u7a_secret'), false)
      assert.equal(serialized.includes('@'), false)
    }
  })

  it('triggers durable manual review and blocks new runId in negative_security_only on unexpected REST/RPC success and 5xx/timeout ambiguity', async () => {
    const cases: readonly {
      readonly name: string
      readonly mockOptions: Parameters<typeof createMockPostgrestFetch>[0]
    }[] = [
      { name: 'unexpected-rest-200', mockOptions: { unexpected200OnPath: '/rest/v1/sales' } },
      { name: 'unexpected-record-sale-200', mockOptions: { unexpectedCommitOnInactiveProduct: true } },
      { name: 'unexpected-adjust-200', mockOptions: { unexpectedSuccessOnAdjustStock: true } },
      { name: 'rest-write-503', mockOptions: { restWrite503OnPath: '/rest/v1/sales' } },
      { name: 'rpc-timeout', mockOptions: { rpcTimeoutOnNote: 'P7B-04-inactive' } },
    ]

    for (const c of cases) {
      const root = makeTempDir(`p7-tb-neg-${c.name}-`)
      const { envFilePath, runtimeDir, registryDir } = setupStage9EnvAndCache(root)
      const mock = createMockPostgrestFetch(c.mockOptions)

      await assert.rejects(
        () =>
          runPhase7TrackBReadOnly({
            scope: 'negative_security_only',
            runId: `${c.name}-1`,
            envFilePath,
            runtimeDir,
            registryDir,
            fetchImpl: mock.fetchImpl,
          }),
        (err) => err instanceof TrackBHarnessError && err.ambiguous,
      )

      const states = new Phase7RunRegistry(registryDir).listRunStates()
      assert.equal(states.length, 1)
      assert.equal(states[0].status, 'needs_manual_review')
      assert.equal(states[0].workers['trackb-readonly-coordinator']?.status, 'ambiguous')
      const keys = Object.keys(states[0].ambiguousCommits)
      assert.ok(keys.length >= 1)
      assert.equal(states[0].ambiguousCommits[keys[0]].resolutionStatus, 'pending_manual_review')

      let rerunDispatched = false
      await assert.rejects(
        () =>
          runPhase7TrackBReadOnly({
            scope: 'negative_security_only',
            runId: `${c.name}-2`,
            envFilePath,
            runtimeDir,
            registryDir,
            fetchImpl: async () => {
              rerunDispatched = true
              throw new Error('must stay blocked on pending manual review')
            },
          }),
        /Refusing Track B run/,
      )
      assert.equal(rerunDispatched, false)
    }
  })

  it('allocates sequential run2/run3 without modifying prior records, and blocks running/unresolved/manual-review or malformed registries', async () => {
    const makeRegistryRecord = (overrides: Record<string, unknown>) => {
      return {
        runId: 'phase7-track-b-negative-security-only-run1',
        track: 'track_b_postgrest',
        targetRef: ISOLATED_PROJECT_REF,
        status: 'failed',
        startedAt: '2026-12-18T11:32:09.461Z',
        finishedAt: '2026-12-18T11:33:31.278Z',
        workers: {
          'trackb-readonly-coordinator': {
            workerId: 'trackb-readonly-coordinator',
            businessId: TRACK_A_BUSINESS_A_ID,
            idempotencyKey: '9a1e700b-0001-4000-8000-040000000001',
            status: 'failed',
            dispatched: false,
            cleanedUp: true,
            reconciledByManualReview: false,
            startedAt: '2026-12-18T11:32:09.461Z',
            finishedAt: '2026-12-18T11:33:31.278Z',
            lateSettledAt: null,
            detail: 'JWT prompt cancelled for u7a.',
          },
        },
        ambiguousCommits: {},
        ...overrides,
      }
    }

    // 1. Existing failed run1 with no dispatch -> allocate run2, run1 preserved verbatim; then run3 after run2
    {
      const root = makeTempDir('p7-tb-seq-failed-')
      const { envFilePath, runtimeDir, registryDir } = setupStage9EnvAndCache(root)
      mkdirSync(registryDir, { recursive: true, mode: 0o700 })
      const run1Path = join(registryDir, 'phase7-track-b-negative-security-only-run1.json')
      const run1Original = JSON.stringify(makeRegistryRecord({}), null, 2)
      writeFileSync(run1Path, run1Original, { mode: 0o600 })

      assert.equal(
        allocateNextTrackBSequentialRunId(registryDir, 'negative_security_only'),
        'phase7-track-b-negative-security-only-run2',
      )

      const mock2 = createMockPostgrestFetch()
      const report2 = await runTrackBCli(
        ['node', 'trackBRunner.ts', '--execute-track-b-negative-security-only'],
        {
          envFilePath,
          runtimeDir,
          registryDir,
          fetchImpl: mock2.fetchImpl,
          now: () => '2026-12-18T12:00:00.000Z',
        },
      )
      assert.equal(report2.runId, 'phase7-track-b-negative-security-only-run2')
      assert.equal(readFileSync(run1Path, 'utf8'), run1Original)

      const run2Path = join(registryDir, 'phase7-track-b-negative-security-only-run2.json')
      const run2Snapshot = readFileSync(run2Path, 'utf8')
      assert.equal(JSON.parse(run2Snapshot).status, 'completed')

      // Existing run1 + run2 -> allocates run3 and preserves both prior records
      assert.equal(
        allocateNextTrackBSequentialRunId(registryDir, 'negative_security_only'),
        'phase7-track-b-negative-security-only-run3',
      )
      const mock3 = createMockPostgrestFetch()
      const report3 = await runTrackBCli(
        ['node', 'trackBRunner.ts', '--execute-track-b-negative-security-only'],
        {
          envFilePath,
          runtimeDir,
          registryDir,
          fetchImpl: mock3.fetchImpl,
          now: () => '2026-12-18T12:01:00.000Z',
        },
      )
      assert.equal(report3.runId, 'phase7-track-b-negative-security-only-run3')
      assert.equal(readFileSync(run1Path, 'utf8'), run1Original)
      assert.equal(readFileSync(run2Path, 'utf8'), run2Snapshot)
      assert.equal(new Phase7RunRegistry(registryDir).listRunStates().length, 3)
    }

    // 2. Existing completed run1 -> allocate run2 and preserve run1
    {
      const root = makeTempDir('p7-tb-seq-comp-')
      const { envFilePath, runtimeDir, registryDir } = setupStage9EnvAndCache(root)
      mkdirSync(registryDir, { recursive: true, mode: 0o700 })
      const run1Path = join(registryDir, 'phase7-track-b-negative-security-only-run1.json')
      const base = makeRegistryRecord({ status: 'completed' })
      const completedRec = {
        ...base,
        workers: {
          'trackb-readonly-coordinator': {
            ...base.workers['trackb-readonly-coordinator'],
            status: 'succeeded',
            dispatched: true,
            detail: 'Completed 18 checks',
          },
        },
      }
      const run1Original = JSON.stringify(completedRec, null, 2)
      writeFileSync(run1Path, run1Original, { mode: 0o600 })

      const mock = createMockPostgrestFetch()
      const report2 = await runTrackBCli(
        ['node', 'trackBRunner.ts', '--execute-track-b-negative-security-only'],
        { envFilePath, runtimeDir, registryDir, fetchImpl: mock.fetchImpl },
      )
      assert.equal(report2.runId, 'phase7-track-b-negative-security-only-run2')
      assert.equal(readFileSync(run1Path, 'utf8'), run1Original)
    }

    // 3. Existing running, unresolved worker, or pending manual review run1 -> block execution (even though run2 is available)
    const blockingCases: readonly { readonly label: string; readonly record: Record<string, unknown>; readonly errRe: RegExp }[] = [
      {
        label: 'running',
        record: (() => {
          const r = makeRegistryRecord({ status: 'running', finishedAt: null })
          return {
            ...r,
            workers: {
              'trackb-readonly-coordinator': {
                ...r.workers['trackb-readonly-coordinator'],
                status: 'running',
                finishedAt: null,
              },
            },
          }
        })(),
        errRe: /still marked running/,
      },
      {
        label: 'unresolved-worker',
        record: (() => {
          const r = makeRegistryRecord({ status: 'needs_manual_review' })
          return {
            ...r,
            workers: {
              'trackb-readonly-coordinator': {
                ...r.workers['trackb-readonly-coordinator'],
                status: 'unresolved',
                dispatched: true,
                cleanedUp: false,
              },
            },
          }
        })(),
        errRe: /unresolved worker/,
      },
      {
        label: 'pending-manual-review',
        record: (() => {
          const r = makeRegistryRecord({ status: 'needs_manual_review' })
          return {
            ...r,
            workers: {
              'trackb-readonly-coordinator': {
                ...r.workers['trackb-readonly-coordinator'],
                status: 'ambiguous',
                dispatched: true,
              },
            },
            ambiguousCommits: {
              '9a1e700b-0001-4000-8000-040000000065': {
                idempotencyKey: '9a1e700b-0001-4000-8000-040000000065',
                businessId: TRACK_A_BUSINESS_A_ID,
                workerId: 'trackb-readonly-coordinator',
                payloadHash: 'a'.repeat(64),
                recordedAt: '2026-12-18T11:35:00.000Z',
                reason: 'HTTP 503 during probe',
                resolutionStatus: 'pending_manual_review',
                verifiedSaleId: null,
                reviewerNote: null,
              },
            },
          }
        })(),
        errRe: /awaiting manual review/,
      },
    ]

    for (const bc of blockingCases) {
      const root = makeTempDir(`p7-tb-seq-block-${bc.label}-`)
      const { envFilePath, runtimeDir, registryDir } = setupStage9EnvAndCache(root)
      mkdirSync(registryDir, { recursive: true, mode: 0o700 })
      const run1Path = join(registryDir, 'phase7-track-b-negative-security-only-run1.json')
      writeFileSync(run1Path, JSON.stringify(bc.record, null, 2), { mode: 0o600 })

      let dispatched = 0
      await assert.rejects(
        () =>
          runTrackBCli(['node', 'trackBRunner.ts', '--execute-track-b-negative-security-only'], {
            envFilePath,
            runtimeDir,
            registryDir,
            fetchImpl: async () => {
              dispatched += 1
              throw new Error(`must stay blocked for ${bc.label}`)
            },
          }),
        (err) => err instanceof Error && /Refusing Track B run/.test(err.message) && bc.errRe.test(err.message),
      )
      assert.equal(dispatched, 0)
      assert.equal(existsSync(join(registryDir, 'phase7-track-b-negative-security-only-run2.json')), false)
    }

    // 4. Malformed registry JSON / schema / mismatched filename -> stop safely before canStartRun or fetch
    const malformedCases: readonly { readonly filename: string; readonly content: string }[] = [
      { filename: 'phase7-track-b-negative-security-only-run1.json', content: '{not-valid-json' },
      { filename: 'phase7-track-b-negative-security-only-run1.json', content: '[]' },
      {
        filename: 'phase7-track-b-negative-security-only-run1.json',
        content: JSON.stringify(makeRegistryRecord({ runId: 'phase7-track-b-negative-security-only-run99' })),
      },
      {
        filename: 'phase7-track-b-negative-security-only-run1.json',
        content: JSON.stringify(makeRegistryRecord({ status: 'unknown_status' })),
      },
      {
        filename: 'phase7-track-b-negative-security-only-run1.json',
        content: JSON.stringify(makeRegistryRecord({ workers: null })),
      },
      {
        filename: 'phase7-track-b-negative-security-only-run1.json',
        content: JSON.stringify(makeRegistryRecord({ ambiguousCommits: [] })),
      },
    ]

    for (const mc of malformedCases) {
      const root = makeTempDir('p7-tb-seq-mal-')
      const { envFilePath, runtimeDir, registryDir } = setupStage9EnvAndCache(root)
      mkdirSync(registryDir, { recursive: true, mode: 0o700 })
      const badPath = join(registryDir, mc.filename)
      writeFileSync(badPath, mc.content, { mode: 0o600 })

      assert.throws(() => readAndValidateTrackBRegistryStates(registryDir), /Malformed Track B registry file/)
      assert.throws(
        () => allocateNextTrackBSequentialRunId(registryDir, 'negative_security_only'),
        /Malformed Track B registry file/,
      )

      let dispatched = 0
      await assert.rejects(
        () =>
          runTrackBCli(['node', 'trackBRunner.ts', '--execute-track-b-negative-security-only'], {
            envFilePath,
            runtimeDir,
            registryDir,
            fetchImpl: async () => {
              dispatched += 1
              throw new Error('must not dispatch with malformed registry')
            },
          }),
        /Malformed Track B registry file/,
      )
      assert.equal(dispatched, 0)
      assert.equal(readFileSync(badPath, 'utf8'), mc.content)
      assert.equal(existsSync(join(registryDir, 'phase7-track-b-negative-security-only-run2.json')), false)
    }
  })

  it('serializes initialization with .init.lock (wx 0600), enforces exclusive initial run claim, handles concurrent initializers, and preserves prior records on failures', async () => {
    const sampleState = (runId: string, status: 'running' | 'completed' = 'running') => ({
      runId,
      track: 'track_b_postgrest' as const,
      targetRef: ISOLATED_PROJECT_REF,
      status,
      startedAt: '2026-12-18T12:10:00.000Z',
      finishedAt: status === 'completed' ? '2026-12-18T12:10:01.000Z' : null,
      workers: {
        'trackb-readonly-coordinator': {
          workerId: 'trackb-readonly-coordinator',
          businessId: TRACK_A_BUSINESS_A_ID,
          idempotencyKey: '9a1e700b-0001-4000-8000-040000000001',
          status: status === 'completed' ? ('succeeded' as const) : ('running' as const),
          dispatched: false,
          cleanedUp: true,
          reconciledByManualReview: false,
          startedAt: '2026-12-18T12:10:00.000Z',
          finishedAt: status === 'completed' ? '2026-12-18T12:10:01.000Z' : null,
          lateSettledAt: null,
          detail: 'lock test',
        },
      },
      ambiguousCommits: {},
    })

    // 1. Existing lock file held by another initializer -> second initializer fails closed & cannot delete foreign lock
    {
      const root = makeTempDir('p7-tb-lock-held-')
      const { envFilePath, runtimeDir, registryDir } = setupStage9EnvAndCache(root)
      const regA = new Phase7RunRegistry(registryDir)
      const regB = new Phase7RunRegistry(registryDir)
      const run1Path = join(registryDir, 'phase7-track-b-negative-security-only-run1.json')
      const run1Original = JSON.stringify(sampleState('phase7-track-b-negative-security-only-run1', 'completed'), null, 2)
      writeFileSync(run1Path, run1Original, { mode: 0o600 })

      const lockA = regA.acquireInitializationLock()
      const lockPath = join(registryDir, INITIALIZATION_LOCK_FILE_NAME)
      assert.equal(existsSync(lockPath), true)
      assert.equal(lstatSync(lockPath).mode & 0o777, 0o600)

      // Competing registry instance fails closed without removing lockA
      assert.throws(() => regB.acquireInitializationLock(), /initialization lock "\.init\.lock" is already held/)
      assert.equal(existsSync(lockPath), true)

      // Competing CLI invocation fails closed with zero HTTP dispatch and preserves run1 + lockA
      let dispatchedWhileLocked = 0
      await assert.rejects(
        () =>
          runTrackBCli(['node', 'trackBRunner.ts', '--execute-track-b-negative-security-only'], {
            envFilePath,
            runtimeDir,
            registryDir,
            fetchImpl: async () => {
              dispatchedWhileLocked += 1
              throw new Error('must not dispatch while lock held')
            },
          }),
        /initialization lock "\.init\.lock" is already held/,
      )
      assert.equal(dispatchedWhileLocked, 0)
      assert.equal(existsSync(lockPath), true)
      assert.equal(readFileSync(run1Path, 'utf8'), run1Original)
      assert.equal(existsSync(join(registryDir, 'phase7-track-b-negative-security-only-run2.json')), false)

      // Lock cannot be hijacked by another lockId; only holder can release it
      const savedLockJson = readFileSync(lockPath, 'utf8')
      writeFileSync(lockPath, JSON.stringify({ lockId: 'foreign-lock-id', pid: 99999, acquiredAt: '2026-12-18T12:10:00.000Z' }), {
        mode: 0o600,
      })
      assert.throws(() => lockA.release(), /owned by another process/)
      assert.equal(existsSync(lockPath), true)
      writeFileSync(lockPath, savedLockJson, { mode: 0o600 })

      lockA.release()
      assert.equal(existsSync(lockPath), false)
    }

    // 2. Exclusive initial claim (O_CREAT|O_EXCL / wx) cannot overwrite existing file & updates can only touch claimed run
    {
      const root = makeTempDir('p7-tb-wx-claim-')
      const { registryDir } = setupStage9EnvAndCache(root)
      const reg = new Phase7RunRegistry(registryDir)
      const run1Path = join(registryDir, 'phase7-track-b-negative-security-only-run1.json')
      const existingContent = JSON.stringify(sampleState('phase7-track-b-negative-security-only-run1', 'completed'), null, 2)
      writeFileSync(run1Path, existingContent, { mode: 0o600 })

      // Exclusive claim refuses to overwrite existing run1.json and preserves its content verbatim
      assert.throws(
        () => reg.claimInitialRunState(sampleState('phase7-track-b-negative-security-only-run1', 'running')),
        /already exists/,
      )
      assert.equal(readFileSync(run1Path, 'utf8'), existingContent)

      // Exclusive claim creates run2.json (mode 0600) and updateState cannot target run1.json
      const claim = reg.claimInitialRunState(sampleState('phase7-track-b-negative-security-only-run2', 'running'))
      const run2Path = join(registryDir, 'phase7-track-b-negative-security-only-run2.json')
      assert.equal(existsSync(run2Path), true)
      assert.equal(lstatSync(run2Path).mode & 0o777, 0o600)

      assert.throws(
        () => claim.updateState(sampleState('phase7-track-b-negative-security-only-run1', 'completed')),
        /cannot overwrite "phase7-track-b-negative-security-only-run1\.json"/,
      )
      assert.equal(readFileSync(run1Path, 'utf8'), existingContent)

      claim.updateState(sampleState('phase7-track-b-negative-security-only-run2', 'completed'))
      assert.equal(JSON.parse(readFileSync(run2Path, 'utf8')).status, 'completed')
    }

    // 3. Two concurrent runTrackBCli initializers -> one claims run2 & completes, second is blocked & creates no run3 or overwrite
    {
      const root = makeTempDir('p7-tb-concurrent-init-')
      const { envFilePath, runtimeDir, registryDir } = setupStage9EnvAndCache(root)
      mkdirSync(registryDir, { recursive: true, mode: 0o700 })
      const run1Path = join(registryDir, 'phase7-track-b-negative-security-only-run1.json')
      const run1Original = JSON.stringify(sampleState('phase7-track-b-negative-security-only-run1', 'completed'), null, 2)
      writeFileSync(run1Path, run1Original, { mode: 0o600 })

      const mock = createMockPostgrestFetch()
      const slowMockFetch: typeof mock.fetchImpl = async (url, init) => {
        await new Promise((r) => setTimeout(r, 15))
        return mock.fetchImpl(url, init)
      }

      const [resA, resB] = await Promise.allSettled([
        runTrackBCli(['node', 'trackBRunner.ts', '--execute-track-b-negative-security-only'], {
          envFilePath,
          runtimeDir,
          registryDir,
          fetchImpl: slowMockFetch,
        }),
        runTrackBCli(['node', 'trackBRunner.ts', '--execute-track-b-negative-security-only'], {
          envFilePath,
          runtimeDir,
          registryDir,
          fetchImpl: slowMockFetch,
        }),
      ])

      const fulfilled = [resA, resB].filter((r) => r.status === 'fulfilled')
      const rejected = [resA, resB].filter((r) => r.status === 'rejected')
      assert.equal(fulfilled.length, 1)
      assert.equal(rejected.length, 1)
      assert.equal(fulfilled[0].value.runId, 'phase7-track-b-negative-security-only-run2')
      const rejectMsg = rejected[0].reason instanceof Error ? rejected[0].reason.message : String(rejected[0].reason)
      assert.match(rejectMsg, /Refusing Track B run:.*still marked running|initialization lock/)

      assert.equal(readFileSync(run1Path, 'utf8'), run1Original)
      assert.equal(existsSync(join(registryDir, 'phase7-track-b-negative-security-only-run3.json')), false)
      assert.equal(existsSync(join(registryDir, INITIALIZATION_LOCK_FILE_NAME)), false)
    }

    // 4. Failed initialization releases lock in finally, leaves no falsely active 'running' record, and preserves prior state
    {
      const root = makeTempDir('p7-tb-init-fail-clean-')
      const { envFilePath, runtimeDir, registryDir } = setupStage9EnvAndCache(root)
      mkdirSync(registryDir, { recursive: true, mode: 0o700 })
      const run1Path = join(registryDir, 'phase7-track-b-negative-security-only-run1.json')
      const run1Original = JSON.stringify(sampleState('phase7-track-b-negative-security-only-run1', 'completed'), null, 2)
      writeFileSync(run1Path, run1Original, { mode: 0o600 })

      // Duplicate explicit runId fails canStartRun inside lock -> releases lock and creates no active record
      await assert.rejects(
        () =>
          runPhase7TrackBReadOnly({
            scope: 'negative_security_only',
            runId: 'phase7-track-b-negative-security-only-run1',
            envFilePath,
            runtimeDir,
            registryDir,
            fetchImpl: async () => {
              throw new Error('must not dispatch on failed init')
            },
          }),
        /Duplicate runId/,
      )
      assert.equal(existsSync(join(registryDir, INITIALIZATION_LOCK_FILE_NAME)), false)
      assert.equal(readFileSync(run1Path, 'utf8'), run1Original)

      // Post-claim failure (Auth failure) transitions claimed run2 from 'running' -> 'failed' (never left 'running')
      await assert.rejects(
        () =>
          runTrackBCli(['node', 'trackBRunner.ts', '--execute-track-b-negative-security-only'], {
            envFilePath,
            runtimeDir,
            registryDir,
            fetchImpl: createMockPostgrestFetch({ failAuthU7A: true }).fetchImpl,
          }),
        /P7B-01a Auth failed for u7a/,
      )
      assert.equal(existsSync(join(registryDir, INITIALIZATION_LOCK_FILE_NAME)), false)
      assert.equal(readFileSync(run1Path, 'utf8'), run1Original)
      const run2State = JSON.parse(readFileSync(join(registryDir, 'phase7-track-b-negative-security-only-run2.json'), 'utf8'))
      assert.equal(run2State.status, 'failed')
      assert.equal(run2State.workers['trackb-readonly-coordinator'].dispatched, false)
    }
  })
})
