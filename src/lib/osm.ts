import type { LonLatBox } from './dem'
import type { LonLat, MapFeatures } from './types'

const MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
]

const EMPTY: MapFeatures = { water: [], rivers: [], buildings: [], roads: [] }

interface OverpassElement {
  type?: string
  tags?: Record<string, string>
  geometry?: { lat: number; lon: number }[]
}

function ringOf(geometry: { lat: number; lon: number }[] | undefined, limit: number): LonLat[] | null {
  if (!geometry || geometry.length < 3) return null
  const step = Math.max(1, Math.ceil(geometry.length / limit))
  const points: LonLat[] = []
  for (let i = 0; i < geometry.length; i += step) points.push({ lat: geometry[i].lat, lon: geometry[i].lon })
  const first = points[0]
  const last = points[points.length - 1]
  if (first && last && Math.hypot(first.lat - last.lat, first.lon - last.lon) < 1e-6) points.pop()
  return points.length >= 3 ? points : null
}

function lineOf(geometry: { lat: number; lon: number }[] | undefined, limit: number): LonLat[] | null {
  if (!geometry || geometry.length < 2) return null
  const step = Math.max(1, Math.ceil(geometry.length / limit))
  const points: LonLat[] = []
  for (let i = 0; i < geometry.length; i += step) points.push({ lat: geometry[i].lat, lon: geometry[i].lon })
  if (geometry.length > 1) {
    const end = geometry[geometry.length - 1]
    const last = points[points.length - 1]
    if (!last || last.lat !== end.lat || last.lon !== end.lon) points.push({ lat: end.lat, lon: end.lon })
  }
  return points.length >= 2 ? points : null
}

export function featuresFromOverpass(payload: { elements?: OverpassElement[] }): MapFeatures {
  const features: MapFeatures = { water: [], rivers: [], buildings: [], roads: [] }
  for (const element of payload.elements ?? []) {
    if (element.type !== 'way' || !element.tags) continue
    const tags = element.tags
    if (tags.natural === 'water' || tags.landuse === 'reservoir' || tags.waterway === 'riverbank') {
      const ring = ringOf(element.geometry, 80)
      if (ring && features.water.length < 16) features.water.push(ring)
      continue
    }
    if (tags.waterway === 'river' || tags.waterway === 'stream' || tags.waterway === 'canal') {
      const line = lineOf(element.geometry, 60)
      if (line && features.rivers.length < 12) features.rivers.push(line)
      continue
    }
    if (tags.building) {
      const ring = ringOf(element.geometry, 24)
      if (ring && features.buildings.length < 48) features.buildings.push(ring)
      continue
    }
    if (tags.highway && /^(motorway|trunk|primary|secondary|tertiary|residential|unclassified|living_street|service)$/.test(tags.highway)) {
      const line = lineOf(element.geometry, 40)
      if (line && features.roads.length < 24) features.roads.push(line)
    }
  }
  return features
}

function queryFor(box: LonLatBox): string {
  const south = box.minLat.toFixed(5)
  const west = box.minLon.toFixed(5)
  const north = box.maxLat.toFixed(5)
  const east = box.maxLon.toFixed(5)
  const b = `${south},${west},${north},${east}`
  return `[out:json][timeout:18];(way["natural"="water"](${b});way["landuse"="reservoir"](${b});way["waterway"="riverbank"](${b});way["waterway"~"^(river|stream|canal)$"](${b});way["building"](${b});way["highway"~"^(motorway|trunk|primary|secondary|tertiary|residential|unclassified|living_street|service)$"](${b}););out geom;`
}

async function ask(url: string, query: string, signal: AbortSignal): Promise<MapFeatures> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    body: `data=${encodeURIComponent(query)}`,
    signal,
  })
  if (!response.ok) throw new Error(String(response.status))
  const payload = (await response.json()) as { elements?: OverpassElement[]; remark?: string; error?: string }
  if (payload.error) throw new Error(payload.error)
  if (payload.remark && /timeout|rate|busy|error/i.test(payload.remark)) throw new Error(payload.remark)
  return featuresFromOverpass(payload)
}

export function featuresFromOsmXml(xml: string): MapFeatures {
  const nodes = new Map<string, LonLat>()
  const nodePattern = /<node\b[^>]*\bid="(\d+)"[^>]*\blat="([^"]+)"[^>]*\blon="([^"]+)"/g
  let nodeMatch: RegExpExecArray | null
  while ((nodeMatch = nodePattern.exec(xml))) {
    nodes.set(nodeMatch[1], { lat: Number(nodeMatch[2]), lon: Number(nodeMatch[3]) })
  }
  const elements: OverpassElement[] = []
  const wayPattern = /<way\b[^>]*>[\s\S]*?<\/way>/g
  let wayMatch: RegExpExecArray | null
  while ((wayMatch = wayPattern.exec(xml))) {
    const block = wayMatch[0]
    const tags: Record<string, string> = {}
    const tagPattern = /<tag\b[^>]*\bk="([^"]+)"[^>]*\bv="([^"]+)"/g
    let tagMatch: RegExpExecArray | null
    while ((tagMatch = tagPattern.exec(block))) tags[tagMatch[1]] = tagMatch[2]
    const geometry: { lat: number; lon: number }[] = []
    const refPattern = /<nd\b[^>]*\bref="(\d+)"/g
    let refMatch: RegExpExecArray | null
    while ((refMatch = refPattern.exec(block))) {
      const point = nodes.get(refMatch[1])
      if (point) geometry.push(point)
    }
    elements.push({ type: 'way', tags, geometry })
  }
  return featuresFromOverpass({ elements })
}

async function askMap(box: LonLatBox, signal: AbortSignal): Promise<MapFeatures> {
  const span = Math.max(box.maxLat - box.minLat, box.maxLon - box.minLon)
  if (span > 0.2) throw new Error('範圍太大')
  const url = `https://api.openstreetmap.org/api/0.6/map?bbox=${box.minLon},${box.minLat},${box.maxLon},${box.maxLat}`
  const response = await fetch(url, { signal, headers: { Accept: 'application/xml' } })
  if (!response.ok) throw new Error(String(response.status))
  return featuresFromOsmXml(await response.text())
}

/** Fetch water, rivers, buildings, and roads. Overpass mirrors first, then the OSM map API. */
export async function fetchMapFeatures(box: LonLatBox, signal?: AbortSignal): Promise<MapFeatures> {
  const query = queryFor(box)
  let last = '開放街圖沒有回應'
  for (const mirror of MIRRORS) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 12_000)
    const onAbort = () => controller.abort()
    signal?.addEventListener('abort', onAbort)
    try {
      return await ask(mirror, query, controller.signal)
    } catch (err) {
      last = err instanceof Error ? err.message : last
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
    if (signal?.aborted) throw new Error(last)
  }
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 12_000)
    const onAbort = () => controller.abort()
    signal?.addEventListener('abort', onAbort)
    try {
      return await askMap(box, controller.signal)
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
  } catch (err) {
    last = err instanceof Error ? err.message : last
  }
  const error = new Error(last)
  ;(error as Error & { empty?: MapFeatures }).empty = EMPTY
  throw error
}

export function featureCount(features: MapFeatures): number {
  return features.water.length + features.rivers.length + features.buildings.length + features.roads.length
}
