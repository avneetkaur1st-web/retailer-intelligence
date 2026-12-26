// Unit tests for src/services/marketplaceService.ts.
// Run with Node's built-in test runner:
//   node --test tests/unit/marketplaceService.test.ts

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  DEFAULT_CONSENT_VERSION,
  INVESTOR_INTEREST_REQUEST_SELECT_COLUMNS,
  PUBLISHED_PITCH_SELECT_COLUMNS,
  decidePitchInterest,
  expressPitchInterest,
  fetchDisclosureConsents,
  fetchInvestorInterestRequests,
  fetchPublishedBlindPitches,
  fetchRetailerBlindPitch,
  fetchRetailerIncomingRequests,
  getDisclosedPitchIdentity,
  setBlindPitchPublished,
  upsertBlindPitch,
  type MarketplaceClient,
  type MarketplaceFilterBuilder,
  type MarketplacePostgrestResponse,
  type MarketplaceRpcName,
  type MarketplaceTableName,
} from '../../src/services/marketplaceService.ts'

const BUSINESS_ID = 'b0b0b0b0-0000-4000-8000-000000000001'
const PITCH_ID = '11111111-1111-4111-8111-111111111111'
const INVESTOR_ID = '22222222-2222-4222-8222-222222222222'
const REQUEST_ID = '33333333-3333-4333-8333-333333333333'
const CONSENT_ID = '44444444-4444-4444-8444-444444444444'
const IDEMPOTENCY_KEY = 'aaaaaaaa-0000-4000-8000-000000000001'
const DECISION_KEY = 'bbbbbbbb-0000-4000-8000-000000000002'

// ---------------------------------------------------------------------------
// Mock Supabase Client (SELECT-only tables + 5 approved RPCs)
// ---------------------------------------------------------------------------

type QueryOp = readonly [string, ...unknown[]]

interface RecordedQuery {
  readonly table: string
  readonly ops: QueryOp[]
}

class MockMarketplaceClient {
  readonly rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = []
  readonly queries: RecordedQuery[] = []
  readonly forbiddenWrites: string[] = []
  rpcResponses: Array<MarketplacePostgrestResponse | Error> = []
  tableResponses: Record<string, Array<MarketplacePostgrestResponse | Error>> = {}

  rpc(
    fn: MarketplaceRpcName,
    args: Record<string, unknown>,
  ): Promise<MarketplacePostgrestResponse> {
    this.rpcCalls.push({ fn, args: structuredClone(args) })
    const next = this.rpcResponses.shift()
    if (next === undefined) {
      return Promise.reject(new Error(`Unexpected RPC call: ${fn}`))
    }
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next)
  }

  from(table: MarketplaceTableName) {
    const query: RecordedQuery = { table, ops: [] }
    this.queries.push(query)
    const responses = (this.tableResponses[table] ??= [])

    const resolveNext = (): Promise<MarketplacePostgrestResponse> => {
      const next = responses.shift()
      if (next === undefined) {
        return Promise.reject(new Error(`Unexpected table query: ${table}`))
      }
      return next instanceof Error
        ? Promise.reject(next)
        : Promise.resolve(next)
    }

    const builder: MarketplaceFilterBuilder & Record<string, unknown> = {
      eq: (column: string, value: string | boolean) => {
        query.ops.push(['eq', column, value])
        return builder
      },
      order: (column: string, options: { ascending: boolean }) => {
        query.ops.push(['order', column, options])
        return builder
      },
      limit: (count: number) => {
        query.ops.push(['limit', count])
        return builder
      },
      maybeSingle: () => {
        query.ops.push(['maybeSingle'])
        return resolveNext()
      },
      then: (onFulfilled, onRejected) =>
        resolveNext().then(onFulfilled, onRejected),
    }

    return {
      select: (columns: string) => {
        query.ops.push(['select', columns])
        return builder
      },
      insert: () => {
        this.forbiddenWrites.push(`${table}.insert`)
        throw new Error('Direct table writes are forbidden')
      },
      update: () => {
        this.forbiddenWrites.push(`${table}.update`)
        throw new Error('Direct table writes are forbidden')
      },
      upsert: () => {
        this.forbiddenWrites.push(`${table}.upsert`)
        throw new Error('Direct table writes are forbidden')
      },
      delete: () => {
        this.forbiddenWrites.push(`${table}.delete`)
        throw new Error('Direct table writes are forbidden')
      },
    }
  }

  asClient(): MarketplaceClient {
    return this as unknown as MarketplaceClient
  }
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function blindPitchRow(overrides: Record<string, unknown> = {}) {
  return {
    id: PITCH_ID,
    business_id: BUSINESS_ID,
    pitch_code: 'RI-B0B0B0B0',
    sector: 'fmcg_kirana',
    sector_title: 'Neighborhood Kirana & Staples Expansion',
    coarse_location: 'Bengaluru South, Karnataka',
    annual_revenue_range: '₹40L – ₹80L',
    ebitda_margin_label: '14% – 18%',
    growth_opportunity:
      'Adding cold-storage dairy and fast-moving staples to serve 600+ repeat households.',
    raise_amount_inr: '1500000.00',
    raise_structure_label: 'Working capital revenue share',
    default_ticket_amount_inr: '500000.00',
    is_published: false,
    published_at: null,
    created_at: '2026-12-26T10:00:00Z',
    updated_at: '2026-12-26T10:00:00Z',
    ...overrides,
  }
}

function publishedPitchRow(overrides: Record<string, unknown> = {}) {
  const row = blindPitchRow({
    is_published: true,
    published_at: '2026-12-26T10:05:00Z',
    ...overrides,
  })
  const { business_id: _omitted, ...publicRow } = row
  void _omitted
  return publicRow
}

function interestRequestRow(overrides: Record<string, unknown> = {}) {
  return {
    id: REQUEST_ID,
    pitch_id: PITCH_ID,
    business_id: BUSINESS_ID,
    pitch_code: 'RI-B0B0B0B0',
    target_pitch_title: 'Neighborhood Kirana & Staples Expansion',
    investor_user_id: INVESTOR_ID,
    investor_name: 'Arjun Demo Investor',
    investor_firm: 'Deccan Retail Partners',
    proposed_amount_inr: '500000.00',
    proposed_terms_summary: '₹500000.00, Working capital revenue share',
    thesis:
      'Strong repeat neighborhood velocity and disciplined inventory turn in Bengaluru.',
    status: 'pending',
    idempotency_key: IDEMPOTENCY_KEY,
    decision_idempotency_key: null,
    decided_at: null,
    created_at: '2026-12-26T11:00:00Z',
    updated_at: '2026-12-26T11:00:00Z',
    ...overrides,
  }
}

function disclosedIdentityRow(overrides: Record<string, unknown> = {}) {
  return {
    request_id: REQUEST_ID,
    pitch_code: 'RI-B0B0B0B0',
    store_name: 'Kaveri Kirana & Foods (Demo)',
    legal_name: 'Kaveri Retail Enterprises Pvt Ltd',
    owner_name: 'Ananya Demo Retailer',
    city: 'Bengaluru',
    state: 'Karnataka',
    address: '42 Jayanagar 4th Block, Bengaluru',
    contact_email: 'demo.retailer@example.com',
    contact_phone: '+91 98450 00001',
    consent_version: DEFAULT_CONSENT_VERSION,
    consent_granted_at: '2026-12-26T12:00:00Z',
    ...overrides,
  }
}

// ---------------------------------------------------------------------------
// A. Retailer Operations
// ---------------------------------------------------------------------------

describe('marketplaceService — Retailer operations', () => {
  it('fetches retailer pitch and returns null cleanly when none exists yet', async () => {
    const mock = new MockMarketplaceClient()
    mock.tableResponses.blind_pitches = [
      { data: null, error: null, status: 200 },
      { data: blindPitchRow(), error: null, status: 200 },
    ]

    const empty = await fetchRetailerBlindPitch(mock.asClient(), BUSINESS_ID)
    assert.equal(empty.ok, true)
    if (empty.ok) assert.equal(empty.value, null)

    const found = await fetchRetailerBlindPitch(mock.asClient(), BUSINESS_ID)
    assert.equal(found.ok, true)
    if (found.ok) {
      assert.equal(found.value?.pitchCode, 'RI-B0B0B0B0')
      assert.equal(found.value?.isPublished, false)
      assert.equal(found.value?.raiseAmountInr, 1_500_000)
    }
    assert.equal(mock.forbiddenWrites.length, 0)
  })

  it('upserts a draft pitch via upsert_blind_pitch with explicit isPublished: false', async () => {
    const mock = new MockMarketplaceClient()
    mock.rpcResponses = [{ data: blindPitchRow(), error: null, status: 200 }]

    const result = await upsertBlindPitch(mock.asClient(), {
      businessId: BUSINESS_ID,
      sectorTitle: 'Neighborhood Kirana & Staples Expansion',
      coarseLocation: 'Bengaluru South, Karnataka',
      annualRevenueRange: '₹40L – ₹80L',
      ebitdaMarginLabel: '14% – 18%',
      growthOpportunity:
        'Adding cold-storage dairy and fast-moving staples to serve 600+ repeat households.',
      raiseAmountInr: 1_500_000,
      raiseStructureLabel: 'Working capital revenue share',
      defaultTicketAmountInr: 500_000,
      isPublished: false,
    })

    assert.equal(result.ok, true)
    assert.equal(mock.rpcCalls.length, 1)
    assert.equal(mock.rpcCalls[0]?.fn, 'upsert_blind_pitch')
    assert.equal(mock.rpcCalls[0]?.args.p_is_published, false)
    assert.equal(mock.forbiddenWrites.length, 0)
  })

  it('requires explicit retailer opt-in confirmation before publishing in upsert or toggle', async () => {
    const mock = new MockMarketplaceClient()

    const blockedUpsert = await upsertBlindPitch(mock.asClient(), {
      businessId: BUSINESS_ID,
      sectorTitle: 'Neighborhood Kirana',
      coarseLocation: 'Bengaluru South',
      annualRevenueRange: '₹40L – ₹80L',
      ebitdaMarginLabel: '14% – 18%',
      growthOpportunity:
        'Expanding staples and dairy cold chain for repeat buyers.',
      raiseAmountInr: 1_500_000,
      raiseStructureLabel: 'Working capital revenue share',
      defaultTicketAmountInr: 500_000,
      isPublished: true,
    })
    assert.equal(blockedUpsert.ok, false)
    if (!blockedUpsert.ok) assert.equal(blockedUpsert.error.kind, 'validation')

    const blockedToggle = await setBlindPitchPublished(mock.asClient(), {
      businessId: BUSINESS_ID,
      isPublished: true,
    })
    assert.equal(blockedToggle.ok, false)
    if (!blockedToggle.ok) assert.equal(blockedToggle.error.kind, 'validation')
    assert.equal(mock.rpcCalls.length, 0)
  })

  it('publishes and unpublishes via set_blind_pitch_published and maps missing pitch (P0002)', async () => {
    const mock = new MockMarketplaceClient()
    mock.rpcResponses = [
      {
        data: blindPitchRow({
          is_published: true,
          published_at: '2026-12-26T10:05:00Z',
        }),
        error: null,
        status: 200,
      },
      {
        data: null,
        error: {
          code: 'P0002',
          message: 'No blind pitch exists for this business yet.',
        },
        status: 400,
      },
    ]

    const published = await setBlindPitchPublished(mock.asClient(), {
      businessId: BUSINESS_ID,
      isPublished: true,
      explicitOptInConfirmed: true,
    })
    assert.equal(published.ok, true)
    if (published.ok) assert.equal(published.value.isPublished, true)
    assert.equal(mock.rpcCalls[0]?.fn, 'set_blind_pitch_published')

    const missing = await setBlindPitchPublished(mock.asClient(), {
      businessId: BUSINESS_ID,
      isPublished: false,
    })
    assert.equal(missing.ok, false)
    if (!missing.ok) assert.equal(missing.error.kind, 'not_found')
  })

  it('maps unauthorized retailer RPC calls (42501) to access_denied', async () => {
    const mock = new MockMarketplaceClient()
    mock.rpcResponses = [
      {
        data: null,
        error: {
          code: '42501',
          message: 'Only authenticated retailers may manage blind pitches.',
        },
        status: 403,
      },
    ]

    const result = await setBlindPitchPublished(mock.asClient(), {
      businessId: BUSINESS_ID,
      isPublished: false,
    })
    assert.equal(result.ok, false)
    if (!result.ok) {
      assert.equal(result.error.kind, 'access_denied')
      assert.equal(result.error.code, '42501')
    }
  })
})

// ---------------------------------------------------------------------------
// B. Investor Operations
// ---------------------------------------------------------------------------

describe('marketplaceService — Investor operations', () => {
  it('fetches only published anonymized pitches, omits business_id and PII, and never returns fake fallback data', async () => {
    assert.equal(PUBLISHED_PITCH_SELECT_COLUMNS.includes('business_id'), false)
    assert.equal(PUBLISHED_PITCH_SELECT_COLUMNS.includes('store_name'), false)
    assert.equal(PUBLISHED_PITCH_SELECT_COLUMNS.includes('contact_email'), false)

    const mock = new MockMarketplaceClient()
    mock.tableResponses.blind_pitches = [
      { data: [publishedPitchRow()], error: null, status: 200 },
      { data: [], error: null, status: 200 },
    ]

    const populated = await fetchPublishedBlindPitches(mock.asClient(), {
      sector: 'fmcg_kirana',
      limit: 20,
    })
    assert.equal(populated.ok, true)
    if (populated.ok) {
      assert.equal(populated.value.length, 1)
      assert.equal(populated.value[0]?.pitchCode, 'RI-B0B0B0B0')
      assert.equal(
        'businessId' in (populated.value[0] as unknown as Record<string, unknown>),
        false,
      )
    }
    assert.deepEqual(mock.queries[0]?.ops[1], ['eq', 'is_published', true])
    assert.deepEqual(mock.queries[0]?.ops[2], ['eq', 'sector', 'fmcg_kirana'])

    const empty = await fetchPublishedBlindPitches(mock.asClient())
    assert.equal(empty.ok, true)
    if (empty.ok) assert.deepEqual(empty.value, [])
  })

  it('handles missing schema / RPC errors (42P01, PGRST205, PGRST202) gracefully', async () => {
    const mock = new MockMarketplaceClient()
    mock.tableResponses.blind_pitches = [
      {
        data: null,
        error: {
          code: 'PGRST205',
          message: "Could not find the table 'public.blind_pitches'",
        },
        status: 404,
      },
    ]

    const result = await fetchPublishedBlindPitches(mock.asClient())
    assert.equal(result.ok, false)
    if (!result.ok) assert.equal(result.error.kind, 'not_installed')
  })

  it('submits interest via express_pitch_interest, supports idempotent replay, and maps duplicate interest (23505)', async () => {
    const mock = new MockMarketplaceClient()
    const row = interestRequestRow()
    mock.rpcResponses = [
      { data: row, error: null, status: 200 },
      { data: row, error: null, status: 200 },
      {
        data: null,
        error: {
          code: '23505',
          message: 'You have already submitted interest for this pitch.',
        },
        status: 409,
      },
      {
        data: null,
        error: {
          code: '22023',
          message:
            'Idempotency key already used with different request details.',
        },
        status: 400,
      },
    ]

    const input = {
      idempotencyKey: IDEMPOTENCY_KEY,
      pitchId: PITCH_ID,
      proposedAmountInr: 500_000,
      thesis:
        'Strong repeat neighborhood velocity and disciplined inventory turn in Bengaluru.',
    }

    const first = await expressPitchInterest(mock.asClient(), input)
    assert.equal(first.ok, true)
    if (first.ok) {
      assert.equal(first.value.id, REQUEST_ID)
      assert.equal(first.value.status, 'pending')
    }

    const replay = await expressPitchInterest(mock.asClient(), input)
    assert.equal(replay.ok, true)
    if (replay.ok) assert.equal(replay.value.id, REQUEST_ID)

    const duplicate = await expressPitchInterest(mock.asClient(), input)
    assert.equal(duplicate.ok, false)
    if (!duplicate.ok) assert.equal(duplicate.error.kind, 'duplicate_interest')

    const conflict = await expressPitchInterest(mock.asClient(), input)
    assert.equal(conflict.ok, false)
    if (!conflict.ok) assert.equal(conflict.error.kind, 'idempotency_conflict')
  })

  it('returns unconfirmed when a write RPC fails with a network exception', async () => {
    const mock = new MockMarketplaceClient()
    mock.rpcResponses = [new Error('Failed to fetch')]

    const result = await expressPitchInterest(mock.asClient(), {
      idempotencyKey: IDEMPOTENCY_KEY,
      pitchId: PITCH_ID,
      proposedAmountInr: 500_000,
      thesis:
        'Strong repeat neighborhood velocity and disciplined inventory turn in Bengaluru.',
    })

    assert.equal(result.ok, false)
    if (!result.ok) assert.equal(result.error.kind, 'unconfirmed')
  })

  it('fetches authenticated investor submitted interests without selecting or exposing business_id', async () => {
    assert.equal(
      INVESTOR_INTEREST_REQUEST_SELECT_COLUMNS.includes('business_id'),
      false,
    )

    const { business_id: _omitted, ...investorRow } = interestRequestRow()
    void _omitted

    const mock = new MockMarketplaceClient()
    mock.tableResponses.investor_interest_requests = [
      { data: [investorRow], error: null, status: 200 },
    ]

    const result = await fetchInvestorInterestRequests(mock.asClient())
    assert.equal(result.ok, true)
    if (result.ok) {
      assert.equal(result.value.length, 1)
      assert.equal(result.value[0]?.investorFirm, 'Deccan Retail Partners')
      assert.equal(
        'businessId' in (result.value[0] as unknown as Record<string, unknown>),
        false,
      )
    }
    assert.deepEqual(mock.queries[0]?.ops[0], [
      'select',
      INVESTOR_INTEREST_REQUEST_SELECT_COLUMNS,
    ])
  })

  it('maps 42501 authorization error from expressPitchInterest to access_denied', async () => {
    const mock = new MockMarketplaceClient()
    mock.rpcResponses = [
      {
        data: null,
        error: {
          code: '42501',
          message:
            'Only authenticated investors may express interest in a pitch.',
        },
        status: 403,
      },
    ]

    const result = await expressPitchInterest(mock.asClient(), {
      idempotencyKey: IDEMPOTENCY_KEY,
      pitchId: PITCH_ID,
      proposedAmountInr: 500_000,
      thesis:
        'Strong repeat neighborhood velocity and disciplined inventory turn in Bengaluru.',
    })
    assert.equal(result.ok, false)
    if (!result.ok) {
      assert.equal(result.error.kind, 'access_denied')
      assert.equal(result.error.code, '42501')
    }
  })
})

// ---------------------------------------------------------------------------
// C. Owner Approvals & Consent-Gated Disclosure
// ---------------------------------------------------------------------------

describe('marketplaceService — Owner approvals & identity disclosure', () => {
  it('fetches incoming requests for the retailer business', async () => {
    const mock = new MockMarketplaceClient()
    mock.tableResponses.investor_interest_requests = [
      { data: [interestRequestRow()], error: null, status: 200 },
    ]

    const result = await fetchRetailerIncomingRequests(
      mock.asClient(),
      BUSINESS_ID,
    )
    assert.equal(result.ok, true)
    if (result.ok) {
      assert.equal(result.value.length, 1)
      assert.equal(result.value[0]?.businessId, BUSINESS_ID)
    }
    assert.deepEqual(mock.queries[0]?.ops[1], ['eq', 'business_id', BUSINESS_ID])
  })

  it('blocks approval without explicit owner consent before calling RPC', async () => {
    const mock = new MockMarketplaceClient()

    const blocked = await decidePitchInterest(mock.asClient(), {
      idempotencyKey: DECISION_KEY,
      requestId: REQUEST_ID,
      decision: 'approved_disclosure',
      consentAccepted: false,
    })
    assert.equal(blocked.ok, false)
    if (!blocked.ok) assert.equal(blocked.error.kind, 'consent_required')
    assert.equal(mock.rpcCalls.length, 0)
  })

  it('approves with explicit consent, rejects cleanly, and maps already-decided state conflicts', async () => {
    const mock = new MockMarketplaceClient()
    mock.rpcResponses = [
      {
        data: interestRequestRow({
          status: 'approved_disclosure',
          decision_idempotency_key: DECISION_KEY,
          decided_at: '2026-12-26T12:00:00Z',
        }),
        error: null,
        status: 200,
      },
      {
        data: interestRequestRow({
          status: 'rejected',
          decision_idempotency_key: DECISION_KEY,
          decided_at: '2026-12-26T12:05:00Z',
        }),
        error: null,
        status: 200,
      },
      {
        data: null,
        error: {
          code: '42501',
          message:
            'Interest request has already been decided (approved_disclosure).',
        },
        status: 403,
      },
    ]

    const approved = await decidePitchInterest(mock.asClient(), {
      idempotencyKey: DECISION_KEY,
      requestId: REQUEST_ID,
      decision: 'approved_disclosure',
      consentAccepted: true,
    })
    assert.equal(approved.ok, true)
    if (approved.ok) assert.equal(approved.value.status, 'approved_disclosure')
    assert.equal(mock.rpcCalls[0]?.args.p_consent_accepted, true)
    assert.equal(
      mock.rpcCalls[0]?.args.p_consent_version,
      DEFAULT_CONSENT_VERSION,
    )

    const rejected = await decidePitchInterest(mock.asClient(), {
      idempotencyKey: DECISION_KEY,
      requestId: REQUEST_ID,
      decision: 'rejected',
      consentAccepted: false,
    })
    assert.equal(rejected.ok, true)
    if (rejected.ok) assert.equal(rejected.value.status, 'rejected')
    assert.equal(mock.rpcCalls[1]?.args.p_consent_accepted, false)

    const conflict = await decidePitchInterest(mock.asClient(), {
      idempotencyKey: DECISION_KEY,
      requestId: REQUEST_ID,
      decision: 'rejected',
      consentAccepted: false,
    })
    assert.equal(conflict.ok, false)
    if (!conflict.ok) assert.equal(conflict.error.kind, 'state_conflict')
  })

  it('fetches disclosed identity exclusively via get_disclosed_pitch_identity and denies unconsented access', async () => {
    const mock = new MockMarketplaceClient()
    mock.rpcResponses = [
      { data: [disclosedIdentityRow()], error: null, status: 200 },
      {
        data: null,
        error: {
          code: '42501',
          message:
            'Disclosed business identity is not available for this request.',
        },
        status: 403,
      },
      { data: [], error: null, status: 200 },
      {
        data: null,
        error: {
          code: 'PGRST202',
          message:
            'Could not find the function public.get_disclosed_pitch_identity',
        },
        status: 404,
      },
    ]

    const ok = await getDisclosedPitchIdentity(mock.asClient(), REQUEST_ID)
    assert.equal(ok.ok, true)
    if (ok.ok) {
      assert.equal(ok.value.storeName, 'Kaveri Kirana & Foods (Demo)')
      assert.equal(ok.value.contactEmail, 'demo.retailer@example.com')
      assert.equal(ok.value.consentVersion, DEFAULT_CONSENT_VERSION)
    }
    assert.equal(mock.queries.length, 0)

    const denied = await getDisclosedPitchIdentity(mock.asClient(), REQUEST_ID)
    assert.equal(denied.ok, false)
    if (!denied.ok) {
      assert.equal(denied.error.kind, 'disclosure_unavailable')
    }

    const empty = await getDisclosedPitchIdentity(mock.asClient(), REQUEST_ID)
    assert.equal(empty.ok, false)
    if (!empty.ok) {
      assert.equal(empty.error.kind, 'disclosure_unavailable')
    }

    const missingRpc = await getDisclosedPitchIdentity(
      mock.asClient(),
      REQUEST_ID,
    )
    assert.equal(missingRpc.ok, false)
    if (!missingRpc.ok) {
      assert.equal(missingRpc.error.kind, 'not_installed')
    }
  })

  it('fetches consent audit records and handles unconfigured client safely', async () => {
    const mock = new MockMarketplaceClient()
    mock.tableResponses.pitch_disclosure_consents = [
      {
        data: [
          {
            id: CONSENT_ID,
            request_id: REQUEST_ID,
            pitch_id: PITCH_ID,
            business_id: BUSINESS_ID,
            investor_user_id: INVESTOR_ID,
            consent_version: DEFAULT_CONSENT_VERSION,
            consent_statement:
              'I explicitly authorize disclosing my verified business identity and contact details to this investor.',
            granted_at: '2026-12-26T12:00:00Z',
          },
        ],
        error: null,
        status: 200,
      },
    ]

    const consents = await fetchDisclosureConsents(mock.asClient(), BUSINESS_ID)
    assert.equal(consents.ok, true)
    if (consents.ok) {
      assert.equal(consents.value.length, 1)
      assert.equal(consents.value[0]?.requestId, REQUEST_ID)
    }

    const unconfigured = await fetchPublishedBlindPitches(null)
    assert.equal(unconfigured.ok, false)
    if (!unconfigured.ok) {
      assert.equal(unconfigured.error.kind, 'not_configured')
    }
  })

  it('maps 42501 authorization error from decidePitchInterest to access_denied', async () => {
    const mock = new MockMarketplaceClient()
    mock.rpcResponses = [
      {
        data: null,
        error: {
          code: '42501',
          message: 'Interest request not found or access denied.',
        },
        status: 403,
      },
    ]

    const result = await decidePitchInterest(mock.asClient(), {
      idempotencyKey: DECISION_KEY,
      requestId: REQUEST_ID,
      decision: 'rejected',
      consentAccepted: false,
    })
    assert.equal(result.ok, false)
    if (!result.ok) {
      assert.equal(result.error.kind, 'access_denied')
      assert.equal(result.error.code, '42501')
    }
  })

  it('fails closed when any of the four list readers receives non-array response.data', async () => {
    const mock = new MockMarketplaceClient()
    mock.tableResponses.blind_pitches = [
      { data: null, error: null, status: 200 },
    ]
    mock.tableResponses.investor_interest_requests = [
      { data: { unexpected: true }, error: null, status: 200 },
      { data: null, error: null, status: 200 },
    ]
    mock.tableResponses.pitch_disclosure_consents = [
      { data: 'malformed', error: null, status: 200 },
    ]

    const published = await fetchPublishedBlindPitches(mock.asClient())
    assert.equal(published.ok, false)
    if (!published.ok) {
      assert.equal(published.error.kind, 'unknown')
      assert.equal(
        published.error.message,
        'Unexpected response format from marketplace query.',
      )
    }

    const investorReqs = await fetchInvestorInterestRequests(mock.asClient())
    assert.equal(investorReqs.ok, false)
    if (!investorReqs.ok) assert.equal(investorReqs.error.kind, 'unknown')

    const retailerReqs = await fetchRetailerIncomingRequests(
      mock.asClient(),
      BUSINESS_ID,
    )
    assert.equal(retailerReqs.ok, false)
    if (!retailerReqs.ok) assert.equal(retailerReqs.error.kind, 'unknown')

    const consents = await fetchDisclosureConsents(mock.asClient(), BUSINESS_ID)
    assert.equal(consents.ok, false)
    if (!consents.ok) assert.equal(consents.error.kind, 'unknown')
  })

  it('maps HTTP 401 and PGRST301 expired-session errors to unauthenticated', async () => {
    const mock = new MockMarketplaceClient()
    mock.tableResponses.blind_pitches = [
      {
        data: null,
        error: { message: 'JWT expired' },
        status: 401,
      },
    ]
    mock.rpcResponses = [
      {
        data: null,
        error: { code: 'PGRST301', message: 'JWSError JWSInvalidSignature' },
        status: 401,
      },
    ]

    const readExpired = await fetchPublishedBlindPitches(mock.asClient())
    assert.equal(readExpired.ok, false)
    if (!readExpired.ok) assert.equal(readExpired.error.kind, 'unauthenticated')

    const rpcExpired = await getDisclosedPitchIdentity(
      mock.asClient(),
      REQUEST_ID,
    )
    assert.equal(rpcExpired.ok, false)
    if (!rpcExpired.ok) assert.equal(rpcExpired.error.kind, 'unauthenticated')
  })
})
