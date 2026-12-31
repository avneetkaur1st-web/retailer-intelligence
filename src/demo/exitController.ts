// The only way out of a demo tab. Ending the session makes the protected routes
// want to redirect to the login page, so the first exit wins and the app stops
// routing until the browser has left.

export interface DemoExitDeps {
  signOut(): Promise<unknown>
  /** Removes this tab's demo session and state. */
  clear(): void
  navigate(destination: string): void
  /** How long to wait for the server before leaving anyway. */
  timeoutMs?: number
}

export function createDemoExit(deps: DemoExitDeps) {
  const listeners = new Set<() => void>()
  let leaving: Promise<void> | null = null

  async function leave(destination: string) {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        deps.signOut(),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, deps.timeoutMs ?? 3000)
        }),
      ])
    } catch {
      // Offline: the stored session is removed below anyway.
    }
    clearTimeout(timer)
    deps.clear()
    deps.navigate(destination)
  }

  return {
    exit(destination = '/'): Promise<void> {
      if (!leaving) {
        // Set before signing out, so nothing redirects in response to it.
        leaving = Promise.resolve().then(() => leave(destination))
        listeners.forEach((listener) => listener())
      }
      return leaving
    },
    isExiting: () => leaving !== null,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
}

/**
 * Where a demo tab must go instead of showing the current page, or null to stay.
 * A link to sign in is followed; a redirect there because the session ended
 * (protected routes pass `from`) goes to the landing page.
 */
export function demoLeaveDestination(input: {
  pathname: string
  search: string
  state: unknown
  /** null while there is no session. */
  isAnonymous: boolean | null
}): string | null {
  if (input.pathname.startsWith('/auth')) {
    const from = (input.state as { from?: unknown } | null)?.from
    return from ? '/' : `${input.pathname}${input.search}`
  }
  return input.isAnonymous === false ? '/' : null
}
