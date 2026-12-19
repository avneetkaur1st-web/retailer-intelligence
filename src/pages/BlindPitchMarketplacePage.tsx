import { Info, RotateCcw, SearchX } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ExpressInterestModal } from '../components/marketplace/ExpressInterestModal.tsx'
import { PitchProfileCard } from '../components/marketplace/PitchProfileCard.tsx'
import { Badge } from '../components/ui/Badge.tsx'
import { Button } from '../components/ui/Button.tsx'
import { FilterPills, type FilterOption } from '../components/ui/FilterPills.tsx'
import { SearchInput } from '../components/ui/SearchInput.tsx'
import { StatusBanner } from '../components/ui/StatusBanner.tsx'
import { getButtonClasses } from '../components/ui/buttonStyles.ts'
import {
  ANONYMIZED_PITCH_PROFILES,
  MARKETPLACE_DEMO_NOTICE,
  PITCH_SECTOR_OPTIONS,
} from '../data/marketplaceData.ts'
import { useDemoMarketplace } from '../hooks/useDemoMarketplace.ts'
import type {
  AnonymizedPitchProfile,
  PitchSector,
} from '../types/marketplace.ts'

export function BlindPitchMarketplacePage() {
  const {
    currentInvestor,
    getInterestForPitchByCurrentInvestor,
    expressInterest,
  } = useDemoMarketplace()

  const [selectedSector, setSelectedSector] = useState<PitchSector>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [modalPitch, setModalPitch] = useState<AnonymizedPitchProfile | null>(
    null,
  )
  const [submissionFeedback, setSubmissionFeedback] = useState<string | null>(
    null,
  )

  const sectorOptionsWithCounts: readonly FilterOption<PitchSector>[] = useMemo(
    () =>
      PITCH_SECTOR_OPTIONS.map((option) => ({
        ...option,
        count:
          option.value === 'all'
            ? ANONYMIZED_PITCH_PROFILES.length
            : ANONYMIZED_PITCH_PROFILES.filter(
                (pitch) => pitch.sector === option.value,
              ).length,
      })),
    [],
  )

  const filteredPitches = useMemo(() => {
    const query = searchQuery.trim().toLowerCase()
    return ANONYMIZED_PITCH_PROFILES.filter((pitch) => {
      if (selectedSector !== 'all' && pitch.sector !== selectedSector) {
        return false
      }
      if (query) {
        const matches = [
          pitch.id,
          pitch.eyebrow,
          pitch.sectorTitle,
          pitch.coarseLocation,
          pitch.growthOpportunity,
          pitch.raiseStructureLabel,
        ].some((field) => field.toLowerCase().includes(query))
        if (!matches) return false
      }
      return true
    })
  }, [searchQuery, selectedSector])

  const hasFilters = selectedSector !== 'all' || searchQuery.trim() !== ''

  const handleResetFilters = () => {
    setSelectedSector('all')
    setSearchQuery('')
  }

  const handleSubmitInterest = (payload: {
    pitch: AnonymizedPitchProfile
    proposedAmountInr: number
    thesis: string
  }) => {
    const created = expressInterest(payload)
    setModalPitch(null)
    setSubmissionFeedback(
      `Submitted simulated interest (${created.id}) for ${payload.pitch.eyebrow}. Store identity remains hidden unless the owner grants consent.`,
    )
  }

  return (
    <div className="flex flex-col gap-gutter-lg min-w-0">
      <StatusBanner
        tone="info"
        icon={<Info className="w-4 h-4 text-accent" />}
        description={MARKETPLACE_DEMO_NOTICE}
        badge={<Badge variant="neutral">Simulated Demo</Badge>}
      />

      {submissionFeedback ? (
        <StatusBanner
          tone="success"
          announce
          description={submissionFeedback}
          actions={
            <Link
              to="/marketplace/interests"
              className={getButtonClasses({ variant: 'secondary', size: 'sm' })}
            >
              View My Submitted Interests
            </Link>
          }
        />
      ) : null}

      {/* Intro & Filter Controls */}
      <section
        aria-label="Marketplace filters"
        className="rounded-md bg-surface-container border border-outline-variant p-gutter-md flex flex-col gap-gutter-md"
      >
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-gutter-md">
          <div className="min-w-0">
            <h2 className="font-headline text-headline-md text-on-surface">
              Anonymized Retail Investment Opportunities
            </h2>
            <p className="font-body text-body-md text-on-surface-variant mt-gutter-xs">
              Browse blind pitch profiles as demo account{' '}
              <span className="text-on-surface font-medium">
                {currentInvestor.firmName}
              </span>
              . Store names, contact details, and tax IDs stay hidden prior to owner consent.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-gutter-sm shrink-0">
            <SearchInput
              label="Search blind pitches"
              placeholder="Search #RI ID, sector, or structure..."
              value={searchQuery}
              onChange={setSearchQuery}
              className="min-w-0 w-full sm:w-64"
            />
            {hasFilters ? (
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                onClick={handleResetFilters}
                className="self-start sm:self-auto"
              >
                Reset Filters
              </Button>
            ) : null}
          </div>
        </div>

        <div className="pt-gutter-sm border-t border-outline-variant flex flex-wrap items-center justify-between gap-gutter-sm">
          <FilterPills<PitchSector>
            ariaLabel="Filter anonymized pitches by sector"
            options={sectorOptionsWithCounts}
            value={selectedSector}
            onChange={setSelectedSector}
            inactiveSurface="low"
          />
          <span className="font-label text-label-sm text-on-surface-variant tabular-nums">
            Showing {filteredPitches.length} of{' '}
            {ANONYMIZED_PITCH_PROFILES.length} anonymized profiles
          </span>
        </div>
      </section>

      {/* Pitch Grid or Empty State */}
      {filteredPitches.length === 0 ? (
        <section
          aria-label="No matching pitch profiles"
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
              No anonymized pitches match your filters
            </h3>
            <p className="font-body text-body-md text-on-surface-variant">
              Clear your search text or switch sector filters to view all illustrative pitch profiles.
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
          aria-label="Anonymized business profiles"
          className="grid grid-cols-1 md:grid-cols-2 gap-gutter-lg"
        >
          {filteredPitches.map((pitch) => (
            <PitchProfileCard
              key={pitch.id}
              pitch={pitch}
              submittedRequest={getInterestForPitchByCurrentInvestor(pitch.id)}
              onExpressInterest={(item) => setModalPitch(item)}
            />
          ))}
        </section>
      )}

      <ExpressInterestModal
        pitch={modalPitch}
        investor={currentInvestor}
        onClose={() => setModalPitch(null)}
        onSubmit={handleSubmitInterest}
      />
    </div>
  )
}
