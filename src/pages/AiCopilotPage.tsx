import { Mic, MicOff } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  ChatMessageBubble,
  TypingIndicatorBubble,
} from '../components/copilot/ChatMessageBubble.tsx'
import { Button } from '../components/ui/Button.tsx'
import { Modal } from '../components/ui/Modal.tsx'
import { SegmentedToggle } from '../components/ui/SegmentedToggle.tsx'
import { StatusBanner } from '../components/ui/StatusBanner.tsx'
import {
  COPILOT_DEMO_NOTICE,
  COPILOT_LANGUAGE_OPTIONS,
  COPILOT_SIMULATED_VOICE_QUERY,
  COPILOT_SUGGESTED_QUESTIONS,
  createWelcomeMessage,
  formatCurrentTimeLabel,
} from '../data/copilotData.ts'
import { useBusiness } from '../hooks/useBusiness.ts'
import { useBusinessInventory } from '../hooks/useBusinessInventory.ts'
import { useVoiceRecognition } from '../hooks/useVoiceRecognition.ts'
import { supabase } from '../lib/supabase.ts'
import { asSalesAnalyticsClient, dayRange, loadSalesAnalytics } from '../services/salesAnalyticsService.ts'
import type {
  CopilotLanguage,
  CopilotLiveContext,
  CopilotLiveSalesSummary,
  CopilotMessage,
} from '../types/copilot.ts'
import { getIstDateString, IST_UTC_OFFSET } from '../utils/dashboardSalesPeriod.ts'
import { generateCopilotReply } from '../utils/copilotEngine.ts'

function createUserMessageId(): string {
  return `user-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
}

export function AiCopilotPage() {
  const { business } = useBusiness()
  const { products } = useBusinessInventory()
  const businessId = business?.id ?? null
  const storeName = business?.storeName ?? null
  const thresholds = useMemo(
    () =>
      business
        ? {
            defaultReorderThreshold: business.defaultReorderThreshold,
            deadStockMinDaysUnsold: business.deadStockMinDays,
            healthyBarMaxMultiplier: business.healthyBarMultiplier,
          }
        : undefined,
    [business],
  )

  return (
    <AiCopilotSession
      key={businessId ?? 'none'}
      businessId={businessId}
      storeName={storeName}
      products={products}
      thresholds={thresholds}
    />
  )
}

interface AiCopilotSessionProps {
  readonly businessId: string | null
  readonly storeName: string | null
  readonly products: CopilotLiveContext['products']
  readonly thresholds: CopilotLiveContext['thresholds']
}

function AiCopilotSession({
  businessId,
  storeName,
  products,
  thresholds,
}: AiCopilotSessionProps) {
  const inputId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const threadRef = useRef<HTMLDivElement>(null)
  const isReplyingRef = useRef(false)
  const shouldAutoScrollRef = useRef(false)
  const replyTimerRef = useRef<number | null>(null)

  const [language, setLanguage] = useState<CopilotLanguage>('en')
  const [messages, setMessages] = useState<CopilotMessage[]>(() => [
    createWelcomeMessage('en', storeName),
  ])
  const [inputText, setInputText] = useState('')
  const [isReplying, setIsReplying] = useState(false)
  const [isClearModalOpen, setIsClearModalOpen] = useState(false)
  const [simulatedVoiceNotice, setSimulatedVoiceNotice] = useState<string | null>(
    null,
  )
  const salesClient = asSalesAnalyticsClient(supabase)
  const [todaySalesState, setTodaySalesState] = useState<{
    status: CopilotLiveContext['todaySalesStatus']
    summary: CopilotLiveSalesSummary | null
    error: string | null
  }>(() => ({
    status: businessId && salesClient ? 'loading' : 'unavailable',
    summary: null,
    error: null,
  }))

  useEffect(() => {
    if (!businessId || !salesClient) {
      return
    }
    let cancelled = false
    const istDate = getIstDateString()
    const range = dayRange(istDate, 1, IST_UTC_OFFSET)
    if (!range) {
      return
    }
    void loadSalesAnalytics(salesClient, businessId, range, {
      isCancelled: () => cancelled,
    }).then((result) => {
      if (cancelled) return
      if (result.status === 'complete') {
        setTodaySalesState({
          status: 'ready',
          summary: {
            istDate,
            saleCount: result.summary.saleCount,
            totalRevenuePaise: result.summary.revenuePaise,
            paidAmountPaise: result.summary.collectedPaise,
            creditAmountPaise: result.summary.unpaidKhataPaise,
            grossProfitPaise: result.summary.grossProfitPaise,
          },
          error: null,
        })
      } else {
        setTodaySalesState({
          status: 'unavailable',
          summary: null,
          error: result.error,
        })
      }
    })
    return () => {
      cancelled = true
    }
  }, [businessId, salesClient])

  const liveContext = useMemo<CopilotLiveContext>(
    () => ({
      businessId,
      storeName,
      todaySalesStatus: businessId && salesClient ? todaySalesState.status : 'unavailable',
      todaySales: todaySalesState.summary,
      todaySalesError: todaySalesState.error,
      products,
      thresholds,
    }),
    [businessId, salesClient, storeName, todaySalesState, products, thresholds],
  )
  const liveContextRef = useRef(liveContext)
  useEffect(() => {
    liveContextRef.current = liveContext
  }, [liveContext])

  const {
    isSupported: isVoiceSupported,
    status: voiceStatus,
    statusDetail: voiceStatusDetail,
    toggleVoiceInput,
  } = useVoiceRecognition({
    language,
    onTranscript: (transcript) => {
      setSimulatedVoiceNotice(null)
      setInputText(transcript)
      inputRef.current?.focus()
    },
  })

  useEffect(() => {
    return () => {
      if (replyTimerRef.current !== null) {
        window.clearTimeout(replyTimerRef.current)
      }
    }
  }, [])

  useEffect(() => {
    if (!shouldAutoScrollRef.current || !threadRef.current) return
    threadRef.current.scrollTo({
      top: threadRef.current.scrollHeight,
      behavior: 'smooth',
    })
  }, [messages, isReplying])

  const hasConversationTurns = messages.some((m) => m.role === 'user')

  const submitQuestion = (rawQuery: string) => {
    const trimmed = rawQuery.trim()
    if (!trimmed || isReplyingRef.current) return

    isReplyingRef.current = true
    shouldAutoScrollRef.current = true
    setIsReplying(true)
    setSimulatedVoiceNotice(null)

    const userMessage: CopilotMessage = {
      id: createUserMessageId(),
      role: 'user',
      language,
      text: trimmed,
      timestampLabel: formatCurrentTimeLabel(),
    }

    setMessages((prev) => [...prev, userMessage])
    setInputText('')

    const activeLang = language
    replyTimerRef.current = window.setTimeout(() => {
      const aiReply = generateCopilotReply(trimmed, activeLang, liveContextRef.current)
      setMessages((prev) => [...prev, aiReply])
      isReplyingRef.current = false
      setIsReplying(false)
      replyTimerRef.current = null
    }, 520)
  }

  const handleFormSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    submitQuestion(inputText)
  }

  const handleConfirmClearChat = () => {
    if (replyTimerRef.current !== null) {
      window.clearTimeout(replyTimerRef.current)
      replyTimerRef.current = null
    }
    isReplyingRef.current = false
    shouldAutoScrollRef.current = false
    setIsReplying(false)
    setMessages([createWelcomeMessage(language, storeName)])
    setInputText('')
    setSimulatedVoiceNotice(null)
    setIsClearModalOpen(false)
  }

  const handleInsertSimulatedVoice = () => {
    const sample = COPILOT_SIMULATED_VOICE_QUERY[language]
    setInputText(sample)
    setSimulatedVoiceNotice(
      language === 'hi'
        ? 'सिमुलेटेड डेमो वॉइस प्रश्न इनपुट में जोड़ा गया है। समीक्षा करें और "पूछें" दबाएं।'
        : 'Simulated demo voice query inserted into input. Review and press Ask AI to send.',
    )
    inputRef.current?.focus()
  }

  const placeholderText =
    language === 'hi'
      ? 'डेड स्टॉक, मुनाफा, मार्जिन या रीऑर्डर के बारे में पूछें…'
      : 'Ask about profits, dead stock, margins, or weekly reorders…'

  const isVoiceListening = voiceStatus === 'listening'

  const lastQuestion = messages.findLast((m) => m.role === 'user')?.text

  return (
    <div className="flex flex-col gap-gutter-lg min-w-0">
      <header className="flex flex-wrap items-start justify-between gap-gutter-md">
        <div className="min-w-0">
          <h2 className="font-headline text-headline-sm text-on-surface">AI Business Co-Pilot</h2>
          <p lang={language} className="font-body text-body-md text-on-surface-variant">
            {language === 'hi'
              ? 'अपने स्टोर के सत्यापित बिक्री और इन्वेंटरी डेटा के बारे में प्रश्न पूछें (स्थानीय नियम-आधारित सहायक)'
              : 'Ask questions about your store’s verified sales and inventory data (local rule-based assistant)'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-gutter-sm">
          {hasConversationTurns ? (
            <Button variant="secondary" size="sm" onClick={() => setIsClearModalOpen(true)}>
              {language === 'hi' ? 'चैट साफ़ करें' : 'Clear chat'}
            </Button>
          ) : null}
          <SegmentedToggle
            options={COPILOT_LANGUAGE_OPTIONS}
            value={language}
            onChange={(nextLang) => {
              setLanguage(nextLang)
              setSimulatedVoiceNotice(null)
              if (!hasConversationTurns) {
                setMessages([createWelcomeMessage(nextLang, storeName)])
              }
            }}
            ariaLabel="Co-Pilot response language"
          />
        </div>
      </header>

      <StatusBanner tone="info" title="Local store assistant" description={COPILOT_DEMO_NOTICE} />

      <div className="grid grid-cols-1 lg:grid-cols-[17rem_minmax(0,1fr)] items-start gap-gutter-md lg:gap-gutter-lg">
        <section aria-label="Suggested business questions" className="min-w-0 flex flex-col gap-gutter-sm">
          <h3 lang={language} className="font-headline text-headline-sm text-on-surface">
            {language === 'hi' ? 'यह पूछकर देखें' : 'Try asking'}
          </h3>
          {/* A row to swipe on phones, a list from 1024px. */}
          <ul className="flex lg:flex-col gap-gutter-sm overflow-x-auto lg:overflow-visible p-0.5 -m-0.5">
            {COPILOT_SUGGESTED_QUESTIONS.map((prompt) => {
              const promptText = language === 'hi' ? prompt.textHi : prompt.textEn
              const promptTag = language === 'hi' ? prompt.tagHi : prompt.tagEn
              return (
                <li key={prompt.id} className="w-56 shrink-0 lg:w-auto">
                  <button
                    type="button"
                    lang={language}
                    disabled={isReplying}
                    onClick={() => submitQuestion(promptText)}
                    className={`h-full w-full rounded-lg p-gutter-md text-left flex flex-col justify-between gap-0.5 text-on-surface transition-colors duration-state-change ease-state-change cursor-pointer disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                      promptText === lastQuestion ? 'bg-golden' : 'bg-surface-container hover:bg-surface-container-high'
                    }`}
                  >
                    <span className="font-label text-label-lg break-words">{promptText}</span>
                    <span className="font-body text-body-sm">{promptTag}</span>
                  </button>
                </li>
              )
            })}
          </ul>
          <p lang={language} className="hidden lg:block font-body text-body-sm text-on-surface-variant">
            {language === 'hi'
              ? 'सहायक केवल सुझाव देता है। यह खुद कुछ ऑर्डर, बिक्री या भुगतान नहीं करता।'
              : 'The assistant can suggest, but it never orders, sells or pays by itself.'}
          </p>
        </section>

        <section aria-label="Conversation" className="min-w-0 flex flex-col gap-gutter-md">
          <div
            ref={threadRef}
            role="log"
            aria-live="polite"
            aria-label="AI Co-Pilot message history"
            tabIndex={0}
            className="h-[420px] sm:h-[460px] lg:h-[max(24rem,calc(100dvh-25.5rem))] overflow-y-auto overflow-x-hidden pr-gutter-xs flex flex-col gap-gutter-md min-w-0 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            {messages.map((message) => (
              <ChatMessageBubble key={message.id} message={message} />
            ))}

            {isReplying ? <TypingIndicatorBubble language={language} /> : null}
          </div>

        {/* Input Composer & Voice Controls */}
        <div className="flex flex-col gap-gutter-sm min-w-0">
          <form
            onSubmit={handleFormSubmit}
            className="flex items-center gap-gutter-sm min-w-0 rounded-xl bg-surface-container p-gutter-sm"
          >
            <Button
              variant="icon"
              isActive={isVoiceListening}
              aria-label={
                isVoiceListening
                  ? language === 'hi'
                    ? 'सुनना बंद करें'
                    : 'Stop listening'
                  : isVoiceSupported
                    ? language === 'hi'
                      ? 'वॉइस इनपुट शुरू करें (hi-IN)'
                      : 'Start voice input (en-IN)'
                    : language === 'hi'
                      ? 'वॉइस रिकग्निशन उपलब्ध नहीं है'
                      : 'Voice recognition unavailable'
              }
              onClick={toggleVoiceInput}
              disabled={isReplying}
            >
              {voiceStatus === 'unsupported' || voiceStatus === 'permission-denied' ? (
                <MicOff className="w-5 h-5" />
              ) : (
                <Mic className="w-5 h-5" />
              )}
            </Button>

            <label htmlFor={inputId} className="sr-only">
              Ask AI Business Co-Pilot
            </label>
            <input
              ref={inputRef}
              id={inputId}
              type="text"
              lang={language}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              placeholder={placeholderText}
              className="min-w-0 flex-1 h-10 rounded bg-transparent px-gutter-sm text-body-md text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:ring-2 focus:ring-accent transition-colors duration-state-change ease-state-change"
            />

            <Button
              type="submit"
              variant="primary"
              size="md"
              disabled={!inputText.trim() || isReplying}
              isLoading={isReplying}
              loadingText={language === 'hi' ? 'प्रतीक्षा…' : 'Thinking…'}
              className="shrink-0"
            >
              {language === 'hi' ? 'पूछें' : 'Ask AI'}
            </Button>
          </form>

          {/* Voice Status & Explicit Simulated Fallback */}
          {voiceStatusDetail || simulatedVoiceNotice ? (
            <div
              role={
                voiceStatus === 'permission-denied' || voiceStatus === 'error'
                  ? 'alert'
                  : 'status'
              }
              aria-live="polite"
              className="flex flex-wrap items-center justify-between gap-gutter-sm rounded-lg bg-surface-container px-gutter-md py-gutter-sm"
            >
              <span
                className={`min-w-0 font-body text-body-sm ${
                  voiceStatus === 'listening'
                    ? 'text-accent'
                    : voiceStatus === 'permission-denied' || voiceStatus === 'error'
                      ? 'text-error'
                      : 'text-on-surface-variant'
                }`}
              >
                {simulatedVoiceNotice ?? voiceStatusDetail}
              </span>

              {voiceStatus === 'unsupported' ||
              voiceStatus === 'permission-denied' ||
              voiceStatus === 'error' ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={handleInsertSimulatedVoice}
                  disabled={isReplying}
                  className="whitespace-normal"
                >
                  Insert demo voice question
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
        </section>
      </div>

      {/* Clear Chat Confirmation Modal */}
      <Modal
        isOpen={isClearModalOpen}
        onClose={() => setIsClearModalOpen(false)}
        title="Clear conversation?"
        subtitle="Reset AI Business Co-Pilot"
        size="md"
        borderTone="default"
        closeLabel="Cancel clearing conversation"
        footer={
          <>
            <Button
              variant="secondary"
              size="md"
              onClick={() => setIsClearModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              size="md"
              onClick={handleConfirmClearChat}
            >
              Clear chat
            </Button>
          </>
        }
      >
        <p className="font-body text-body-md text-on-surface-variant">
          This will remove all messages in your current demo session and restore the initial Co-Pilot welcome message.
        </p>
      </Modal>
    </div>
  )
}
