// Positions on the plain distance map: north is up, the shop is in the middle.

import type { MarketPoint, NearbyBusiness } from '../marketIntelligence/types.ts'

export interface MapPosition {
  readonly x: number
  readonly y: number
}

/** The search circle fills this share of the square. */
export const MAP_REACH = 0.94

export function mapPosition(center: MarketPoint, point: MarketPoint, radiusKm: number, size: number): MapPosition {
  const scale = (size / 2) * (MAP_REACH / radiusKm)
  const east = (point.lon - center.lon) * 111.2 * Math.cos((center.lat * Math.PI) / 180)
  const north = (point.lat - center.lat) * 111.2
  return { x: size / 2 + east * scale, y: size / 2 - north * scale }
}

/** The business drawn nearest to a tap, if one is close enough. */
export function businessAt(
  businesses: readonly NearbyBusiness[],
  center: MarketPoint,
  radiusKm: number,
  size: number,
  tap: MapPosition,
  reach = 18,
): NearbyBusiness | null {
  let best: NearbyBusiness | null = null
  let nearest = reach
  for (const item of businesses) {
    const at = mapPosition(center, item.business.position, radiusKm, size)
    const away = Math.hypot(at.x - tap.x, at.y - tap.y)
    if (away < nearest) {
      nearest = away
      best = item
    }
  }
  return best
}
