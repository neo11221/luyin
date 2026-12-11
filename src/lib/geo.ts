const R = 6378137

export function haversine(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const p1 = (lat1 * Math.PI) / 180
  const p2 = (lat2 * Math.PI) / 180
  const dp = p2 - p1
  const dl = ((lon2 - lon1) * Math.PI) / 180
  const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)))
}

export function project(
  lat: number,
  lon: number,
  lat0: number,
  lon0: number,
): { x: number; y: number } {
  const x = ((lon - lon0) * Math.PI) / 180 * R * Math.cos((lat0 * Math.PI) / 180)
  const y = ((lat - lat0) * Math.PI) / 180 * R
  return { x, y }
}

export function unproject(
  x: number,
  y: number,
  lat0: number,
  lon0: number,
): { lat: number; lon: number } {
  const lat = lat0 + (y / R) * (180 / Math.PI)
  const lon = lon0 + (x / (R * Math.cos((lat0 * Math.PI) / 180))) * (180 / Math.PI)
  return { lat, lon }
}

export function resamplePolyline(points: { x: number; y: number }[], spacing: number): { x: number; y: number }[] {
  if (points.length === 0) return []
  if (spacing <= 0) return points.slice()
  const out = [points[0]]
  let acc = 0
  for (let i = 1; i < points.length; i++) {
    let x0 = points[i - 1].x
    let y0 = points[i - 1].y
    const x1 = points[i].x
    const y1 = points[i].y
    let seg = Math.hypot(x1 - x0, y1 - y0)
    if (seg === 0) continue
    while (acc + seg >= spacing) {
      const t = (spacing - acc) / seg
      x0 = x0 + (x1 - x0) * t
      y0 = y0 + (y1 - y0) * t
      out.push({ x: x0, y: y0 })
      seg = Math.hypot(x1 - x0, y1 - y0)
      acc = 0
      if (out.length > 800) return out
    }
    acc += seg
  }
  const last = points[points.length - 1]
  const prev = out[out.length - 1]
  if (Math.hypot(last.x - prev.x, last.y - prev.y) > spacing * 0.35) out.push(last)
  return out
}

export function trackBounds(points: { lat: number; lon: number }[]): {
  minLat: number
  maxLat: number
  minLon: number
  maxLon: number
} {
  let minLat = Infinity
  let maxLat = -Infinity
  let minLon = Infinity
  let maxLon = -Infinity
  for (const p of points) {
    minLat = Math.min(minLat, p.lat)
    maxLat = Math.max(maxLat, p.lat)
    minLon = Math.min(minLon, p.lon)
    maxLon = Math.max(maxLon, p.lon)
  }
  return { minLat, maxLat, minLon, maxLon }
}

export function expandBounds(
  b: { minLat: number; maxLat: number; minLon: number; maxLon: number },
  fraction: number,
  minMeters: number,
): { minLat: number; maxLat: number; minLon: number; maxLon: number } {
  const latSpan = Math.max(b.maxLat - b.minLat, 0)
  const lonSpan = Math.max(b.maxLon - b.minLon, 0)
  const midLat = (b.minLat + b.maxLat) / 2
  const metersPerLat = 111_320
  const metersPerLon = Math.max(1e-6, metersPerLat * Math.cos((midLat * Math.PI) / 180))
  const padLat = Math.max(latSpan * fraction, minMeters / metersPerLat) / 2
  const padLon = Math.max(lonSpan * fraction, minMeters / metersPerLon) / 2
  return {
    minLat: b.minLat - padLat,
    maxLat: b.maxLat + padLat,
    minLon: b.minLon - padLon,
    maxLon: b.maxLon + padLon,
  }
}
