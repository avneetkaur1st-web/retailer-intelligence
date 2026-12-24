import { Link } from 'react-router-dom'

export type BrandLogoSize = 'sm' | 'md'
export type BrandLogoSurface = 'light' | 'dark'

export interface BrandLogoProps {
  size?: BrandLogoSize
  surface?: BrandLogoSurface
  to?: string
  showWordmark?: boolean
  className?: string
}

const MARK_SIZE_CLASSES: Record<BrandLogoSize, string> = {
  sm: 'h-6 w-auto',
  md: 'h-7 w-auto',
}

const WORDMARK_SIZE_CLASSES: Record<BrandLogoSize, string> = {
  sm: 'text-[17px]',
  md: 'text-[19px]',
}

export function BrandLogo({
  size = 'sm',
  surface = 'light',
  to,
  showWordmark = true,
  className = '',
}: BrandLogoProps) {
  const markImg = (
    <img
      src="/brand-logo.png"
      alt={showWordmark ? '' : 'Retailer Intelligence'}
      width={658}
      height={384}
      className={`${MARK_SIZE_CLASSES[size]} shrink-0 object-contain select-none`}
    />
  )

  const mark =
    surface === 'dark' ? (
      <span className="inline-flex items-center justify-center rounded-sm bg-cream px-1.5 py-1 shrink-0">
        {markImg}
      </span>
    ) : (
      markImg
    )

  const content = (
    <>
      {mark}
      {showWordmark ? (
        <span
          className={`${WORDMARK_SIZE_CLASSES[size]} font-headline font-extrabold leading-[1.15] sm:whitespace-nowrap`}
        >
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
        className={`inline-flex items-center gap-gutter-sm text-current rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-current ${className}`.trim()}
      >
        {content}
      </Link>
    )
  }

  return (
    <div className={`inline-flex items-center gap-gutter-sm text-current ${className}`.trim()}>
      {content}
    </div>
  )
}
