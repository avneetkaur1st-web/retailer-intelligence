// One click into the public demo: a fresh anonymous session per tab. There is no
// password or secret involved; the database decides what the session may read.

export interface DemoClient {
  auth: {
    getSession(): Promise<{ data: { session: { user: { is_anonymous?: boolean } } | null } }>
    signInAnonymously(options: {
      options: { data: Record<string, string> }
    }): Promise<{ error: { status?: number } | null }>
    signOut(options: { scope: 'local' }): Promise<unknown>
  }
  from(table: 'businesses'): {
    select(columns: 'id'): {
      limit(count: number): PromiseLike<{ data: unknown[] | null; error: unknown }>
    }
  }
}

export const DEMO_BUSY_MESSAGE =
  'Too many demo visits from your network just now. Please try again later.'
export const DEMO_FAILED_MESSAGE = 'The demo could not be opened. Please try again.'

async function seesDemoBusiness(client: DemoClient): Promise<boolean> {
  const { data, error } = await client.from('businesses').select('id').limit(2)
  return !error && data?.length === 1
}

/** Makes sure the client holds a working demo session, or throws a readable error. */
export async function openDemoSession(client: DemoClient): Promise<void> {
  const { data } = await client.auth.getSession()
  if (data.session) {
    if (data.session.user.is_anonymous && (await seesDemoBusiness(client))) return
    await client.auth.signOut({ scope: 'local' })
  }

  const { error } = await client.auth.signInAnonymously({
    options: {
      data: { role: 'retailer', full_name: 'Demo Visitor', organization_name: 'Demo account' },
    },
  })
  if (error) throw new Error(error.status === 429 ? DEMO_BUSY_MESSAGE : DEMO_FAILED_MESSAGE)

  if (!(await seesDemoBusiness(client))) {
    await client.auth.signOut({ scope: 'local' })
    throw new Error(DEMO_FAILED_MESSAGE)
  }
}
