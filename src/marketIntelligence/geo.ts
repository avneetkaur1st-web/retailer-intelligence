// Distances, and the map squares the dataset is divided into.

import type { MarketPoint } from './types.ts'

/** A generous box around India: the only area the dataset covers. */
export const isInSupportedArea = ({ lat, lon }: MarketPoint): boolean =>
  lat >= 6 && lat <= 37.6 && lon >= 68 && lon <= 97.6

const RADIANS = Math.PI / 180
const EARTH_DIAMETER_KM = 12742

export function distanceKm(a: MarketPoint, b: MarketPoint): number {
  const h =
    Math.sin(((b.lat - a.lat) * RADIANS) / 2) ** 2 +
    Math.cos(a.lat * RADIANS) * Math.cos(b.lat * RADIANS) * Math.sin(((b.lon - a.lon) * RADIANS) / 2) ** 2
  return EARTH_DIAMETER_KM * Math.asin(Math.sqrt(Math.min(1, h)))
}

/** One square of the standard web map grid. */
export interface MapSquare {
  readonly zoom: number
  readonly x: number
  readonly y: number
}

const gridPosition = (zoom: number, { lat, lon }: MarketPoint) => {
  const size = 2 ** zoom
  return {
    x: ((lon + 180) / 360) * size,
    y: ((1 - Math.asinh(Math.tan(lat * RADIANS)) / Math.PI) / 2) * size,
  }
}

/** Slightly larger than the circle, so a square at its edge is never missed. */
export function squareTouchesCircle(square: MapSquare, center: MarketPoint, radiusKm: number): boolean {
  const reach = radiusKm * 1.01 + 0.01
  const latReach = reach / 110.5
  const lonReach = reach / (111.3 * Math.cos((Math.abs(center.lat) + latReach) * RADIANS))
  const topLeft = gridPosition(square.zoom, { lat: center.lat + latReach, lon: center.lon - lonReach })
  const bottomRight = gridPosition(square.zoom, { lat: center.lat - latReach, lon: center.lon + lonReach })
  return (
    square.x + 1 > topLeft.x && square.x <= bottomRight.x && square.y + 1 > topLeft.y && square.y <= bottomRight.y
  )
}
