import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchOperatingExpenses } from '../services/operatingExpenseService.ts'
import type { StaffClient } from '../services/staffService.ts'
import type { OperatingExpense } from '../types/operatingExpenses.ts'

export function useOperatingExpenses(client: StaffClient | null, businessId: string) {
  const [expenses, setExpenses] = useState<OperatingExpense[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const requestRef = useRef(0)

  const load = useCallback(() => {
    const reqId = ++requestRef.current
    return fetchOperatingExpenses(client, businessId).then((res) => {
      if (reqId !== requestRef.current) return
      if (res.ok) {
        setExpenses(res.value)
        setError(null)
      } else {
        setError(res.error.message)
      }
      setLoading(false)
    })
  }, [client, businessId])

  // `loading` starts as true, and the page is mounted once per business.
  useEffect(() => {
    void load()
  }, [load])

  const reload = useCallback(() => {
    setLoading(true)
    return load()
  }, [load])

  return { expenses, loading, error, reload }
}
