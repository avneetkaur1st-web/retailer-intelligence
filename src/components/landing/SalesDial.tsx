export interface SalesDialPoint {
  readonly label: string
  readonly value: number
  /** Shown when the pointer rests on the bar. */
  readonly title?: string
}

const BAR_WIDTH = 50

interface DialBarsProps {
  points: readonly SalesDialPoint[]
  angles: readonly number[]
  barWidth?: number
  startRadius: number
  maxLength: number
  barClassName: string
  highlightClassName: string
  highlightIndex: number
}

/** Bars grow outwards from zero, so their lengths compare honestly. */
function DialBars({
  points,
  angles,
  barWidth = BAR_WIDTH,
  startRadius,
  maxLength,
  barClassName,
  highlightClassName,
  highlightIndex,
}: DialBarsProps) {
  // At least 1, so a period with no sales draws no bars.
  const maxValue = Math.max(1, ...points.map((point) => point.value))

  return points.map((point, index) => {
    const length = (point.value / maxValue) * maxLength
    return (
      <rect
        key={point.label}
        x={-barWidth / 2}
        y={-(startRadius + length)}
        width={barWidth}
        height={length}
        transform={`rotate(${angles[index]})`}
        className={`dial-bar-tick ${index === highlightIndex ? highlightClassName : barClassName}`}
      >
        {point.title ? <title>{point.title}</title> : null}
      </rect>
    )
  })
}

export interface SalesDialProps {
  points: readonly SalesDialPoint[]
  centreValue: string
  centreLabel: string
  ariaLabel: string
  activeIndex?: number
}

/** Full round chart. The active or best period is drawn in chocolate. */
export function SalesDial({
  points,
  centreValue,
  centreLabel,
  ariaLabel,
  activeIndex,
}: SalesDialProps) {
  const angles = points.map((_, index) => (index * 360) / points.length)
  const maxValue = Math.max(...points.map((point) => point.value))
  const highlightIndex =
    typeof activeIndex === 'number' && activeIndex >= 0 && activeIndex < points.length
      ? activeIndex
      : points.findIndex((point) => point.value === maxValue)
  const isDense = points.length > 12
  // Long amounts shrink to stay inside the centre circle.
  const centreSize = Math.min(48, Math.floor(340 / centreValue.length))

  return (
    <svg
      viewBox="-290 -290 580 580"
      role="img"
      aria-label={ariaLabel}
      className="block w-full h-auto"
    >
      <circle r="288" className="fill-cream" />
      <circle r="118" className="fill-peach" />
      <DialBars
        points={points}
        angles={angles}
        barWidth={isDense ? 28 : BAR_WIDTH}
        startRadius={172}
        maxLength={98}
        barClassName="fill-orange"
        highlightClassName="fill-chocolate"
        highlightIndex={highlightIndex}
      />
      {points.map((point, index) => {
        const radians = (angles[index] * Math.PI) / 180
        return (
          <text
            key={point.label}
            x={Math.sin(radians) * 144}
            y={-Math.cos(radians) * 144}
            textAnchor="middle"
            dominantBaseline="central"
            className={`fill-chocolate font-label font-bold ${isDense ? 'text-[16px]' : 'text-[21px]'}`}
          >
            {point.label}
          </text>
        )
      })}
      <text
        y="-6"
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={centreSize}
        className="fill-chocolate font-headline font-extrabold"
      >
        {centreValue}
      </text>
      <text
        y="34"
        textAnchor="middle"
        dominantBaseline="central"
        className="fill-on-surface-variant font-body text-[21px]"
      >
        {centreLabel}
      </text>
    </svg>
  )
}

/** Half round version for the sign-in panel. Purely visual, so hidden from screen readers. */
export function SalesArc({ points }: { points: readonly SalesDialPoint[] }) {
  const angles = points.map(
    (_, index) => -100 + (index * 200) / (points.length - 1),
  )

  return (
    <svg
      viewBox="-335 -335 670 425"
      aria-hidden="true"
      className="block w-full h-auto"
    >
      <DialBars
        points={points}
        angles={angles}
        startRadius={180}
        maxLength={145}
        barClassName="fill-chocolate"
        highlightClassName="fill-cream"
        highlightIndex={points.length - 1}
      />
    </svg>
  )
}
