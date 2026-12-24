export interface RequestKeys {
  /** The same details always get the same key, until `clear` is called. */
  keyFor(details: unknown): string
  /** Call after a confirmed save, so the next request counts as a new one. */
  clear(): void
}

/**
 * Idempotency keys for one form. Retrying identical details reuses their key, so
 * the database can recognise a request it already saved. Different details get
 * their own key; going back to earlier details gets the earlier key back.
 */
export function createRequestKeys(
  newKey: () => string = () => crypto.randomUUID(),
): RequestKeys {
  const keys = new Map<string, string>()
  return {
    keyFor(details) {
      const id = JSON.stringify(details)
      const existing = keys.get(id)
      if (existing !== undefined) return existing
      const key = newKey()
      keys.set(id, key)
      return key
    },
    clear() {
      keys.clear()
    },
  }
}
