import { ExternalLink, RotateCcw, SearchX } from 'lucide-react'
import { useMemo, useState } from 'react'
import { SchemeCard } from '../components/schemes/SchemeCard.tsx'
import { SchemeDetailModal } from '../components/schemes/SchemeDetailModal.tsx'
import { SchemeMatchSummary } from '../components/schemes/SchemeMatchSummary.tsx'
import { Button } from '../components/ui/Button.tsx'
import { FilterPills, type FilterOption } from '../components/ui/FilterPills.tsx'
import { SearchInput } from '../components/ui/SearchInput.tsx'
import { SelectInput } from '../components/ui/SelectInput.tsx'
import { getButtonClasses } from '../components/ui/buttonStyles.ts'
import {
  GOVERNMENT_SCHEMES,
  SCHEMES_DEMO_NOTICE,
  SCHEMES_DEMO_PROFILE,
  SCHEME_CATEGORY_OPTIONS,
  SCHEME_GOVERNANCE_OPTIONS,
  SCHEME_LOCATION_OPTIONS,
  SCHEME_TYPE_OPTIONS,
} from '../data/schemesData.ts'
import type {
  GovernmentScheme,
  SchemeBusinessCategory,
  SchemeFilterState,
  SchemeGovernanceFilter,
  SchemeLocationFilter,
  SchemeType,
} from '../types/schemes.ts'
import {
  DEFAULT_SCHEME_FILTERS,
  computeSchemeSummaryStats,
  filterAndSortSchemes,
  hasActiveSchemeFilters,
  isSchemeAvailableInLocation,
} from '../utils/schemeMatcher.ts'

export function GovernmentSchemesPage() {
  const [filters, setFilters] = useState<SchemeFilterState>(
    DEFAULT_SCHEME_FILTERS,
  )
  const [selectedScheme, setSelectedScheme] =
    useState<GovernmentScheme | null>(null)

  const filteredSchemes = useMemo(
    () => filterAndSortSchemes(GOVERNMENT_SCHEMES, filters),
    [filters],
  )

  const summaryStats = useMemo(
    () => computeSchemeSummaryStats(filteredSchemes),
    [filteredSchemes],
  )

  const locationScopedSchemes = useMemo(
    () =>
      GOVERNMENT_SCHEMES.filter((scheme) =>
        isSchemeAvailableInLocation(scheme, filters.location),
      ),
    [filters.location],
  )

  const governanceFilterOptions: readonly FilterOption<SchemeGovernanceFilter>[] =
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

  const categoryFilterOptions: readonly FilterOption<SchemeBusinessCategory>[] =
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

  const schemeTypeFilterOptions: readonly FilterOption<SchemeType>[] = useMemo(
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

  const filtersModified = hasActiveSchemeFilters(filters)

  const handleResetFilters = () => {
    setFilters(DEFAULT_SCHEME_FILTERS)
  }

  return (
    <div className="flex flex-col gap-gutter-lg min-w-0">
      {/* Page Intro & Official Directory Link */}
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-gutter-md">
        <div className="min-w-0">
          <h2 className="font-headline text-headline-md text-on-surface">
            Government Scheme Discovery
          </h2>
          <p className="font-body text-body-md text-on-surface-variant mt-gutter-xs">
            Explore official Central and Maharashtra State MSME, credit-guarantee, food-processing, and ONDC digital enablement programmes relevant to small Indian retailers.
          </p>
        </div>

        <a
          href="https://www.myscheme.gov.in"
          target="_blank"
          rel="noopener noreferrer"
          className={`${getButtonClasses({ variant: 'secondary', size: 'sm' })} shrink-0 self-start sm:self-auto`}
          aria-label="Open National myScheme.gov.in portal in new tab"
        >
          <span>Browse myScheme.gov.in</span>
          <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        </a>
      </header>

      {/* Demo Notice & Personalized Summary */}
      <SchemeMatchSummary
        profile={SCHEMES_DEMO_PROFILE}
        demoNotice={SCHEMES_DEMO_NOTICE}
        stats={summaryStats}
      />

      {/* Search & Multi-Criteria Filters */}
      <section
        aria-label="Scheme filters"
        className="rounded-md bg-surface-container border border-outline-variant p-gutter-md flex flex-col gap-gutter-md"
      >
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-gutter-md">
          <SearchInput
            label="Search government schemes"
            placeholder="Search by scheme, ministry, NIC code, or portal..."
            value={filters.searchQuery}
            onChange={(value) =>
              setFilters((prev) => ({ ...prev, searchQuery: value }))
            }
            className="min-w-0 w-full md:max-w-sm"
          />

          <div className="flex flex-col sm:flex-row sm:items-center gap-gutter-sm min-w-0">
            <SelectInput<SchemeLocationFilter>
              label="Location"
              options={SCHEME_LOCATION_OPTIONS}
              value={filters.location}
              onChange={(value) =>
                setFilters((prev) => ({ ...prev, location: value }))
              }
              containerClassName="min-w-0 sm:min-w-[320px]"
            />

            {filtersModified ? (
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                onClick={handleResetFilters}
                className="self-start sm:self-auto shrink-0"
              >
                Reset Filters
              </Button>
            ) : null}
          </div>
        </div>

        <div className="flex flex-col gap-gutter-sm pt-gutter-sm border-t border-outline-variant">
          <div className="flex flex-col lg:flex-row lg:items-center gap-gutter-xs lg:gap-gutter-md">
            <span className="font-label text-label-sm text-on-surface-variant shrink-0 lg:w-36">
              Governance Level
            </span>
            <FilterPills<SchemeGovernanceFilter>
              ariaLabel="Filter by governance level"
              options={governanceFilterOptions}
              value={filters.governance}
              onChange={(value) =>
                setFilters((prev) => ({ ...prev, governance: value }))
              }
              inactiveSurface="low"
            />
          </div>

          <div className="flex flex-col lg:flex-row lg:items-center gap-gutter-xs lg:gap-gutter-md">
            <span className="font-label text-label-sm text-on-surface-variant shrink-0 lg:w-36">
              Business Category
            </span>
            <FilterPills<SchemeBusinessCategory>
              ariaLabel="Filter by business category"
              options={categoryFilterOptions}
              value={filters.businessCategory}
              onChange={(value) =>
                setFilters((prev) => ({ ...prev, businessCategory: value }))
              }
              inactiveSurface="low"
            />
          </div>

          <div className="flex flex-col lg:flex-row lg:items-center gap-gutter-xs lg:gap-gutter-md">
            <span className="font-label text-label-sm text-on-surface-variant shrink-0 lg:w-36">
              Scheme Type
            </span>
            <FilterPills<SchemeType>
              ariaLabel="Filter by scheme type"
              options={schemeTypeFilterOptions}
              value={filters.schemeType}
              onChange={(value) =>
                setFilters((prev) => ({ ...prev, schemeType: value }))
              }
              inactiveSurface="low"
            />
          </div>
        </div>
      </section>

      {/* Active Result Count */}
      <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
        <p className="font-label text-label-md text-on-surface-variant tabular-nums">
          Showing {filteredSchemes.length} of {GOVERNMENT_SCHEMES.length}{' '}
          reference schemes
        </p>
        <p className="font-label text-label-sm text-on-surface-variant">
          Click any scheme title or View Details to inspect conditions &amp; official links
        </p>
      </div>

      {/* Scheme Cards Grid or Empty State */}
      {filteredSchemes.length === 0 ? (
        <section
          aria-label="No matching schemes"
          className="rounded-md bg-surface-container border border-outline-variant p-gutter-xl flex flex-col items-center text-center gap-gutter-md"
        >
          <span
            className="w-12 h-12 rounded-full bg-surface-container-high border border-outline-variant flex items-center justify-center text-on-surface-variant"
            aria-hidden="true"
          >
            <SearchX className="w-5 h-5" />
          </span>
          <div className="max-w-md flex flex-col gap-gutter-xs">
            <h3 className="font-title text-title-lg text-on-surface">
              No schemes match the selected filters
            </h3>
            <p className="font-body text-body-md text-on-surface-variant">
              Try clearing your search term or resetting the location, governance level, business category, and scheme type filters.
            </p>
          </div>
          <Button
            variant="primary"
            size="md"
            leftIcon={<RotateCcw className="w-4 h-4" />}
            onClick={handleResetFilters}
          >
            Reset All Filters
          </Button>
        </section>
      ) : (
        <section
          aria-label="Matched government schemes"
          className="grid grid-cols-1 xl:grid-cols-2 gap-gutter-lg"
        >
          {filteredSchemes.map((scheme) => (
            <SchemeCard
              key={scheme.id}
              scheme={scheme}
              onOpenDetails={(item) => setSelectedScheme(item)}
            />
          ))}
        </section>
      )}

      {/* Scheme Details Modal */}
      <SchemeDetailModal
        scheme={selectedScheme}
        onClose={() => setSelectedScheme(null)}
      />
    </div>
  )
}
