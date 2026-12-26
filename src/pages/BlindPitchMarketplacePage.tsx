import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ExpressInterestModal,
  type ExpressInterestSubmitPayload,
} from '../components/marketplace/ExpressInterestModal.tsx'
import { PitchProfileCard } from '../components/marketplace/PitchProfileCard.tsx'
import { EmptyPanel } from '../components/staff/StaffPageParts.tsx'
import { Button } from '../components/ui/Button.tsx'
import { SearchInput } from '../components/ui/SearchInput.tsx'
import { SelectInput, type SelectOption } from '../components/ui/SelectInput.tsx'
import { StatusBanner } from '../components/ui/StatusBanner.tsx'
import { getButtonClasses } from '../components/ui/buttonStyles.ts'
import { useAuth } from '../hooks/useAuth.ts'
import { supabase } from '../lib/supabase.ts'
import {
  asMarketplaceClient,
  expressPitchInterest,
  fetchInvestorInterestRequests,
  fetchPublishedBlindPitches,
} from '../services/marketplaceService.ts'
import {
  PERSISTENT_PITCH_SECTORS,
  type InvestorSubmittedInterestRecord,
  type PersistentPitchSector,
  type PublishedBlindPitch,
} from '../types/marketplace.ts'
import {
  PERSISTENT_SECTOR_LABELS,
  revenueScaleCrores,
} from '../utils/marketplaceDisplay.ts'

type SectorFilter = 'all' | PersistentPitchSector

const ALL_SECTOR_VALUES: readonly SectorFilter[] = [
  'all',
  ...PERSISTENT_PITCH_SECTORS,
]

export function BlindPitchMarketplacePage() {
  const { profile } = useAuth()
  const investorName = profile?.fullName?.trim() || 'Verified Investor'
  const investorFirm =
    profile?.organizationName?.trim() || 'Independent Investor'

  const [pitches, setPitches] = useState<readonly PublishedBlindPitch[]>([])
  const [submittedInterests, setSubmittedInterests] = useState<
    readonly InvestorSubmittedInterestRecord[]
  >([])
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [selectedSector, setSelectedSector] = useState<SectorFilter>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [modalPitch, setModalPitch] = useState<PublishedBlindPitch | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [modalError, setModalError] = useState<string | null>(null)
  const [submissionFeedback, setSubmissionFeedback] = useState<string | null>(
    null,
  )

  const [reloadTick, setReloadTick] = useState(0)

  const triggerReload = () => {
    setIsLoading(true)
    setLoadError(null)
    setReloadTick((t) => t + 1)
  }

  useEffect(() => {
    let cancelled = false
    const client = asMarketplaceClient(supabase)
    void Promise.all([
      fetchPublishedBlindPitches(client),
      fetchInvestorInterestRequests(client),
    ]).then(([pitchesResult, interestsResult]) => {
      if (cancelled) return
      if (!pitchesResult.ok) {
        setLoadError(pitchesResult.error.message)
        setPitches([])
        setIsLoading(false)
        return
      }
      setPitches(pitchesResult.value)
      if (interestsResult.ok) {
        setSubmittedInterests(interestsResult.value)
        setLoadError(null)
      } else {
        setLoadError(interestsResult.error.message)
      }
      setIsLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [reloadTick])

  const interestByPitchId = useMemo(() => {
    const map = new Map<string, InvestorSubmittedInterestRecord>()
    for (const item of submittedInterests) {
      if (!map.has(item.pitchId)) {
        map.set(item.pitchId, item)
      }
    }
    return map
  }, [submittedInterests])

  const sectorOptionsWithCounts: readonly SelectOption<SectorFilter>[] = useMemo(
    () =>
      ALL_SECTOR_VALUES.map((value) => ({
        value,
        label: `${PERSISTENT_SECTOR_LABELS[value]} (${
          value === 'all'
            ? pitches.length
            : pitches.filter((pitch) => pitch.sector === value).length
        })`,
      })),
    [pitches],
  )

  const filteredPitches = useMemo(() => {
    const query = searchQuery.trim().toLowerCase()
    return pitches.filter((pitch) => {
      if (selectedSector !== 'all' && pitch.sector !== selectedSector) {
        return false
      }
      if (query) {
        const matches = [
          pitch.pitchCode,
          pitch.sectorTitle,
          pitch.coarseLocation,
          pitch.growthOpportunity,
          pitch.raiseStructureLabel,
          PERSISTENT_SECTOR_LABELS[pitch.sector],
        ].some((field) => field.toLowerCase().includes(query))
        if (!matches) return false
      }
      return true
    })
  }, [pitches, searchQuery, selectedSector])

  const scaleCrores = useMemo(() => revenueScaleCrores(pitches), [pitches])
  const hasFilters = selectedSector !== 'all' || searchQuery.trim() !== ''

  const handleResetFilters = () => {
    setSelectedSector('all')
    setSearchQuery('')
  }

  const handleSubmitInterest = async (
    payload: ExpressInterestSubmitPayload,
  ) => {
    setIsSubmitting(true)
    setModalError(null)
    const result = await expressPitchInterest(asMarketplaceClient(supabase), {
      idempotencyKey: payload.idempotencyKey,
      pitchId: payload.pitch.id,
      proposedAmountInr: payload.proposedAmountInr,
      thesis: payload.thesis,
    })
    setIsSubmitting(false)

    if (!result.ok) {
      setModalError(result.error.message)
      if (result.error.kind === 'duplicate_interest') {
        triggerReload()
      }
      return
    }

    const { businessId: _omitted, ...investorSafeRecord } = result.value
    void _omitted
    setSubmittedInterests((prev) => [
      investorSafeRecord,
      ...prev.filter((item) => item.id !== investorSafeRecord.id),
    ])
    setModalPitch(null)
    setModalError(null)
    setSubmissionFeedback(
      `Submitted interest for ${payload.pitch.pitchCode}. Store identity remains hidden unless the shop owner explicitly grants consent.`,
    )
  }

  return (
    <div className="flex flex-col gap-gutter-lg min-w-0">
      <header className="flex flex-wrap items-end justify-between gap-gutter-md">
        <div className="min-w-0 flex-1 basis-80">
          <h2 className="font-headline text-headline-lg-mobile sm:text-headline-lg text-on-surface">
            Shops looking for funding
          </h2>
          <p className="max-w-2xl font-body text-body-md text-on-surface-variant">
            Store names, owner names, and contact details stay hidden until the
            shop owner explicitly approves your request. Signed in as{' '}
            {investorFirm}.
          </p>
        </div>
        <div className="w-full sm:w-auto flex flex-wrap items-center gap-gutter-sm">
          <SearchInput
            label="Search blind pitches"
            placeholder="Pitch code, sector or structure"
            value={searchQuery}
            onChange={setSearchQuery}
            className="w-full sm:w-64 max-w-none!"
          />
          <SelectInput<SectorFilter>
            label="Sector"
            hideLabel
            options={sectorOptionsWithCounts}
            value={selectedSector}
            onChange={setSelectedSector}
            containerClassName="w-full sm:w-56"
          />
        </div>
      </header>

      <StatusBanner
        tone="privacy"
        title="Verified anonymized marketplace"
        description="Only retailers who explicitly opted in to publish appear here. Business identities are disclosed server-side only after owner consent."
      />

      {submissionFeedback ? (
        <StatusBanner
          tone="success"
          title="Interest submitted"
          description={submissionFeedback}
          actions={
            <Link
              to="/marketplace/interests"
              className={getButtonClasses({ variant: 'secondary', size: 'sm' })}
            >
              View my interests
            </Link>
          }
        />
      ) : null}

      {loadError ? (
        <div className="rounded-xl bg-surface-container border border-outline-variant p-gutter-md flex flex-wrap items-center justify-between gap-gutter-sm">
          <p role="alert" className="font-body text-body-md text-error">
            {loadError}
          </p>
          <Button variant="secondary" size="sm" onClick={triggerReload}>
            Retry
          </Button>
        </div>
      ) : null}

      {isLoading ? (
        <p className="font-body text-body-md text-on-surface-variant">
          Loading published blind pitches…
        </p>
      ) : filteredPitches.length === 0 ? (
        <EmptyPanel
          title={
            hasFilters
              ? 'No shops match these filters'
              : 'No published blind pitches yet'
          }
        >
          <p>
            {hasFilters
              ? 'Clear the search or sector filter to see all published listings.'
              : 'No retailers have published an anonymized pitch yet. Check back soon or refresh to load new listings.'}
          </p>
          {hasFilters ? (
            <Button variant="secondary" onClick={handleResetFilters}>
              Reset filters
            </Button>
          ) : (
            <Button variant="secondary" onClick={triggerReload}>
              Refresh marketplace
            </Button>
          )}
        </EmptyPanel>
      ) : (
        <section
          aria-label="Anonymized retailer pitch profiles"
          className="grid grid-cols-1 lg:grid-cols-2 gap-gutter-lg"
        >
          {filteredPitches.map((pitch) => (
            <PitchProfileCard
              key={pitch.id}
              pitch={pitch}
              scaleCrores={scaleCrores}
              submittedRequest={interestByPitchId.get(pitch.id)}
              onExpressInterest={(selected) => {
                setModalError(null)
                setModalPitch(selected)
              }}
            />
          ))}
        </section>
      )}

      <ExpressInterestModal
        pitch={modalPitch}
        investorName={investorName}
        investorFirm={investorFirm}
        isSubmitting={isSubmitting}
        serverError={modalError}
        onClose={() => {
          if (!isSubmitting) {
            setModalPitch(null)
            setModalError(null)
          }
        }}
        onSubmit={(payload) => void handleSubmitInterest(payload)}
      />
    </div>
  )
}
