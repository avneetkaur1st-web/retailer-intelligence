// Full release rehearsal on a DISPOSABLE local Supabase stack:
// 027 -> seed -> anonymous visitors -> blocked writes -> rollback.
// Start from a database with Stage 0 and every migration EXCEPT 027, no data,
// anonymous sign-ins enabled. See README.md. Refuses any host but 127.0.0.1.
// Set RI_DEMO_INVESTOR= (empty) to rehearse without a demo investor.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { before, describe, test } from 'node:test'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

const url = process.env.RI_STACK_URL ?? 'http://127.0.0.1:55321'
const key = process.env.RI_STACK_ANON_KEY ?? ''
const db = process.env.RI_STACK_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:55322/postgres'
const PASSWORD = 'local-test-pass-1'
const investorEmail = process.env.RI_DEMO_INVESTOR ?? 'investor@demo.test'
const MIGRATION = 'supabase/migrations/027_public_demo_read_only.sql'
const SEED = 'supabase/demo/seed_demo.sql'
const ROLLBACK = 'supabase/demo/rollback_027.sql'
const REMOVE = 'supabase/demo/remove_all_anonymous_users.sql'
const VIEWS = [
  'v_attendance_day_conflicts', 'v_employee_compensation_effective', 'v_operating_expense_balances',
  'v_payroll_employee_balances', 'v_products_with_aging', 'v_staff_expense_balances',
]

function run(args: string[]) {
  return spawnSync('psql', ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', db, ...args], { encoding: 'utf8', maxBuffer: 64e6 })
}
function sql(query: string): string {
  const result = run(['-c', query])
  assert.equal(result.status, 0, result.stderr)
  return result.stdout.trim()
}
/** Runs a script text; returns the error output, or '' when it succeeded. */
function script(text: string): string {
  const path = join(tmpdir(), `ri-rehearsal-${process.pid}.sql`)
  writeFileSync(path, text)
  const result = run(['-f', path])
  return result.status === 0 ? '' : result.stderr
}
const file = (path: string) => script(readFileSync(path, 'utf8'))

function seedScript(owner: string, investor: string): string {
  const text = readFileSync(SEED, 'utf8')
    .replace("'REPLACE_WITH_DEMO_OWNER_EMAIL'", `'${owner}'`)
    .replace("set_config('ri_demo.investor_email', ''", `set_config('ri_demo.investor_email', '${investor}'`)
  assert.ok(text.includes(`'${owner}'`))
  return text
}

/** The whole schema plus role settings, to compare before 027 and after rollback. */
function structure(): string {
  const dump = execFileSync('pg_dump', ['--schema-only', db], { encoding: 'utf8', maxBuffer: 64e6 })
  const settings = sql(`select coalesce(r.rolname,'-')||' '||array_to_string(s.setconfig,',')
    from pg_db_role_setting s left join pg_roles r on r.oid=s.setrole order by 1`)
  return dump.split('\n').filter((line) => !/^\\(un)?restrict /.test(line)).join('\n') + settings
}

/** Every row of every public table and of the real auth users, one string per row. */
function rows(): string[] {
  const tables = sql("select tablename from pg_tables where schemaname='public' order by 1").split('\n')
  const parts = tables.map((t) => {
    const where = t === 'profiles' ? ' where x.email is not null' : ''
    return `select '${t} '||to_jsonb(x)::text from public.${t} x${where}`
  })
  parts.push(`select 'auth.users '||concat_ws(' ',id,email,encrypted_password,raw_user_meta_data)
    from auth.users where not is_anonymous`)
  return sql(parts.join(' union all ')).split('\n').sort()
}
/** Fails if any row that existed earlier is now missing or changed. */
function assertKept(earlier: string[], label: string) {
  const now = new Set(rows())
  assert.deepEqual(earlier.filter((row) => !now.has(row)), [], label)
}

const newClient = () => createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
async function signUp(email: string, role: string) {
  const { error } = await newClient().auth.signUp({
    email, password: PASSWORD, options: { data: { role, full_name: `Local ${email}` } },
  })
  assert.equal(error, null, error?.message)
}
async function account(email: string): Promise<SupabaseClient> {
  const client = newClient()
  const { error } = await client.auth.signInWithPassword({ email, password: PASSWORD })
  assert.equal(error, null, error?.message)
  return client
}
async function visitor(role = 'retailer'): Promise<SupabaseClient> {
  const client = newClient()
  const { error } = await client.auth.signInAnonymously({ options: { data: { role } } })
  assert.equal(error, null, error?.message)
  return client
}
const userId = (email: string) => sql(`select id from auth.users where email='${email}'`)
const businessOf = (email: string) => sql(`select id from businesses where owner_user_id='${userId(email)}'`)

describe('public demo release rehearsal', () => {
  let baselineStructure = ''
  let baselineRows: string[] = []
  let realBusiness = ''
  let demoBusiness = ''

  before(async () => {
    assert.match(url, /^http:\/\/127\.0\.0\.1:/)
    assert.match(db, /@127\.0\.0\.1:/)
    assert.equal(sql("select to_regclass('demo_private.demo_business') is null"), 't', '027 is already applied')
    assert.equal(sql('select count(*) from auth.users'), '0', 'start from an empty database')

    await signUp('normal@real.test', 'retailer')
    await signUp('realinv@real.test', 'investor')

    // A real retailer with data in every area, made with the seed's own steps
    // without the demo registration.
    const real = seedScript('normal@real.test', 'realinv@real.test')
      .replaceAll('Gulmohar Kirana (Demo)', 'Real Shop')
      .replace(/IF EXISTS \(SELECT 1 FROM demo_private\.demo_business\) THEN[\s\S]*?END IF;/, '')
      .replace(/INSERT INTO demo_private\.demo_business \(business_id\) VALUES \(v_business\);/, '')
      .replace('BEGIN;\n', 'BEGIN;\nCREATE SCHEMA demo_private;\n')
      .replace(/COMMIT;\s*$/, 'DROP SCHEMA demo_private CASCADE;\nCOMMIT;\n')
    assert.equal(script(real), '')
    realBusiness = businessOf('normal@real.test')
    // Rows for the two views the seed leaves empty.
    const employee = sql(`select id from employees where business_id='${realBusiness}' order by full_name limit 1`)
    sql(`set request.jwt.claims='{"sub":"${userId('normal@real.test')}","role":"authenticated"}';
      select public.record_staff_expense('${realBusiness}', gen_random_uuid(), '${employee}', 'travel',
        'Real bus fare', 120, current_date - 1, 'employee_paid_reimbursable');
      select public.set_attendance_day_mark('${employee}', gen_random_uuid(),
        (now() at time zone 'Asia/Kolkata')::date - 20, 'absent_unpaid', 'Real conflict')`)
    // The app refuses to create a conflicting day, so copy the mark onto a
    // worked day directly. Only so that this view is not empty.
    sql(`insert into attendance_day_marks select (jsonb_populate_record(m, jsonb_build_object(
      'id', gen_random_uuid(), 'idempotency_key', gen_random_uuid(), 'ledger_seq', 999999,
      'work_date', (now() at time zone 'Asia/Kolkata')::date - 1))).* from attendance_day_marks m`)
    for (const view of VIEWS) {
      assert.notEqual(sql(`select count(*) from ${view} where business_id='${realBusiness}'`), '0', view)
    }

    // Accounts the seed must refuse: an empty shop, and an old account.
    await signUp('emptyshop@real.test', 'retailer')
    await signUp('old@real.test', 'retailer')
    sql(`insert into businesses (owner_user_id, store_name, legal_name, owner_name, business_category, city, state)
      values ('${userId('emptyshop@real.test')}', 'Empty Real Shop', 'Empty Real Shop', 'Real Person',
      'other', 'Surat', 'Gujarat')`)
    sql(`update auth.users set created_at = now() - interval '3 days' where email='old@real.test'`)

    baselineStructure = structure()
    baselineRows = rows()
  })

  const unsafeViews: [string, string, string][] = [
    ['a view without security_invoker',
      'create view public.zz_leak as select * from public.sales',
      'drop view public.zz_leak'],
    ['a materialized view',
      'create materialized view public.zz_leak as select * from public.sales',
      'drop materialized view public.zz_leak'],
    ['a safe view reading an unsafe view in another schema',
      `create schema zz; create view zz.inner_view as select * from public.sales;
       create view public.zz_leak with (security_invoker = true) as select * from zz.inner_view`,
      'drop view public.zz_leak; drop schema zz cascade'],
    ['a view calling a SECURITY DEFINER function',
      `create function public.zz_count() returns bigint language sql security definer set search_path=''
         as 'select count(*) from public.sales';
       create view public.zz_leak with (security_invoker = true) as select public.zz_count()`,
      'drop view public.zz_leak; drop function public.zz_count()'],
  ]
  for (const [label, create, drop] of unsafeViews) {
    test(`027 refuses ${label} and changes nothing`, () => {
      sql(create)
      try {
        assert.match(file(MIGRATION), /can bypass row level security: .*(zz_leak|zz\.inner_view)/)
        assert.equal(sql("select to_regclass('demo_private.demo_business') is null"), 't')
        assert.equal(sql("select count(*) from pg_policies where policyname like 'demo\\_%'"), '0')
      } finally {
        sql(drop)
      }
      assert.equal(structure(), baselineStructure)
    })
  }

  test('027 applies with the six existing views, and rolls back without a seed', () => {
    assert.equal(sql("select count(*) from pg_views where schemaname='public'"), '6')
    assert.equal(file(MIGRATION), '')
    assert.equal(file(ROLLBACK), '')
    assert.equal(structure(), baselineStructure)
    assert.equal(file(MIGRATION), '')
    assertKept(baselineRows, '027 changed real data')
  })

  test('the seed refuses every account that is not genuinely new', async () => {
    await signUp('owner@demo.test', 'retailer')
    if (investorEmail) await signUp(investorEmail, 'investor')
    const before_ = rows()
    const refused: [string, string, RegExp][] = [
      ['normal@real.test', '', /already owns a business/],
      ['emptyshop@real.test', '', /already owns a business/],
      ['old@real.test', '', /older than 24 hours/],
      ['nobody@real.test', '', /account not found/],
      ['realinv@real.test', '', /account not found/],
      ['owner@demo.test', 'realinv@real.test', /must be a new investor account/],
      ['owner@demo.test', 'missing@real.test', /must be a new investor account/],
    ]
    for (const [owner, investor, message] of refused) {
      assert.match(script(seedScript(owner, investor)), message, `${owner} ${investor}`)
      assert.deepEqual(rows(), before_, `refused seed changed data: ${owner}`)
    }
  })

  test('an archived shop also blocks its owner', () => {
    sql(`update businesses set is_active=false, archived_at=now()
      where owner_user_id='${userId('emptyshop@real.test')}'`)
    const before_ = rows()
    assert.match(script(seedScript('emptyshop@real.test', '')), /already owns a business/)
    assert.deepEqual(rows(), before_)
    baselineRows = baselineRows.filter((r) => !r.includes('Empty Real Shop'))
      .concat(before_.filter((r) => r.includes('Empty Real Shop')))
  })

  test('the seed works once for fresh accounts and keeps real data unchanged', () => {
    assert.equal(script(seedScript('owner@demo.test', investorEmail)), '')
    demoBusiness = sql('select business_id from demo_private.demo_business')
    assert.equal(demoBusiness, businessOf('owner@demo.test'))
    assert.match(script(seedScript('owner@demo.test', investorEmail)), /already registered/)
    assert.equal(
      sql(`select count(*) from investor_interest_requests where business_id='${demoBusiness}'`),
      investorEmail ? '1' : '0',
    )
    if (!investorEmail) {
      assert.equal(sql("select count(*) from auth.users where email='investor@demo.test'"), '0')
    }
    assertKept(baselineRows, 'the seed changed real data')
  })

  test('a visitor sees only demo rows in all six views and no real investor', async () => {
    const a = await visitor()
    for (const view of VIEWS) {
      const { data, error } = await a.from(view).select('business_id')
      assert.equal(error, null, `${view}: ${error?.message}`)
      assert.ok(data!.every((row) => row.business_id === demoBusiness), view)
    }
    const requests = await a.from('investor_interest_requests').select('*')
    assert.equal(requests.error, null, requests.error?.message)
    assert.deepEqual(
      requests.data!.map((r) => r.investor_user_id),
      investorEmail ? [userId(investorEmail)] : [],
    )
    for (const table of ['profiles', 'blind_pitches', 'investor_interest_requests', 'pitch_disclosure_consents']) {
      const { data } = await a.from(table).select('*')
      const text = JSON.stringify(data ?? [])
      for (const secret of [userId('realinv@real.test'), 'realinv@real.test', realBusiness]) {
        assert.ok(!text.includes(secret), `${table} leaks a real account`)
      }
    }
  })

  test('the read-only security suite passes', () => {
    const result = spawnSync(process.execPath, ['--test', 'tests/demo-stack/demoReadOnly.stack.test.ts'], {
      encoding: 'utf8', env: { ...process.env, RI_DEMO_STACK: '1', RI_DEMO_INVESTOR: investorEmail, NODE_TEST_CONTEXT: undefined },
    })
    assert.equal(result.status, 0, result.stdout + result.stderr)
    assert.match(result.stdout, /pass 16\b/)
  })

  test('ordinary accounts can sign up, create a shop and write under 027', async () => {
    await signUp('newshop@real.test', 'retailer')
    const fresh = await account('newshop@real.test')
    const shop = await fresh.from('businesses').insert({
      owner_user_id: userId('newshop@real.test'), store_name: 'New Real Shop', legal_name: 'New Real Shop',
      owner_name: 'New Owner', business_category: 'other', city: 'Pune', state: 'Maharashtra',
    }).select('id').single()
    assert.equal(shop.error, null, shop.error?.message)

    const normal = await account('normal@real.test')
    const product = sql(`select id from products where business_id='${realBusiness}' and current_stock > 5 limit 1`)
    const sale = await normal.rpc('record_sale', {
      p_business_id: realBusiness, p_idempotency_key: crypto.randomUUID(), p_payment_method: 'cash',
      p_items: [{ product_id: product, quantity: 1 }],
    })
    assert.equal(sale.error, null, sale.error?.message)
    const employee = await normal.rpc('create_employee', {
      p_business_id: realBusiness, p_idempotency_key: crypto.randomUUID(), p_full_name: 'Real New Hire',
      p_phone: '9000000099', p_designation: 'Helper', p_joined_on: sql("select (now() at time zone 'Asia/Kolkata')::date"), p_monthly_salary: 9000,
    })
    assert.equal(employee.error, null, employee.error?.message)
    const profile = await normal.from('products').update({ recovery_tip: 'written under 027' })
      .eq('id', product).select('id')
    assert.equal(profile.data?.length, 1, profile.error?.message)
  })

  test('rollback waits for visitors to be removed, then restores everything', async () => {
    const stale = await visitor()
    const session = (await stale.auth.getSession()).data.session!
    // A visitor part way to adding an email still counts as anonymous.
    const converting = await visitor()
    sql(`update auth.users set email_change='pending@convert.test'
      where id='${(await converting.auth.getUser()).data.user!.id}'`)

    const withDemo = structure()
    const realRows = rows().filter((r) => !r.includes('@convert.test'))
    assert.match(file(ROLLBACK), /anonymous users still exist/)
    assert.equal(structure(), withDemo, 'a refused rollback must change nothing')

    assert.equal(file(REMOVE), '')
    assert.equal(sql('select count(*) from auth.users where is_anonymous'), '0')
    assert.equal(sql('select count(*) from auth.sessions s left join auth.users u on u.id=s.user_id where u.id is null'), '0')
    assert.notEqual((await stale.auth.refreshSession({ refresh_token: session.refresh_token })).error, null)

    assert.equal(file(ROLLBACK), '')
    assert.equal(structure(), baselineStructure, 'structure differs from before 027')
    assert.deepEqual(rows().filter((r) => !r.includes('@convert.test')), realRows, 'rollback changed data')
    assert.equal(sql(`select store_name from businesses where id='${demoBusiness}'`), 'Gulmohar Kirana (Demo)')
  })

  test('a removed visitor’s unexpired token reads and writes nothing after rollback', async () => {
    // Sign a visitor in while 027 is off would be a new user; instead re-apply
    // 027, take a token, remove the visitor, roll back and use that token.
    assert.equal(file(MIGRATION), '')
    const old = await visitor()
    const token = (await old.auth.getSession()).data.session!.access_token
    const uid = (await old.auth.getUser()).data.user!.id
    assert.equal(file(REMOVE), '')
    assert.equal(file(ROLLBACK), '')

    const stale = createClient(url, key, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    })
    const before_ = rows()
    for (const name of sql("select relname from pg_class where relnamespace='public'::regnamespace and relkind in ('r','v')").split('\n')) {
      if (name === 'inventory_units') continue // shared unit list, readable by any signed-in user
      const { data } = await stale.from(name).select('*')
      assert.deepEqual(data ?? [], [], name)
    }
    const shop = await stale.from('businesses').insert({
      owner_user_id: uid, store_name: 'Ghost', legal_name: 'Ghost', owner_name: 'Ghost',
      business_category: 'other', city: 'Pune', state: 'Maharashtra',
    })
    assert.notEqual(shop.error, null)
    const sale = await stale.rpc('record_sale', {
      p_business_id: realBusiness, p_idempotency_key: crypto.randomUUID(), p_payment_method: 'cash',
      p_items: [{ product_id: sql(`select id from products where business_id='${realBusiness}' limit 1`), quantity: 1 }],
    })
    assert.notEqual(sale.error, null)
    assert.deepEqual(rows(), before_)
    assert.equal(structure(), baselineStructure)

    const normal = await account('normal@real.test')
    const write = await normal.from('products').update({ recovery_tip: 'written after rollback' })
      .eq('business_id', realBusiness).select('id')
    assert.ok(write.data!.length > 0, write.error?.message)
  })
})
