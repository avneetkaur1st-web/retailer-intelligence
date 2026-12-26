import type { PersistentInterestRequest } from '../../types/marketplace.ts'
import { formatInr } from '../../utils/formatCurrency.ts'
import { formatMarketplaceDate } from '../../utils/marketplaceDisplay.ts'
import { APPROVAL_STATUS_LABELS } from './approvalLabels.ts'

export interface ApprovalRequestCardProps {
  request: PersistentInterestRequest
  /** Its details are open beside the list. */
  isSelected: boolean
  onOpen: (request: PersistentInterestRequest) => void
}

/** One investor request in the list. The whole row opens it. */
export function ApprovalRequestCard({
  request,
  isSelected,
  onOpen,
}: ApprovalRequestCardProps) {
  return (
    <button
      type="button"
      aria-pressed={isSelected}
      aria-label={`Open request from ${request.investorFirm} for ${request.pitchCode}`}
      onClick={() => onOpen(request)}
      className={`w-full min-w-0 rounded-xl p-gutter-md sm:p-gutter-lg text-left text-on-surface flex flex-col gap-gutter-md cursor-pointer transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
        isSelected
          ? 'bg-golden'
          : 'bg-surface-container hover:bg-surface-container-high'
      }`}
    >
      <span className="w-full flex flex-wrap items-start justify-between gap-x-gutter-md gap-y-gutter-xs">
        <span className="min-w-0 flex-1 basis-52 flex flex-col">
          <span className="font-headline text-headline-sm break-words">
            {request.investorFirm}
          </span>
          <span className="font-body text-body-md">
            {request.investorName} · {request.pitchCode}
          </span>
        </span>
        <span className="font-headline text-headline-lg-mobile tabular-nums">
          {formatInr(request.proposedAmountInr)}
        </span>
      </span>
      <span className="font-body text-body-md break-words">
        {request.proposedTermsSummary}
      </span>
      <span className="w-full flex flex-wrap items-center justify-between gap-gutter-sm">
        <span
          className={`rounded px-gutter-sm py-gutter-xs font-label text-label-sm ${
            request.status === 'approved_disclosure'
              ? 'bg-success-container text-on-success-container'
              : 'bg-surface-container-highest'
          }`}
        >
          {APPROVAL_STATUS_LABELS[request.status]}
        </span>
        <span className="font-body text-body-sm">
          Sent {formatMarketplaceDate(request.createdAt)}
        </span>
      </span>
    </button>
  )
}
