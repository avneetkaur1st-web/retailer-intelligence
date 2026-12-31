import { createDemoClient, supabase } from '../lib/supabase.ts'
import { markDemoTab, newDemoStorageKey, readDemoStorageKey } from './demoMode.ts'
import { DEMO_FAILED_MESSAGE, openDemoSession } from './enterDemo.ts'

/** Full page loads, so the shared client is rebuilt for the new kind of tab. */
export async function startDemo(): Promise<void> {
  const existing = readDemoStorageKey()
  const key = existing ?? newDemoStorageKey()
  // In a demo tab the shared client already uses this key.
  const client = existing ? supabase : createDemoClient(key)
  if (!client) throw new Error(DEMO_FAILED_MESSAGE)

  await openDemoSession(client)
  markDemoTab(key)
  window.location.assign('/dashboard')
}
