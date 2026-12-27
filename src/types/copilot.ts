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

export interface CopilotProductSales {
  readonly productId: string
  /** Billed value and cost of the units sold; null when a line did not carry them. */
  readonly revenuePaise: bigint | null
  readonly costPaise: bigint | null
  readonly productName: string
  readonly unitLabel: string
  readonly quantityMilli: bigint
}

/** Sales of the exact India dates a question asked about. */
export type CopilotPeriodSales =
  | {
      readonly fromDate: string
      readonly toDate: string
      readonly status: 'ready'
      readonly saleCount: number
      readonly totalRevenuePaise: bigint
      readonly paidAmountPaise: bigint
      readonly creditAmountPaise: bigint
      readonly grossProfitPaise: bigint
      /** Units sold per product, most first; null when not requested. */
      readonly products: readonly CopilotProductSales[] | null
    }
  | { readonly fromDate: string; readonly toDate: string; readonly status: 'unavailable'; readonly error: string }

export interface CopilotLiveContext {
  readonly businessId: string | null
  readonly storeName: string | null
  readonly todaySalesStatus: 'idle' | 'loading' | 'ready' | 'unavailable'
  readonly todaySales: CopilotLiveSalesSummary | null
  readonly todaySalesError?: string | null
  readonly products: readonly ProductRecord[] | null
  readonly thresholds?: InventoryThresholds
  readonly periodSales?: CopilotPeriodSales | null
  /** The second period of a two-period question. */
  readonly comparisonSales?: CopilotPeriodSales | null
  /** India date used to read relative dates; defaults to the current one. */
  readonly todayIst?: string
}

export interface CopilotMetricCard {
  label: string
  value: string
  tone?: 'default' | 'accent' | 'success' | 'warning' | 'error'
}

export interface CopilotActionLink {
  label: string
  to: string
  /** Query string, e.g. the dates Sales History should open on. */
  search?: string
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
