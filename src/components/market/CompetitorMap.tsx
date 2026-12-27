import { plural } from '../../utils/plural.ts'
import { useEffect, useRef, useState } from 'react'
import { displayLabels } from '../../marketIntelligence/labels.ts'
import type { MarketPoint, MatchLabel, NearbyBusiness } from '../../marketIntelligence/types.ts'
import { businessAt, MAP_REACH, mapPosition } from '../../utils/competitorMap.ts'
import { formatDistance } from '../../utils/competitorSearch.ts'

export interface CompetitorMapProps {
  readonly businesses: readonly NearbyBusiness[]
  readonly center: MarketPoint
  readonly radiusKm: number
}

/** Drawn in this order, so that the surest matches end up on top. */
const DOTS: readonly { readonly match: MatchLabel; readonly label: string; readonly color: string; readonly legend: string }[] = [
  { match: 'needs_checking', label: 'Needs checking', color: '--color-golden', legend: 'bg-golden' },
  { match: 'likely', label: 'Likely', color: '--color-orange', legend: 'bg-orange' },
  { match: 'good_match', label: 'Good match', color: '--color-burnt-orange', legend: 'bg-burnt-orange' },
]

/** Direction and distance only. Drawn in the browser: no map service is used. */
export function CompetitorMap({ businesses, center, radiusKm }: CompetitorMapProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState(0)
  const [chosen, setChosen] = useState<NearbyBusiness | null>(null)
  const selected = chosen && businesses.includes(chosen) ? chosen : null

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const observer = new ResizeObserver(() => setSize(canvas.clientWidth))
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context || !size) return
    const density = window.devicePixelRatio || 1
    canvas.width = size * density
    canvas.height = size * density
    context.scale(density, density)
    const styles = getComputedStyle(canvas)
    const color = (name: string) => styles.getPropertyValue(name).trim()
    const circle = (x: number, y: number, radius: number) => {
      context.beginPath()
      context.arc(x, y, radius, 0, Math.PI * 2)
    }

    const middle = size / 2
    context.strokeStyle = color('--color-surface-container-highest')
    for (const share of [0.5, 1]) {
      circle(middle, middle, middle * MAP_REACH * share)
      context.stroke()
    }
    const dot = businesses.length > 3000 ? 1.5 : businesses.length > 500 ? 2.5 : 4
    for (const { match, color: name } of DOTS) {
      context.fillStyle = color(name)
      for (const { business } of businesses) {
        if (business.match !== match) continue
        const at = mapPosition(center, business.position, radiusKm, size)
        circle(at.x, at.y, dot)
        context.fill()
      }
    }
    context.fillStyle = color('--color-chocolate')
    context.strokeStyle = color('--color-cream')
    context.lineWidth = 2
    context.beginPath()
    context.rect(middle - 6, middle - 6, 12, 12)
    context.fill()
    context.stroke()
    if (selected) {
      const at = mapPosition(center, selected.business.position, radiusKm, size)
      context.strokeStyle = color('--color-chocolate')
      circle(at.x, at.y, 9)
      context.stroke()
    }
  }, [businesses, center, radiusKm, selected, size])

  return (
    <section
      aria-label="Distance map"
      className="min-w-0 w-full max-w-xl rounded-xl bg-surface-container p-gutter-md flex flex-col gap-gutter-sm xl:sticky xl:top-gutter-lg"
    >
      <div className="flex items-baseline justify-between gap-gutter-sm">
        <h4 className="font-title text-title-md text-on-surface">Distance map</h4>
        <p className="font-label text-label-sm text-on-surface-variant">North is up</p>
      </div>
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={`${plural(businesses.length, 'business', 'businesses')} around your shop. The list has the same businesses in words.`}
        className="block w-full aspect-square cursor-pointer"
        onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect()
          const zoom = size / box.width
          const tap = { x: (event.clientX - box.left) * zoom, y: (event.clientY - box.top) * zoom }
          setChosen(businessAt(businesses, center, radiusKm, size, tap))
        }}
      />
      <ul className="flex flex-wrap gap-x-gutter-md gap-y-gutter-xs font-label text-label-sm text-on-surface-variant">
        <li className="flex items-center gap-gutter-xs">
          <span aria-hidden="true" className="w-2.5 h-2.5 bg-chocolate" />
          Your shop
        </li>
        {[...DOTS].reverse().map(({ label, legend }) => (
          <li key={label} className="flex items-center gap-gutter-xs">
            <span aria-hidden="true" className={`w-2.5 h-2.5 rounded-full ${legend}`} />
            {label}
          </li>
        ))}
      </ul>
      <div role="status" className="border-t border-outline-variant pt-gutter-sm font-body text-body-sm text-on-surface-variant">
        {selected ? (
          <>
            <p className="font-title text-title-md text-on-surface [overflow-wrap:anywhere]">{selected.business.name}</p>
            <p>
              {[formatDistance(selected.distanceKm), ...displayLabels(selected.business)].join(' · ')}
            </p>
          </>
        ) : (
          `Tap a dot to see its name. Rings are ${radiusKm / 2} km and ${radiusKm} km. No streets are shown, because no map service is used.`
        )}
      </div>
    </section>
  )
}
