function getKolkataParts(now: Date): Intl.DateTimeFormatPart[] {
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  }).formatToParts(now)
}

function pickPart(
  parts: Intl.DateTimeFormatPart[],
  type: Intl.DateTimeFormatPartTypes,
): string {
  return parts.find((part) => part.type === type)?.value ?? ''
}

export function getBoardDateLabel(now: Date = new Date()): string {
  const parts = getKolkataParts(now)
  return `${pickPart(parts, 'weekday')} ${pickPart(parts, 'day')} ${pickPart(parts, 'month')} ${pickPart(parts, 'year')}`
}

export function getBoardStampLabel(now: Date = new Date()): string {
  const parts = getKolkataParts(now)
  return `${pickPart(parts, 'weekday')} ${pickPart(parts, 'day')} ${pickPart(parts, 'month')}`
}
