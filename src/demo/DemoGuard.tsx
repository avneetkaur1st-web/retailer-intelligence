import { useEffect, useSyncExternalStore, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth.ts'
import { demoExit, exitDemo } from './exitDemo.ts'
import { demoLeaveDestination } from './exitController.ts'
import { isDemoTab } from './demoMode.ts'

/** Leaves the demo when a demo tab heads for the sign-in pages or stops being anonymous. */
export function DemoGuard({ children }: { children: ReactNode }) {
  const location = useLocation()
  const { session } = useAuth()
  const exiting = useSyncExternalStore(demoExit.subscribe, demoExit.isExiting)
  const destination = isDemoTab()
    ? demoLeaveDestination({
        pathname: location.pathname,
        search: location.search,
        state: location.state,
        isAnonymous: session ? session.user.is_anonymous === true : null,
      })
    : null

  useEffect(() => {
    if (destination) void exitDemo(destination)
  }, [destination])

  // While leaving, no route may render: it would redirect to the login page.
  return exiting || destination ? null : <>{children}</>
}
