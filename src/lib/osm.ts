import type { LonLatBox } from './dem'
import type { LonLat, MapFeatures, MapPolygon } from './types'

const MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
]

const EMPTY: MapFeatures = { water: [], rivers: [], buildings: [], roads: [] }

interface Geom {
  lat: number
  lon: number
}

interface OverpassMember {
  type?: string
  role?: string
  geometry?: Geom[]
}

interface OverpassElement {
  type?: string
  tags?: Record<string, string>
  geometry?: Geom[]
  members?: OverpassMember[]
}

function closeEnough(a: LonLat, b: LonLat): boolean {
  return Math.abs(a.lat - b.lat) < 1e-6 && Math.abs(a.lon - b.lon) < 1e-6
}

export function signedArea(ring: LonLat[]): number {
  let area = 0
  for (let i = 0; i < ring.length; i++) {
    const next = ring[(i + 1) % ring.length]
    area += ring[i].lon * next.lat - next.lon * ring[i].lat
  }
  return area / 2
}

export function forceWinding(ring: LonLat[], counterClockwise: boolean): LonLat[] {
  const ccw = signedArea(ring) > 0
  return ccw === counterClockwise ? ring : [...ring].reverse()
}

function asPoints(geometry: Geom[] | undefined): LonLat[] {
  if (!geometry) return []
  const points: LonLat[] = []
  for (const point of geometry) {
    const prev = points[points.length - 1]
    if (prev && closeEnough(prev, point)) continue
    points.push({ lat: point.lat, lon: point.lon })
  }
  return points
}

/** Join way pieces that share endpoints into closed rings. */
export function assembleRings(segments: LonLat[][]): LonLat[][] {
  const pool = segments.map((segment) => segment.slice()).filter((segment) => segment.length >= 2)
  const rings: LonLat[][] = []
  while (pool.length) {
    let ring = pool.pop()!
    let progressed = true
    while (progressed && !(ring.length >= 4 && closeEnough(ring[0], ring[ring.length - 1]))) {
      progressed = false
      const end = ring[ring.length - 1]
      const start = ring[0]
      for (let i = 0; i < pool.length; i++) {
        const segment = pool[i]
        const head = segment[0]
        const tail = segment[segment.length - 1]
        let next: LonLat[] | null = null
        let prepend = false
        if (closeEnough(end, head)) next = segment
        else if (closeEnough(end, tail)) next = [...segment].reverse()
        else if (closeEnough(start, tail)) {
          next = segment
          prepend = true
        } else if (closeEnough(start, head)) {
          next = [...segment].reverse()
          prepend = true
        }
        if (!next) continue
        pool.splice(i, 1)
        ring = prepend ? next.slice(0, -1).concat(ring) : ring.concat(next.slice(1))
        progressed = true
        break
      }
    }
    if (ring.length >= 4 && closeEnough(ring[0], ring[ring.length - 1])) {
      ring.pop()
      rings.push(ring)
    }
  }
  return rings
}

function polygonFromRings(outers: LonLat[][], holes: LonLat[][]): MapPolygon[] {
  const polygons = outers
    .filter((ring) => ring.length >= 3)
    .map((ring) => ({ outer: forceWinding(ring, true), holes: [] as LonLat[][] }))
  for (const hole of holes) {
    if (hole.length < 3) continue
    const probe = hole[0]
    const host = polygons.find((polygon) => pointInRing(probe, polygon.outer))
    if (host) host.holes.push(forceWinding(hole, false))
  }
  return polygons
}

function pointInRing(point: LonLat, ring: LonLat[]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]
    const b = ring[j]
    const hit = a.lat > point.lat !== b.lat > point.lat && point.lon < ((b.lon - a.lon) * (point.lat - a.lat)) / (b.lat - a.lat + 0) + a.lon
    if (hit) inside = !inside
  }
  return inside
}

function wayPolygon(points: LonLat[]): MapPolygon | null {
  if (points.length < 4 || !closeEnough(points[0], points[points.length - 1])) return null
  const ring = points.slice(0, -1)
  return ring.length >= 3 ? { outer: forceWinding(ring, true), holes: [] } : null
}

function isWater(tags: Record<string, string>): boolean {
  return tags.natural === 'water' || tags.landuse === 'reservoir' || tags.waterway === 'riverbank'
}

function isRiverLine(tags: Record<string, string>): boolean {
  return tags.waterway === 'river' || tags.waterway === 'stream' || tags.waterway === 'canal'
}

function isRoad(tags: Record<string, string>): boolean {
  return Boolean(tags.highway && /^(motorway|trunk|primary|secondary|tertiary|residential|unclassified|living_street|service)$/.test(tags.highway))
}

export function featuresFromOverpass(payload: { elements?: OverpassElement[] }): MapFeatures {
  const features: MapFeatures = { water: [], rivers: [], buildings: [], roads: [] }
  for (const element of payload.elements ?? []) {
    const tags = element.tags ?? {}
    if (element.type === 'relation') {
      const outers: LonLat[][] = []
      const inners: LonLat[][] = []
      for (const member of element.members ?? []) {
        if (member.type !== 'way') continue
        const points = asPoints(member.geometry)
        if (points.length < 2) continue
        if (member.role === 'inner') inners.push(points)
        else outers.push(points)
      }
      const polygons = polygonFromRings(assembleRings(outers), assembleRings(inners))
      if (isWater(tags) || tags.water === 'river') features.water.push(...polygons)
      else if (tags.building) features.buildings.push(...polygons)
      continue
    }
    if (element.type !== 'way') continue
    const points = asPoints(element.geometry)
    if (isWater(tags)) {
      const polygon = wayPolygon(points)
      if (polygon) features.water.push(polygon)
      continue
    }
    if (isRiverLine(tags)) {
      if (points.length >= 2) features.rivers.push(points)
      continue
    }
    if (tags.building) {
      const polygon = wayPolygon(points)
      if (polygon) features.buildings.push(polygon)
      continue
    }
    if (isRoad(tags) && points.length >= 2) features.roads.push(points)
  }
  return features
}

function queryFor(box: LonLatBox): string {
  const south = box.minLat.toFixed(5)
  const west = box.minLon.toFixed(5)
  const north = box.maxLat.toFixed(5)
  const east = box.maxLon.toFixed(5)
  const b = `${south},${west},${north},${east}`
  return `[out:json][timeout:20];(way["natural"="water"](${b});way["landuse"="reservoir"](${b});way["waterway"="riverbank"](${b});relation["natural"="water"](${b});relation["landuse"="reservoir"](${b});relation["waterway"="riverbank"](${b});way["waterway"~"^(river|stream|canal)$"](${b});way["building"](${b});relation["building"](${b});way["highway"~"^(motorway|trunk|primary|secondary|tertiary|residential|unclassified|living_street|service)$"](${b}););out geom;`
}

async function readJson(response: Response): Promise<{ elements?: OverpassElement[]; remark?: string; error?: string }> {
  const text = await response.text()
  const trimmed = text.trimStart()
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) throw new Error('開放街圖回了非 JSON')
  let payload: { elements?: OverpassElement[]; remark?: string; error?: string }
  try {
    payload = JSON.parse(trimmed) as { elements?: OverpassElement[]; remark?: string; error?: string }
  } catch {
    throw new Error('開放街圖回了壞掉的 JSON')
  }
  if (payload.error) throw new Error(payload.error)
  if (payload.remark && /timeout|rate|busy|error|ban/i.test(payload.remark)) throw new Error(payload.remark)
  return payload
}

async function ask(url: string, query: string, signal: AbortSignal): Promise<MapFeatures> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    body: `data=${encodeURIComponent(query)}`,
    signal,
  })
  if (!response.ok) throw new Error(String(response.status))
  return featuresFromOverpass(await readJson(response))
}

export function featuresFromOsmXml(xml: string): MapFeatures {
  const nodes = new Map<string, LonLat>()
  const nodePattern = /<node\b[^>]*\bid="(\d+)"[^>]*\blat="([^"]+)"[^>]*\blon="([^"]+)"/g
  let nodeMatch: RegExpExecArray | null
  while ((nodeMatch = nodePattern.exec(xml))) nodes.set(nodeMatch[1], { lat: Number(nodeMatch[2]), lon: Number(nodeMatch[3]) })
  const elements: OverpassElement[] = []
  const wayPattern = /<way\b[^>]*>[\s\S]*?<\/way>/g
  let wayMatch: RegExpExecArray | null
  while ((wayMatch = wayPattern.exec(xml))) {
    const block = wayMatch[0]
    const tags: Record<string, string> = {}
    const tagPattern = /<tag\b[^>]*\bk="([^"]+)"[^>]*\bv="([^"]+)"/g
    let tagMatch: RegExpExecArray | null
    while ((tagMatch = tagPattern.exec(block))) tags[tagMatch[1]] = tagMatch[2]
    const geometry: Geom[] = []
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

function mergeFeatures(parts: MapFeatures[]): MapFeatures {
  return {
    water: parts.flatMap((part) => part.water),
    rivers: parts.flatMap((part) => part.rivers),
    buildings: parts.flatMap((part) => part.buildings),
    roads: parts.flatMap((part) => part.roads),
  }
}

async function askMap(box: LonLatBox, signal: AbortSignal): Promise<MapFeatures> {
  const url = `https://api.openstreetmap.org/api/0.6/map?bbox=${box.minLon},${box.minLat},${box.maxLon},${box.maxLat}`
  const response = await fetch(url, { signal, headers: { Accept: 'application/xml' } })
  const body = await response.text()
  const failed = !response.ok || (!body.includes('<osm') && /error|too many|50000/i.test(body.slice(0, 500)))
  if (failed) throw new Error(body.slice(0, 180) || String(response.status))
  return featuresFromOsmXml(body)
}

async function askMapTiled(box: LonLatBox, signal: AbortSignal, depth = 0): Promise<MapFeatures> {
  try {
    return await askMap(box, signal)
  } catch (err) {
    const message = err instanceof Error ? err.message : ''
    const split = depth < 2 && /50000|too many|bbox|400|509/i.test(message)
    if (!split) throw err
    const midLat = (box.minLat + box.maxLat) / 2
    const midLon = (box.minLon + box.maxLon) / 2
    const tiles: LonLatBox[] = [
      { minLat: box.minLat, maxLat: midLat, minLon: box.minLon, maxLon: midLon },
      { minLat: box.minLat, maxLat: midLat, minLon: midLon, maxLon: box.maxLon },
      { minLat: midLat, maxLat: box.maxLat, minLon: box.minLon, maxLon: midLon },
      { minLat: midLat, maxLat: box.maxLat, minLon: midLon, maxLon: box.maxLon },
    ]
    const parts: MapFeatures[] = []
    for (const tile of tiles) parts.push(await askMapTiled(tile, signal, depth + 1))
    return mergeFeatures(parts)
  }
}

async function withTimeout<T>(work: (signal: AbortSignal) => Promise<T>, ms: number, parent?: AbortSignal): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  const onAbort = () => controller.abort()
  parent?.addEventListener('abort', onAbort)
  try {
    return await work(controller.signal)
  } finally {
    clearTimeout(timer)
    parent?.removeEventListener('abort', onAbort)
  }
}

/** Overpass mirrors, then the OSM map API split into tiles when a box is too dense. */
export async function fetchMapFeatures(box: LonLatBox, signal?: AbortSignal): Promise<MapFeatures> {
  const query = queryFor(box)
  let last = '開放街圖沒有回應'
  for (const mirror of MIRRORS) {
    if (signal?.aborted) throw new Error(last)
    try {
      return await withTimeout((child) => ask(mirror, query, child), 8000, signal)
    } catch (err) {
      last = err instanceof Error ? err.message : last
    }
  }
  try {
    return await withTimeout((child) => askMapTiled(box, child), 20000, signal)
  } catch (err) {
    last = err instanceof Error ? err.message : last
  }
  const error = new Error(last || '開放街圖圖層暫時無法取得')
  ;(error as Error & { empty?: MapFeatures }).empty = EMPTY
  throw error
}

export function featureCount(features: MapFeatures): number {
  return features.water.length + features.rivers.length + features.buildings.length + features.roads.length
}

interface Local {
  x: number
  y: number
}

function projectLocal(points: LonLat[], origin: LonLat): Local[] {
  const lat0 = (origin.lat * Math.PI) / 180
  const metersPerLat = 111_320
  const metersPerLon = Math.max(1, metersPerLat * Math.cos(lat0))
  return points.map((point) => ({
    x: (point.lon - origin.lon) * metersPerLon,
    y: (point.lat - origin.lat) * metersPerLat,
  }))
}

function dpIndexes(points: Local[], epsilon: number): number[] {
  if (points.length < 3) return points.map((_, index) => index)
  const keep = new Array<boolean>(points.length).fill(false)
  keep[0] = true
  keep[points.length - 1] = true
  const stack: [number, number][] = [[0, points.length - 1]]
  while (stack.length) {
    const [start, end] = stack.pop()!
    const a = points[start]
    const b = points[end]
    const dx = b.x - a.x
    const dy = b.y - a.y
    const length = Math.hypot(dx, dy)
    let maxDist = 0
    let index = -1
    for (let i = start + 1; i < end; i++) {
      const point = points[i]
      const dist = length < 1e-6 ? Math.hypot(point.x - a.x, point.y - a.y) : Math.abs((point.x - a.x) * dy - (point.y - a.y) * dx) / length
      if (dist > maxDist) {
        maxDist = dist
        index = i
      }
    }
    if (index >= 0 && maxDist > epsilon) {
      keep[index] = true
      stack.push([start, index], [index, end])
    }
  }
  return points.map((_, index) => index).filter((index) => keep[index])
}

function simplifyRing(ring: LonLat[], epsilonM: number): LonLat[] {
  if (ring.length < 4) return ring
  const local = projectLocal(ring, ring[0])
  const closed = local.concat(local[0])
  const indexes = dpIndexes(closed, epsilonM).filter((index) => index < ring.length)
  const next = indexes.map((index) => ring[index])
  return next.length >= 3 ? next : ring.slice(0, 3)
}

function simplifyLine(line: LonLat[], epsilonM: number): LonLat[] {
  if (line.length < 3) return line
  const local = projectLocal(line, line[0])
  return dpIndexes(local, epsilonM).map((index) => line[index])
}

function ringBounds(ring: LonLat[]): { minLat: number; maxLat: number; minLon: number; maxLon: number; spanM: number; areaM2: number } {
  let minLat = Infinity
  let maxLat = -Infinity
  let minLon = Infinity
  let maxLon = -Infinity
  for (const point of ring) {
    minLat = Math.min(minLat, point.lat)
    maxLat = Math.max(maxLat, point.lat)
    minLon = Math.min(minLon, point.lon)
    maxLon = Math.max(maxLon, point.lon)
  }
  const mid = (((minLat + maxLat) / 2) * Math.PI) / 180
  const height = Math.max(0, maxLat - minLat) * 111_320
  const width = Math.max(0, maxLon - minLon) * 111_320 * Math.cos(mid)
  return {
    minLat,
    maxLat,
    minLon,
    maxLon,
    spanM: Math.max(height, width),
    areaM2: Math.abs(signedArea(ring)) * 111_320 * 111_320 * Math.cos(mid),
  }
}

function overlaps(bounds: { minLat: number; maxLat: number; minLon: number; maxLon: number }, box: LonLatBox): boolean {
  return bounds.maxLat >= box.minLat && bounds.minLat <= box.maxLat && bounds.maxLon >= box.minLon && bounds.minLon <= box.maxLon
}

function nearestMeters(point: LonLat, route: LonLat[]): number {
  let best = Infinity
  const mid = (point.lat * Math.PI) / 180
  const metersPerLat = 111_320
  const metersPerLon = metersPerLat * Math.cos(mid)
  for (const sample of route) {
    const dx = (point.lon - sample.lon) * metersPerLon
    const dy = (point.lat - sample.lat) * metersPerLat
    best = Math.min(best, dx * dx + dy * dy)
  }
  return Math.sqrt(best)
}

function clipRing(ring: LonLat[], box: LonLatBox): LonLat[] {
  const edges: ((point: LonLat) => boolean)[] = [
    (point) => point.lon >= box.minLon,
    (point) => point.lon <= box.maxLon,
    (point) => point.lat >= box.minLat,
    (point) => point.lat <= box.maxLat,
  ]
  const crosses = [
    (a: LonLat, b: LonLat) => ({ lat: a.lat + ((box.minLon - a.lon) * (b.lat - a.lat)) / (b.lon - a.lon || 1e-12), lon: box.minLon }),
    (a: LonLat, b: LonLat) => ({ lat: a.lat + ((box.maxLon - a.lon) * (b.lat - a.lat)) / (b.lon - a.lon || 1e-12), lon: box.maxLon }),
    (a: LonLat, b: LonLat) => ({ lat: box.minLat, lon: a.lon + ((box.minLat - a.lat) * (b.lon - a.lon)) / (b.lat - a.lat || 1e-12) }),
    (a: LonLat, b: LonLat) => ({ lat: box.maxLat, lon: a.lon + ((box.maxLat - a.lat) * (b.lon - a.lon)) / (b.lat - a.lat || 1e-12) }),
  ]
  let output = ring
  for (let edge = 0; edge < 4; edge++) {
    const input = output
    output = []
    const inside = edges[edge]
    const cross = crosses[edge]
    for (let i = 0; i < input.length; i++) {
      const current = input[i]
      const previous = input[(i + input.length - 1) % input.length]
      const currentIn = inside(current)
      const previousIn = inside(previous)
      if (currentIn) {
        if (!previousIn) output.push(cross(previous, current))
        output.push(current)
      } else if (previousIn) output.push(cross(previous, current))
    }
    if (output.length < 3) return []
  }
  return output
}

export interface SelectOptions {
  mmPerM: number
  route: LonLat[]
  box: LonLatBox
}

/**
 * Keep features that can be seen on the plaque: inside the map window,
 * at least about 0.8 mm across, simplified to about 0.2 mm, then ranked
 * toward the route until the layer's point budget is full.
 */
export function selectForPlaque(features: MapFeatures, options: SelectOptions): MapFeatures {
  const epsilonM = Math.max(1.5, 0.2 / Math.max(options.mmPerM, 1e-6))
  const minMeters = 0.8 / Math.max(options.mmPerM, 1e-6)
  const pad = minMeters / 111_320
  const box: LonLatBox = {
    minLat: options.box.minLat - pad,
    maxLat: options.box.maxLat + pad,
    minLon: options.box.minLon - pad,
    maxLon: options.box.maxLon + pad,
  }
  const polygons = (items: MapPolygon[], pointBudget: number) => {
    const ranked = items
      .map((polygon) => {
        const outer = clipRing(polygon.outer, box)
        if (outer.length < 3) return null
        const bounds = ringBounds(outer)
        if (bounds.spanM < minMeters && bounds.areaM2 < minMeters * minMeters) return null
        if (!overlaps(bounds, box)) return null
        const holes = polygon.holes
          .map((hole) => clipRing(hole, box))
          .filter((hole) => hole.length >= 3)
          .map((hole) => simplifyRing(forceWinding(hole, false), epsilonM))
        const simplified = simplifyRing(forceWinding(outer, true), epsilonM)
        const center = simplified[Math.floor(simplified.length / 2)] ?? outer[0]
        const distance = nearestMeters(center, options.route)
        const score = (bounds.areaM2 + 1) / (1 + distance / 40)
        return { polygon: { outer: simplified, holes }, score, points: simplified.length + holes.reduce((sum, hole) => sum + hole.length, 0) }
      })
      .filter((item): item is { polygon: MapPolygon; score: number; points: number } => item != null)
      .sort((a, b) => b.score - a.score)
    const kept: MapPolygon[] = []
    let points = 0
    for (const item of ranked) {
      if (kept.length >= 24 || points + item.points > pointBudget) continue
      kept.push(item.polygon)
      points += item.points
    }
    return kept
  }
  const lines = (items: LonLat[][], pointBudget: number) => {
    const ranked = items
      .map((line) => {
        const inside = line.filter((point) => point.lat >= box.minLat && point.lat <= box.maxLat && point.lon >= box.minLon && point.lon <= box.maxLon)
        const source = inside.length >= 2 ? inside : line
        const bounds = ringBounds(source)
        if (!overlaps(bounds, box)) return null
        const simplified = simplifyLine(source, epsilonM)
        if (simplified.length < 2) return null
        const local = projectLocal(simplified, simplified[0])
        let length = 0
        for (let i = 1; i < local.length; i++) length += Math.hypot(local[i].x - local[i - 1].x, local[i].y - local[i - 1].y)
        if (length < minMeters) return null
        const distance = nearestMeters(simplified[Math.floor(simplified.length / 2)], options.route)
        return { line: simplified, score: (length + 1) / (1 + distance / 40), points: simplified.length }
      })
      .filter((item): item is { line: LonLat[]; score: number; points: number } => item != null)
      .sort((a, b) => b.score - a.score)
    const kept: LonLat[][] = []
    let points = 0
    for (const item of ranked) {
      if (kept.length >= 20 || points + item.points > pointBudget) continue
      kept.push(item.line)
      points += item.points
    }
    return kept
  }
  return {
    water: polygons(features.water, 6000),
    buildings: polygons(features.buildings, 2500),
    rivers: lines(features.rivers, 4000),
    roads: lines(features.roads, 3500),
  }
}
