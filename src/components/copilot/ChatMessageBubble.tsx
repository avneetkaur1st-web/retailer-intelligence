import { ArrowRight, Sparkles } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { CopilotMessage, CopilotMetricCard } from '../../types/copilot.ts'
import { Badge } from '../ui/Badge.tsx'

export interface ChatMessageBubbleProps {
  message: CopilotMessage
}

const METRIC_TONE_CLASSES: Record<NonNullable<CopilotMetricCard['tone']>, string> = {
  default: 'text-on-surface',
  accent: 'text-accent',
  success: 'text-success',
  warning: 'text-warning',
  error: 'text-error',
}

export function ChatMessageBubble({ message }: ChatMessageBubbleProps) {
  if (message.role === 'user') {
    return (
      <div className="self-end max-w-[88%] sm:max-w-xl min-w-0 flex flex-col items-end gap-gutter-xs">
        <div className="w-full rounded-md bg-primary-container border border-electric-blue/30 px-gutter-md py-gutter-sm min-w-0">
          <p className="font-body text-body-md text-on-primary-container whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
            {message.text}
          </p>
        </div>
        <span className="font-label text-label-sm text-on-surface-variant tabular-nums">
          {message.language === 'hi' ? 'आप' : 'You'} • {message.timestampLabel}
        </span>
      </div>
    )
  }

  return (
    <article className="self-start max-w-[95%] sm:max-w-2xl min-w-0 rounded-md bg-surface-container-low border border-outline-variant p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-sm">
      <header className="flex flex-wrap items-center justify-between gap-gutter-sm">
        <div className="flex flex-wrap items-center gap-gutter-xs min-w-0">
          <Sparkles className="w-4 h-4 text-accent shrink-0" aria-hidden="true" />
          <span className="font-label text-label-sm text-accent">
            AI Business Co-Pilot
          </span>
          <Badge variant="neutral">Simulated Demo</Badge>
        </div>
        <span className="font-label text-label-sm text-on-surface-variant tabular-nums shrink-0">
          {message.timestampLabel}
        </span>
      </header>

      <p className="font-body text-body-md text-on-surface whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
        {message.text}
      </p>

      {message.metrics && message.metrics.length > 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
          {message.metrics.map((metric) => (
            <div
              key={metric.label}
              className="rounded bg-surface-container border border-outline-variant p-gutter-sm min-w-0"
            >
              <span className="font-label text-label-sm text-on-surface-variant block break-words">
                {metric.label}
              </span>
              <span
                className={`font-title text-title-md tabular-nums block break-words ${
                  METRIC_TONE_CLASSES[metric.tone ?? 'default']
                }`}
              >
                {metric.value}
              </span>
            </div>
          ))}
        </div>
      ) : null}

      {message.bullets && message.bullets.length > 0 ? (
        <ul className="list-disc pl-5 flex flex-col gap-gutter-xs">
          {message.bullets.map((bullet) => (
            <li
              key={bullet}
              className="font-body text-body-md text-on-surface-variant break-words [overflow-wrap:anywhere]"
            >
              {bullet}
            </li>
          ))}
        </ul>
      ) : null}

      {message.actionLink ? (
        <div className="pt-gutter-xs">
          <Link
            to={message.actionLink.to}
            className="inline-flex items-center gap-gutter-xs font-label text-label-sm text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded"
          >
            <span>{message.actionLink.label}</span>
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Link>
        </div>
      ) : null}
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
      className="self-start rounded-md bg-surface-container-low border border-outline-variant px-gutter-md py-gutter-sm flex items-center gap-gutter-sm"
    >
      <Sparkles className="w-4 h-4 text-accent shrink-0" aria-hidden="true" />
      <span className="font-label text-label-sm text-on-surface-variant">
        {language === 'hi'
          ? 'डेमो उत्तर तैयार किया जा रहा है...'
          : 'Analyzing demo store records...'}
      </span>
      <span className="inline-flex items-center gap-1" aria-hidden="true">
        <span className="w-1.5 h-1.5 rounded-full bg-accent animate-pulse" />
        <span className="w-1.5 h-1.5 rounded-full bg-accent animate-pulse [animation-delay:150ms]" />
        <span className="w-1.5 h-1.5 rounded-full bg-accent animate-pulse [animation-delay:300ms]" />
      </span>
    </div>
  )
}
