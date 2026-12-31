import '../fixtures/tsxLoader.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, describe, it } from 'node:test'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import {
  clearDemoTab,
  isDemoTab,
  markDemoTab,
  newDemoStorageKey,
  readDemoStorageKey,
} from '../../src/demo/demoMode.ts'
import {
  DEMO_BUSY_MESSAGE,
  DEMO_FAILED_MESSAGE,
  openDemoSession,
  type DemoClient,
} from '../../src/demo/enterDemo.ts'
import { createDemoExit, demoLeaveDestination } from '../../src/demo/exitController.ts'
import { executeSafeSignOut } from '../../src/context/authHelpers.ts'

const { Button } = await import('../../src/components/ui/Button.tsx')
const { SeeDemoButton } = await import('../../src/demo/SeeDemoButton.tsx')

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')

function memoryStore() {
  const map = new Map<string, string>()
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  }
}

function fakeClient(options: {
  session?: { is_anonymous?: boolean } | null
  visible?: number | number[]
  signInStatus?: number
}) {
  const calls: string[] = []
  const visible = Array.isArray(options.visible) ? [...options.visible] : [options.visible ?? 1]
  const client: DemoClient = {
    auth: {
      getSession: async () => ({
        data: { session: options.session ? { user: options.session } : null },
      }),
      signInAnonymously: async (input) => {
        calls.push(`signIn:${input.options.data.role}`)
        return { error: options.signInStatus ? { status: options.signInStatus } : null }
      },
      signOut: async (input) => void calls.push(`signOut:${input.scope}`),
    },
    from: () => ({
      select: () => ({
        limit: async () => {
          const count = visible.length > 1 ? visible.shift()! : visible[0]
          return { data: Array.from({ length: count }, () => ({})), error: null }
        },
      }),
    }),
  }
  return { client, calls }
}

afterEach(() => {
  delete (globalThis as { window?: unknown }).window
})

function asDemoTab() {
  const store = memoryStore()
  ;(globalThis as { window?: unknown }).window = { sessionStorage: store }
  markDemoTab(newDemoStorageKey(), store)
}

describe('demo tab marker', () => {
  it('is off by default and ignores unexpected values', () => {
    const store = memoryStore()
    assert.equal(isDemoTab(store), false)
    store.setItem('ri.demo.storageKey', 'sb-project-auth-token')
    assert.equal(readDemoStorageKey(store), null)
  })

  it('gives every visit its own key and removes the session on the way out', () => {
    const store = memoryStore()
    const key = newDemoStorageKey()
    assert.notEqual(key, newDemoStorageKey())
    markDemoTab(key, store)
    store.setItem(key, 'token')
    store.setItem('unrelated', 'kept')
    assert.equal(isDemoTab(store), true)
    clearDemoTab(store)
    assert.deepEqual([...store.map.keys()], ['unrelated'])
  })
})

describe('opening a demo session', () => {
  it('signs in anonymously as a retailer and keeps the session', async () => {
    const { client, calls } = fakeClient({})
    await openDemoSession(client)
    assert.deepEqual(calls, ['signIn:retailer'])
  })

  it('reuses a working session in the same tab', async () => {
    const { client, calls } = fakeClient({ session: { is_anonymous: true } })
    await openDemoSession(client)
    assert.deepEqual(calls, [])
  })

  it('replaces a session that is no longer anonymous', async () => {
    const { client, calls } = fakeClient({ session: { is_anonymous: false } })
    await openDemoSession(client)
    assert.deepEqual(calls, ['signOut:local', 'signIn:retailer'])
  })

  it('explains a rate limit', async () => {
    const { client } = fakeClient({ signInStatus: 429 })
    await assert.rejects(openDemoSession(client), { message: DEMO_BUSY_MESSAGE })
  })

  for (const visible of [0, 2]) {
    it(`signs out again if ${visible} businesses are visible`, async () => {
      const { client, calls } = fakeClient({ visible })
      await assert.rejects(openDemoSession(client), { message: DEMO_FAILED_MESSAGE })
      assert.deepEqual(calls, ['signIn:retailer', 'signOut:local'])
    })
  }
})

describe('leaving the demo', () => {
  function recorder(signOut: () => Promise<unknown> = async () => {}) {
    const calls: string[] = []
    const demoExit = createDemoExit({
      signOut: () => (calls.push('signOut'), signOut()),
      clear: () => void calls.push('clear'),
      navigate: (to) => void calls.push(`go:${to}`),
      timeoutMs: 10,
    })
    return { demoExit, calls }
  }

  it('leaves once: repeated clicks and later redirects are ignored', async () => {
    const { demoExit, calls } = recorder()
    await Promise.all([demoExit.exit(), demoExit.exit(), demoExit.exit('/auth?mode=login')])
    await demoExit.exit('/auth?mode=login')
    assert.deepEqual(calls, ['signOut', 'clear', 'go:/'])
  })

  it('stops routing before the session ends', async () => {
    const seen: boolean[] = []
    const { demoExit } = recorder(async () => void seen.push(demoExit.isExiting()))
    let notified = false
    demoExit.subscribe(() => (notified = true))
    const done = demoExit.exit()
    assert.equal(notified, true)
    await done
    assert.deepEqual(seen, [true])
  })

  for (const [name, signOut] of [
    ['fails', async () => Promise.reject(new Error('offline'))],
    ['never answers', () => new Promise(() => {})],
  ] as const) {
    it(`still clears and leaves when sign-out ${name}`, async () => {
      const { demoExit, calls } = recorder(signOut)
      await demoExit.exit()
      assert.deepEqual(calls, ['signOut', 'clear', 'go:/'])
    })
  }

  const at = (pathname: string, isAnonymous: boolean | null, state: unknown = null) =>
    demoLeaveDestination({ pathname, search: '?mode=login', state, isAnonymous })

  it('goes home, not to login, when the session ends under a protected page', () => {
    assert.equal(at('/auth', null, { from: '/dashboard' }), '/')
  })

  it('follows a deliberate link to the sign-in pages', () => {
    assert.equal(at('/auth', true), '/auth?mode=login')
  })

  it('leaves when the visitor stops being anonymous, and otherwise stays', () => {
    assert.equal(at('/dashboard', false), '/')
    assert.equal(at('/dashboard', true), null)
    assert.equal(at('/', null), null)
  })
})

describe('sign-out scope', () => {
  async function scopeUsed() {
    let seen: unknown = 'not called'
    await executeSafeSignOut(
      { auth: { signOut: async (input) => ((seen = input), { error: null }) } },
      { onSuccess: () => {}, onError: () => {} },
    )
    return seen
  }

  it('is unchanged for normal accounts', async () => {
    assert.equal(await scopeUsed(), undefined)
  })

  it('is limited to this session in the demo', async () => {
    asDemoTab()
    assert.deepEqual(await scopeUsed(), { scope: 'local' })
  })
})

describe('read-only interface', () => {
  const write = () => renderToStaticMarkup(h(Button, { writeAction: true }, 'Save'))

  it('leaves write buttons alone outside the demo', () => {
    assert.doesNotMatch(write(), /disabled=""/)
  })

  it('switches write buttons off in the demo, and only those', () => {
    asDemoTab()
    assert.match(write(), /disabled=""[^>]*title="Not available in the read-only demo"/)
    assert.doesNotMatch(renderToStaticMarkup(h(Button, null, 'View')), /disabled=""/)
  })

  it('offers the demo as a button and never carries credentials', () => {
    const html = renderToStaticMarkup(
      h(MemoryRouter, null, h(SeeDemoButton, { className: 'cta' })),
    )
    assert.match(html, /<button type="button" class="cta">See the demo<\/button>/)
    const source = ['demoActions.ts', 'exitDemo.ts', 'exitController.ts', 'enterDemo.ts', 'demoMode.ts', 'SeeDemoButton.tsx']
      .map((file) => read(`src/demo/${file}`))
      .join('\n')
    assert.doesNotMatch(source, /signInWithPassword|password:|service_role|eyJ[A-Za-z0-9_-]{20}/)
  })
})
