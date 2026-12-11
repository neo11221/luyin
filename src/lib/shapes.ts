import type { Bounds2, ShapeId } from './types'

export type Poly = [number, number][]

export interface Rect extends Bounds2 {
  score: number
}

function dedupe(points: Poly, epsilon = 0.04): Poly {
  const out: Poly = []
  for (const point of points) {
    const prev = out[out.length - 1]
    if (!prev || Math.hypot(point[0] - prev[0], point[1] - prev[1]) > epsilon) out.push(point)
  }
  if (out.length > 2) {
    const first = out[0]
    const last = out[out.length - 1]
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) <= epsilon) out.pop()
  }
  return out
}

export function shapePolygon(shape: ShapeId, size: number): Poly {
  const longest = Math.max(20, size)
  if (shape === 'circle') {
    const radius = longest / 2
    const points: Poly = []
    const steps = 96
    for (let i = 0; i < steps; i++) {
      const angle = (i / steps) * Math.PI * 2
      points.push([Math.cos(angle) * radius, Math.sin(angle) * radius])
    }
    return points
  }
  if (shape === 'hex') {
    const radius = longest / 2
    const points: Poly = []
    for (let i = 0; i < 6; i++) {
      const angle = (Math.PI / 180) * (60 * i)
      points.push([Math.cos(angle) * radius, Math.sin(angle) * radius])
    }
    return points
  }
  if (shape === 'rounded') {
    const width = longest
    const height = longest * 0.9
    const radius = Math.min(longest * 0.16, width / 2, height / 2)
    const corners: [number, number, number][] = [
      [width / 2 - radius, height / 2 - radius, 0],
      [-width / 2 + radius, height / 2 - radius, 90],
      [-width / 2 + radius, -height / 2 + radius, 180],
      [width / 2 - radius, -height / 2 + radius, 270],
    ]
    const points: Poly = []
    const steps = 8
    for (const [cx, cy, start] of corners) {
      for (let i = 0; i < steps; i++) {
        const angle = ((start + (90 * i) / steps) * Math.PI) / 180
        points.push([cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius])
      }
    }
    return dedupe(points)
  }
  const height = longest
  const width = shape === 'portrait' ? longest * 0.74 : longest
  const halfW = width / 2
  const halfH = height / 2
  return [
    [-halfW, -halfH],
    [halfW, -halfH],
    [halfW, halfH],
    [-halfW, halfH],
  ]
}

export function polyBounds(poly: Poly): Bounds2 {
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const [x, y] of poly) {
    minX = Math.min(minX, x)
    maxX = Math.max(maxX, x)
    minY = Math.min(minY, y)
    maxY = Math.max(maxY, y)
  }
  return { minX, maxX, minY, maxY }
}

export function spanAtY(poly: Poly, y: number): { minX: number; maxX: number } | null {
  const xs: number[] = []
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]
    const b = poly[(i + 1) % poly.length]
    if (Math.abs(a[1] - b[1]) < 1e-8) {
      if (Math.abs(y - a[1]) < 0.2) xs.push(a[0], b[0])
      continue
    }
    const lo = Math.min(a[1], b[1])
    const hi = Math.max(a[1], b[1])
    if (y < lo || y >= hi) continue
    const t = (y - a[1]) / (b[1] - a[1])
    xs.push(a[0] + t * (b[0] - a[0]))
  }
  if (xs.length < 2) return null
  return { minX: Math.min(...xs), maxX: Math.max(...xs) }
}

/** Largest useful rectangle inside a convex polygon, between two Y limits. */
export function bestRect(poly: Poly, yMin: number, yMax: number, margin: number, minW = 14, minH = 8): Rect | null {
  if (yMax - yMin < minH) return null
  let best: Rect | null = null
  const steps = 16
  for (let i = 0; i < steps; i++) {
    for (let j = i + 2; j <= steps; j++) {
      const y0 = yMin + ((yMax - yMin) * i) / steps
      const y1 = yMin + ((yMax - yMin) * j) / steps
      const s0 = spanAtY(poly, y0 + 0.2)
      const s1 = spanAtY(poly, y1 - 0.2)
      if (!s0 || !s1) continue
      const minX = Math.max(s0.minX, s1.minX) + margin
      const maxX = Math.min(s0.maxX, s1.maxX) - margin
      const minY = y0 + 0.3
      const maxY = y1 - 0.3
      const width = maxX - minX
      const height = maxY - minY
      if (width < minW || height < minH) continue
      const score = width * height * Math.min(1.35, width / 36)
      if (!best || score > best.score) best = { minX, maxX, minY, maxY, score }
    }
  }
  if (best) return best
  const bounds = polyBounds(poly)
  const minX = bounds.minX + margin
  const maxX = bounds.maxX - margin
  const minY = yMin + margin
  const maxY = yMax - margin
  if (maxX - minX < 8 || maxY - minY < 6) return null
  return { minX, maxX, minY, maxY, score: 0 }
}

export function shelfFraction(shape: ShapeId): number {
  switch (shape) {
    case 'circle':
      return 0.44
    case 'hex':
      return 0.38
    case 'portrait':
      return 0.27
    case 'rounded':
      return 0.28
    default:
      return 0.26
  }
}
