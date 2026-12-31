import { supabase } from '../lib/supabase.ts'
import { clearAllSessionState } from '../utils/sessionState.ts'
import { clearDemoTab } from './demoMode.ts'
import { createDemoExit } from './exitController.ts'

/** Ends this visitor's session only; other visitors and logins are untouched. */
export const demoExit = createDemoExit({
  signOut: async () => supabase?.auth.signOut({ scope: 'local' }),
  clear: () => {
    clearAllSessionState()
    clearDemoTab()
  },
  navigate: (destination) => {
    // Going Back must not revive a page that has stopped routing.
    window.addEventListener('pageshow', (event) => {
      if (event.persisted) window.location.reload()
    })
    window.location.replace(destination)
  },
})

export function exitDemo(destination = '/'): Promise<void> {
  return demoExit.exit(destination)
}
