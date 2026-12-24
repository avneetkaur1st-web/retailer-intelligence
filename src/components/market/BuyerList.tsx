import { useState } from 'react'
import type { NearbyBusiness } from '../../marketIntelligence/types.ts'
import type { BusinessCategory } from '../../types/business.ts'
import type { SavedBuyersMap } from '../../utils/buyerSaved.ts'
import { Button } from '../ui/Button.tsx'
import { BuyerRow } from './BuyerRow.tsx'

const PAGE = 50

export interface BuyerListProps {
  readonly businesses: readonly NearbyBusiness[]
  readonly ownKind: BusinessCategory | undefined
  readonly savedBuyers: SavedBuyersMap
  readonly onSavedBuyersChange: (entries: SavedBuyersMap) => void
}

export function BuyerList({ businesses, ownKind, savedBuyers, onSavedBuyersChange }: BuyerListProps) {
  const [limit, setLimit] = useState(PAGE)
  const shown = businesses.slice(0, limit)
  return (
    <div className="min-w-0 flex flex-col gap-gutter-md">
      <ul
        aria-label="Potential buyers"
        className="rounded-xl bg-surface-container px-gutter-md sm:px-gutter-lg divide-y divide-outline-variant"
      >
        {shown.map((item) => (
          <BuyerRow
            key={item.business.key}
            item={item}
            ownKind={ownKind}
            savedBuyers={savedBuyers}
            onSavedBuyersChange={onSavedBuyersChange}
          />
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-gutter-md">
        <p className="font-body text-body-sm text-on-surface-variant tabular-nums">
          Showing {shown.length.toLocaleString('en-IN')} of {businesses.length.toLocaleString('en-IN')}. Surest matches first, then nearest.
        </p>
        {shown.length < businesses.length ? (
          <Button variant="secondary" size="sm" onClick={() => setLimit(limit + PAGE)}>
            Show more
          </Button>
        ) : null}
      </div>
    </div>
  )
}
