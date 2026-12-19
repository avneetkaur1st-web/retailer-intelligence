import { Bot, Info, Mic, MicOff, RotateCcw, Send } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import {
  ChatMessageBubble,
  TypingIndicatorBubble,
} from '../components/copilot/ChatMessageBubble.tsx'
import { Badge } from '../components/ui/Badge.tsx'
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
import { useVoiceRecognition } from '../hooks/useVoiceRecognition.ts'
import type { CopilotLanguage, CopilotMessage } from '../types/copilot.ts'
import { generateSimulatedCopilotReply } from '../utils/copilotEngine.ts'

export function AiCopilotPage() {
  const inputId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const threadRef = useRef<HTMLDivElement>(null)
  const isReplyingRef = useRef(false)
  const shouldAutoScrollRef = useRef(false)
  const replyTimerRef = useRef<number | null>(null)

  const [language, setLanguage] = useState<CopilotLanguage>('en')
  const [messages, setMessages] = useState<CopilotMessage[]>(() => [
    createWelcomeMessage('en'),
  ])
  const [inputText, setInputText] = useState('')
  const [isReplying, setIsReplying] = useState(false)
  const [isClearModalOpen, setIsClearModalOpen] = useState(false)
  const [simulatedVoiceNotice, setSimulatedVoiceNotice] = useState<string | null>(
    null,
  )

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
      id: `user-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: 'user',
      language,
      text: trimmed,
      timestampLabel: formatCurrentTimeLabel(),
    }

    setMessages((prev) => [...prev, userMessage])
    setInputText('')

    const activeLang = language
    replyTimerRef.current = window.setTimeout(() => {
      const aiReply = generateSimulatedCopilotReply(trimmed, activeLang)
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
    setMessages([createWelcomeMessage(language)])
    setInputText('')
    setSimulatedVoiceNotice(null)
    setIsClearModalOpen(false)
  }

  const handleInsertSimulatedVoice = () => {
    const sample = COPILOT_SIMULATED_VOICE_QUERY[language]
    setInputText(sample)
    setSimulatedVoiceNotice(
      language === 'hi'
        ? 'सिमुलेटेड डेमो वॉइस प्रश्न इनपुट में जोड़ा गया है — समीक्षा करें और "पूछें" दबाएं।'
        : 'Simulated demo voice query inserted into input — review and press Ask AI to send.',
    )
    inputRef.current?.focus()
  }

  const placeholderText =
    language === 'hi'
      ? 'डेड स्टॉक, मुनाफा, मार्जिन या रीऑर्डर के बारे में पूछें...'
      : 'Ask about profits, dead stock, margins, or weekly reorders...'

  const isVoiceListening = voiceStatus === 'listening'

  return (
    <div className="flex flex-col gap-gutter-lg min-w-0">
      <StatusBanner
        tone="info"
        icon={<Info className="w-4 h-4 text-accent" />}
        description={COPILOT_DEMO_NOTICE}
        badge={<Badge variant="neutral">Simulated Demo</Badge>}
      />

      {/* Page Header & Language Control Bar */}
      <section className="rounded-md bg-surface-container border border-outline-variant p-gutter-md flex flex-col sm:flex-row sm:items-center sm:justify-between gap-gutter-md">
        <div className="flex items-center gap-gutter-sm min-w-0">
          <span
            className="w-9 h-9 rounded-full bg-accent-container text-on-accent-container flex items-center justify-center shrink-0"
            aria-hidden="true"
          >
            <Bot className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <h2 className="font-title text-title-md text-on-surface">
              AI Business Co-Pilot
            </h2>
            <p className="font-label text-label-sm text-on-surface-variant">
              {language === 'hi'
                ? 'अपने स्टोर के व्यवसाय के बारे में प्रश्न पूछें (सिमुलेटेड डेमो उत्तर)'
                : 'Ask questions about your retail business performance (simulated demo responses)'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-gutter-sm shrink-0">
          <SegmentedToggle
            options={COPILOT_LANGUAGE_OPTIONS}
            value={language}
            onChange={(nextLang) => {
              setLanguage(nextLang)
              setSimulatedVoiceNotice(null)
            }}
            ariaLabel="Co-Pilot response language"
          />

          {hasConversationTurns ? (
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
              onClick={() => setIsClearModalOpen(true)}
            >
              Clear Chat
            </Button>
          ) : null}
        </div>
      </section>

      {/* 6 Suggested Business Questions */}
      <section aria-label="Suggested business questions">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-gutter-sm items-stretch">
          {COPILOT_SUGGESTED_QUESTIONS.map((prompt) => {
            const promptText = language === 'hi' ? prompt.textHi : prompt.textEn
            const promptTag = language === 'hi' ? prompt.tagHi : prompt.tagEn
            return (
              <button
                key={prompt.id}
                type="button"
                disabled={isReplying}
                onClick={() => submitQuestion(promptText)}
                className="text-left h-full rounded-md bg-surface-container border border-outline-variant p-gutter-md hover:border-accent/60 hover:bg-surface-container-high focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent transition-colors duration-state-change ease-state-change cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed flex flex-col justify-between gap-gutter-xs min-w-0"
              >
                <span className="font-label text-label-lg text-on-surface break-words">
                  {promptText}
                </span>
                <span className="font-label text-label-sm text-accent">
                  {promptTag}
                </span>
              </button>
            )
          })}
        </div>
      </section>

      {/* Conversational Chat Container */}
      <section
        aria-label="Conversation"
        className="rounded-lg bg-surface-container/90 backdrop-blur-md border border-outline-variant p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md min-w-0"
      >
        <div
          ref={threadRef}
          role="log"
          aria-live="polite"
          aria-label="AI Co-Pilot message history"
          className="h-[420px] sm:h-[460px] overflow-y-auto overflow-x-hidden pr-gutter-xs flex flex-col gap-gutter-md min-w-0"
        >
          {messages.map((message) => (
            <ChatMessageBubble key={message.id} message={message} />
          ))}

          {isReplying ? <TypingIndicatorBubble language={language} /> : null}
        </div>

        {/* Input Composer & Voice Controls */}
        <div className="pt-gutter-md border-t border-outline-variant flex flex-col gap-gutter-sm min-w-0">
          <form
            onSubmit={handleFormSubmit}
            className="flex items-center gap-gutter-sm min-w-0"
          >
            <Button
              variant="icon"
              isActive={isVoiceListening}
              aria-label={
                isVoiceListening
                  ? 'Stop listening'
                  : isVoiceSupported
                    ? `Start voice input (${language === 'hi' ? 'hi-IN' : 'en-IN'})`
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
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              placeholder={placeholderText}
              className="min-w-0 flex-1 h-10 rounded bg-surface-container-low border border-outline-variant px-gutter-md text-body-md text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-colors duration-state-change ease-state-change"
            />

            <Button
              type="submit"
              variant="primary"
              size="md"
              disabled={!inputText.trim() || isReplying}
              isLoading={isReplying}
              loadingText={language === 'hi' ? 'प्रतीक्षा...' : 'Thinking...'}
              rightIcon={<Send className="w-4 h-4" />}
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
              className="flex flex-wrap items-center justify-between gap-gutter-sm rounded bg-surface-container-low border border-outline-variant px-gutter-md py-gutter-xs"
            >
              <span
                className={`font-label text-label-sm ${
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
                >
                  Insert Simulated Voice Query (Demo)
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      </section>

      {/* Clear Chat Confirmation Modal */}
      <Modal
        isOpen={isClearModalOpen}
        onClose={() => setIsClearModalOpen(false)}
        title="Clear Conversation?"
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
              Clear Chat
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
