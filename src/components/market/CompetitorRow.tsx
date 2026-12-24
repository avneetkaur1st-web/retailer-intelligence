import { useId, useState } from 'react'
import { marketCategoryLabel } from '../../marketIntelligence/categories.ts'
import { dataNotes, displayLabels } from '../../marketIntelligence/labels.ts'
import type { NearbyBusiness } from '../../marketIntelligence/types.ts'
import { NOTE_LIMIT, setNote, toggleStatus, type CompetitorMarks } from '../../utils/competitorMarks.ts'
import { formatDistance, SHOP_KIND_OPTIONS } from '../../utils/competitorSearch.ts'
import { Badge } from '../ui/Badge.tsx'
import { Button } from '../ui/Button.tsx'

export interface CompetitorRowProps {
  readonly item: NearbyBusiness
  readonly marks: CompetitorMarks
  readonly onMarksChange: (marks: CompetitorMarks) => void
}

export function CompetitorRow({ item: { business, distanceKm }, marks, onMarksChange }: CompetitorRowProps) {
  const noteId = useId()
  const [draft, setDraft] = useState<string | null>(null)
  const mark = marks.get(business.key)
  const kind = SHOP_KIND_OPTIONS.find((option) => option.value === business.shopKind)?.label
  const isPlain = business.match !== 'needs_checking'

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
        {displayLabels(business).map((label, index) => (
          <Badge key={label} variant={index === 0 && isPlain ? 'neutral' : 'warning'}>
            {label}
          </Badge>
        ))}
        {mark?.status ? (
          <Badge variant="accent">{mark.status === 'tracked' ? 'Tracked' : 'Not a competitor'}</Badge>
        ) : null}
      </div>
      {dataNotes(business).map((note) => (
        <p key={note} className="font-body text-body-sm text-on-surface-variant">
          {note}
        </p>
      ))}

      {mark?.note && draft === null ? (
        <p className="rounded bg-surface-container-low border border-outline-variant px-gutter-md py-gutter-sm font-body text-body-md text-on-surface whitespace-pre-wrap [overflow-wrap:anywhere]">
          <span className="font-bold">Your note:</span> {mark.note}
        </p>
      ) : null}

      {draft === null ? (
        <div className="flex flex-wrap gap-gutter-xs">
          <Button
            variant="secondary"
            size="sm"
            aria-label={`${mark?.status === 'tracked' ? 'Stop tracking' : 'Track'} ${business.name}`}
            onClick={() => onMarksChange(toggleStatus(marks, business, 'tracked'))}
          >
            {mark?.status === 'tracked' ? 'Stop tracking' : 'Track'}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            aria-label={`${mark?.status === 'not_competitor' ? 'Undo not a competitor' : 'Not a competitor'}: ${business.name}`}
            onClick={() => onMarksChange(toggleStatus(marks, business, 'not_competitor'))}
          >
            {mark?.status === 'not_competitor' ? 'Undo' : 'Not a competitor'}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            aria-label={`${mark?.note ? 'Edit' : 'Add'} note: ${business.name}`}
            onClick={() => setDraft(mark?.note ?? '')}
          >
            {mark?.note ? 'Edit note' : 'Add note'}
          </Button>
        </div>
      ) : (
        <form
          className="flex flex-col gap-gutter-xs"
          onSubmit={(event) => {
            event.preventDefault()
            onMarksChange(setNote(marks, business, draft))
            setDraft(null)
          }}
        >
          <label htmlFor={noteId} className="font-label text-label-sm text-on-surface-variant">
            Private note (temporary, not saved)
          </label>
          <textarea
            id={noteId}
            rows={3}
            maxLength={NOTE_LIMIT}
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
