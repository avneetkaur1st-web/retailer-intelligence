import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ExpressInterestModal } from '../components/marketplace/ExpressInterestModal.tsx'
import { PitchProfileCard } from '../components/marketplace/PitchProfileCard.tsx'
import { EmptyPanel } from '../components/staff/StaffPageParts.tsx'
import { Button } from '../components/ui/Button.tsx'
import { SearchInput } from '../components/ui/SearchInput.tsx'
import { SelectInput, type SelectOption } from '../components/ui/SelectInput.tsx'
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

  const sectorOptionsWithCounts: readonly SelectOption<PitchSector>[] = useMemo(
    () =>
      PITCH_SECTOR_OPTIONS.map(({ value, label }) => ({
        value,
        label: `${label} (${
          value === 'all'
            ? ANONYMIZED_PITCH_PROFILES.length
            : ANONYMIZED_PITCH_PROFILES.filter((pitch) => pitch.sector === value).length
        })`,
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
      <header className="flex flex-wrap items-end justify-between gap-gutter-md">
        <div className="min-w-0 flex-1 basis-80">
          <h2 className="font-headline text-headline-lg-mobile sm:text-headline-lg text-on-surface">Shops looking for funding</h2>
          <p className="max-w-2xl font-body text-body-md text-on-surface-variant">
            Store names, contact details and tax IDs stay hidden until the owner agrees. You are browsing as the demo account {currentInvestor.firmName}.
          </p>
        </div>
        <div className="w-full sm:w-auto flex flex-wrap items-center gap-gutter-sm">
          <SearchInput
            label="Search blind pitches"
            placeholder="ID, sector or structure"
            value={searchQuery}
            onChange={setSearchQuery}
            className="w-full sm:w-64 max-w-none!"
          />
          <SelectInput<PitchSector>
            label="Sector"
            hideLabel
            options={sectorOptionsWithCounts}
            value={selectedSector}
            onChange={setSelectedSector}
            containerClassName="w-full sm:w-56"
          />
        </div>
      </header>

      <StatusBanner tone="info" title="Demo profiles" description={MARKETPLACE_DEMO_NOTICE} />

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
              See my interests
            </Link>
          }
        />
      ) : null}

      {hasFilters ? (
        <div className="flex flex-wrap items-center gap-gutter-md">
          <p role="status" className="font-body text-body-md text-on-surface-variant tabular-nums">
            Showing {filteredPitches.length} of {ANONYMIZED_PITCH_PROFILES.length} anonymized profiles
          </p>
          <Button variant="secondary" size="sm" onClick={handleResetFilters}>Reset filters</Button>
        </div>
      ) : null}

      {filteredPitches.length === 0 ? (
        <EmptyPanel title="No anonymized pitches match your filters">
          <p>Clear the search or choose another sector to see every sample profile.</p>
        </EmptyPanel>
      ) : (
        <section aria-label="Anonymized business profiles" className="grid grid-cols-1 xl:grid-cols-2 gap-gutter-md">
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
