import { createContext } from 'react'
import type { BusinessContextValue } from '../types/business.ts'

export const BusinessContext = createContext<BusinessContextValue | null>(null)
