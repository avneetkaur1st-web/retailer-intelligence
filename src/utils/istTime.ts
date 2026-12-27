// Business-facing times are shown in India time, whatever zone the device is in.

export const IST_TIME_ZONE = 'Asia/Kolkata'

/** e.g. "26 Dec 2026, 3:05 pm" — always India time. */
export function formatIstDateTime(value: Date | string | number): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  return date.toLocaleString('en-IN', {
    timeZone: IST_TIME_ZONE,
    dateStyle: 'medium',
    timeStyle: 'short',
  })
}

/** e.g. "03:05 pm" — always India time. */
export function formatIstClock(value: Date | string | number = Date.now()): string {
  return new Date(value).toLocaleTimeString('en-IN', {
    timeZone: IST_TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
  })
}
