import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

const sql = readFileSync(
  new URL('../../supabase/migrations/025_blind_pitch_and_owner_approvals.sql', import.meta.url),
  'utf8',
)

describe('Migration 025 — Blind Pitch & Owner Approvals static security checks', () => {
  it('wraps in a single transaction with lock_timeout and fail-closed preconditions', () => {
    assert.match(sql, /^BEGIN;/m)
    assert.match(sql, /^COMMIT;\s*$/m)
    assert.match(sql, /SET LOCAL lock_timeout = '5s';/)
    assert.match(sql, /IF CURRENT_USER IS DISTINCT FROM 'postgres' THEN/)
    assert.match(sql, /to_regclass\('public\.businesses'\)/)
    assert.match(sql, /to_regprocedure\('public\.is_business_owner\(uuid\)'\)/)
    assert.match(sql, /a\.attname = 'address'/)
    assert.match(sql, /to_regclass\('public\.blind_pitches'\) IS NOT NULL/)
  })

  it('defines all three tables with RLS enabled, postgres ownership, and SELECT-only grants', () => {
    for (const table of ['blind_pitches', 'investor_interest_requests', 'pitch_disclosure_consents']) {
      assert.match(sql, new RegExp(`CREATE TABLE public\\.${table}\\b`))
      assert.match(sql, new RegExp(`ALTER TABLE public\\.${table} OWNER TO postgres;`))
      assert.match(sql, new RegExp(`ALTER TABLE public\\.${table} ENABLE ROW LEVEL SECURITY;`))
    }
    assert.match(sql, /REVOKE ALL ON TABLE[\s\S]*public\.blind_pitches[\s\S]*public\.investor_interest_requests[\s\S]*public\.pitch_disclosure_consents[\s\S]*FROM PUBLIC, anon, authenticated, service_role;/)
    assert.doesNotMatch(sql, /GRANT\s+(?:INSERT|UPDATE|DELETE|ALL)\s+ON\s+TABLE\s+public\.(?:blind_pitches|investor_interest_requests|pitch_disclosure_consents)/i)
  })

  it('keeps blind_pitches strictly anonymized with zero PII columns and never alters businesses/profiles RLS', () => {
    const pitchTableBlock = sql.slice(
      sql.indexOf('CREATE TABLE public.blind_pitches'),
      sql.indexOf('ALTER TABLE public.blind_pitches OWNER TO postgres;'),
    )
    for (const forbiddenCol of ['store_name', 'legal_name', 'owner_name', 'contact_email', 'contact_phone', 'address', 'latitude', 'longitude']) {
      assert.doesNotMatch(pitchTableBlock, new RegExp(`\\b${forbiddenCol}\\b`))
    }
    assert.doesNotMatch(sql, /ALTER TABLE public\.(?:businesses|profiles)/i)
    assert.doesNotMatch(sql, /CREATE POLICY[\s\S]*ON public\.(?:businesses|profiles)/i)
  })

  it('enforces append-only immutability on consents and final decision state machine on interest requests', () => {
    assert.match(sql, /CREATE TRIGGER trg_bp_guard_consents\s+BEFORE INSERT OR UPDATE OR DELETE ON public\.pitch_disclosure_consents/)
    assert.match(sql, /CREATE TRIGGER trg_bp_guard_consents_truncate\s+BEFORE TRUNCATE ON public\.pitch_disclosure_consents/)
    assert.match(sql, /pitch_disclosure_consents is append-only and cannot be updated/)
    assert.match(sql, /IF TG_OP = 'UPDATE' AND OLD\.status <> 'pending' THEN/)
    assert.match(sql, /IF v_req\.status <> 'pending' THEN/)
    assert.match(sql, /CONSTRAINT iir_pitch_investor_unique UNIQUE \(pitch_id, investor_user_id\)/)
  })

  it('hardens all five public RPCs with SECURITY DEFINER, empty search_path, explicit consent check, and least-privilege grants', () => {
    const rpcs = [
      'upsert_blind_pitch',
      'set_blind_pitch_published',
      'express_pitch_interest',
      'decide_pitch_interest',
      'get_disclosed_pitch_identity',
    ]
    for (const rpc of rpcs) {
      const fnRegex = new RegExp(
        `CREATE FUNCTION public\\.${rpc}\\([\\s\\S]*?SECURITY DEFINER\\s+SET search_path = ''\\s+SET lock_timeout = '5s'`,
      )
      assert.match(sql, fnRegex, `Missing hardened header on ${rpc}`)
      assert.match(sql, new RegExp(`ALTER FUNCTION public\\.${rpc}\\([^)]*\\) OWNER TO postgres;`))
    }
    assert.match(sql, /IF v_decision = 'approved_disclosure' AND p_consent_accepted IS DISTINCT FROM true THEN/)
    assert.match(sql, /INNER JOIN public\.pitch_disclosure_consents AS c[\s\S]*WHERE r\.id = p_request_id\s+AND r\.status = 'approved_disclosure'/)
    assert.match(sql, /REVOKE ALL ON FUNCTION[\s\S]*public\._bp_guard_pitches\(\)[\s\S]*FROM PUBLIC, anon, authenticated, service_role;/)
  })

  it('prevents probing unpublished businesses via _bp_business_is_active and avoids forbidden project refs', () => {
    assert.match(sql, /CREATE FUNCTION public\._bp_business_is_active[\s\S]*INNER JOIN public\.blind_pitches AS bp[\s\S]*bp\.is_published = true/)
    assert.doesNotMatch(sql, /fsodvvnifhnnsdkblvhf/i)
    assert.doesNotMatch(sql, /wpqhaudrhvbulfejmvkk/i)
  })

  it('creates _bp_business_is_active after all three tables and before its first RLS policy use', () => {
    const pitchesIdx = sql.indexOf('CREATE TABLE public.blind_pitches (')
    const iirIdx = sql.indexOf('CREATE TABLE public.investor_interest_requests (')
    const consentsIdx = sql.indexOf('CREATE TABLE public.pitch_disclosure_consents (')
    const helperIdx = sql.indexOf('CREATE FUNCTION public._bp_business_is_active(')
    const policyIdx = sql.indexOf('CREATE POLICY blind_pitches_select_investor_published')
    assert.ok(pitchesIdx > 0 && iirIdx > pitchesIdx && consentsIdx > iirIdx, 'all three tables must be created in order')
    assert.ok(helperIdx > consentsIdx, '_bp_business_is_active must be created after all three tables (including blind_pitches)')
    assert.ok(helperIdx < policyIdx, '_bp_business_is_active must be created before blind_pitches_select_investor_published')
  })

  it('serializes concurrent express_pitch_interest retries with FOR UPDATE on caller profile', () => {
    const start = sql.indexOf('CREATE FUNCTION public.express_pitch_interest(')
    const end = sql.indexOf('CREATE FUNCTION public.decide_pitch_interest(')
    const body = sql.slice(start, end)
    assert.match(body, /SELECT p\.\* INTO v_profile\s+FROM public\.profiles AS p\s+WHERE p\.id = v_uid\s+FOR UPDATE;/)
    assert.ok(
      body.indexOf('FOR UPDATE;') < body.indexOf('WHERE r.investor_user_id = v_uid'),
      'profiles FOR UPDATE must precede the idempotency replay lookup',
    )
  })

  it('resets app.bp_write to off on both success and exception in all four mutating RPCs', () => {
    const mutatingRpcs = [
      ['upsert_blind_pitch', 'set_blind_pitch_published'],
      ['set_blind_pitch_published', 'express_pitch_interest'],
      ['express_pitch_interest', 'decide_pitch_interest'],
      ['decide_pitch_interest', 'get_disclosed_pitch_identity'],
    ] as const

    for (const [rpcName, nextRpcName] of mutatingRpcs) {
      const start = sql.indexOf(`CREATE FUNCTION public.${rpcName}(`)
      const end = sql.indexOf(`CREATE FUNCTION public.${nextRpcName}(`)
      const body = sql.slice(start, end)
      assert.match(body, /PERFORM pg_catalog\.set_config\('app\.bp_write', 'on', true\);/, `${rpcName} must set app.bp_write on`)
      const offMatches = body.match(/PERFORM pg_catalog\.set_config\('app\.bp_write', 'off', true\);/g) ?? []
      assert.equal(offMatches.length, 2, `${rpcName} must reset app.bp_write off on both success and EXCEPTION WHEN OTHERS`)
      assert.match(body, /EXCEPTION WHEN OTHERS THEN\s+PERFORM pg_catalog\.set_config\('app\.bp_write', 'off', true\);\s+RAISE;/, `${rpcName} must reset app.bp_write off before re-raising`)
    }
  })
})
