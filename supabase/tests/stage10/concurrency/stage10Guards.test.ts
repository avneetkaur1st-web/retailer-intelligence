// Local-only tests for stage10Guards.ts. No database or network is used; every
// credential below is a fake placeholder written to a private temp directory.
// Run: node --test supabase/tests/stage10/concurrency/

import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, it } from 'node:test'
import {
  EXPECTED_SERVER_IDENTITY,
  STAGE10_TABLES,
  STAGE10_VIEWS,
  redactStage10Text,
  validateStage10PreConnection,
  validateStage10ServerIdentity,
  validateStage10TestEmail,
  validateStage10TestId,
} from './stage10Guards.ts'

const LIVE = 'fsodvvnifhnnsdkblvhf'
const HOST = 'db.wpqhaudrhvbulfejmvkk.supabase.co'
const dir = mkdtempSync(join(tmpdir(), 'ri-stage10-guards-'))
const passFile = join(dir, 'pgpass')
const certFile = join(dir, 'ca.crt')
writeFileSync(passFile, `${HOST}:5432:postgres:postgres:not-a-real-password\n`)
chmodSync(passFile, 0o600)
writeFileSync(certFile, 'not a real certificate\n')

after(() => rmSync(dir, { recursive: true, force: true }))

const timeouts = {
  connectTimeoutSeconds: 15,
  statementTimeoutMs: 30_000,
  lockTimeoutMs: 10_000,
  idleInTransactionSessionTimeoutMs: 60_000,
}

function env(overrides: Record<string, string | undefined> = {}): Record<string, string | undefined> {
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

const PSQL = '/opt/homebrew/opt/libpq@17/bin/psql'

describe('Stage 10 canonical names', () => {
  it('lists exactly the 15 approved tables and 4 views', () => {
    assert.equal(STAGE10_TABLES.length, 15)
    assert.equal(new Set(STAGE10_TABLES).size, 15)
    assert.ok(STAGE10_TABLES.includes('employee_compensation'))
    assert.ok(STAGE10_TABLES.includes('reimbursement_payment_reversals'))
    assert.ok(!(STAGE10_TABLES as readonly string[]).includes('employee_compensation_revisions'))
    assert.ok(!(STAGE10_TABLES as readonly string[]).includes('reimbursement_reversals'))
    assert.equal(STAGE10_VIEWS.length, 4)
  })
})

describe('validateStage10TestId', () => {
  it('accepts a Stage 10 namespace UUID', () => {
    assert.deepEqual(validateStage10TestId('9a1e5100-0000-4000-8000-000000000101'), { ok: true })
  })
  for (const id of [
    '9a1e5000-0000-4000-8000-000000000101',
    '9a1e7000-0000-4000-8000-000000000101',
    '00000000-0000-4000-8000-000000000101',
    '9A1E5100-0000-4000-8000-000000000101',
    '9a1e5100-0000-4000-8000-00000000010',
    '',
  ]) {
    it(`refuses ${JSON.stringify(id)}`, () => {
      assert.equal(validateStage10TestId(id).ok, false)
    })
  }
})

describe('validateStage10TestEmail', () => {
  it('accepts the Stage 10 test domain', () => {
    assert.deepEqual(validateStage10TestEmail('retailer-a@ri-stage10.example.test'), { ok: true })
  })
  for (const email of ['a@ri-stage9.example.test', 'a@example.com', 'A@ri-stage10.example.test']) {
    it(`refuses ${email}`, () => {
      assert.equal(validateStage10TestEmail(email).ok, false)
    })
  }
})

describe('validateStage10PreConnection', () => {
  it('accepts the isolated test project settings', () => {
    assert.deepEqual(validateStage10PreConnection({ env: env(), timeouts }, PSQL), { ok: true })
  })

  const refusals: Array<[string, Record<string, string | undefined>, string]> = [
    ['live direct host', { PGHOST: `db.${LIVE}.supabase.co` }, PSQL],
    ['live host in upper case', { PGHOST: `DB.${LIVE.toUpperCase()}.SUPABASE.CO` }, PSQL],
    ['live pooler user', { PGHOST: 'aws-1-ap-south-1.pooler.supabase.com', PGUSER: `postgres.${LIVE}` }, PSQL],
    ['other host', { PGHOST: 'db.example.com' }, PSQL],
    ['PGPASSWORD present', { PGPASSWORD: 'x' }, PSQL],
    ['PGHOSTADDR present', { PGHOSTADDR: '127.0.0.1' }, PSQL],
    ['sslmode require', { PGSSLMODE: 'require' }, PSQL],
    ['wrong port', { PGPORT: '6543' }, PSQL],
    ['missing passfile', { PGPASSFILE: join(dir, 'none') }, PSQL],
    ['live ref in psql path', {}, `/opt/${LIVE}/psql`],
    ['relative psql path', {}, 'psql'],
  ]
  for (const [label, overrides, psql] of refusals) {
    it(`refuses: ${label}`, () => {
      const r = validateStage10PreConnection({ env: env(overrides), timeouts }, psql)
      assert.equal(r.ok, false)
      if (!r.ok) {
        assert.ok(!r.reasons.join(' ').includes('not-a-real-password'))
      }
    })
  }

  it('refuses a passfile that is not mode 600', () => {
    const loose = join(dir, 'pgpass_loose')
    writeFileSync(loose, `${HOST}:5432:postgres:postgres:not-a-real-password\n`)
    chmodSync(loose, 0o644)
    assert.equal(validateStage10PreConnection({ env: env({ PGPASSFILE: loose }), timeouts }, PSQL).ok, false)
  })
})

describe('validateStage10ServerIdentity', () => {
  it('accepts only the pinned test-project identity', () => {
    assert.deepEqual(validateStage10ServerIdentity(EXPECTED_SERVER_IDENTITY), { ok: true })
    assert.equal(validateStage10ServerIdentity('1234567890123456789').ok, false)
    assert.equal(validateStage10ServerIdentity(null).ok, false)
    assert.equal(validateStage10ServerIdentity(undefined).ok, false)
  })
})

describe('redactStage10Text', () => {
  it('removes JWTs, Supabase keys and URI passwords', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmYWtlLXVzZXIifQ.ZmFrZXNpZ25hdHVyZQ'
    const out = redactStage10Text(
      `t=${jwt} k=sb_secret_FAKEfake123 u=postgresql://postgres:Not-A-Real-Pass@h:5432/db`,
    )
    assert.ok(!out.includes(jwt))
    assert.ok(!out.includes('sb_secret_FAKEfake123'))
    assert.ok(!out.includes('Not-A-Real-Pass'))
  })
  it('removes key=value secrets that the Phase 7 redactor leaves (matches lib/redact.py)', () => {
    for (const input of [
      'psql: error: password=Not-A-Real-1 rejected',
      'PGPASSWORD=Not-A-Real-1',
      'token: Not-A-Real-1',
      '"apikey": "Not-A-Real-1"',
      'Authorization: Bearer Not-A-Real-1',
      'sbp_NotARealToken1',
    ]) {
      const out = redactStage10Text(input)
      assert.ok(!out.includes('Not-A-Real-1') && !out.includes('NotARealToken1'), out)
    }
  })
  it('leaves ordinary text, the identity and test ids unchanged', () => {
    const plain = 'system_identifier 7719508020808222182 business 9a1e5100-0000-4000-8000-000000000201 ok'
    assert.equal(redactStage10Text(plain), plain)
  })
  it('removes extra secrets supplied by the caller', () => {
    assert.ok(!redactStage10Text('value secret-xyz here', ['secret-xyz']).includes('secret-xyz'))
  })
})
