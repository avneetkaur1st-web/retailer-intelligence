import type { InventoryThresholds, ProductRecord } from './inventory.ts'

export type CopilotLanguage = 'en' | 'hi'

export type CopilotRole = 'user' | 'assistant'

export interface CopilotLiveSalesSummary {
  readonly istDate: string
  readonly saleCount: number
  readonly totalRevenuePaise: bigint
  readonly paidAmountPaise: bigint
  readonly creditAmountPaise: bigint
  readonly grossProfitPaise: bigint
}

export interface CopilotLiveContext {
  readonly businessId: string | null
  readonly storeName: string | null
  readonly todaySalesStatus: 'idle' | 'loading' | 'ready' | 'unavailable'
  readonly todaySales: CopilotLiveSalesSummary | null
  readonly todaySalesError?: string | null
  readonly products: readonly ProductRecord[] | null
  readonly thresholds?: InventoryThresholds
}

export interface CopilotMetricCard {
  label: string
  value: string
  tone?: 'default' | 'accent' | 'success' | 'warning' | 'error'
}

export interface CopilotActionLink {
  label: string
  to: string
}

export interface CopilotMessage {
  id: string
  role: CopilotRole
  language: CopilotLanguage
  text: string
  bullets?: readonly string[]
  metrics?: readonly CopilotMetricCard[]
  actionLink?: CopilotActionLink
  timestampLabel: string
  isDemoWelcome?: boolean
}

export interface CopilotPromptSuggestion {
  id: string
  textEn: string
  textHi: string
  tagEn: string
  tagHi: string
}

export type VoiceRecognitionStatus =
  | 'idle'
  | 'listening'
  | 'unsupported'
  | 'permission-denied'
  | 'error'
