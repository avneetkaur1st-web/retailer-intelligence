// Security tests for the public demo, against a DISPOSABLE local Supabase stack
// that has every migration, seed_demo.sql and the four test accounts below.
// See tests/demo-stack/README.md. Skipped unless RI_DEMO_STACK=1.
// Set RI_DEMO_INVESTOR= (empty) when the seed ran without a demo investor.
// Refuses to run against anything but 127.0.0.1.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { before, describe, test } from 'node:test'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

const enabled = process.env.RI_DEMO_STACK === '1'
const url = process.env.RI_STACK_URL ?? 'http://127.0.0.1:55321'
const key = process.env.RI_STACK_ANON_KEY ?? ''
const db = process.env.RI_STACK_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:55322/postgres'
const PASSWORD = 'local-test-pass-1'
// Stated, not read from the database, so a missing sample request still fails.
const investorEmail = process.env.RI_DEMO_INVESTOR ?? 'investor@demo.test'

function sql(query: string): string {
  return execFileSync('psql', ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', db, '-c', query], {
    encoding: 'utf8',
  }).trim()
}

function newClient(): SupabaseClient {
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

async function visitor(role = 'retailer'): Promise<SupabaseClient> {
  const client = newClient()
  const { error } = await client.auth.signInAnonymously({ options: { data: { role } } })
  assert.equal(error, null)
  return client
}

async function account(email: string): Promise<SupabaseClient> {
  const client = newClient()
  const { error } = await client.auth.signInWithPassword({ email, password: PASSWORD })
  assert.equal(error, null)
  return client
}

/** A fingerprint of every row in public, demo_private and the real auth users. */
function snapshot(): string {
  const tables = sql(
    "select schemaname||'.'||tablename from pg_tables where schemaname in ('public','demo_private') order by 1",
  ).split('\n')
  const parts = tables.map(
    (t) => `select '${t}:'||coalesce(md5(string_agg(x::text, ',' order by x::text)),'-') from ${t} x`,
  )
  parts.push(
    "select 'auth:'||md5(string_agg(concat(id,email,encrypted_password,raw_user_meta_data), ',' order by id)) from auth.users where not is_anonymous",
  )
  // Profiles of anonymous visitors are created by sign-in; leave them out.
  return sql(
    parts
      .join(' union all ')
      .replace('from public.profiles x', 'from public.profiles x where x.email is not null'),
  )
    .split('\n')
    .sort()
    .join('\n')
}

describe('public demo security', { skip: !enabled }, () => {
  let demoId = ''
  let normalId = ''
  let a: SupabaseClient
  let b: SupabaseClient
  let tables: string[] = []
  let hasForecast = false

  before(async () => {
    assert.match(url, /^http:\/\/127\.0\.0\.1:/)
    assert.match(db, /@127\.0\.0\.1:/)
    demoId = sql('select business_id from demo_private.demo_business')
    hasForecast = sql("select to_regprocedure('public.get_ml_weekly_sales_history(uuid,integer)') is not null") === 't'

    // A normal retailer with their own business, product and published pitch.
    const normal = await account('normal@real.test')
    const { data: user } = await normal.auth.getUser()
    let mine = (await normal.from('businesses').select('id')).data?.[0]?.id as string | undefined
    if (!mine) {
      const created = await normal
        .from('businesses')
        .insert({
          owner_user_id: user.user!.id, store_name: 'Real Shop', legal_name: 'Real Shop',
          owner_name: 'Real Owner', business_category: 'other', city: 'Pune', state: 'Maharashtra',
        })
        .select('id')
        .single()
      assert.equal(created.error, null)
      mine = created.data!.id as string
    }
    // The app creates products through functions; a plain database insert is enough here.
    sql(`insert into public.products (business_id, sku, product_name, category, unit_label, unit_cost, selling_price)
         values ('${mine}', 'REAL-1', 'Real product', 'x', 'pc', 1, 2) on conflict do nothing`)
    const pitch = await normal.rpc('upsert_blind_pitch', {
      p_business_id: mine, p_sector_title: 'Real private pitch', p_coarse_location: 'West India',
      p_annual_revenue_range: 'under 40 lakh', p_ebitda_margin_label: '5%',
      p_growth_opportunity: 'A real retailer pitch for testing.', p_raise_amount_inr: 100000,
      p_raise_structure_label: 'Equity', p_default_ticket_amount_inr: 100000, p_is_published: true,
    })
    assert.equal(pitch.error, null, pitch.error?.message)
    normalId = mine
    a = await visitor()
    b = await visitor()
    tables = sql(
      "select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where nspname='public' and relkind in ('r','v') order by 1",
    ).split('\n')
  })

  test('two visitors are different users and both see the demo', async () => {
    const [ua, ub] = await Promise.all([a.auth.getUser(), b.auth.getUser()])
    assert.notEqual(ua.data.user!.id, ub.data.user!.id)
    for (const client of [a, b]) {
      const businesses = await client.from('businesses').select('id')
      assert.deepEqual(businesses.data, [{ id: demoId }])
      for (const name of ['products', 'sales', 'sale_items', 'employees', 'payroll_runs',
        'business_operating_expenses', 'v_products_with_aging',
        'v_payroll_employee_balances', 'v_operating_expense_balances']) {
        const rows = await client.from(name).select('*').limit(1)
        assert.equal(rows.error, null, `${name}: ${rows.error?.message}`)
        assert.equal(rows.data!.length, 1, `${name} should not be empty`)
      }
      const requests = await client.from('investor_interest_requests')
        .select('business_id, investor_user_id, status')
      assert.equal(requests.error, null, requests.error?.message)
      const expected = investorEmail
        ? [{
            business_id: demoId,
            investor_user_id: sql(`select id from auth.users where email='${investorEmail}'`),
            status: 'pending',
          }]
        : []
      assert.deepEqual(requests.data, expected)
    }
  })

  test('no table or view returns anything outside the demo business', async () => {
    assert.notEqual(normalId, demoId)
    for (const client of [a, b]) {
      for (const name of tables) {
        const { data, error } = await client.from(name).select('*').limit(1000)
        if (error) continue // no SELECT grant at all
        for (const row of data as Record<string, unknown>[]) {
          if (name === 'businesses') assert.equal(row.id, demoId)
          if ('business_id' in row) assert.equal(row.business_id, demoId, name)
        }
        if (name === 'profiles') assert.equal(data!.length, 1, 'only their own profile')
      }
      const byId = await client.from('products').select('*').eq('business_id', normalId)
      assert.deepEqual(byId.data, [])
    }
  })

  test('report functions work for the demo and refuse other businesses', async () => {
    const calls = (id: string) => [
      a.rpc('get_report_watermark', { p_business_id: id }),
      a.rpc('get_report_watermark_v2', { p_business_id: id }),
      a.rpc('get_report_watermark_v3', { p_business_id: id }),
      a.rpc('get_production_cost_breakdown', {
        p_business_id: id, p_start_date: '2026-01-01', p_end_date_exclusive: '2027-01-01',
        p_production_seq: 0, p_correction_seq: 0,
      }),
      // Migration 024 is optional; the hosted project does not have it.
      ...(hasForecast ? [a.rpc('get_ml_weekly_sales_history', { p_business_id: id })] : []),
    ]
    for (const result of await Promise.all(calls(demoId))) assert.equal(result.error, null, result.error?.message)
    for (const result of await Promise.all(calls(normalId))) assert.equal(result.error?.code, '42501')
  })

  test('anonymous investor sees no pitches and no requests', async () => {
    const investor = await visitor('investor')
    for (const name of ['blind_pitches', 'investor_interest_requests', 'pitch_disclosure_consents',
      'businesses', 'products', 'sales']) {
      const { data } = await investor.from(name).select('*')
      assert.deepEqual(data ?? [], [], name)
    }
    const pitchId = sql(`select id from blind_pitches where business_id='${normalId}'`)
    const express = await investor.rpc('express_pitch_interest', {
      p_idempotency_key: crypto.randomUUID(), p_pitch_id: pitchId,
      p_proposed_amount_inr: 100000, p_thesis: 'This must never be stored anywhere.',
    })
    assert.notEqual(express.error, null)
  })

  test('a request with no session reads nothing', async () => {
    const outsider = newClient()
    for (const name of tables) {
      const { data } = await outsider.from(name).select('*').limit(1)
      assert.deepEqual(data ?? [], [], name)
    }
  })

  test('direct table writes change nothing', async () => {
    const before_ = snapshot()
    for (const client of [a, b]) {
      for (const name of tables) {
        const { data } = await client.from(name).select('*').limit(1)
        const row = (data?.[0] ?? { business_id: demoId }) as Record<string, unknown>
        const column = Object.keys(row)[0]!
        const insert = await client.from(name).insert({ ...row, id: crypto.randomUUID() })
        assert.notEqual(insert.error, null, `insert into ${name} must fail`)
        const update = await client.from(name).update({ [column]: row[column] }).not(column, 'is', null).select()
        assert.ok(update.error !== null || update.data!.length === 0, `update ${name}`)
        const remove = await client.from(name).delete().not(column, 'is', null).select()
        assert.ok(remove.error !== null || remove.data!.length === 0, `delete ${name}`)
      }
      const create = await client.from('businesses').insert({
        owner_user_id: (await client.auth.getUser()).data.user!.id, store_name: 'Mine', legal_name: 'Mine',
        owner_name: 'Mine', business_category: 'other', city: 'Pune', state: 'Maharashtra',
      })
      assert.notEqual(create.error, null)
    }
    assert.equal(snapshot(), before_)
  })

  test('every callable function leaves the data unchanged', async () => {
    const ids: Record<string, string> = {
      p_business_id: demoId,
      p_product_id: sql(`select id from products where business_id='${demoId}' limit 1`),
      p_employee_id: sql(`select id from employees where business_id='${demoId}' limit 1`),
      p_run_id: sql(`select id from payroll_runs where business_id='${demoId}' limit 1`),
      p_expense_id: sql(`select id from business_operating_expenses where business_id='${demoId}' limit 1`),
      p_reorder_id: sql(`select id from reorder_queue_items where business_id='${demoId}' limit 1`),
      p_request_id: sql(`select id from investor_interest_requests where business_id='${demoId}' limit 1`),
    }
    const catalog = sql(`
      select p.proname||'|'||coalesce((select string_agg(n||':'||format_type(t,null), ',' order by i)
        from unnest(p.proargnames, p.proargtypes::oid[]) with ordinality as x(n,t,i) where t is not null),'')
      from pg_proc p where p.pronamespace='public'::regnamespace and p.prorettype<>'trigger'::regtype
        and has_function_privilege('authenticated', p.oid, 'execute') order by 1`).split('\n')
    assert.ok(catalog.length > 60, `only ${catalog.length} functions found`)

    const value = (name: string, type: string): unknown => {
      if (ids[name]) return ids[name]
      if (type === 'uuid') return crypto.randomUUID()
      if (type.startsWith('uuid[')) return [ids.p_product_id]
      if (type === 'jsonb') return [{ product_id: ids.p_product_id, quantity: 1 }]
      if (type === 'boolean') return false
      if (type === 'date') return '2026-11-01'
      if (type.startsWith('timestamp')) return '2026-12-01T10:00:00Z'
      if (/numeric|integer|bigint|smallint/.test(type)) return 1
      if (/method/.test(name)) return 'cash'
      return 'demo test'
    }

    const before_ = snapshot()
    for (const line of catalog) {
      const [name, signature] = line.split('|') as [string, string]
      const args = Object.fromEntries(
        signature.split(',').filter(Boolean).map((pair) => {
          const [arg, type] = pair.split(':') as [string, string]
          return [arg, value(arg, type)]
        }),
      )
      await a.rpc(name, args)
    }
    assert.equal(snapshot(), before_)
  })

  test('a SECURITY DEFINER function with no checks still cannot write', async () => {
    sql(`create or replace function public.zz_unsafe(p uuid) returns void language sql security definer
         set search_path='' as 'update public.products set product_name=''hacked'' where business_id=p';
         grant execute on function public.zz_unsafe(uuid) to authenticated; notify pgrst, 'reload schema'`)
    try {
      await new Promise((resolve) => setTimeout(resolve, 1500))
      const before_ = snapshot()
      const viaApi = await a.rpc('zz_unsafe', { p: demoId })
      assert.ok(viaApi.error && ['42501', '25006'].includes(viaApi.error.code), viaApi.error?.message)
      // Without the API's read-only transaction, the trigger alone refuses it.
      const uid = (await a.auth.getUser()).data.user!.id
      assert.throws(
        () => sql(`set request.jwt.claims='{"sub":"${uid}","is_anonymous":true}'; select public.zz_unsafe('${demoId}')`),
        /read-only demo/,
      )
      assert.equal(snapshot(), before_)
    } finally {
      sql("drop function public.zz_unsafe(uuid); notify pgrst, 'reload schema'")
    }
  })

  test('every table has the trigger and the policies', () => {
    const missing = sql(`
      select c.relname from pg_class c where c.relnamespace='public'::regnamespace and c.relkind in ('r','p') and (
        not exists (select 1 from pg_trigger t where t.tgrelid=c.oid and t.tgname='trg_demo_read_only' and t.tgenabled='O')
        or (select count(*) from pg_policy p where p.polrelid=c.oid and p.polname like 'demo_anon_%' and not p.polpermissive) <> 4)`)
    assert.equal(missing, '')
  })

  test('signing out or changing a password affects only that visitor', async () => {
    const c = await visitor()
    const d = await visitor()
    await c.auth.updateUser({ password: 'another-pass-123' })
    const out = await c.auth.signOut({ scope: 'global' })
    assert.equal(out.error, null)
    const refreshed = await d.auth.refreshSession()
    assert.equal(refreshed.error, null)
    assert.equal((await d.from('businesses').select('id')).data!.length, 1)
  })

  test('a visitor cannot add an email, phone or password through the Auth API', async () => {
    const before_ = snapshot()
    const email = () => `conv-${crypto.randomUUID()}@convert.test`
    const attempts = [
      { email: email() },
      { email: email(), password: 'another-pass-123' },
      { email: email(), data: { full_name: 'x' } },
      { password: 'another-pass-123' },
      { phone: '919000000000' },
    ]
    for (const attempt of attempts) {
      const c = await visitor()
      const id = (await c.auth.getUser()).data.user!.id
      const label = Object.keys(attempt).join('+')
      assert.notEqual((await c.auth.updateUser(attempt)).error, null, label)
      assert.equal(sql(`select is_anonymous and coalesce(email,'')='' and coalesce(email_change,'')=''
        and coalesce(phone,'')='' and coalesce(phone_change,'')='' and coalesce(encrypted_password,'')=''
        from auth.users where id='${id}'`), 't', label)
      assert.equal((await c.from('businesses').select('id')).data!.length, 1, label)
      assert.equal((await c.auth.refreshSession()).error, null, label)
    }
    assert.equal(snapshot(), before_)
  })

  test('an email added by an administrator ends demo access at once', async () => {
    const c = await visitor()
    const before_ = snapshot()
    const id = (await c.auth.getUser()).data.user!.id
    sql(`update auth.users set email='admin-added@convert.test', is_anonymous=false where id='${id}'`)
    // Same, not yet refreshed token.
    assert.deepEqual((await c.from('businesses').select('id')).data, [])
    assert.deepEqual((await c.from('products').select('id')).data, [])
    assert.notEqual((await c.rpc('get_report_watermark_v3', { p_business_id: demoId })).error, null)
    sql(`delete from auth.users where id='${id}'`)
    assert.equal(snapshot(), before_)
  })

  test('a pending email change also ends demo access', async () => {
    const c = await visitor()
    const id = (await c.auth.getUser()).data.user!.id
    sql(`update auth.users set email_change='pending@convert.test' where id='${id}'`)
    assert.deepEqual((await c.from('businesses').select('id')).data, [])
  })

  test('normal accounts are unaffected and cannot see or reach the demo', async () => {
    const normal = await account('normal@real.test')
    assert.deepEqual((await normal.from('businesses').select('id')).data, [{ id: normalId }])
    assert.deepEqual((await normal.from('products').select('id').eq('business_id', demoId)).data, [])
    const write = await normal.from('products').update({ recovery_tip: `t${Date.now()}` })
      .eq('id', sql(`select id from products where business_id='${normalId}' and sku='REAL-1'`)).select('id')
    assert.equal(write.error, null)
    assert.equal(write.data!.length, 1)

    const investor = await account('realinv@real.test')
    const pitches = await investor.from('blind_pitches').select('business_id')
    assert.deepEqual(pitches.data, [{ business_id: normalId }])
  })

  test('a real investor cannot send requests to the demo, even if it is published', async () => {
    const owner = await account('owner@demo.test')
    const investor = await account('realinv@real.test')
    await owner.rpc('set_blind_pitch_published', { p_business_id: demoId, p_is_published: true })
    try {
      const pitchId = sql(`select id from blind_pitches where business_id='${demoId}'`)
      const result = await investor.rpc('express_pitch_interest', {
        p_idempotency_key: crypto.randomUUID(), p_pitch_id: pitchId,
        p_proposed_amount_inr: 100000, p_thesis: 'A real investor trying the demo pitch.',
      })
      assert.match(result.error?.message ?? '', /demo business does not accept/)
    } finally {
      await owner.rpc('set_blind_pitch_published', { p_business_id: demoId, p_is_published: false })
    }
  })

  test('top-up and cleanup scripts run with protections on', async () => {
    const fresh = (await a.auth.getUser()).data.user!.id
    const old = await visitor()
    const oldId = (await old.auth.getUser()).data.user!.id
    sql(`update auth.users set created_at=now()-interval '2 days' where id='${oldId}'`)
    const realAccounts = () => sql('select count(*) from auth.users where not is_anonymous')
    const accountsBefore = realAccounts()
    for (const file of ['supabase/demo/topup_demo.sql', 'supabase/demo/cleanup_anonymous_users.sql']) {
      execFileSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', db, '-f', file], { stdio: 'pipe' })
    }
    assert.equal(sql(`select count(*) from auth.users where id='${oldId}'`), '0')
    assert.equal(sql(`select count(*) from auth.users where id='${fresh}'`), '1')
    assert.equal(realAccounts(), accountsBefore)
    assert.equal(sql("select count(*) from pg_trigger where not tgisinternal and tgenabled<>'O'"), '0')
  })
})
