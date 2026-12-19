export type CopilotLanguage = 'en' | 'hi'

export type CopilotRole = 'user' | 'assistant'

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
