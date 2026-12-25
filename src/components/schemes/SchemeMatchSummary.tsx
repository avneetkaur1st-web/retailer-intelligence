import type { RetailerDemoMatchProfile } from '../../types/schemes.ts'
import type { SchemeSummaryStats } from '../../utils/schemeMatcher.ts'
import { StatusBanner } from '../ui/StatusBanner.tsx'

export interface SchemeMatchSummaryProps {
  profile: RetailerDemoMatchProfile
  demoNotice: string
  stats: SchemeSummaryStats
}

/** Whose sample profile the matches are for, and how many schemes are shown. */
export function SchemeMatchSummary({ profile, demoNotice, stats }: SchemeMatchSummaryProps) {
  const counts = [
    ['Preliminary matches', stats.preliminaryCount],
    ['Central or joint', stats.centralOrJointCount],
    ['Maharashtra State', stats.stateOnlyCount],
  ] as const
  const isIncomplete = profile.hasCompleteProfile === false
  return (
    <>
      <StatusBanner
        tone={isIncomplete ? 'warning' : 'info'}
        title={isIncomplete ? 'Business profile incomplete' : 'Store scheme profile'}
        description={
          isIncomplete
            ? 'Complete your business setup (store name, state, category, and turnover band) to evaluate scheme eligibility.'
            : demoNotice
        }
      />
      <section
        aria-label="Personalized scheme matching summary"
        className="min-w-0 rounded-xl bg-surface-container p-gutter-md sm:p-gutter-lg flex flex-wrap items-center justify-between gap-gutter-md"
      >
        <div className="min-w-0 flex-1 basis-72">
          <h3 className="font-title text-title-md text-on-surface">
            {profile.isDemoData
              ? `Matched for ${profile.storeName}, a sample shop`
              : `Matched for ${profile.storeName}`}
          </h3>
          <p className="font-body text-body-md text-on-surface">
            {profile.locationLabel}, {profile.primarySectorLabel}, {profile.annualTurnoverBand}
          </p>
          <p className="font-body text-body-sm text-on-surface-variant">
            {profile.udyamDemoNote}. Preliminary match only: final eligibility and terms must be verified on the official portal or lending bank.
          </p>
        </div>
        <dl className="flex flex-wrap gap-x-gutter-lg gap-y-gutter-sm">
          {counts.map(([label, value]) => (
            <div key={label} className="flex flex-col-reverse">
              <dt className="font-body text-body-sm text-on-surface-variant">{label}</dt>
              <dd className="font-headline text-headline-lg-mobile tabular-nums text-on-surface">{value}</dd>
            </div>
          ))}
        </dl>
      </section>
    </>
  )
}
