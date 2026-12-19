import { useContext } from 'react'
import { BusinessContext } from '../context/businessStore.ts'
import type { BusinessContextValue } from '../types/business.ts'

export function useBusiness(): BusinessContextValue {
  const context = useContext(BusinessContext)
  if (!context) {
    throw new Error('useBusiness must be used within a BusinessProvider.')
  }
  return context
}

export function useOptionalBusiness(): BusinessContextValue | null {
  return useContext(BusinessContext)
}
