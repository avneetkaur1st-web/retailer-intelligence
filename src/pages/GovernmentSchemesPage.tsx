import { ExternalLink } from 'lucide-react'
import { useMemo, useState } from 'react'
import { SchemeCard } from '../components/schemes/SchemeCard.tsx'
import { SchemeDetailModal, SchemeDetails } from '../components/schemes/SchemeDetailModal.tsx'
import { SchemeMatchSummary } from '../components/schemes/SchemeMatchSummary.tsx'
import { CountTabs, EmptyPanel, type CountTab } from '../components/staff/StaffPageParts.tsx'
import { Button } from '../components/ui/Button.tsx'
import { SearchInput } from '../components/ui/SearchInput.tsx'
import { SelectInput, type SelectOption } from '../components/ui/SelectInput.tsx'
import { getButtonClasses } from '../components/ui/buttonStyles.ts'
import {
  GOVERNMENT_SCHEMES,
  SCHEME_CATEGORY_OPTIONS,
  SCHEME_GOVERNANCE_OPTIONS,
  SCHEME_TYPE_OPTIONS,
} from '../data/schemesData.ts'
import { useBusiness } from '../hooks/useBusiness.ts'
import { useMediaQuery } from '../hooks/useMediaQuery.ts'
import type { BusinessRecord } from '../types/business.ts'
import type {
  GovernmentScheme,
  SchemeBusinessCategory,
  SchemeFilterState,
  SchemeGovernanceFilter,
  SchemeLocationFilter,
  SchemeType,
} from '../types/schemes.ts'
import {
  applicableSchemes,
  buildRetailerSchemeProfile,
  computeSchemeSummaryStats,
  defaultSchemeFiltersForBusiness,
  evaluateSchemesForBusiness,
  filterAndSortSchemes,
  hasActiveSchemeFilters,
  isSchemeAvailableInLocation,
  schemeLocationOptions,
} from '../utils/schemeMatcher.ts'

const withCounts = <T extends string>(options: readonly CountTab<T>[]): SelectOption<T>[] =>
  options.map(({ value, label, count }) => ({ value, label: `${label} (${count})` }))

export function GovernmentSchemesPage() {
  const { business } = useBusiness()
  return <GovernmentSchemesContent key={business?.id ?? 'none'} business={business} />
}

function GovernmentSchemesContent({ business }: { business: BusinessRecord | null }) {
  const defaultFilters = useMemo(() => defaultSchemeFiltersForBusiness(business), [business])
  const [filters, setFilters] = useState<SchemeFilterState>(defaultFilters)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [isDialogOpen, setIsDialogOpen] = useState(false)
  const isWide = useMediaQuery('(min-width: 1280px)')

  const retailerProfile = useMemo(() => buildRetailerSchemeProfile(business), [business])
  const evaluatedSchemes = useMemo(
    () => evaluateSchemesForBusiness(GOVERNMENT_SCHEMES, business),
    [business],
  )

  const [showNotApplicable, setShowNotApplicable] = useState(false)
  const matching = useMemo(
    () => filterAndSortSchemes(evaluatedSchemes, filters),
    [evaluatedSchemes, filters],
  )
  const applicable = useMemo(() => applicableSchemes(matching), [matching])
  // Ruled-out schemes are hidden until asked for; every count follows the list.
  const notApplicableCount = matching.length - applicable.length
  const filteredSchemes = showNotApplicable ? matching : applicable

  const summaryStats = useMemo(
    () => computeSchemeSummaryStats(filteredSchemes),
    [filteredSchemes],
  )

  const locationScopedSchemes = useMemo(() => {
    const inLocation = evaluatedSchemes.filter((scheme) =>
      isSchemeAvailableInLocation(scheme, filters.location),
    )
    return showNotApplicable ? inLocation : applicableSchemes(inLocation)
  }, [evaluatedSchemes, filters.location, showNotApplicable])

  const governanceFilterOptions: readonly CountTab<SchemeGovernanceFilter>[] =
    useMemo(
      () =>
        SCHEME_GOVERNANCE_OPTIONS.map((option) => ({
          ...option,
          count:
            option.value === 'all'
              ? locationScopedSchemes.length
              : locationScopedSchemes.filter(
                  (s) => s.jurisdiction === option.value,
                ).length,
        })),
      [locationScopedSchemes],
    )

  const categoryFilterOptions: readonly CountTab<SchemeBusinessCategory>[] =
    useMemo(
      () =>
        SCHEME_CATEGORY_OPTIONS.map((option) => ({
          ...option,
          count:
            option.value === 'all'
              ? locationScopedSchemes.length
              : locationScopedSchemes.filter((s) =>
                  s.businessCategories.includes(
                    option.value as Exclude<SchemeBusinessCategory, 'all'>,
                  ),
                ).length,
        })),
      [locationScopedSchemes],
    )

  const schemeTypeFilterOptions: readonly CountTab<SchemeType>[] = useMemo(
    () =>
      SCHEME_TYPE_OPTIONS.map((option) => ({
        ...option,
        count:
          option.value === 'all'
            ? locationScopedSchemes.length
            : locationScopedSchemes.filter((s) =>
                s.schemeTypes.includes(
                  option.value as Exclude<SchemeType, 'all'>,
                ),
              ).length,
      })),
    [locationScopedSchemes],
  )

  const selected = filteredSchemes.find((s) => s.id === selectedId) ?? null
  // Beside the list there is always one open; in a dialog only after a click.
  const shown = isWide ? (selected ?? filteredSchemes[0] ?? null) : null

  const openDetails = (scheme: GovernmentScheme) => {
    setSelectedId(scheme.id)
    setIsDialogOpen(true)
  }

  const filtersModified = hasActiveSchemeFilters(filters, defaultFilters)

  const handleResetFilters = () => {
    setFilters(defaultFilters)
  }

  return (
    <div className="flex flex-col gap-gutter-lg min-w-0">
      <header className="flex flex-wrap items-start justify-between gap-gutter-md">
        <div className="min-w-0 max-w-3xl">
          <h2 className="font-headline text-headline-sm text-on-surface">Government scheme discovery</h2>
          <p className="font-body text-body-md text-on-surface-variant">
            Explore official Central and State MSME, credit-guarantee, food-processing, and ONDC digital enablement programmes relevant to small Indian retailers. Matches are preliminary indicators only and do not guarantee eligibility or government approval.
          </p>
        </div>
        <a
          href="https://www.myscheme.gov.in"
          target="_blank"
          rel="noopener noreferrer"
          className={getButtonClasses({ variant: 'secondary', size: 'sm' })}
          aria-label="Open National myScheme.gov.in portal in new tab"
        >
          Browse myScheme.gov.in
          <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        </a>
      </header>

      <SchemeMatchSummary
        profile={retailerProfile}
        demoNotice="Preliminary informational guidance based on your active store profile. Final eligibility is determined strictly by the respective Government portal, Nodal Agency, or lending bank."
        stats={summaryStats}
      />

      <section aria-label="Scheme filters" className="min-w-0 flex flex-col gap-gutter-md">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 items-end gap-gutter-md">
          <SearchInput
            label="Search government schemes"
            placeholder="Scheme, ministry or NIC code"
            value={filters.searchQuery}
            onChange={(value) => setFilters((prev) => ({ ...prev, searchQuery: value }))}
            className="min-w-0! w-full max-w-none!"
          />
          <SelectInput<SchemeLocationFilter>
            label="Location"
            layout="stacked"
            options={schemeLocationOptions(business)}
            value={filters.location}
            onChange={(value) => setFilters((prev) => ({ ...prev, location: value }))}
          />
          <SelectInput<SchemeGovernanceFilter>
            label="Governance level"
            layout="stacked"
            options={withCounts(governanceFilterOptions)}
            value={filters.governance}
            onChange={(value) => setFilters((prev) => ({ ...prev, governance: value }))}
          />
          <SelectInput<SchemeBusinessCategory>
            label="Business category"
            layout="stacked"
            options={withCounts(categoryFilterOptions)}
            value={filters.businessCategory}
            onChange={(value) => setFilters((prev) => ({ ...prev, businessCategory: value }))}
          />
        </div>
        <CountTabs<SchemeType>
          ariaLabel="Filter by scheme type"
          options={schemeTypeFilterOptions}
          value={filters.schemeType}
          onChange={(value) => setFilters((prev) => ({ ...prev, schemeType: value }))}
        />
        <div className="flex flex-wrap items-center gap-gutter-md">
          <p role="status" className="font-body text-body-md text-on-surface-variant tabular-nums">
            Showing {filteredSchemes.length} of {GOVERNMENT_SCHEMES.length} reference schemes
          </p>
          {notApplicableCount > 0 ? (
            <Button variant="secondary" size="sm" onClick={() => setShowNotApplicable((shown) => !shown)}>
              {showNotApplicable ? 'Hide' : 'Show'} {notApplicableCount}{' '}
              {notApplicableCount === 1 ? 'scheme that does' : 'schemes that do'} not apply to your shop
            </Button>
          ) : null}
          {filtersModified ? (
            <Button variant="secondary" size="sm" onClick={handleResetFilters}>
              Reset filters
            </Button>
          ) : null}
        </div>
      </section>

      {filteredSchemes.length === 0 ? (
        <EmptyPanel title="No schemes match the selected filters">
          <p>Clear the search or reset the filters to see every scheme again.</p>
          <Button onClick={handleResetFilters}>Reset all filters</Button>
        </EmptyPanel>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_24rem] items-start gap-gutter-md">
          <section aria-label="Matched government schemes" className="min-w-0 flex flex-col gap-gutter-sm">
            {filteredSchemes.map((scheme) => (
              <SchemeCard key={scheme.id} scheme={scheme} isSelected={scheme.id === shown?.id} onOpenDetails={openDetails} />
            ))}
          </section>
          {shown ? (
            <aside
              key={shown.id}
              aria-label="Selected scheme"
              tabIndex={0}
              className="sticky top-20 max-h-[calc(100dvh-6rem)] overflow-y-auto min-w-0 rounded-xl bg-pink p-gutter-lg flex flex-col gap-gutter-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <div>
                <h3 className="font-headline text-headline-md text-on-surface break-words">{shown.name}</h3>
                <p className="font-body text-body-sm text-on-surface">{shown.department}</p>
              </div>
              <SchemeDetails scheme={shown} />
            </aside>
          ) : null}
        </div>
      )}

      <SchemeDetailModal
        scheme={!isWide && isDialogOpen ? selected : null}
        onClose={() => setIsDialogOpen(false)}
      />
    </div>
  )
}
