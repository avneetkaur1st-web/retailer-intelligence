import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { readDemoStorageKey } from '../demo/demoMode.ts'

interface SupabaseEnvConfig {
  readonly url: string
  readonly anonKey: string
}

function readRequiredEnvString(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
  } catch {
    return false
  }
}

function validateSupabaseEnv(): {
  config: SupabaseEnvConfig | null
  error: string | null
} {
  const env = import.meta.env as Record<string, unknown>
  const url = readRequiredEnvString(env.VITE_SUPABASE_URL)
  const anonKey =
    readRequiredEnvString(env.VITE_SUPABASE_ANON_KEY) ??
    readRequiredEnvString(env.VITE_SUPABASE_PUBLISHABLE_KEY)

  const missingKeys: string[] = []
  if (!url) missingKeys.push('VITE_SUPABASE_URL')
  if (!anonKey) {
    missingKeys.push(
      'VITE_SUPABASE_ANON_KEY (or VITE_SUPABASE_PUBLISHABLE_KEY)',
    )
  }

  if (missingKeys.length > 0) {
    return {
      config: null,
      error: `Missing required Supabase environment variable(s): ${missingKeys.join(', ')}. Configure them in your deployment environment or .env.local and rebuild.`,
    }
  }

  if (url && !isValidHttpUrl(url)) {
    return {
      config: null,
      error:
        'Invalid VITE_SUPABASE_URL configuration. Expected a valid http:// or https:// Supabase project URL.',
    }
  }

  if (!url || !anonKey) {
    return {
      config: null,
      error:
        'Supabase configuration could not be validated. Check VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in .env.local.',
    }
  }

  return {
    config: { url, anonKey },
    error: null,
  }
}

const envValidation = validateSupabaseEnv()

export const supabaseConfigError: string | null = envValidation.error

export const isSupabaseConfigured: boolean = envValidation.config !== null

/** A client whose anonymous session lives only in this tab. */
export function createDemoClient(storageKey: string): SupabaseClient | null {
  if (!envValidation.config) return null
  return createClient(envValidation.config.url, envValidation.config.anonKey, {
    auth: {
      storageKey,
      storage: window.sessionStorage,
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
      flowType: 'pkce',
    },
  })
}

function createAppClient(): SupabaseClient | null {
  if (!envValidation.config) return null
  const demoStorageKey = readDemoStorageKey()
  if (demoStorageKey) return createDemoClient(demoStorageKey)
  return createClient(envValidation.config.url, envValidation.config.anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      flowType: 'pkce',
    },
  })
}

export const supabase: SupabaseClient | null = createAppClient()

/**
 * Returns the initialized Supabase client or throws an explicit configuration
 * error if VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY is missing/invalid.
 */
export function getSupabaseClient(): SupabaseClient {
  if (!supabase) {
    throw new Error(
      supabaseConfigError ??
        'Supabase client is not initialized. Check .env.local configuration.',
    )
  }
  return supabase
}
