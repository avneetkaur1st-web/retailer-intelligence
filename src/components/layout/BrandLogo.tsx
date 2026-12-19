import { Link } from 'react-router-dom'

export type BrandLogoSize = 'sm' | 'md'

export interface BrandLogoProps {
  size?: BrandLogoSize
  to?: string
  showWordmark?: boolean
  className?: string
}

const BOX_SIZE_CLASSES: Record<BrandLogoSize, string> = {
  sm: 'w-8 h-8',
  md: 'w-9 h-9',
}

const SVG_SIZE: Record<BrandLogoSize, number> = {
  sm: 18,
  md: 20,
}

export function BrandLogo({
  size = 'sm',
  to,
  showWordmark = true,
  className = '',
}: BrandLogoProps) {
  const iconSize = SVG_SIZE[size]

  const content = (
    <>
      <span
        className={`${BOX_SIZE_CLASSES[size]} rounded bg-primary-container border border-electric-blue/40 flex items-center justify-center text-accent shrink-0`}
      >
        <svg
          width={iconSize}
          height={iconSize}
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M4 17L10 11L14 15L20 7"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="20" cy="7" r="2" fill="currentColor" />
        </svg>
      </span>
      {showWordmark ? (
        <span className="font-title text-title-md text-on-surface tracking-tight whitespace-nowrap">
          Retailer Intelligence
        </span>
      ) : null}
    </>
  )

  if (to) {
    return (
      <Link
        to={to}
        aria-label={!showWordmark ? 'Retailer Intelligence home' : undefined}
        className={`inline-flex items-center gap-gutter-sm text-on-surface rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${className}`.trim()}
      >
        {content}
      </Link>
    )
  }

  return (
    <div className={`inline-flex items-center gap-gutter-sm text-on-surface ${className}`.trim()}>
      {content}
    </div>
  )
}
