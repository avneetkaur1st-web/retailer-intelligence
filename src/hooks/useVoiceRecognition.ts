import { useCallback, useEffect, useRef, useState } from 'react'
import type { CopilotLanguage, VoiceRecognitionStatus } from '../types/copilot.ts'

interface BrowserSpeechRecognitionAlternative {
  transcript: string
  confidence: number
}

interface BrowserSpeechRecognitionResult {
  readonly length: number
  isFinal: boolean
  [index: number]: BrowserSpeechRecognitionAlternative
}

interface BrowserSpeechRecognitionResultList {
  readonly length: number
  [index: number]: BrowserSpeechRecognitionResult
}

interface BrowserSpeechRecognitionEvent extends Event {
  readonly results: BrowserSpeechRecognitionResultList
}

interface BrowserSpeechRecognitionErrorEvent extends Event {
  readonly error: string
}

interface BrowserSpeechRecognition extends EventTarget {
  lang: string
  continuous: boolean
  interimResults: boolean
  maxAlternatives: number
  onstart: (() => void) | null
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null
  onerror: ((event: BrowserSpeechRecognitionErrorEvent) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}

type SpeechRecognitionConstructor = new () => BrowserSpeechRecognition

interface WindowWithSpeechRecognition extends Window {
  SpeechRecognition?: SpeechRecognitionConstructor
  webkitSpeechRecognition?: SpeechRecognitionConstructor
}

function getSpeechRecognitionConstructor(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null
  const win = window as WindowWithSpeechRecognition
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null
}

export interface UseVoiceRecognitionOptions {
  language: CopilotLanguage
  onTranscript: (transcript: string) => void
}

export function useVoiceRecognition({
  language,
  onTranscript,
}: UseVoiceRecognitionOptions) {
  const isSupported = getSpeechRecognitionConstructor() !== null
  const [status, setStatus] = useState<VoiceRecognitionStatus>(
    isSupported ? 'idle' : 'unsupported',
  )
  const [statusDetail, setStatusDetail] = useState<string | null>(null)

  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null)
  const onTranscriptRef = useRef(onTranscript)
  const hasTranscriptRef = useRef(false)
  const hasErrorRef = useRef(false)
  const manualStopRef = useRef(false)
  const abortedByHookRef = useRef(false)

  useEffect(() => {
    onTranscriptRef.current = onTranscript
  }, [onTranscript])

  const stopListening = useCallback(() => {
    if (recognitionRef.current) {
      manualStopRef.current = true
      recognitionRef.current.stop()
    }
  }, [])

  // Abort active listening if language changes mid-capture so locale stays accurate
  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        abortedByHookRef.current = true
        recognitionRef.current.abort()
        recognitionRef.current = null
        setStatus((prev) => (prev === 'listening' ? 'idle' : prev))
        setStatusDetail(null)
      }
    }
  }, [language])

  const toggleVoiceInput = useCallback(() => {
    const RecognitionCtor = getSpeechRecognitionConstructor()
    if (!RecognitionCtor) {
      setStatus('unsupported')
      setStatusDetail(
        language === 'hi'
          ? 'इस ब्राउज़र में Web Speech वॉइस रिकग्निशन उपलब्ध नहीं है। आप नीचे टाइप कर सकते हैं या सिमुलेटेड डेमो प्रश्न डाल सकते हैं।'
          : 'Web Speech voice recognition is not supported in this browser. Type your question below or use the simulated demo voice button.',
      )
      return
    }

    if (status === 'listening' && recognitionRef.current) {
      stopListening()
      return
    }

    try {
      const recognition = new RecognitionCtor()
      hasTranscriptRef.current = false
      hasErrorRef.current = false
      manualStopRef.current = false
      abortedByHookRef.current = false
      recognition.lang = language === 'hi' ? 'hi-IN' : 'en-IN'
      recognition.continuous = false
      recognition.interimResults = false
      recognition.maxAlternatives = 1

      recognition.onstart = () => {
        setStatus('listening')
        setStatusDetail(
          language === 'hi'
            ? 'सुन रहे हैं (hi-IN)... बोलिए। पहचाना गया टेक्स्ट भेजने से पहले समीक्षा के लिए इनपुट में दिखाई देगा।'
            : 'Listening (en-IN)... Speak now. Recognized speech will appear in the input for review.',
        )
      }

      recognition.onresult = (event) => {
        const parts: string[] = []
        for (let i = 0; i < event.results.length; i += 1) {
          const item = event.results[i]?.[0]
          if (item?.transcript) {
            parts.push(item.transcript.trim())
          }
        }
        const transcript = parts.join(' ').trim()
        if (transcript) {
          hasTranscriptRef.current = true
          onTranscriptRef.current(transcript)
          setStatus('idle')
          setStatusDetail(
            language === 'hi'
              ? 'आवाज़ से टेक्स्ट भरा गया — कृपया जांचें और भेजने के लिए "पूछें" दबाएं।'
              : 'Voice transcript added to input — review and press Ask AI when ready.',
          )
        }
      }

      recognition.onerror = (event) => {
        // Never overwrite a valid recognized transcript with an error on stop/teardown
        if (hasTranscriptRef.current) {
          return
        }

        // Ignore expected abort/no-speech errors triggered by user stop or language switch
        if (
          abortedByHookRef.current ||
          (manualStopRef.current &&
            (event.error === 'aborted' || event.error === 'no-speech'))
        ) {
          setStatus('idle')
          setStatusDetail(
            manualStopRef.current
              ? language === 'hi'
                ? 'वॉइस इनपुट रोक दिया गया।'
                : 'Voice listening stopped.'
              : null,
          )
          return
        }

        hasErrorRef.current = true
        if (
          event.error === 'not-allowed' ||
          event.error === 'service-not-allowed'
        ) {
          setStatus('permission-denied')
          setStatusDetail(
            language === 'hi'
              ? 'माइक्रोफ़ोन की अनुमति अस्वीकार की गई। ब्राउज़र सेटिंग्स में अनुमति दें या नीचे टाइप करें।'
              : 'Microphone permission was denied. Enable mic access in your browser settings or type below.',
          )
        } else if (event.error === 'no-speech') {
          setStatus('error')
          setStatusDetail(
            language === 'hi'
              ? 'कोई आवाज़ नहीं सुनी गई। कृपया फिर से प्रयास करें।'
              : 'No speech was detected. Please try speaking again.',
          )
        } else {
          setStatus('error')
          setStatusDetail(
            language === 'hi'
              ? `वॉइस इनपुट त्रुटि (${event.error})। कृपया फिर से प्रयास करें या टाइप करें।`
              : `Voice recognition error (${event.error}). Please retry or type your question.`,
          )
        }
      }

      recognition.onend = () => {
        recognitionRef.current = null
        setStatus((prev) => (prev === 'listening' ? 'idle' : prev))
        if (!hasTranscriptRef.current && !hasErrorRef.current) {
          if (abortedByHookRef.current) {
            setStatusDetail(null)
          } else if (manualStopRef.current) {
            setStatusDetail(
              language === 'hi'
                ? 'वॉइस इनपुट रोक दिया गया।'
                : 'Voice listening stopped.',
            )
          } else {
            setStatusDetail(null)
          }
        }
      }

      recognitionRef.current = recognition
      recognition.start()
    } catch {
      recognitionRef.current = null
      setStatus('error')
      setStatusDetail(
        language === 'hi'
          ? 'माइक्रोफ़ोन शुरू करने में समस्या आई। कृपया नीचे टाइप करें।'
          : 'Could not start microphone capture. Please type your question below.',
      )
    }
  }, [language, status, stopListening])

  const effectiveStatusDetail =
    statusDetail ??
    (!isSupported
      ? language === 'hi'
        ? 'इस ब्राउज़र में Web Speech वॉइस रिकग्निशन उपलब्ध नहीं है।'
        : 'Web Speech voice recognition is not supported in this browser.'
      : null)

  return {
    isSupported,
    status,
    statusDetail: effectiveStatusDetail,
    toggleVoiceInput,
  }
}
