import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { useEffect, useRef } from 'react'
import type { BusinessCoordinatesInput } from '../../utils/profileValidation.ts'
import {
  INDIA_DEFAULT_CENTER,
  INDIA_DEFAULT_ZOOM,
  SHOP_PIN_ZOOM,
} from '../../utils/shopLocationPicker.ts'

export interface ShopLocationMapProps {
  readonly coordinates: BusinessCoordinatesInput
  readonly onSelectCoordinates: (coords: { readonly latitude: number; readonly longitude: number }) => void
}

function createPinIcon(): L.DivIcon {
  return L.divIcon({
    className: 'ri-shop-pin-icon',
    html: '<div style="width:22px;height:22px;border-radius:9999px;background:#E06D3D;border:3px solid #FFF8F0;box-shadow:0 2px 6px rgba(74,43,29,0.45);"></div>',
    iconSize: [22, 22],
    iconAnchor: [11, 11],
  })
}

export function ShopLocationMap({ coordinates, onSelectCoordinates }: ShopLocationMapProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<L.Map | null>(null)
  const markerRef = useRef<L.Marker | null>(null)
  const onSelectRef = useRef(onSelectCoordinates)

  useEffect(() => {
    onSelectRef.current = onSelectCoordinates
  }, [onSelectCoordinates])

  useEffect(() => {
    const el = containerRef.current
    if (!el || mapRef.current) return

    const hasInitial = coordinates.latitude !== null && coordinates.longitude !== null
    const initialLat = hasInitial ? coordinates.latitude! : INDIA_DEFAULT_CENTER.latitude
    const initialLon = hasInitial ? coordinates.longitude! : INDIA_DEFAULT_CENTER.longitude
    const initialZoom = hasInitial ? SHOP_PIN_ZOOM : INDIA_DEFAULT_ZOOM

    const map = L.map(el, {
      center: [initialLat, initialLon],
      zoom: initialZoom,
      scrollWheelZoom: true,
    })

    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map)

    const placeOrMoveMarker = (lat: number, lon: number, notify: boolean) => {
      const clampedLat = Number(lat.toFixed(6))
      const clampedLon = Number(lon.toFixed(6))
      if (!markerRef.current) {
        const marker = L.marker([clampedLat, clampedLon], {
          draggable: true,
          icon: createPinIcon(),
        }).addTo(map)
        marker.on('dragend', () => {
          const pos = marker.getLatLng()
          onSelectRef.current({
            latitude: Number(pos.lat.toFixed(6)),
            longitude: Number(pos.lng.toFixed(6)),
          })
        })
        markerRef.current = marker
      } else {
        markerRef.current.setLatLng([clampedLat, clampedLon])
      }
      if (notify) {
        onSelectRef.current({ latitude: clampedLat, longitude: clampedLon })
      }
    }

    if (hasInitial) {
      placeOrMoveMarker(initialLat, initialLon, false)
    }

    map.on('click', (event: L.LeafletMouseEvent) => {
      placeOrMoveMarker(event.latlng.lat, event.latlng.lng, true)
    })

    mapRef.current = map

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            map.invalidateSize()
          })
        : null
    resizeObserver?.observe(el)

    return () => {
      resizeObserver?.disconnect()
      map.remove()
      mapRef.current = null
      markerRef.current = null
    }
    // Map initializes once on mount; subsequent coordinate updates are synced below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return

    if (coordinates.latitude === null || coordinates.longitude === null) {
      if (markerRef.current) {
        markerRef.current.remove()
        markerRef.current = null
      }
      map.setView([INDIA_DEFAULT_CENTER.latitude, INDIA_DEFAULT_CENTER.longitude], INDIA_DEFAULT_ZOOM)
      return
    }

    const lat = coordinates.latitude
    const lon = coordinates.longitude
    if (!markerRef.current) {
      const marker = L.marker([lat, lon], {
        draggable: true,
        icon: createPinIcon(),
      }).addTo(map)
      marker.on('dragend', () => {
        const pos = marker.getLatLng()
        onSelectRef.current({
          latitude: Number(pos.lat.toFixed(6)),
          longitude: Number(pos.lng.toFixed(6)),
        })
      })
      markerRef.current = marker
    } else {
      markerRef.current.setLatLng([lat, lon])
    }

    const currentZoom = map.getZoom()
    map.setView([lat, lon], currentZoom < 12 ? SHOP_PIN_ZOOM : currentZoom)
  }, [coordinates.latitude, coordinates.longitude])

  return (
    <div className="space-y-1.5">
      <div
        ref={containerRef}
        aria-label="Interactive shop location map"
        className="h-64 sm:h-72 w-full rounded-md overflow-hidden border border-outline-variant bg-surface-container-low z-0"
      />
      <p className="font-body text-body-sm text-on-surface-variant">
        Click anywhere on the map or drag the pin to set your shop&apos;s exact location. Map data &copy; OpenStreetMap contributors.
      </p>
    </div>
  )
}
