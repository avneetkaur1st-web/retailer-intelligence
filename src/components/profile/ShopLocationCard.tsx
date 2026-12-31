import { LocateFixed, MapPin, Search, Trash2 } from 'lucide-react'
import { lazy, Suspense, useRef, useState } from 'react'
import type { ProfileClient } from '../../services/profileService.ts'
import type { BusinessRecord } from '../../types/business.ts'
import {
  coordinateFieldErrors,
  validateBusinessCoordinatesInput,
  type BusinessCoordinatesInput,
} from '../../utils/profileValidation.ts'
import {
  coordsEqual,
  createInitialShopLocationDraft,
  formatCoordinateInput,
  parseManualCoordinateInputs,
  requestCurrentShopPosition,
  saveShopLocationDraft,
  searchIndiaAddresses,
  type AddressSearchResult,
  type NominatimRateLimiter,
} from '../../utils/shopLocationPicker.ts'
import { TextField } from '../auth/AuthFields.tsx'
import { Badge } from '../ui/Badge.tsx'
import { Button } from '../ui/Button.tsx'
import { StatusBanner } from '../ui/StatusBanner.tsx'

const ShopLocationMap = lazy(() =>
  import('./ShopLocationMap.tsx').then((mod) => ({ default: mod.ShopLocationMap })),
)

export interface ShopLocationCardProps {
  readonly business: BusinessRecord
  readonly userId: string
  readonly client: ProfileClient | null
  readonly onSaved?: () => Promise<unknown>
}

export function ShopLocationCard({ business, userId, client, onSaved }: ShopLocationCardProps) {
  const savedCoords = createInitialShopLocationDraft(business)
  const [draft, setDraft] = useState<BusinessCoordinatesInput>(savedCoords)
  const [latText, setLatText] = useState(() => formatCoordinateInput(savedCoords.latitude))
  const [lonText, setLonText] = useState(() => formatCoordinateInput(savedCoords.longitude))
  const [searchQuery, setSearchQuery] = useState(() =>
    [business.storeName, business.city, business.state].filter(Boolean).join(', '),
  )
  const [searchResults, setSearchResults] = useState<readonly AddressSearchResult[]>([])
  const [searchBusy, setSearchBusy] = useState(false)
  const [gpsBusy, setGpsBusy] = useState(false)
  const [saveBusy, setSaveBusy] = useState(false)
  const [statusMsg, setStatusMsg] = useState<{ tone: 'info' | 'success' | 'error'; text: string } | null>(null)
  const rateLimiterRef = useRef<NominatimRateLimiter>({ lastRequestAt: 0 })

  const coordSyncKey = `${business.id}:${savedCoords.latitude ?? ''}:${savedCoords.longitude ?? ''}`
  const [prevCoordSyncKey, setPrevCoordSyncKey] = useState(coordSyncKey)
  if (prevCoordSyncKey !== coordSyncKey) {
    setPrevCoordSyncKey(coordSyncKey)
    setDraft(savedCoords)
    setLatText(formatCoordinateInput(savedCoords.latitude))
    setLonText(formatCoordinateInput(savedCoords.longitude))
  }

  const coordErrors = coordinateFieldErrors(latText, lonText)
  const hasCoordError = Boolean(coordErrors.latitude || coordErrors.longitude)
  const hasSaved = savedCoords.latitude !== null && savedCoords.longitude !== null
  const hasDraft = draft.latitude !== null && draft.longitude !== null
  const isDirty = !coordsEqual(draft, savedCoords) ||
    latText.trim() !== formatCoordinateInput(savedCoords.latitude) ||
    lonText.trim() !== formatCoordinateInput(savedCoords.longitude)

  const applyDraft = (next: BusinessCoordinatesInput, infoText?: string) => {
    setDraft(next)
    setLatText(formatCoordinateInput(next.latitude))
    setLonText(formatCoordinateInput(next.longitude))
    setStatusMsg(infoText ? { tone: 'info', text: infoText } : null)
  }

  const handleMapSelect = ({ latitude, longitude }: { readonly latitude: number; readonly longitude: number }) => {
    const check = validateBusinessCoordinatesInput({ latitude, longitude })
    if (!check.ok) {
      setStatusMsg({ tone: 'error', text: check.error })
      return
    }
    applyDraft(check.value, 'Pin moved. Click Save Location to confirm.')
  }

  const handleAddressSearch = async () => {
    if (searchBusy) return
    setSearchBusy(true)
    setStatusMsg(null)
    const res = await searchIndiaAddresses(searchQuery, { rateLimiter: rateLimiterRef.current })
    if (res.ok) {
      setSearchResults(res.results)
    } else {
      setSearchResults([])
      setStatusMsg({ tone: 'error', text: res.error })
    }
    setSearchBusy(false)
  }

  const handleSelectResult = (item: AddressSearchResult) => {
    setSearchResults([])
    applyDraft(
      { latitude: item.latitude, longitude: item.longitude },
      'Location selected from address search. Drag the pin if needed, then click Save Location.',
    )
  }

  const handleUseGps = async () => {
    if (gpsBusy) return
    setGpsBusy(true)
    setStatusMsg(null)
    const geolocation = typeof navigator !== 'undefined' ? navigator.geolocation : undefined
    const res = await requestCurrentShopPosition(geolocation)
    if (res.ok) {
      applyDraft(res.coords, 'Current GPS location loaded. Click Save Location to confirm.')
    } else {
      setStatusMsg({ tone: 'error', text: res.error })
    }
    setGpsBusy(false)
  }

  const handleManualChange = (nextLatText: string, nextLonText: string) => {
    setLatText(nextLatText)
    setLonText(nextLonText)
    setStatusMsg(null)
    const parsed = parseManualCoordinateInputs(nextLatText, nextLonText)
    if (parsed.ok) {
      setDraft(parsed.value)
    }
  }

  const handleClear = () => {
    setSearchResults([])
    applyDraft(
      { latitude: null, longitude: null },
      hasSaved ? 'Location cleared in draft. Click Save Location to remove it.' : undefined,
    )
  }

  const handleCancel = () => {
    setSearchResults([])
    applyDraft(savedCoords)
  }

  const handleSave = async () => {
    if (saveBusy) return
    const parsed = parseManualCoordinateInputs(latText, lonText)
    if (!parsed.ok) {
      setStatusMsg({ tone: 'error', text: parsed.error })
      return
    }
    setSaveBusy(true)
    setStatusMsg(null)
    const res = await saveShopLocationDraft(client, business.id, userId, parsed.value)
    if (res.ok) {
      if (onSaved) await onSaved()
      setStatusMsg({
        tone: 'success',
        text:
          parsed.value.latitude === null
            ? 'Shop location cleared.'
            : 'Shop location saved.',
      })
    } else {
      setStatusMsg({ tone: 'error', text: res.error })
    }
    setSaveBusy(false)
  }

  return (
    <section
      aria-label="Shop Location"
      className="rounded-md bg-surface-container border border-outline-variant p-gutter-lg space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-headline text-headline-sm text-on-surface">Shop Location</h3>
          <p className="font-body text-body-sm text-on-surface-variant">
            Pin your exact shop coordinates for 20 km nearby competitor discovery across India.
          </p>
        </div>
        <Badge variant={hasDraft ? 'accent' : 'neutral'}>
          {hasDraft
            ? `${draft.latitude!.toFixed(5)}, ${draft.longitude!.toFixed(5)}`
            : 'Location not set'}
        </Badge>
      </div>

      {statusMsg ? <StatusBanner tone={statusMsg.tone} description={statusMsg.text} /> : null}

      <div className="flex flex-wrap items-end gap-2">
        <div className="flex-1 min-w-[220px]">
          <TextField
            label="Search shop address"
            value={searchQuery}
            onValueChange={setSearchQuery}
            placeholder="Street, market, locality, city"
          />
        </div>
        <Button
          type="button"
          variant="secondary"
          onClick={() => void handleAddressSearch()}
          isLoading={searchBusy}
          loadingText="Searching…"
        >
          <Search className="w-4 h-4 mr-1.5" aria-hidden="true" />
          Search Address
        </Button>
        <Button
          type="button"
          variant="secondary"
          onClick={() => void handleUseGps()}
          isLoading={gpsBusy}
          loadingText="Locating…"
        >
          <LocateFixed className="w-4 h-4 mr-1.5" aria-hidden="true" />
          Use Current Location
        </Button>
      </div>

      {searchResults.length > 0 ? (
        <ul
          aria-label="Address search results"
          className="rounded-md border border-outline-variant bg-surface divide-y divide-outline-variant"
        >
          {searchResults.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => handleSelectResult(item)}
                className="w-full text-left px-3 py-2.5 hover:bg-surface-container-low flex items-start gap-2 transition-colors"
              >
                <MapPin className="w-4 h-4 text-accent shrink-0 mt-0.5" aria-hidden="true" />
                <span className="font-body text-body-sm text-on-surface">{item.displayName}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <Suspense
        fallback={
          <div className="space-y-1.5">
            <div className="h-64 sm:h-72 w-full rounded-md border border-outline-variant bg-surface-container-low animate-pulse flex items-center justify-center font-body text-body-sm text-on-surface-variant">
              Loading map…
            </div>
            <p className="font-body text-body-sm text-on-surface-variant">
              Map data &copy; OpenStreetMap contributors.
            </p>
          </div>
        }
      >
        <ShopLocationMap coordinates={draft} onSelectCoordinates={handleMapSelect} />
      </Suspense>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <TextField
          label="Latitude (6 to 37.6)"
          value={latText}
          error={coordErrors.latitude}
          onValueChange={(v) => handleManualChange(v, lonText)}
          placeholder="e.g. 26.912434"
        />
        <TextField
          label="Longitude (68 to 97.6)"
          value={lonText}
          error={coordErrors.longitude}
          onValueChange={(v) => handleManualChange(latText, v)}
          placeholder="e.g. 75.787271"
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          {(hasDraft || hasSaved) ? (
            <Button writeAction
              type="button"
              variant="secondary"
              onClick={handleClear}
              disabled={saveBusy || (!hasDraft && !latText && !lonText)}
            >
              <Trash2 className="w-4 h-4 mr-1.5" aria-hidden="true" />
              Clear Location
            </Button>
          ) : null}
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          {isDirty ? (
            <Button type="button" variant="secondary" onClick={handleCancel} disabled={saveBusy}>
              Cancel
            </Button>
          ) : null}
          <Button writeAction
            type="button"
            variant="primary"
            className="max-w-full"
            disabled={!isDirty || hasCoordError}
            onClick={() => void handleSave()}
            isLoading={saveBusy}
            loadingText="Saving…"
          >
            Save Location
          </Button>
        </div>
      </div>
    </section>
  )
}
