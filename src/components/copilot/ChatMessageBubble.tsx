import { Link } from 'react-router-dom'
import type { CopilotMessage, CopilotMetricCard } from '../../types/copilot.ts'
import { getButtonClasses } from '../ui/buttonStyles.ts'

export interface ChatMessageBubbleProps {
  message: CopilotMessage
}

const METRIC_TONE_CLASSES: Record<NonNullable<CopilotMetricCard['tone']>, string> = {
  default: 'text-on-surface',
  accent: 'text-on-surface',
  success: 'text-success',
  warning: 'text-on-surface',
  error: 'text-error',
}

export function ChatMessageBubble({ message }: ChatMessageBubbleProps) {
  if (message.role === 'user') {
    return (
      <div className="self-end max-w-[88%] sm:max-w-xl min-w-0 flex flex-col items-end gap-gutter-xs">
        <p lang={message.language} className="min-w-0 rounded-xl rounded-br-sm bg-chocolate text-cream px-gutter-md py-gutter-sm font-body text-body-md whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
          {message.text}
        </p>
        <span className="font-label text-label-sm text-on-surface-variant tabular-nums">
          {message.language === 'hi' ? 'आप' : 'You'}, {message.timestampLabel}
        </span>
      </div>
    )
  }

  return (
    <article lang={message.language} className="self-start w-full max-w-2xl min-w-0 rounded-xl rounded-tl-sm bg-surface-container p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md">
      <p className="font-title text-title-md text-on-surface whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
        {message.text}
      </p>

      {message.metrics && message.metrics.length > 0 ? (
        <dl className="divide-y divide-outline-variant border-y border-outline-variant">
          {message.metrics.map((metric) => (
            <div key={metric.label} className="flex flex-wrap items-baseline justify-between gap-x-gutter-md py-gutter-sm">
              <dt className="min-w-0 font-body text-body-md text-on-surface break-words">{metric.label}</dt>
              <dd className={`ml-auto font-title text-title-md tabular-nums break-words ${METRIC_TONE_CLASSES[metric.tone ?? 'default']}`}>
                {metric.value}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}

      {message.bullets && message.bullets.length > 0 ? (
        <ul className="list-disc pl-5 flex flex-col gap-gutter-xs">
          {message.bullets.map((bullet) => (
            <li key={bullet} className="font-body text-body-md text-on-surface-variant break-words [overflow-wrap:anywhere]">
              {bullet}
            </li>
          ))}
        </ul>
      ) : null}

      {message.actionLink ? (
        <Link to={{ pathname: message.actionLink.to, search: message.actionLink.search }} className={getButtonClasses({ size: 'sm', className: 'self-start whitespace-normal' })}>
          {message.actionLink.label}
        </Link>
      ) : null}

      <p lang={message.language} className="font-body text-body-sm text-on-surface-variant tabular-nums">
        {message.language === 'hi'
          ? `स्थानीय स्टोर सहायक, ${message.timestampLabel}`
          : `Local store assistant, ${message.timestampLabel}`}
      </p>
    </article>
  )
}

export function TypingIndicatorBubble({ language }: { language: 'en' | 'hi' }) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={
        language === 'hi'
          ? 'AI Co-Pilot उत्तर तैयार कर रहा है'
          : 'AI Co-Pilot is preparing a response'
      }
      className="self-start rounded-xl rounded-tl-sm bg-surface-container px-gutter-md py-gutter-sm flex items-center gap-gutter-sm"
    >
      <span lang={language} className="font-body text-body-md text-on-surface-variant">
        {language === 'hi'
          ? 'स्टोर रिकॉर्ड का विश्लेषण किया जा रहा है…'
          : 'Analyzing store records…'}
      </span>
      <span className="inline-flex items-center gap-1" aria-hidden="true">
        <span className="w-1.5 h-1.5 rounded-full bg-orange animate-pulse" />
        <span className="w-1.5 h-1.5 rounded-full bg-orange animate-pulse [animation-delay:150ms]" />
        <span className="w-1.5 h-1.5 rounded-full bg-orange animate-pulse [animation-delay:300ms]" />
      </span>
    </div>
  )
}
