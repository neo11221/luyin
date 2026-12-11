import { project, unproject } from './geo'
import { bestRect, polyBounds, shapePolygon, shelfFraction, type Poly, type Rect } from './shapes'
import type { ShapeId, TextAlign, TrackPoint } from './types'

export interface Layout {
  polygon: Poly
  bounds: ReturnType<typeof polyBounds>
  shelfY: number | null
  ramp: number
  map: Rect
  shelf: Rect | null
  textAlign: TextAlign
}

export function makeLayout(
  shape: ShapeId,
  sizeMm: number,
  textEnabled: boolean,
  routeWidthMm: number,
  textAlign: TextAlign,
): Layout {
  const polygon = shapePolygon(shape, sizeMm)
  const bounds = polyBounds(polygon)
  const spanY = bounds.maxY - bounds.minY
  const edge = 1.4 + Math.max(0.8, routeWidthMm) * 0.5
  if (!textEnabled) {
    const map = bestRect(polygon, bounds.minY + 1.2, bounds.maxY - 1.2, edge, 12, 12)
    if (!map) throw new Error('這個尺寸排不下路線。')
    return { polygon, bounds, shelfY: null, ramp: 0, map, shelf: null, textAlign }
  }
  const shelfY = bounds.minY + shelfFraction(shape) * spanY
  const ramp = Math.min(14, Math.max(8, spanY * 0.08))
  const map = bestRect(polygon, shelfY + ramp + 0.8, bounds.maxY - 1.1, edge, 12, 10)
  const shelf = bestRect(polygon, bounds.minY + 1.2, shelfY - 0.4, 2.2, 16, 8)
  if (!map || !shelf) throw new Error('這個尺寸排不下銘牌。試著把尺寸加大，或關掉文字。')
  return { polygon, bounds, shelfY, ramp, map, shelf, textAlign }
}

export interface GeoFit {
  originLat: number
  originLon: number
  minXm: number
  maxXm: number
  minYm: number
  maxYm: number
  mapCx: number
  mapCy: number
  mmPerM: number
}

export function fitGeo(points: TrackPoint[], map: Rect): GeoFit {
  let minLat = Infinity
  let maxLat = -Infinity
  let minLon = Infinity
  let maxLon = -Infinity
  for (const point of points) {
    minLat = Math.min(minLat, point.lat)
    maxLat = Math.max(maxLat, point.lat)
    minLon = Math.min(minLon, point.lon)
    maxLon = Math.max(maxLon, point.lon)
  }
  const originLat = (minLat + maxLat) / 2
  const originLon = (minLon + maxLon) / 2
  const meters = points.map((point) => project(point.lat, point.lon, originLat, originLon))
  let minXm = Infinity
  let maxXm = -Infinity
  let minYm = Infinity
  let maxYm = -Infinity
  for (const point of meters) {
    minXm = Math.min(minXm, point.x)
    maxXm = Math.max(maxXm, point.x)
    minYm = Math.min(minYm, point.y)
    maxYm = Math.max(maxYm, point.y)
  }
  const padX = Math.max((maxXm - minXm) * 0.14, 80)
  const padY = Math.max((maxYm - minYm) * 0.14, 80)
  minXm -= padX
  maxXm += padX
  minYm -= padY
  maxYm += padY
  const mapW = map.maxX - map.minX
  const mapH = map.maxY - map.minY
  const geoW = Math.max(maxXm - minXm, 1)
  const geoH = Math.max(maxYm - minYm, 1)
  const mapAspect = mapW / mapH
  const geoAspect = geoW / geoH
  if (geoAspect < mapAspect) {
    const need = geoH * mapAspect
    const extra = (need - geoW) / 2
    minXm -= extra
    maxXm += extra
  } else {
    const need = geoW / mapAspect
    const extra = (need - geoH) / 2
    minYm -= extra
    maxYm += extra
  }
  return {
    originLat,
    originLon,
    minXm,
    maxXm,
    minYm,
    maxYm,
    mapCx: (map.minX + map.maxX) / 2,
    mapCy: (map.minY + map.maxY) / 2,
    mmPerM: mapW / (maxXm - minXm),
  }
}

export function geoWindow(fit: GeoFit): { minLat: number; maxLat: number; minLon: number; maxLon: number } {
  const corners = [
    unproject(fit.minXm, fit.minYm, fit.originLat, fit.originLon),
    unproject(fit.maxXm, fit.minYm, fit.originLat, fit.originLon),
    unproject(fit.minXm, fit.maxYm, fit.originLat, fit.originLon),
    unproject(fit.maxXm, fit.maxYm, fit.originLat, fit.originLon),
  ]
  return {
    minLat: Math.min(...corners.map((c) => c.lat)),
    maxLat: Math.max(...corners.map((c) => c.lat)),
    minLon: Math.min(...corners.map((c) => c.lon)),
    maxLon: Math.max(...corners.map((c) => c.lon)),
  }
}

export function mmToLonLat(x: number, y: number, fit: GeoFit): { lat: number; lon: number } {
  const cx = (fit.minXm + fit.maxXm) / 2
  const cy = (fit.minYm + fit.maxYm) / 2
  const xm = Math.min(fit.maxXm, Math.max(fit.minXm, cx + (x - fit.mapCx) / fit.mmPerM))
  const ym = Math.min(fit.maxYm, Math.max(fit.minYm, cy + (y - fit.mapCy) / fit.mmPerM))
  return unproject(xm, ym, fit.originLat, fit.originLon)
}

export function projectTrack(points: TrackPoint[], fit: GeoFit): { x: number; y: number }[] {
  const cx = (fit.minXm + fit.maxXm) / 2
  const cy = (fit.minYm + fit.maxYm) / 2
  return points.map((point) => {
    const meters = project(point.lat, point.lon, fit.originLat, fit.originLon)
    return {
      x: fit.mapCx + (meters.x - cx) * fit.mmPerM,
      y: fit.mapCy + (meters.y - cy) * fit.mmPerM,
    }
  })
}
