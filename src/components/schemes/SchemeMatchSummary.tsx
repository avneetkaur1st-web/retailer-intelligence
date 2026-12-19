import { Building2, CheckCircle2, Info, Landmark, ShieldAlert } from 'lucide-react'
import type { RetailerDemoMatchProfile } from '../../types/schemes.ts'
import type { SchemeSummaryStats } from '../../utils/schemeMatcher.ts'
import { KpiCard } from '../shared/KpiCard.tsx'
import { Badge } from '../ui/Badge.tsx'
import { StatusBanner } from '../ui/StatusBanner.tsx'

export interface SchemeMatchSummaryProps {
  profile: RetailerDemoMatchProfile
  demoNotice: string
  stats: SchemeSummaryStats
}

export function SchemeMatchSummary({
  profile,
  demoNotice,
  stats,
}: SchemeMatchSummaryProps) {
  return (
    <div className="flex flex-col gap-gutter-md">
      <StatusBanner
        tone="info"
        icon={<Info className="w-4 h-4 text-accent" />}
        description={demoNotice}
        badge={<Badge variant="neutral">Illustrative Demo</Badge>}
      />

      <section
        aria-label="Personalized scheme matching summary"
        className="rounded-md bg-surface-container border border-electric-blue/35 p-gutter-lg flex flex-col xl:flex-row xl:items-center justify-between gap-gutter-lg"
      >
        <div className="flex items-start gap-gutter-md min-w-0 flex-1">
          <span
            className="w-11 h-11 rounded-md bg-accent-container text-on-accent-container flex items-center justify-center shrink-0"
            aria-hidden="true"
          >
            <Landmark className="w-5 h-5" />
          </span>

          <div className="min-w-0 flex-1 flex flex-col gap-gutter-xs">
            <div className="flex flex-wrap items-center gap-gutter-sm">
              <h2 className="font-title text-title-lg text-on-surface">
                {profile.storeName}
              </h2>
              <Badge variant="accent">Sample Store Profile</Badge>
              <Badge variant="neutral">Preliminary Match Only</Badge>
            </div>

            <p className="font-body text-body-md text-on-surface-variant">
              {profile.locationLabel} • {profile.primarySectorLabel} •{' '}
              {profile.annualTurnoverBand}
            </p>

            <p className="font-label text-label-sm text-on-surface-variant flex items-center gap-gutter-xs">
              <ShieldAlert className="w-3.5 h-3.5 text-warning shrink-0" aria-hidden="true" />
              <span>
                {profile.udyamDemoNote}. Final eligibility &amp; terms must be verified on the official portal or lending bank.
              </span>
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-sm xl:w-[460px] shrink-0">
          <KpiCard
            label="Preliminary Matches"
            value={String(stats.preliminaryCount)}
            delta={`of ${stats.totalMatched} shown`}
            deltaTone="accent"
            valueTone="success"
            icon={<CheckCircle2 className="w-4 h-4" />}
            iconTone="success"
            density="compact"
            surfaceTone="low"
          />
          <KpiCard
            label="Central / Joint"
            value={String(stats.centralOrJointCount)}
            delta="Pan-India scope"
            deltaTone="default"
            valueTone="accent"
            icon={<Landmark className="w-4 h-4" />}
            iconTone="accent"
            density="compact"
            surfaceTone="low"
          />
          <KpiCard
            label="Maharashtra State"
            value={String(stats.stateOnlyCount)}
            delta="State-specific"
            deltaTone="default"
            valueTone="default"
            icon={<Building2 className="w-4 h-4" />}
            iconTone="electric-blue"
            density="compact"
            surfaceTone="low"
          />
        </div>
      </section>
    </div>
  )
}
