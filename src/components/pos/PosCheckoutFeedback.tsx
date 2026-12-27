import {
  AlertTriangle,
  Clock,
  Info,
  Loader2,
  RefreshCw,
  ShieldAlert,
  XCircle,
} from 'lucide-react'
import type { BusinessRecord } from '../../types/business.ts'
import type { CheckoutState } from '../../types/sales.ts'
import { formatPaiseInr } from '../../utils/money.ts'
import { Button } from '../ui/Button.tsx'
import { StatusBanner } from '../ui/StatusBanner.tsx'
import { PosReceiptCard } from './PosReceiptCard.tsx'
import { getCheckoutFeedbackDescriptor } from './posCheckoutState.ts'
import type { PosReceiptDetailState } from './posReceipt.ts'

export interface PosCheckoutFeedbackProps {
  readonly state: CheckoutState
  readonly notice: string | null
  readonly busy: boolean
  readonly hasCartItems: boolean
  readonly business: BusinessRecord | null
  readonly receiptDetail: PosReceiptDetailState
  readonly onRetry: () => void
  readonly onCheckStatus: () => void
  readonly onContinueAfterReconciliation: () => void
  readonly onContinueWithCurrentCart: () => void
  readonly onRetryReceiptDetail: () => void
  readonly onDismissReceipt: () => void
  readonly onCancelWaiting: () => void
}

const PAYMENT_METHOD_LABELS = {
  cash: 'Cash',
  upi: 'UPI',
  card: 'Card',
  credit: 'Credit (Khata)',
} as const

function formatReceiptTimestamp(iso: string): string {
  const parsed = new Date(iso)
  if (Number.isNaN(parsed.getTime())) return iso
  return parsed.toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Kolkata',
  })
}

export function PosCheckoutFeedback({
  state,
  notice,
  busy,
  hasCartItems,
  business,
  receiptDetail,
  onRetry,
  onCheckStatus,
  onContinueAfterReconciliation,
  onContinueWithCurrentCart,
  onRetryReceiptDetail,
  onDismissReceipt,
  onCancelWaiting,
}: PosCheckoutFeedbackProps) {
  const descriptor = getCheckoutFeedbackDescriptor(state, notice, hasCartItems)
  if (descriptor === null) {
    return null
  }

  switch (descriptor.phase) {
    case 'unavailable':
      return (
        <StatusBanner
          tone="warning"
          icon={<ShieldAlert className="w-5 h-5" />}
          title={descriptor.title}
          description={descriptor.description}
          announce
        />
      )

    case 'submitting':
      return (
        <StatusBanner
          tone="info"
          icon={<Loader2 className="w-5 h-5 animate-spin" />}
          title={descriptor.title}
          description={descriptor.description}
          announce
        />
      )

    case 'waiting_for_tab':
      return (
        <StatusBanner
          tone="info"
          icon={<Clock className="w-5 h-5" />}
          title={descriptor.title}
          description={descriptor.description}
          announce
          actions={
            <Button variant="secondary" size="sm" onClick={onCancelWaiting}>
              Stop Waiting
            </Button>
          }
        />
      )

    case 'confirm_required':
      return (
        <StatusBanner
          tone="warning"
          icon={<Info className="w-5 h-5" />}
          title={descriptor.title}
          description={
            <div className="flex flex-col gap-gutter-xs">
              <p>{descriptor.description}</p>
              <p className="text-body-sm opacity-90">{descriptor.guidance}</p>
            </div>
          }
          announce
        />
      )

    case 'invalid':
      return (
        <StatusBanner
          tone="error"
          icon={<XCircle className="w-5 h-5" />}
          title={descriptor.title}
          description={
            <div className="flex flex-col gap-gutter-xs">
              <p>{descriptor.summary}</p>
              {descriptor.businessErrors.length > 0 ? (
                <ul className="list-disc pl-5 text-body-sm">
                  {descriptor.businessErrors.map((err, idx) => (
                    <li key={`${err.field}-${idx}`}>{err.message}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          }
        />
      )

    case 'retry_wait':
      return (
        <StatusBanner
          tone="warning"
          icon={<RefreshCw className="w-5 h-5 animate-spin" />}
          title={descriptor.title}
          description={
            <div className="flex flex-col gap-gutter-xs">
              <p>{descriptor.errorMessage}</p>
              <p className="text-body-sm opacity-90">{descriptor.sameKeyNote}</p>
            </div>
          }
          announce
          actions={
            <div className="flex flex-wrap items-center gap-gutter-sm">
              <Button
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={onRetry}
              >
                Retry Now
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={onCheckStatus}
              >
                Check Status
              </Button>
            </div>
          }
        />
      )

    case 'needs_attention':
      return (
        <StatusBanner
          tone="warning"
          icon={<AlertTriangle className="w-5 h-5" />}
          title={descriptor.title}
          description={
            <div className="flex flex-col gap-gutter-xs">
              <p>{descriptor.message}</p>
              {descriptor.extraNotice ? (
                <p className="text-body-sm opacity-90">{descriptor.extraNotice}</p>
              ) : null}
              <p className="text-body-sm opacity-90">
                {descriptor.preservationNote}
              </p>
            </div>
          }
          announce
          actions={
            <div className="flex flex-wrap items-center gap-gutter-sm">
              <Button
                variant="primary"
                size="sm"
                disabled={busy}
                onClick={onRetry}
              >
                Retry
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={onCheckStatus}
              >
                Check Status
              </Button>
            </div>
          }
        />
      )

    case 'rejected':
      return (
        <StatusBanner
          tone="error"
          icon={<XCircle className="w-5 h-5" />}
          title={descriptor.title}
          description={
            <div className="flex flex-col gap-gutter-xs">
              <p>{descriptor.errorMessage}</p>
              {descriptor.extraNotice ? (
                <p className="text-body-sm opacity-90">{descriptor.extraNotice}</p>
              ) : null}
              <p className="text-body-sm opacity-90">
                {descriptor.preservationNote}
              </p>
            </div>
          }
        />
      )

    case 'blocked':
      return (
        <StatusBanner
          tone="error"
          icon={<ShieldAlert className="w-5 h-5" />}
          title={descriptor.title}
          description={
            <div className="flex flex-col gap-gutter-xs">
              <p>{descriptor.errorMessage}</p>
              <p className="text-body-sm opacity-90">{descriptor.guidance}</p>
              {descriptor.extraNotice ? (
                <p className="text-body-sm opacity-90">{descriptor.extraNotice}</p>
              ) : null}
            </div>
          }
        />
      )

    case 'reconcile': {
      const existing = descriptor.existingSale
      return (
        <StatusBanner
          tone="warning"
          icon={<AlertTriangle className="w-5 h-5" />}
          title={descriptor.title}
          description={
            <div className="flex flex-col gap-gutter-sm">
              <p>{descriptor.description}</p>
              {descriptor.missingLookupNote ? (
                <p className="text-body-sm opacity-90">
                  {descriptor.missingLookupNote}
                </p>
              ) : null}
              {descriptor.errorMessage ? <p>{descriptor.errorMessage}</p> : null}
              {existing ? (
                <div className="rounded bg-surface/60 border border-outline-variant p-gutter-sm grid grid-cols-2 sm:grid-cols-4 gap-gutter-sm text-body-sm">
                  <div>
                    <span className="block font-label text-label-sm text-on-surface-variant">
                      Invoice
                    </span>
                    <span className="font-mono text-on-surface">
                      {existing.invoiceNumber}
                    </span>
                  </div>
                  <div>
                    <span className="block font-label text-label-sm text-on-surface-variant">
                      Total
                    </span>
                    <span className="font-mono tabular-nums text-on-surface">
                      {formatPaiseInr(existing.totalPaise, {
                        fixedDecimals: true,
                      })}
                    </span>
                  </div>
                  <div>
                    <span className="block font-label text-label-sm text-on-surface-variant">
                      Payment
                    </span>
                    <span className="text-on-surface">
                      {PAYMENT_METHOD_LABELS[existing.paymentMethod]} (
                      {existing.paymentStatus})
                    </span>
                  </div>
                  <div>
                    <span className="block font-label text-label-sm text-on-surface-variant">
                      Time
                    </span>
                    <span className="text-on-surface">
                      {formatReceiptTimestamp(existing.createdAt)}
                    </span>
                  </div>
                </div>
              ) : null}
            </div>
          }
          announce
          actions={
            existing ? (
              <Button
                variant="primary"
                size="sm"
                disabled={busy}
                onClick={onContinueAfterReconciliation}
              >
                Acknowledge &amp; Start New Checkout
              </Button>
            ) : (
              <div className="flex flex-wrap items-center gap-gutter-sm">
                <Button
                  variant="primary"
                  size="sm"
                  disabled={busy}
                  onClick={onCheckStatus}
                >
                  Check Status
                </Button>
                {descriptor.actions.includes('send_current_cart') ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={busy}
                    onClick={onContinueWithCurrentCart}
                  >
                    Send Current Cart Under This Checkout
                  </Button>
                ) : null}
              </div>
            )
          }
        />
      )
    }

    case 'succeeded': {
      return (
        <PosReceiptCard
          receipt={descriptor.receipt}
          refreshWarning={descriptor.refreshWarning}
          business={business}
          detailState={receiptDetail}
          onRetryDetail={onRetryReceiptDetail}
          onDismissReceipt={onDismissReceipt}
        />
      )
    }
  }
}
