// Which kind of tab is this? A demo tab keeps its own anonymous session in
// sessionStorage, under a key no other tab uses, so it never replaces (or is
// replaced by) a normal login. The mode is fixed until the page is reloaded.

const MARKER = 'ri.demo.storageKey'
const KEY_PREFIX = 'ri-demo-auth-'

export const DEMO_DISABLED_HINT = 'Not available in the read-only demo'

export interface DemoStore {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

function tabStore(): DemoStore | null {
  try {
    return typeof window === 'undefined' ? null : (window.sessionStorage ?? null)
  } catch {
    return null
  }
}

export function readDemoStorageKey(store: DemoStore | null = tabStore()): string | null {
  try {
    const key = store?.getItem(MARKER) ?? null
    return key?.startsWith(KEY_PREFIX) ? key : null
  } catch {
    return null
  }
}

export function isDemoTab(store: DemoStore | null = tabStore()): boolean {
  return readDemoStorageKey(store) !== null
}

// A key per tab also keeps supabase-js from sharing sign-in events between tabs.
export function newDemoStorageKey(): string {
  return KEY_PREFIX + crypto.randomUUID()
}

export function markDemoTab(key: string, store: DemoStore | null = tabStore()): void {
  store?.setItem(MARKER, key)
}

export function clearDemoTab(store: DemoStore | null = tabStore()): void {
  try {
    const key = readDemoStorageKey(store)
    if (key) {
      store?.removeItem(key)
      store?.removeItem(`${key}-code-verifier`)
    }
    store?.removeItem(MARKER)
  } catch {
    // Blocked storage: there is nothing to clear.
  }
}
