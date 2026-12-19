import { useCallback, useEffect, useRef, useState } from 'react'
import type { StaffResult } from '../types/staff.ts'

interface RequestState<T> {
  readonly value: T | null
  readonly error: string | null
  readonly isLoading: boolean
}

/**
 * Runs one request at a time on demand. Only the newest request may answer, so
 * a slow report can never replace the one asked for after it.
 */
export function useLatestRequest<T>() {
  const [state, setState] = useState<RequestState<T>>({ value: null, error: null, isLoading: false })
  const generation = useRef(0)
  useEffect(() => () => { generation.current += 1 }, [])

  const run = useCallback(async (request: () => Promise<StaffResult<T>>) => {
    const own = ++generation.current
    setState({ value: null, error: null, isLoading: true })
    let next: RequestState<T>
    try {
      const result = await request()
      next = result.ok
        ? { value: result.value, error: null, isLoading: false }
        : { value: null, error: result.error.message, isLoading: false }
    } catch {
      next = { value: null, error: 'The report could not be created. Try again.', isLoading: false }
    }
    if (generation.current === own) setState(next)
  }, [])

  const clear = useCallback(() => {
    generation.current += 1
    setState({ value: null, error: null, isLoading: false })
  }, [])

  return { ...state, run, clear }
}
