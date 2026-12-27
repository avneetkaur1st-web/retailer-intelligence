// Small tab-scoped state that must survive a reload or Back: the POS cart and the
// Co-Pilot conversation. Everything lives in sessionStorage (gone when the tab
// closes), is tagged with the user and business that wrote it, and is dropped on
// sign-out or when a different user or business asks for it.

export const SESSION_STATE_PREFIX = 'ri.session.'

export interface SessionStore {
  readonly length: number
  key(index: number): string | null
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export function defaultSessionStore(): SessionStore | null {
  try {
    return typeof window === 'undefined' ? null : (window.sessionStorage ?? null)
  } catch {
    return null
  }
}

/** Returns the saved value only when it was written for the same owner. */
export function readSessionState(
  name: string,
  owner: string,
  store: SessionStore | null = defaultSessionStore(),
): unknown {
  if (!store || !owner) return null
  try {
    const raw = store.getItem(SESSION_STATE_PREFIX + name)
    if (raw === null) return null
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return null
    const record = parsed as { owner?: unknown; value?: unknown }
    if (record.owner !== owner) {
      store.removeItem(SESSION_STATE_PREFIX + name)
      return null
    }
    return record.value ?? null
  } catch {
    return null
  }
}

export function writeSessionState(
  name: string,
  owner: string,
  value: unknown,
  store: SessionStore | null = defaultSessionStore(),
): void {
  if (!store || !owner) return
  try {
    store.setItem(SESSION_STATE_PREFIX + name, JSON.stringify({ owner, value }))
  } catch {
    // Full or blocked storage: the page still works, it just will not restore.
  }
}

export function removeSessionState(name: string, store: SessionStore | null = defaultSessionStore()): void {
  try {
    store?.removeItem(SESSION_STATE_PREFIX + name)
  } catch {
    // Nothing to do when storage is blocked.
  }
}

/** Called on sign-out. */
export function clearAllSessionState(store: SessionStore | null = defaultSessionStore()): void {
  if (!store) return
  try {
    const keys: string[] = []
    for (let index = 0; index < store.length; index += 1) {
      const key = store.key(index)
      if (key?.startsWith(SESSION_STATE_PREFIX)) keys.push(key)
    }
    for (const key of keys) store.removeItem(key)
  } catch {
    // Nothing to do when storage is blocked.
  }
}
