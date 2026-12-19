import type { SegmentedOption } from '../components/ui/SegmentedToggle.tsx'
import type {
  CopilotLanguage,
  CopilotMessage,
  CopilotPromptSuggestion,
} from '../types/copilot.ts'

export const COPILOT_DEMO_NOTICE =
  'Simulated AI Demo — Responses are generated locally from fictional Shree Ganesh Supermart dashboard and inventory demo data. No Gemini or external AI API is connected.'

export const COPILOT_LANGUAGE_OPTIONS: readonly SegmentedOption<CopilotLanguage>[] = [
  { value: 'en', label: 'English' },
  { value: 'hi', label: 'हिन्दी (Hindi)' },
]

export const COPILOT_SUGGESTED_QUESTIONS: readonly CopilotPromptSuggestion[] = [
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
    tagEn: 'Data availability check',
    tagHi: 'बिक्री डेटा जांच',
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
  return new Date().toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function createWelcomeMessage(language: CopilotLanguage): CopilotMessage {
  if (language === 'hi') {
    return {
      id: `welcome-${Date.now()}`,
      role: 'assistant',
      language: 'hi',
      isDemoWelcome: true,
      timestampLabel: formatCurrentTimeLabel(),
      text: 'नमस्ते! मैं Shree Ganesh Supermart का AI Business Co-Pilot (Simulated Demo) हूँ। मैं केवल आपके डेमो डैशबोर्ड और 10-SKU इन्वेंटरी डेटा के आधार पर उत्तर देता हूँ।',
      bullets: [
        'डैशबोर्ड सारांश: मासिक बिक्री ₹14,82,400 (+18.4%) और शुद्ध लाभ ₹3,18,720 (21.5% मार्जिन)।',
        'इन्वेंटरी टेबल: 10 ट्रैक किए गए डेमो SKUs, जिनमें कम स्टॉक और 60+ दिन बिना बिके उत्पाद शामिल हैं।',
      ],
    }
  }

  return {
    id: `welcome-${Date.now()}`,
    role: 'assistant',
    language: 'en',
    isDemoWelcome: true,
    timestampLabel: formatCurrentTimeLabel(),
    text: 'Hello! I am the AI Business Co-Pilot (Simulated Demo) for Shree Ganesh Supermart. I answer questions strictly from your demo dashboard summary and 10-SKU inventory dataset.',
    bullets: [
      'Dashboard summary: ₹14,82,400 monthly revenue (+18.4%) and ₹3,18,720 net profit (21.5% margin).',
      'Inventory ledger: 10 tracked demo SKUs with unit cost, selling price, reorder thresholds, and 60+ day dead-stock aging.',
    ],
  }
}
