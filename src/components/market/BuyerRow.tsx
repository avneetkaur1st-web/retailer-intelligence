import { useId, useState } from 'react'
import { marketCategoryLabel } from '../../marketIntelligence/categories.ts'
import { dataNotes, displayLabels, MATCH_LABELS } from '../../marketIntelligence/labels.ts'
import type { NearbyBusiness } from '../../marketIntelligence/types.ts'
import type { BusinessCategory } from '../../types/business.ts'
import { assessBuyerMatch } from '../../utils/buyerMatching.ts'
import {
  BUYER_NOTE_LIMIT, removeSavedBuyer, setBuyerNote, toggleSavedBuyer, type SavedBuyersMap,
} from '../../utils/buyerSaved.ts'
import { formatDistance, SHOP_KIND_OPTIONS } from '../../utils/competitorSearch.ts'
import { Badge } from '../ui/Badge.tsx'
import { Button } from '../ui/Button.tsx'

export interface BuyerRowProps {
  readonly item: NearbyBusiness
  readonly ownKind: BusinessCategory | undefined
  readonly savedBuyers: SavedBuyersMap
  readonly onSavedBuyersChange: (entries: SavedBuyersMap) => void
}

export function BuyerRow({ item: { business, distanceKm }, ownKind, savedBuyers, onSavedBuyersChange }: BuyerRowProps) {
  const noteId = useId()
  const [draft, setDraft] = useState<string | null>(null)
  const entry = savedBuyers.get(business.key)
  const isSaved = entry?.saved ?? false
  const kind = SHOP_KIND_OPTIONS.find((option) => option.value === business.shopKind)?.label
  const isPlain = business.match !== 'needs_checking'
  const matchAssessment = assessBuyerMatch(ownKind, business)

  return (
    <li className="py-gutter-md flex flex-col gap-gutter-sm">
      <div className="flex items-start justify-between gap-gutter-md">
        <div className="min-w-0">
          <h4 className="font-title text-title-md text-on-surface [overflow-wrap:anywhere]">{business.name}</h4>
          <p className="font-body text-body-sm text-on-surface-variant">
            {marketCategoryLabel(business.category)}
            {kind ? `: ${kind}` : ''}
          </p>
        </div>
        <p className="shrink-0 font-title text-title-md text-on-surface tabular-nums">{formatDistance(distanceKm)}</p>
      </div>

      <p className="font-body text-body-md text-on-surface [overflow-wrap:anywhere]">
        {[business.address, business.pin && !business.address?.includes(business.pin) ? business.pin : null]
          .filter(Boolean)
          .join(', ') || 'No address in our data'}
      </p>

      <div className="flex flex-wrap items-center gap-gutter-xs">
        <Badge variant={matchAssessment.fit === 'possible_fit' ? 'accent' : 'warning'}>
          {matchAssessment.label}
        </Badge>
        {displayLabels(business)
          // "Good match" describes the listing's category data; beside a row that
          // does not fit this shop it would read as a recommendation.
          .filter((label) => matchAssessment.fit === 'possible_fit' || label !== MATCH_LABELS.good_match)
          .map((label, index) => (
          <Badge key={label} variant={index === 0 && isPlain ? 'neutral' : 'warning'}>
            {label}
          </Badge>
        ))}
        {isSaved ? <Badge variant="accent">Saved buyer</Badge> : null}
      </div>

      <p className="font-body text-body-sm text-on-surface-variant [overflow-wrap:anywhere]">
        {matchAssessment.reason}
      </p>

      {dataNotes(business).map((note) => (
        <p key={note} className="font-body text-body-sm text-on-surface-variant">
          {note}
        </p>
      ))}

      {entry?.note && draft === null ? (
        <p className="rounded bg-surface-container-low border border-outline-variant px-gutter-md py-gutter-sm font-body text-body-md text-on-surface whitespace-pre-wrap [overflow-wrap:anywhere]">
          <span className="font-bold">Your note:</span> {entry.note}
        </p>
      ) : null}

      {draft === null ? (
        <div className="flex flex-wrap gap-gutter-xs">
          {isSaved ? (
            <Button
              variant="secondary"
              size="sm"
              aria-label={`Remove saved buyer: ${business.name}`}
              onClick={() => onSavedBuyersChange(removeSavedBuyer(savedBuyers, business.key))}
            >
              Remove
            </Button>
          ) : (
            <Button
              variant="secondary"
              size="sm"
              aria-label={`Save potential buyer: ${business.name}`}
              onClick={() => onSavedBuyersChange(toggleSavedBuyer(savedBuyers, business))}
            >
              Save buyer
            </Button>
          )}
          <Button
            variant="secondary"
            size="sm"
            aria-label={`${entry?.note ? 'Edit' : 'Add'} note: ${business.name}`}
            onClick={() => setDraft(entry?.note ?? '')}
          >
            {entry?.note ? 'Edit note' : 'Add note'}
          </Button>
        </div>
      ) : (
        <form
          className="flex flex-col gap-gutter-xs"
          onSubmit={(event) => {
            event.preventDefault()
            onSavedBuyersChange(setBuyerNote(savedBuyers, business, draft))
            setDraft(null)
          }}
        >
          <label htmlFor={noteId} className="font-label text-label-sm text-on-surface-variant">
            Private note (temporary, not saved)
          </label>
          <textarea
            id={noteId}
            rows={3}
            maxLength={BUYER_NOTE_LIMIT}
            autoFocus
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            className="w-full rounded bg-surface-container-low border border-outline-variant px-gutter-md py-gutter-sm text-body-md text-on-surface focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent"
          />
          <div className="flex flex-wrap gap-gutter-xs">
            <Button type="submit" size="sm">
              Keep for now
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setDraft(null)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </li>
  )
}
