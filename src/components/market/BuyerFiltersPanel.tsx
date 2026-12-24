import { MARKET_CATEGORIES } from '../../marketIntelligence/categories.ts'
import { toggleBuyerCategory, type BuyerFilters } from '../../utils/buyerSearch.ts'
import { RADIUS_OPTIONS, radiusFromOption, SHOP_KIND_OPTIONS } from '../../utils/competitorSearch.ts'
import { Button } from '../ui/Button.tsx'
import { SegmentedToggle } from '../ui/SegmentedToggle.tsx'
import { SelectInput } from '../ui/SelectInput.tsx'

export interface BuyerFiltersPanelProps {
  readonly filters: BuyerFilters
  readonly isChanged: boolean
  readonly canClear: boolean
  readonly isLoading: boolean
  readonly onChange: (filters: BuyerFilters) => void
  readonly onSearch: () => void
  readonly onClear: () => void
}

const LABEL = 'font-label text-label-sm text-on-surface-variant'

export function BuyerFiltersPanel({
  filters, isChanged, canClear, isLoading, onChange, onSearch, onClear,
}: BuyerFiltersPanelProps) {
  const hasCategory = filters.categories.length > 0
  return (
    <form
      aria-label="Search for potential buyers"
      onSubmit={(event) => {
        event.preventDefault()
        if (hasCategory) onSearch()
      }}
      className="rounded-xl bg-surface-container p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md"
    >
      <div className="flex flex-wrap items-end gap-x-gutter-lg gap-y-gutter-md">
        <div className="flex flex-col gap-gutter-xs max-w-full">
          <span className={LABEL}>Distance from your shop</span>
          <SegmentedToggle
            ariaLabel="Distance from your shop"
            options={RADIUS_OPTIONS}
            value={String(filters.radiusKm)}
            onChange={(value) => onChange({ ...filters, radiusKm: radiusFromOption(value) })}
            className="self-start max-w-full"
          />
        </div>
        {filters.categories.includes('shopping') ? (
          <SelectInput
            label="Kind of shop"
            layout="stacked"
            containerClassName="w-full sm:w-72"
            options={SHOP_KIND_OPTIONS}
            value={filters.shopKind}
            onChange={(shopKind) => onChange({ ...filters, shopKind })}
          />
        ) : null}
      </div>

      <div className="flex flex-col gap-gutter-xs">
        <span className={LABEL}>Kinds of business</span>
        <div role="group" aria-label="Kinds of business" className="flex flex-wrap gap-gutter-xs">
          {MARKET_CATEGORIES.map(({ value, label }) => {
            const isOn = filters.categories.includes(value)
            return (
              <button
                key={value}
                type="button"
                aria-pressed={isOn}
                onClick={() => onChange(toggleBuyerCategory(filters, value))}
                className={`min-h-9 px-gutter-sm py-gutter-xs rounded-full border font-label text-label-sm cursor-pointer transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                  isOn
                    ? 'bg-primary border-primary text-on-primary'
                    : 'bg-surface-container-low border-outline-variant text-on-surface-variant hover:text-on-surface hover:border-accent/60'
                }`}
              >
                {label}
              </button>
            )
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-gutter-sm">
        <Button type="submit" disabled={!hasCategory} isLoading={isLoading} loadingText="Searching…">
          Search
        </Button>
        <Button variant="secondary" disabled={!canClear || isLoading} onClick={onClear}>
          Clear filters
        </Button>
        <p role="status" className="font-body text-body-sm text-on-surface-variant">
          {!hasCategory
            ? 'Choose at least one kind of business.'
            : isChanged
              ? 'Press Search to update the results.'
              : ''}
        </p>
      </div>
    </form>
  )
}
