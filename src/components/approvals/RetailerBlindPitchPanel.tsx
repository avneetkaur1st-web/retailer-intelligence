import { useId, useState } from 'react'
import { supabase } from '../../lib/supabase.ts'
import {
  asMarketplaceClient,
  setBlindPitchPublished,
  upsertBlindPitch,
} from '../../services/marketplaceService.ts'
import type { BusinessRecord } from '../../types/business.ts'
import type { RetailerBlindPitch } from '../../types/marketplace.ts'
import { formatInr } from '../../utils/formatCurrency.ts'
import {
  formatMarketplaceDate,
  PERSISTENT_SECTOR_LABELS,
} from '../../utils/marketplaceDisplay.ts'
import { Badge } from '../ui/Badge.tsx'
import { Button } from '../ui/Button.tsx'
import { StatusBanner } from '../ui/StatusBanner.tsx'

export interface RetailerBlindPitchPanelProps {
  business: BusinessRecord
  pitch: RetailerBlindPitch | null
  isLoading: boolean
  loadError: string | null
  onRetryLoad: () => void
  onPitchUpdated: (pitch: RetailerBlindPitch) => void
}

interface PitchFormState {
  sectorTitle: string
  coarseLocation: string
  annualRevenueRange: string
  ebitdaMarginLabel: string
  growthOpportunity: string
  raiseAmountInr: string
  raiseStructureLabel: string
  defaultTicketAmountInr: string
}

function initialFormState(
  business: BusinessRecord,
  pitch: RetailerBlindPitch | null,
): PitchFormState {
  if (pitch) {
    return {
      sectorTitle: pitch.sectorTitle,
      coarseLocation: pitch.coarseLocation,
      annualRevenueRange: pitch.annualRevenueRange,
      ebitdaMarginLabel: pitch.ebitdaMarginLabel,
      growthOpportunity: pitch.growthOpportunity,
      raiseAmountInr: String(pitch.raiseAmountInr),
      raiseStructureLabel: pitch.raiseStructureLabel,
      defaultTicketAmountInr: String(pitch.defaultTicketAmountInr),
    }
  }
  const coarseLocation = [business.city, business.state]
    .filter(Boolean)
    .join(', ')
  return {
    sectorTitle: '',
    coarseLocation,
    annualRevenueRange: '',
    ebitdaMarginLabel: '',
    growthOpportunity: '',
    raiseAmountInr: '1000000',
    raiseStructureLabel: 'Working capital revenue share',
    defaultTicketAmountInr: '250000',
  }
}

export function RetailerBlindPitchPanel({
  business,
  pitch,
  isLoading,
  loadError,
  onRetryLoad,
  onPitchUpdated,
}: RetailerBlindPitchPanelProps) {
  const optInCheckboxId = useId()
  const [isEditing, setIsEditing] = useState(false)
  const [form, setForm] = useState<PitchFormState>(() =>
    initialFormState(business, pitch),
  )
  const [publishOptInChecked, setPublishOptInChecked] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [isTogglingPublish, setIsTogglingPublish] = useState(false)
  const [feedback, setFeedback] = useState<{
    tone: 'success' | 'error' | 'info'
    text: string
  } | null>(null)

  const openEditor = () => {
    setForm(initialFormState(business, pitch))
    setFeedback(null)
    setIsEditing(true)
  }

  const handleSavePitch = async (e: React.FormEvent) => {
    e.preventDefault()
    const raiseAmountInr = Number(form.raiseAmountInr)
    const defaultTicketAmountInr = Number(form.defaultTicketAmountInr)

    if (!Number.isFinite(raiseAmountInr) || raiseAmountInr < 50_000) {
      setFeedback({
        tone: 'error',
        text: 'Raise amount must be at least ₹50,000.',
      })
      return
    }
    if (
      !Number.isFinite(defaultTicketAmountInr) ||
      defaultTicketAmountInr < 50_000 ||
      defaultTicketAmountInr > raiseAmountInr
    ) {
      setFeedback({
        tone: 'error',
        text: 'Default ticket size must be between ₹50,000 and the raise amount.',
      })
      return
    }

    // Editing an existing pitch preserves its current publication state.
    // New pitches always start as unpublished drafts (isPublished = false).
    const preservePublished = pitch ? pitch.isPublished : false

    setIsSaving(true)
    setFeedback(null)
    const result = await upsertBlindPitch(asMarketplaceClient(supabase), {
      businessId: business.id,
      sectorTitle: form.sectorTitle,
      coarseLocation: form.coarseLocation,
      annualRevenueRange: form.annualRevenueRange,
      ebitdaMarginLabel: form.ebitdaMarginLabel,
      growthOpportunity: form.growthOpportunity,
      raiseAmountInr,
      raiseStructureLabel: form.raiseStructureLabel,
      defaultTicketAmountInr,
      isPublished: preservePublished,
      explicitOptInConfirmed: preservePublished ? true : undefined,
    })
    setIsSaving(false)

    if (!result.ok) {
      setFeedback({ tone: 'error', text: result.error.message })
      return
    }

    onPitchUpdated(result.value)
    setIsEditing(false)
    setPublishOptInChecked(false)
    setFeedback({
      tone: 'success',
      text: result.value.isPublished
        ? `Updated your published pitch (${result.value.pitchCode}).`
        : `Saved anonymized draft (${result.value.pitchCode}). Opt in below whenever you are ready to publish it to investors.`,
    })
  }

  const handlePublish = async () => {
    if (!pitch || !publishOptInChecked) return
    setIsTogglingPublish(true)
    setFeedback(null)
    const result = await setBlindPitchPublished(asMarketplaceClient(supabase), {
      businessId: business.id,
      isPublished: true,
      explicitOptInConfirmed: true,
    })
    setIsTogglingPublish(false)

    if (!result.ok) {
      setFeedback({ tone: 'error', text: result.error.message })
      return
    }

    onPitchUpdated(result.value)
    setPublishOptInChecked(false)
    setFeedback({
      tone: 'success',
      text: `Published ${result.value.pitchCode} to the investor Blind Pitch Marketplace. Your store name and contact details remain hidden until you explicitly approve a request.`,
    })
  }

  const handleUnpublish = async () => {
    if (!pitch) return
    setIsTogglingPublish(true)
    setFeedback(null)
    const result = await setBlindPitchPublished(asMarketplaceClient(supabase), {
      businessId: business.id,
      isPublished: false,
    })
    setIsTogglingPublish(false)

    if (!result.ok) {
      setFeedback({ tone: 'error', text: result.error.message })
      return
    }

    onPitchUpdated(result.value)
    setPublishOptInChecked(false)
    setFeedback({
      tone: 'info',
      text: `Unpublished ${result.value.pitchCode}. New investors can no longer see this listing in the marketplace.`,
    })
  }

  return (
    <section
      aria-label="Your anonymized blind pitch"
      className="rounded-xl bg-surface-container border border-outline-variant p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md"
    >
      <div className="flex flex-wrap items-start justify-between gap-gutter-sm">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-gutter-xs">
            <h3 className="font-headline text-headline-sm text-on-surface">
              Your anonymized blind pitch
            </h3>
            {pitch ? (
              <Badge variant={pitch.isPublished ? 'success' : 'neutral'}>
                {pitch.isPublished ? 'Published to investors' : 'Draft (hidden)'}
              </Badge>
            ) : null}
          </div>
          <p className="font-body text-body-md text-on-surface-variant">
            Publish anonymized metrics only when you explicitly opt in. Never
            put your store name, phone, email, or street address in pitch copy.
          </p>
        </div>

        {!isLoading && !loadError && !isEditing ? (
          <Button writeAction variant="secondary" size="sm" onClick={openEditor}>
            {pitch ? 'Edit pitch details' : 'Create anonymized pitch'}
          </Button>
        ) : null}
      </div>

      {feedback ? (
        <StatusBanner
          tone={feedback.tone === 'error' ? 'warning' : feedback.tone}
          title={
            feedback.tone === 'error'
              ? 'Could not update pitch'
              : feedback.tone === 'success'
                ? 'Pitch updated'
                : 'Pitch unpublished'
          }
          description={feedback.text}
        />
      ) : null}

      {isLoading ? (
        <p className="font-body text-body-md text-on-surface-variant">
          Loading your blind pitch status…
        </p>
      ) : loadError ? (
        <div className="flex flex-wrap items-center justify-between gap-gutter-sm rounded-lg bg-surface-container-low border border-outline-variant p-gutter-md">
          <p role="alert" className="font-body text-body-md text-error">
            {loadError}
          </p>
          <Button variant="secondary" size="sm" onClick={onRetryLoad}>
            Retry
          </Button>
        </div>
      ) : isEditing ? (
        <form
          onSubmit={(e) => void handleSavePitch(e)}
          className="flex flex-col gap-gutter-md border-t border-outline-variant pt-gutter-md"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm text-on-surface">
                Anonymized pitch title (no store name)
              </span>
              <input
                type="text"
                required
                minLength={2}
                maxLength={120}
                placeholder="e.g. Neighborhood Kirana & Staples Expansion"
                value={form.sectorTitle}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, sectorTitle: e.target.value }))
                }
                className="h-10 rounded bg-surface-container-low border border-outline-variant px-gutter-md font-body text-body-md text-on-surface"
              />
            </label>

            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm text-on-surface">
                Coarse location (city / region only)
              </span>
              <input
                type="text"
                required
                minLength={2}
                maxLength={100}
                placeholder="e.g. Bengaluru South, Karnataka"
                value={form.coarseLocation}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    coarseLocation: e.target.value,
                  }))
                }
                className="h-10 rounded bg-surface-container-low border border-outline-variant px-gutter-md font-body text-body-md text-on-surface"
              />
            </label>

            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm text-on-surface">
                Annual revenue range
              </span>
              <input
                type="text"
                required
                minLength={2}
                maxLength={60}
                placeholder="e.g. ₹60L – ₹95L"
                value={form.annualRevenueRange}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    annualRevenueRange: e.target.value,
                  }))
                }
                className="h-10 rounded bg-surface-container-low border border-outline-variant px-gutter-md font-body text-body-md text-on-surface"
              />
            </label>

            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm text-on-surface">
                EBITDA margin range
              </span>
              <input
                type="text"
                required
                minLength={2}
                maxLength={60}
                placeholder="e.g. 14% – 18%"
                value={form.ebitdaMarginLabel}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    ebitdaMarginLabel: e.target.value,
                  }))
                }
                className="h-10 rounded bg-surface-container-low border border-outline-variant px-gutter-md font-body text-body-md text-on-surface"
              />
            </label>

            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm text-on-surface">
                Target raise amount (₹ INR)
              </span>
              <input
                type="number"
                required
                min={50000}
                max={500000000}
                step={10000}
                value={form.raiseAmountInr}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    raiseAmountInr: e.target.value,
                  }))
                }
                className="h-10 rounded bg-surface-container-low border border-outline-variant px-gutter-md font-body text-body-md tabular-nums text-on-surface"
              />
            </label>

            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm text-on-surface">
                Suggested investor ticket size (₹ INR)
              </span>
              <input
                type="number"
                required
                min={50000}
                max={500000000}
                step={10000}
                value={form.defaultTicketAmountInr}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    defaultTicketAmountInr: e.target.value,
                  }))
                }
                className="h-10 rounded bg-surface-container-low border border-outline-variant px-gutter-md font-body text-body-md tabular-nums text-on-surface"
              />
            </label>
          </div>

          <label className="flex flex-col gap-gutter-xs">
            <span className="font-label text-label-sm text-on-surface">
              Raise structure
            </span>
            <input
              type="text"
              required
              minLength={2}
              maxLength={80}
              placeholder="e.g. Working capital revenue share"
              value={form.raiseStructureLabel}
              onChange={(e) =>
                setForm((prev) => ({
                  ...prev,
                  raiseStructureLabel: e.target.value,
                }))
              }
              className="h-10 rounded bg-surface-container-low border border-outline-variant px-gutter-md font-body text-body-md text-on-surface"
            />
          </label>

          <label className="flex flex-col gap-gutter-xs">
            <span className="font-label text-label-sm text-on-surface">
              Growth opportunity (10–400 characters, strictly anonymized)
            </span>
            <textarea
              required
              minLength={10}
              maxLength={400}
              rows={3}
              placeholder="Describe inventory expansion, store footfall, or margin opportunity without identifying your shop."
              value={form.growthOpportunity}
              onChange={(e) =>
                setForm((prev) => ({
                  ...prev,
                  growthOpportunity: e.target.value,
                }))
              }
              className="rounded bg-surface-container-low border border-outline-variant p-gutter-md font-body text-body-md text-on-surface"
            />
          </label>

          <div className="flex flex-wrap items-center justify-end gap-gutter-sm">
            <Button
              type="button"
              variant="secondary"
              size="md"
              disabled={isSaving}
              onClick={() => setIsEditing(false)}
            >
              Cancel
            </Button>
            <Button writeAction type="submit" variant="primary" size="md" disabled={isSaving}>
              {isSaving
                ? 'Saving…'
                : pitch
                  ? 'Save pitch changes'
                  : 'Save anonymized draft'}
            </Button>
          </div>
        </form>
      ) : pitch ? (
        <div className="flex flex-col gap-gutter-md border-t border-outline-variant pt-gutter-md">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-md">
            <div>
              <p className="font-label text-label-sm text-on-surface-variant">
                Anonymous pitch code
              </p>
              <p className="font-mono text-mono-md font-bold text-on-surface">
                {pitch.pitchCode}
              </p>
              <p className="font-body text-body-sm text-on-surface-variant">
                {PERSISTENT_SECTOR_LABELS[pitch.sector]} · {pitch.coarseLocation}
              </p>
            </div>
            <div>
              <p className="font-label text-label-sm text-on-surface-variant">
                Target raise &amp; ticket
              </p>
              <p className="font-title text-title-md text-on-surface tabular-nums">
                {formatInr(pitch.raiseAmountInr)}
              </p>
              <p className="font-body text-body-sm text-on-surface-variant">
                Default ticket {formatInr(pitch.defaultTicketAmountInr)} ·{' '}
                {pitch.raiseStructureLabel}
              </p>
            </div>
            <div>
              <p className="font-label text-label-sm text-on-surface-variant">
                Revenue &amp; margin
              </p>
              <p className="font-title text-title-md text-on-surface">
                {pitch.annualRevenueRange}
              </p>
              <p className="font-body text-body-sm text-on-surface-variant">
                EBITDA {pitch.ebitdaMarginLabel}
              </p>
            </div>
          </div>

          <p className="font-body text-body-md text-on-surface">
            <strong>{pitch.sectorTitle}:</strong> {pitch.growthOpportunity}
          </p>

          {pitch.isPublished ? (
            <div className="flex flex-wrap items-center justify-between gap-gutter-sm rounded-lg bg-surface-container-low border border-outline-variant p-gutter-md">
              <p className="font-body text-body-sm text-on-surface-variant">
                Live in the Blind Pitch Marketplace since{' '}
                {formatMarketplaceDate(pitch.publishedAt)}. Only anonymized
                metrics above are visible to investors.
              </p>
              <Button writeAction
                variant="secondary"
                size="sm"
                disabled={isTogglingPublish}
                onClick={() => void handleUnpublish()}
              >
                {isTogglingPublish ? 'Unpublishing…' : 'Unpublish pitch'}
              </Button>
            </div>
          ) : (
            <div className="flex flex-col gap-gutter-sm rounded-lg bg-surface-container-low border border-outline-variant p-gutter-md">
              <label
                htmlFor={optInCheckboxId}
                className="flex items-start gap-gutter-sm cursor-pointer"
              >
                <input
                  id={optInCheckboxId}
                  type="checkbox"
                  checked={publishOptInChecked}
                  onChange={(e) => setPublishOptInChecked(e.target.checked)}
                  className="mt-1 h-4 w-4 shrink-0 rounded border-outline-variant"
                />
                <span className="font-body text-body-sm text-on-surface">
                  I explicitly opt in to publish this anonymized pitch (
                  <strong>{pitch.pitchCode}</strong>) to verified investors. My
                  store name, owner name, address, and contact details stay
                  hidden until I approve a specific investor request.
                </span>
              </label>
              <div className="flex justify-end">
                <Button writeAction
                  variant="primary"
                  size="sm"
                  disabled={!publishOptInChecked || isTogglingPublish}
                  onClick={() => void handlePublish()}
                >
                  {isTogglingPublish
                    ? 'Publishing…'
                    : 'Publish anonymized pitch'}
                </Button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-lg bg-surface-container-low border border-outline-variant p-gutter-md flex flex-wrap items-center justify-between gap-gutter-sm">
          <p className="font-body text-body-md text-on-surface-variant">
            You have not created a blind pitch yet. Create an anonymized draft
            first, then explicitly opt in when you are ready for investors to
            discover your shop.
          </p>
          <Button writeAction variant="primary" size="sm" onClick={openEditor}>
            Create anonymized pitch
          </Button>
        </div>
      )}
    </section>
  )
}
