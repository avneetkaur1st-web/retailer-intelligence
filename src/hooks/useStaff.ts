import { useCallback, useEffect, useState } from 'react'
import {
  fetchCompensationHistory,
  fetchEmployees,
  type StaffClient,
} from '../services/staffService.ts'
import type {
  CompensationRecord,
  EmployeeWithSalary,
  StaffResult,
} from '../types/staff.ts'
import { todayInIndia } from '../utils/staffValidation.ts'

interface LoadState<T> {
  readonly key: string
  readonly version: number
  readonly value: T | null
  readonly error: string | null
}

/**
 * Runs `load` for `key`, and again after reload(). Answers for an earlier key
 * or an earlier reload are dropped, so one business or employee can never show
 * another's data. The previous list stays visible while the same key reloads.
 */
export function useLoad<T>(key: string | null, load: (key: string) => Promise<StaffResult<T>>) {
  const [version, setVersion] = useState(0)
  const [state, setState] = useState<LoadState<T> | null>(null)

  useEffect(() => {
    if (key === null) return
    let cancelled = false
    void load(key).then((result) => {
      if (cancelled) return
      setState((previous) => ({
        key,
        version,
        // A failed reload keeps the last good data, so an open form (and its
        // retry key) survives a lost connection. The error is shown with it.
        value: result.ok ? result.value : previous?.key === key ? previous.value : null,
        error: result.ok ? null : result.error.message,
      }))
    })
    return () => {
      cancelled = true
    }
  }, [key, load, version])

  const reload = useCallback(() => setVersion((current) => current + 1), [])
  const current = state !== null && state.key === key ? state : null
  return {
    value: current?.value ?? null,
    error: current?.error ?? null,
    isLoading: key !== null && current?.version !== version,
    reload,
  }
}

const EMPTY_EMPLOYEES: readonly EmployeeWithSalary[] = []

export function useEmployees(client: StaffClient | null, businessId: string | null) {
  const load = useCallback(
    (id: string) => fetchEmployees(client, id, todayInIndia()),
    [client],
  )
  const { value, ...rest } = useLoad(businessId, load)
  return { ...rest, employees: value ?? EMPTY_EMPLOYEES, hasLoaded: value !== null }
}

export function useCompensationHistory(
  client: StaffClient | null,
  businessId: string,
  employeeId: string,
) {
  const load = useCallback(
    (id: string) => fetchCompensationHistory(client, businessId, id),
    [client, businessId],
  )
  const { value, ...rest } = useLoad<CompensationRecord[]>(employeeId, load)
  return { ...rest, records: value }
}
