import type { SegmentedOption } from '../components/ui/SegmentedToggle.tsx'
import type {
  CopilotLanguage,
  CopilotMessage,
  CopilotPromptSuggestion,
} from '../types/copilot.ts'
import { formatIstClock } from '../utils/istTime.ts'

export const COPILOT_DEMO_NOTICE =
  'Store-Scoped Co-Pilot — Responses are generated locally from your active store’s verified sales and inventory records. No external AI API is connected.'

export const COPILOT_LANGUAGE_OPTIONS: readonly SegmentedOption<CopilotLanguage>[] = [
  { value: 'en', label: 'English' },
  { value: 'hi', label: 'हिन्दी (Hindi)' },
]

export const COPILOT_SUGGESTED_QUESTIONS: readonly CopilotPromptSuggestion[] = [
  {
    id: 'q-today-sales',
    textEn: 'How much did I sell today?',
    textHi: 'आज मेरी कुल बिक्री कितनी हुई?',
    tagEn: 'Today’s verified sales',
    tagHi: 'आज की बिक्री',
  },
  {
    id: 'q-profits-decreasing',
    textEn: 'Why are my profits decreasing?',
    textHi: 'मेरा मुनाफा क्यों घट रहा है?',
    tagEn: 'Profit & margin check',
    tagHi: 'मुनाफा और मार्जिन',
  },
  {
    id: 'q-dead-stock',
    textEn: 'Which products are becoming dead stock?',
    textHi: 'कौन से प्रोडक्ट डेड स्टॉक बन रहे हैं?',
    tagEn: '60+ days unsold',
    tagHi: '60+ दिन से बिना बिका',
  },
  {
    id: 'q-reorder',
    textEn: 'What should I reorder this week?',
    textHi: 'इस हफ्ते मुझे क्या रीऑर्डर करना चाहिए?',
    tagEn: 'Low-stock alerts',
    tagHi: 'कम स्टॉक अलर्ट',
  },
  {
    id: 'q-improve-margins',
    textEn: 'How can I improve my profit margins?',
    textHi: 'मैं अपना प्रॉफिट मार्जिन कैसे बढ़ाऊँ?',
    tagEn: 'Margin optimization',
    tagHi: 'मार्जिन सुधार सुझाव',
  },
  {
    id: 'q-best-selling',
    textEn: 'Show me my best-selling products.',
    textHi: 'मेरे सबसे ज्यादा बिकने वाले प्रोडक्ट दिखाएं।',
    tagEn: 'Units sold, last 30 days',
    tagHi: 'पिछले 30 दिन',
  },
  {
    id: 'q-locked-money',
    textEn: 'How much money is locked in unsold inventory?',
    textHi: 'बिना बिके स्टॉक में कितना पैसा फंसा है?',
    tagEn: 'Dead-stock capital',
    tagHi: 'फंसी हुई पूंजी',
  },
]

export const COPILOT_SIMULATED_VOICE_QUERY: Record<CopilotLanguage, string> = {
  en: 'Which products are becoming dead stock?',
  hi: 'इस हफ्ते मुझे क्या रीऑर्डर करना चाहिए?',
}

export function formatCurrentTimeLabel(): string {
  return formatIstClock()
}

export function createWelcomeMessage(
  language: CopilotLanguage,
  storeName?: string | null,
): CopilotMessage {
  const storeLabel = storeName?.trim() || 'your active store'
  if (language === 'hi') {
    const hiStore = storeName?.trim() || 'आपके सक्रिय स्टोर'
    return {
      id: `welcome-${Date.now()}`,
      role: 'assistant',
      language: 'hi',
      isDemoWelcome: true,
      timestampLabel: formatCurrentTimeLabel(),
      text: `नमस्ते! मैं ${hiStore} का AI Business Co-Pilot हूँ। मैं केवल आपके सक्रिय स्टोर की सत्यापित बिक्री और इन्वेंटरी डेटा के आधार पर उत्तर देता हूँ।`,
      bullets: [
        'आज की बिक्री, डेड स्टॉक, कम स्टॉक रीऑर्डर, या प्रोडक्ट मार्जिन के बारे में पूछें।',
        'यदि कोई डेटा उपलब्ध नहीं है, तो मैं अनुमानित आंकड़े नहीं बनाऊँगा।',
      ],
    }
  }

  return {
    id: `welcome-${Date.now()}`,
    role: 'assistant',
    language: 'en',
    isDemoWelcome: true,
    timestampLabel: formatCurrentTimeLabel(),
    text: `Hello! I am the AI Business Co-Pilot for ${storeLabel}. I answer questions strictly from your active store’s verified sales and inventory records.`,
    bullets: [
      'Ask about sales and gross profit for any date, best sellers, dead-stock aging, low-stock reorders, or SKU profit margins.',
      'If data is unavailable for your store, I will report that honestly without inventing figures.',
    ],
  }
}
