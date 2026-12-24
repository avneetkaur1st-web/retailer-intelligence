export interface FigureTileProps {
  /** Pink and golden are colour accents here, not a status. */
  tone: 'pink' | 'golden'
  label: string
  value: string
  note: string
}

/** Solid colour tile for one large figure. */
export function FigureTile({ tone, label, value, note }: FigureTileProps) {
  return (
    <article
      className={`min-w-0 rounded-xl p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-xs text-chocolate ${
        tone === 'pink' ? 'bg-pink' : 'bg-golden'
      }`}
    >
      <h2 className="font-label text-label-lg">{label}</h2>
      <p
        className={`font-headline tabular-nums break-words ${
          value.length > 10
            ? 'text-headline-sm'
            : 'text-headline-lg-mobile sm:text-[34px]'
        }`}
      >
        {value}
      </p>
      <p className="font-body text-body-sm">{note}</p>
    </article>
  )
}
