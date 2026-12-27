import { useId, useState, type FormEvent } from 'react'
import type { MarketPoint } from '../../marketIntelligence/types.ts'
import { formatPoint, parseShopLocation } from '../../utils/competitorSearch.ts'
import { Panel } from '../shared/Panel.tsx'
import { Button } from '../ui/Button.tsx'

export interface ShopLocationFormProps {
  readonly current: MarketPoint | null
  readonly onConfirm: (point: MarketPoint) => void
  readonly onCancel?: () => void
}

export function ShopLocationForm({ current, onConfirm, onCancel }: ShopLocationFormProps) {
  const inputId = useId()
  const errorId = useId()
  const [text, setText] = useState(current ? formatPoint(current) : '')
  const [error, setError] = useState<string | null>(null)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const input = parseShopLocation(text)
    if (input.ok) onConfirm(input.point)
    else setError(input.error)
  }

  return (
    <Panel
      title={current ? 'Change your shop’s location' : 'Your shop’s location is needed'}
      description="Distances are measured from your shop, and we don’t have its exact position. Your city alone is not precise enough."
      className="max-w-3xl"
    >
      <form onSubmit={submit} noValidate className="pt-gutter-md flex flex-col gap-gutter-md">
        <div className="flex flex-col gap-gutter-xs">
          <label htmlFor={inputId} className="font-label text-label-lg text-on-surface">
            Latitude, longitude
          </label>
          <input
            id={inputId}
            type="text"
            autoComplete="off"
            value={text}
            onChange={(event) => {
              setText(event.target.value)
              setError(null)
            }}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            className="w-full max-w-md h-11 rounded bg-surface-container-low border border-outline-variant px-gutter-md text-body-lg tabular-nums text-on-surface focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent aria-invalid:border-error"
          />
          {error ? (
            <p id={errorId} role="alert" className="font-body text-body-sm text-error">
              {error}
            </p>
          ) : null}
          <p className="font-body text-body-sm text-on-surface-variant">
            In most map apps, press and hold on your shop to see these two numbers, then copy them here.
          </p>
        </div>
        <div className="flex flex-wrap gap-gutter-sm">
          <Button type="submit">Confirm location</Button>
          {onCancel ? (
            <Button variant="secondary" onClick={onCancel}>
              Cancel
            </Button>
          ) : null}
        </div>
        <p className="font-body text-body-sm text-on-surface-variant">
          This temporary location is not saved, but it is used to search OpenStreetMap (Overpass) for
          nearby businesses. To save your shop coordinates permanently, set them in Profile &amp; Account Settings.
        </p>
      </form>
    </Panel>
  )
}
