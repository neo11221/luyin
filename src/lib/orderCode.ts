import { project, unproject } from './geo'
import { formatDateTaipei, formatDistanceKm, formatDurationClock } from './format'
import type { OsmColors, OsmToggles, PlaqueColors, PlaqueFields, ShapeId, TextAlign, TrackPoint, TrackStats } from './types'

/** Longest-edge resolution used by the live preview and stored in every order. */
export const MODEL_RESOLUTION = 100

const PREFIX_V1 = 'LY1.'
const PREFIX_V2 = 'LY2.'
const SHAPE_IDS = ['square', 'portrait', 'circle', 'hex', 'rounded'] as const
const MAX_TRACK_POINTS = 160

export const DEFAULT_FRAME_WIDTH_MM = 2.4
export const DEFAULT_FRAME_HEIGHT_MM = 2
export const DEFAULT_FRAME_COLOR = '#d9c7a6'
export const DEFAULT_OSM_TOGGLES: OsmToggles = { water: false, river: false, building: false, road: false }
export const DEFAULT_OSM_COLORS: OsmColors = {
  water: '#2f7ea6',
  river: '#49a3c8',
  building: '#c2b6a4',
  road: '#5e564c',
}
const DEFAULT_PLAQUE_COLORS: PlaqueColors = {
  base: '#e7e0d4',
  terrain: '#cbbfa8',
  route: '#e23d2b',
  text: '#1c1916',
}

export interface OrderRecord {
  version: 1 | 2
  sizeId: string
  shape: ShapeId
  sizeMm: number
  baseMm: number
  exaggeration: number
  routeWidthMm: number
  routeHeightMm: number
  textEnabled: boolean
  textHeightMm: number
  textAlign: TextAlign
  alignTouched: boolean
  fields: PlaqueFields
  colors: PlaqueColors
  stats: TrackStats
  track: TrackPoint[]
  resolution: number
  frameEnabled: boolean
  frameWidthMm: number
  frameHeightMm: number
  frameColor: string
  osm: OsmToggles
  osmColors: OsmColors
}

export interface OrderInput {
  sizeId: string
  shape: ShapeId
  sizeMm: number
  baseMm: number
  exaggeration: number
  routeWidthMm: number
  routeHeightMm: number
  textEnabled: boolean
  textHeightMm: number
  textAlign: TextAlign
  alignTouched: boolean
  fields: PlaqueFields
  colors: PlaqueColors
  stats: TrackStats
  track: TrackPoint[]
  resolution?: number
  frameEnabled?: boolean
  frameWidthMm?: number
  frameHeightMm?: number
  frameColor?: string
  osm?: OsmToggles
  osmColors?: OsmColors
}

const BAD_CODE = '這個訂製碼無法還原，請確認有完整複製。'

function clip(value: string, max = 160): string {
  return Array.from(value).slice(0, max).join('')
}

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

function normalizeColor(hex: string): string {
  const match = /^#?([0-9a-fA-F]{6})$/.exec(hex.trim())
  if (!match) throw new Error('顏色格式不對')
  return `#${match[1].toLowerCase()}`
}

/** Printed error budget: about 0.2 mm across the map area of the plaque. */
export function toleranceMeters(points: TrackPoint[], sizeMm: number, textEnabled: boolean): number {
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
  const mid = (((minLat + maxLat) / 2) * Math.PI) / 180
  const heightM = Math.max(0, maxLat - minLat) * 111_320
  const widthM = Math.max(0, maxLon - minLon) * 111_320 * Math.cos(mid)
  const span = Math.max(widthM, heightM, 80)
  const mapMm = Math.max(40, sizeMm * (textEnabled ? 0.58 : 0.84))
  return Math.min(300, Math.max(2, (0.2 * span) / mapMm))
}

function medianTenth(points: TrackPoint[]): number {
  const values = points.map((point) => (Number.isFinite(point.ele) ? point.ele : 0)).sort((a, b) => a - b)
  const mid = values[Math.floor(values.length / 2)] ?? 0
  return Math.round(mid * 10) / 10
}

interface MeterPoint {
  x: number
  y: number
}

function dpMeters(points: MeterPoint[], epsilonM: number): MeterPoint[] {
  if (points.length < 3) return points.slice()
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
    if (index >= 0 && maxDist > epsilonM) {
      keep[index] = true
      stack.push([start, index], [index, end])
    }
  }
  return points.filter((_, index) => keep[index])
}

/**
 * Simplify to the plaque's 0.2 mm budget, then snap to whole meters.
 * Elevation is one median for the whole track: the live terrain is refetched.
 * A second call returns the same coordinates.
 */
export function prepareTrack(points: TrackPoint[], options?: { sizeMm?: number; textEnabled?: boolean }): TrackPoint[] {
  if (points.length === 0) return []
  const sizeMm = options?.sizeMm ?? 150
  const textEnabled = options?.textEnabled ?? true
  const origin = {
    lat: Math.round(points[0].lat * 1e5) / 1e5,
    lon: Math.round(points[0].lon * 1e5) / 1e5,
  }
  const meters = points.map((point) => project(point.lat, point.lon, origin.lat, origin.lon))
  const anchorX = Math.round(meters[0].x)
  const anchorY = Math.round(meters[0].y)
  let epsilon = toleranceMeters(points, sizeMm, textEnabled)
  let simplified = dpMeters(meters, epsilon)
  while (simplified.length > MAX_TRACK_POINTS && epsilon < 400) {
    epsilon *= 1.35
    simplified = dpMeters(meters, epsilon)
  }
  const grid: [number, number][] = []
  for (const point of simplified) {
    const x = Math.round(point.x) - anchorX
    const y = Math.round(point.y) - anchorY
    const prev = grid[grid.length - 1]
    if (prev && prev[0] === x && prev[1] === y) continue
    grid.push([x, y])
  }
  if (grid.length < 2) {
    const ele = medianTenth(points)
    const first = unproject(0, 0, origin.lat, origin.lon)
    const lastMeters = project(points[points.length - 1].lat, points[points.length - 1].lon, origin.lat, origin.lon)
    const last = unproject(Math.round(lastMeters.x) - anchorX, Math.round(lastMeters.y) - anchorY, origin.lat, origin.lon)
    return [
      { lat: first.lat, lon: first.lon, ele, time: null },
      { lat: last.lat, lon: last.lon, ele, time: null },
    ]
  }
  const ele = medianTenth(points)
  return grid.map(([x, y]) => {
    const geo = unproject(x, y, origin.lat, origin.lon)
    return { lat: geo.lat, lon: geo.lon, ele, time: null }
  })
}

function clipUtf8(value: string, maxBytes = 240): string {
  let out = ''
  let used = 0
  for (const char of Array.from(value)) {
    const size = new TextEncoder().encode(char).length
    if (used + size > maxBytes) break
    out += char
    used += size
  }
  return out
}

function withFrameDefaults(input: OrderInput) {
  return {
    frameEnabled: input.frameEnabled ?? false,
    frameWidthMm: round1(input.frameWidthMm ?? DEFAULT_FRAME_WIDTH_MM),
    frameHeightMm: round1(input.frameHeightMm ?? DEFAULT_FRAME_HEIGHT_MM),
    frameColor: normalizeColor(input.frameColor ?? DEFAULT_FRAME_COLOR),
    osm: { ...DEFAULT_OSM_TOGGLES, ...input.osm },
    osmColors: {
      water: normalizeColor(input.osmColors?.water ?? DEFAULT_OSM_COLORS.water),
      river: normalizeColor(input.osmColors?.river ?? DEFAULT_OSM_COLORS.river),
      building: normalizeColor(input.osmColors?.building ?? DEFAULT_OSM_COLORS.building),
      road: normalizeColor(input.osmColors?.road ?? DEFAULT_OSM_COLORS.road),
    },
  }
}

export function captureOrder(input: OrderInput): OrderRecord {
  const shape = SHAPE_IDS.find((id) => id === input.shape)
  if (!shape) throw new Error('數值超出範圍')
  const track = prepareTrack(input.track, { sizeMm: input.sizeMm, textEnabled: input.textEnabled })
  if (track.length < 2) throw new Error('軌跡太短，無法產生訂製碼')
  const resolution = Math.round(input.resolution ?? MODEL_RESOLUTION)
  if (resolution < 16 || resolution > 255) throw new Error('數值超出範圍')
  const elapsed = input.stats.elapsedSec
  const moving = input.stats.movingSec
  const start = input.stats.startTime
  const extras = withFrameDefaults(input)
  return {
    version: 2,
    sizeId: clip(input.sizeId, 16),
    shape,
    sizeMm: Math.round(input.sizeMm),
    baseMm: round1(input.baseMm),
    exaggeration: round1(input.exaggeration),
    routeWidthMm: round1(input.routeWidthMm),
    routeHeightMm: round1(input.routeHeightMm),
    textEnabled: input.textEnabled,
    textHeightMm: round1(input.textHeightMm),
    textAlign: input.textAlign === 'center' ? 'center' : 'left',
    alignTouched: input.alignTouched,
    fields: {
      title: clipUtf8(input.fields.title),
      date: clipUtf8(input.fields.date),
      distance: clipUtf8(input.fields.distance),
      time: clipUtf8(input.fields.time),
      elevation: clipUtf8(input.fields.elevation),
      name: clipUtf8(input.fields.name),
    },
    colors: {
      base: normalizeColor(input.colors.base),
      terrain: normalizeColor(input.colors.terrain),
      route: normalizeColor(input.colors.route),
      text: normalizeColor(input.colors.text),
    },
    stats: {
      name: clipUtf8(input.stats.name),
      distanceM: Math.round(input.stats.distanceM),
      elevationGainM: Math.round(input.stats.elevationGainM),
      elapsedSec: elapsed == null ? null : Math.round(elapsed),
      movingSec: moving == null ? null : Math.round(moving),
      startTime: start == null ? null : Math.round(start / 1000) * 1000,
      pointCount: track.length,
    },
    track,
    resolution,
    ...extras,
  }
}

class Writer {
  private parts: Uint8Array[] = []

  u8(value: number) {
    this.parts.push(Uint8Array.of(value & 255))
  }

  u16(value: number) {
    const bytes = new Uint8Array(2)
    new DataView(bytes.buffer).setUint16(0, value)
    this.parts.push(bytes)
  }

  u32(value: number) {
    const bytes = new Uint8Array(4)
    new DataView(bytes.buffer).setUint32(0, value)
    this.parts.push(bytes)
  }

  i32(value: number) {
    const bytes = new Uint8Array(4)
    new DataView(bytes.buffer).setInt32(0, value)
    this.parts.push(bytes)
  }

  f64(value: number) {
    const bytes = new Uint8Array(8)
    new DataView(bytes.buffer).setFloat64(0, value)
    this.parts.push(bytes)
  }

  bytes(value: Uint8Array) {
    this.parts.push(value)
  }

  str(value: string) {
    const encoded = new TextEncoder().encode(value)
    if (encoded.length > 4000) throw new Error('字串太長')
    this.u16(encoded.length)
    this.bytes(encoded)
  }

  tenth(value: number) {
    const tenths = Math.round(value * 10)
    if (tenths < 0 || tenths > 65535) throw new Error('數值超出範圍')
    this.u16(tenths)
  }

  varint(value: number) {
    let n = Math.max(0, Math.floor(value))
    while (n > 127) {
      this.u8((n & 127) | 128)
      n = Math.floor(n / 128)
    }
    this.u8(n)
  }

  zigzag(value: number) {
    const n = Math.round(value)
    this.varint(n < 0 ? -n * 2 - 1 : n * 2)
  }

  shortStr(value: string) {
    const encoded = new TextEncoder().encode(value)
    if (encoded.length > 255) throw new Error('字串太長')
    this.u8(encoded.length)
    this.bytes(encoded)
  }

  finish(): Uint8Array {
    const length = this.parts.reduce((sum, part) => sum + part.length, 0)
    const out = new Uint8Array(length)
    let offset = 0
    for (const part of this.parts) {
      out.set(part, offset)
      offset += part.length
    }
    return out
  }
}

class Reader {
  private offset = 0
  private readonly view: DataView

  constructor(private readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  }

  private need(size: number) {
    if (this.offset + size > this.bytes.length) throw new Error(BAD_CODE)
  }

  u8() {
    this.need(1)
    const value = this.bytes[this.offset]
    this.offset += 1
    return value
  }

  u16() {
    this.need(2)
    const value = this.view.getUint16(this.offset)
    this.offset += 2
    return value
  }

  u32() {
    this.need(4)
    const value = this.view.getUint32(this.offset)
    this.offset += 4
    return value
  }

  i32() {
    this.need(4)
    const value = this.view.getInt32(this.offset)
    this.offset += 4
    return value
  }

  f64() {
    this.need(8)
    const value = this.view.getFloat64(this.offset)
    this.offset += 8
    return value
  }

  tenth() {
    return this.u16() / 10
  }

  varint() {
    let n = 0
    let shift = 0
    for (let i = 0; i < 6; i++) {
      const byte = this.u8()
      n += (byte & 127) * 2 ** shift
      if ((byte & 128) === 0) return n
      shift += 7
    }
    throw new Error(BAD_CODE)
  }

  zigzag() {
    const n = this.varint()
    return n % 2 ? -((n + 1) / 2) : n / 2
  }

  shortStr() {
    const length = this.u8()
    this.need(length)
    const text = new TextDecoder().decode(this.bytes.subarray(this.offset, this.offset + length))
    this.offset += length
    return text
  }

  str() {
    const length = this.u16()
    if (length > 4000) throw new Error(BAD_CODE)
    this.need(length)
    const text = new TextDecoder().decode(this.bytes.subarray(this.offset, this.offset + length))
    this.offset += length
    return text
  }

  color() {
    const hex = (value: number) => value.toString(16).padStart(2, '0')
    return `#${hex(this.u8())}${hex(this.u8())}${hex(this.u8())}`
  }

  finish() {
    if (this.offset !== this.bytes.length) throw new Error(BAD_CODE)
  }
}

function encodeBody(order: OrderRecord): Uint8Array {
  const writer = new Writer()
  const shapeIndex = SHAPE_IDS.indexOf(order.shape)
  if (shapeIndex < 0) throw new Error('數值超出範圍')
  writer.u8(1)
  writer.str(order.sizeId)
  writer.u8(shapeIndex)
  writer.tenth(order.sizeMm)
  writer.tenth(order.baseMm)
  writer.tenth(order.exaggeration)
  writer.tenth(order.routeWidthMm)
  writer.tenth(order.routeHeightMm)
  writer.tenth(order.textHeightMm)
  writer.u8((order.textEnabled ? 1 : 0) | (order.textAlign === 'center' ? 2 : 0) | (order.alignTouched ? 4 : 0))
  for (const key of ['base', 'terrain', 'route', 'text'] as const) {
    const color = normalizeColor(order.colors[key])
    writer.u8(parseInt(color.slice(1, 3), 16))
    writer.u8(parseInt(color.slice(3, 5), 16))
    writer.u8(parseInt(color.slice(5, 7), 16))
  }
  writer.str(order.fields.title)
  writer.str(order.fields.date)
  writer.str(order.fields.distance)
  writer.str(order.fields.time)
  writer.str(order.fields.elevation)
  writer.str(order.fields.name)
  writer.str(order.stats.name)
  writer.f64(order.stats.distanceM)
  writer.f64(order.stats.elevationGainM)
  writer.u8((order.stats.elapsedSec != null ? 1 : 0) | (order.stats.movingSec != null ? 2 : 0) | (order.stats.startTime != null ? 4 : 0))
  writer.i32(order.stats.elapsedSec ?? 0)
  writer.i32(order.stats.movingSec ?? 0)
  writer.f64(order.stats.startTime ?? 0)
  writer.u32(order.stats.pointCount)
  writer.u16(order.resolution)
  writer.u16(order.track.length)
  for (const point of order.track) {
    writer.i32(Math.round(point.lat * 1e5))
    writer.i32(Math.round(point.lon * 1e5))
    writer.i32(Math.round(point.ele * 10))
  }
  return writer.finish()
}

function decodeBody(bytes: Uint8Array): OrderRecord {
  const reader = new Reader(bytes)
  const version = reader.u8()
  if (version !== 1) throw new Error('這個訂製碼的版本無法讀取。')
  const sizeId = reader.str()
  const shape = SHAPE_IDS[reader.u8()]
  if (!shape) throw new Error(BAD_CODE)
  const sizeMm = reader.tenth()
  const baseMm = reader.tenth()
  const exaggeration = reader.tenth()
  const routeWidthMm = reader.tenth()
  const routeHeightMm = reader.tenth()
  const textHeightMm = reader.tenth()
  const flags = reader.u8()
  const colors: PlaqueColors = {
    base: reader.color(),
    terrain: reader.color(),
    route: reader.color(),
    text: reader.color(),
  }
  const fields: PlaqueFields = {
    title: reader.str(),
    date: reader.str(),
    distance: reader.str(),
    time: reader.str(),
    elevation: reader.str(),
    name: reader.str(),
  }
  const statsName = reader.str()
  const distanceM = reader.f64()
  const elevationGainM = reader.f64()
  const statFlags = reader.u8()
  const elapsedSec = reader.i32()
  const movingSec = reader.i32()
  const startTime = reader.f64()
  const pointCount = reader.u32()
  const resolution = reader.u16()
  if (resolution < 16 || resolution > 400) throw new Error(BAD_CODE)
  const count = reader.u16()
  if (count < 2 || count > 4000) throw new Error(BAD_CODE)
  const track: TrackPoint[] = []
  for (let i = 0; i < count; i++) {
    track.push({
      lat: reader.i32() / 1e5,
      lon: reader.i32() / 1e5,
      ele: reader.i32() / 10,
      time: null,
    })
  }
  reader.finish()
  return {
    version: 1,
    sizeId,
    shape,
    sizeMm,
    baseMm,
    exaggeration,
    routeWidthMm,
    routeHeightMm,
    textEnabled: (flags & 1) === 1,
    textHeightMm,
    textAlign: flags & 2 ? 'center' : 'left',
    alignTouched: (flags & 4) === 4,
    fields,
    colors,
    stats: {
      name: statsName,
      distanceM,
      elevationGainM,
      elapsedSec: statFlags & 1 ? elapsedSec : null,
      movingSec: statFlags & 2 ? movingSec : null,
      startTime: statFlags & 4 ? startTime : null,
      pointCount,
    },
    track,
    resolution,
    frameEnabled: false,
    frameWidthMm: DEFAULT_FRAME_WIDTH_MM,
    frameHeightMm: DEFAULT_FRAME_HEIGHT_MM,
    frameColor: DEFAULT_FRAME_COLOR,
    osm: { ...DEFAULT_OSM_TOGGLES },
    osmColors: { ...DEFAULT_OSM_COLORS },
  }
}

function blobOf(data: Uint8Array): Blob {
  const copy = new ArrayBuffer(data.byteLength)
  new Uint8Array(copy).set(data)
  return new Blob([copy])
}

async function deflateRaw(data: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream === 'undefined') throw new Error('這個瀏覽器無法產生訂製碼')
  const stream = blobOf(data).stream().pipeThrough(new CompressionStream('deflate-raw'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') throw new Error(BAD_CODE)
  const stream = blobOf(data).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + chunk, bytes.length)))
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/g, '')
}

function fromBase64Url(text: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) throw new Error(BAD_CODE)
  const padded = text.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - (text.length % 4)) % 4)
  let binary = ''
  try {
    binary = atob(padded)
  } catch {
    throw new Error(BAD_CODE)
  }
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}

function generatedFields(stats: TrackStats): Pick<PlaqueFields, 'date' | 'distance' | 'time' | 'elevation'> {
  const moving = stats.movingSec ?? stats.elapsedSec
  return {
    date: stats.startTime ? formatDateTaipei(stats.startTime) : '',
    distance: formatDistanceKm(stats.distanceM),
    time: moving != null ? formatDurationClock(moving) : '',
    elevation: `+${Math.round(stats.elevationGainM)} 公尺`,
  }
}

function u8Tenth(value: number): number {
  const tenths = Math.round(value * 10)
  if (tenths < 0 || tenths > 255) throw new Error('數值超出範圍')
  return tenths
}

const COLOR_SLOTS = ['base', 'terrain', 'route', 'text', 'frame', 'water', 'river', 'building', 'road'] as const

function slotColor(order: OrderRecord, slot: (typeof COLOR_SLOTS)[number]): string {
  if (slot === 'frame') return order.frameColor
  if (slot === 'water' || slot === 'river' || slot === 'building' || slot === 'road') return order.osmColors[slot]
  return order.colors[slot]
}

function defaultSlot(slot: (typeof COLOR_SLOTS)[number]): string {
  if (slot === 'frame') return DEFAULT_FRAME_COLOR
  if (slot === 'water' || slot === 'river' || slot === 'building' || slot === 'road') return DEFAULT_OSM_COLORS[slot]
  return DEFAULT_PLAQUE_COLORS[slot]
}

function trackGrid(points: TrackPoint[]): { lat0: number; lon0: number; xy: [number, number][]; ele: number } {
  const lat0 = Math.round(points[0].lat * 1e5)
  const lon0 = Math.round(points[0].lon * 1e5)
  const originLat = lat0 / 1e5
  const originLon = lon0 / 1e5
  const xy: [number, number][] = []
  for (const point of points) {
    const meters = project(point.lat, point.lon, originLat, originLon)
    const x = Math.round(meters.x)
    const y = Math.round(meters.y)
    const prev = xy[xy.length - 1]
    if (prev && prev[0] === x && prev[1] === y) continue
    xy.push([x, y])
  }
  return { lat0, lon0, xy, ele: Math.round(points[0].ele * 10) }
}

function gridTrack(lat0: number, lon0: number, xy: [number, number][], eleDm: number): TrackPoint[] {
  const ele = eleDm / 10
  return xy.map(([x, y]) => {
    const geo = unproject(x, y, lat0 / 1e5, lon0 / 1e5)
    return { lat: geo.lat, lon: geo.lon, ele, time: null }
  })
}

function encodeBodyV2(order: OrderRecord): Uint8Array {
  const writer = new Writer()
  const shapeIndex = SHAPE_IDS.indexOf(order.shape)
  if (shapeIndex < 0 || order.sizeMm < 0 || order.sizeMm > 255) throw new Error('數值超出範圍')
  const sizeCode = order.sizeId === 's' ? 1 : order.sizeId === 'm' ? 2 : order.sizeId === 'l' ? 3 : 0
  writer.u8(2)
  writer.u8(
    shapeIndex |
      (order.textEnabled ? 8 : 0) |
      (order.textAlign === 'center' ? 16 : 0) |
      (order.alignTouched ? 32 : 0) |
      (order.frameEnabled ? 64 : 0) |
      ((sizeCode & 1) << 7),
  )
  writer.u8(
    (order.osm.water ? 1 : 0) |
      (order.osm.river ? 2 : 0) |
      (order.osm.building ? 4 : 0) |
      (order.osm.road ? 8 : 0) |
      (order.stats.elapsedSec != null ? 16 : 0) |
      (order.stats.movingSec != null ? 32 : 0) |
      (order.stats.startTime != null ? 64 : 0) |
      ((sizeCode >> 1) << 7),
  )
  writer.u8(Math.round(order.sizeMm))
  writer.u8(u8Tenth(order.baseMm))
  writer.u8(u8Tenth(order.exaggeration))
  writer.u8(u8Tenth(order.routeWidthMm))
  writer.u8(u8Tenth(order.routeHeightMm))
  writer.u8(u8Tenth(order.textHeightMm))
  writer.u8(u8Tenth(order.frameWidthMm))
  writer.u8(u8Tenth(order.frameHeightMm))
  writer.u8(order.resolution)
  let mask = 0
  const custom: string[] = []
  COLOR_SLOTS.forEach((slot, index) => {
    const color = normalizeColor(slotColor(order, slot))
    if (color !== defaultSlot(slot)) {
      mask |= 1 << index
      custom.push(color)
    }
  })
  writer.u16(mask)
  for (const color of custom) {
    writer.u8(parseInt(color.slice(1, 3), 16))
    writer.u8(parseInt(color.slice(3, 5), 16))
    writer.u8(parseInt(color.slice(5, 7), 16))
  }
  const generated = generatedFields(order.stats)
  const customName = order.stats.name !== order.fields.title
  const textMask =
    (order.fields.date === generated.date ? 1 : 0) |
    (order.fields.distance === generated.distance ? 2 : 0) |
    (order.fields.time === generated.time ? 4 : 0) |
    (order.fields.elevation === generated.elevation ? 8 : 0) |
    (customName ? 16 : 0)
  writer.u8(textMask)
  writer.shortStr(order.fields.title)
  writer.shortStr(order.fields.name)
  if (customName) writer.shortStr(order.stats.name)
  if ((textMask & 1) === 0) writer.shortStr(order.fields.date)
  if ((textMask & 2) === 0) writer.shortStr(order.fields.distance)
  if ((textMask & 4) === 0) writer.shortStr(order.fields.time)
  if ((textMask & 8) === 0) writer.shortStr(order.fields.elevation)
  writer.zigzag(Math.round(order.stats.distanceM))
  writer.zigzag(Math.round(order.stats.elevationGainM))
  if (order.stats.elapsedSec != null) writer.varint(order.stats.elapsedSec)
  if (order.stats.movingSec != null) writer.varint(order.stats.movingSec)
  if (order.stats.startTime != null) writer.varint(Math.round(order.stats.startTime / 1000))
  const grid = trackGrid(order.track)
  writer.zigzag(grid.lat0)
  writer.zigzag(grid.lon0)
  writer.zigzag(grid.ele)
  writer.varint(grid.xy.length)
  let px = 0
  let py = 0
  for (const [x, y] of grid.xy) {
    writer.zigzag(x - px)
    writer.zigzag(y - py)
    px = x
    py = y
  }
  return writer.finish()
}

function decodeBodyV2(bytes: Uint8Array): OrderRecord {
  const reader = new Reader(bytes)
  if (reader.u8() !== 2) throw new Error('這個訂製碼的版本無法讀取。')
  const flags = reader.u8()
  const extra = reader.u8()
  const shape = SHAPE_IDS[flags & 7]
  if (!shape) throw new Error(BAD_CODE)
  const sizeCode = ((flags >> 7) & 1) | (((extra >> 7) & 1) << 1)
  const sizeId = (['', 's', 'm', 'l'] as const)[sizeCode] ?? ''
  const sizeMm = reader.u8()
  const baseMm = reader.u8() / 10
  const exaggeration = reader.u8() / 10
  const routeWidthMm = reader.u8() / 10
  const routeHeightMm = reader.u8() / 10
  const textHeightMm = reader.u8() / 10
  const frameWidthMm = reader.u8() / 10
  const frameHeightMm = reader.u8() / 10
  const resolution = reader.u8()
  if (resolution < 16 || resolution > 255) throw new Error(BAD_CODE)
  const mask = reader.u16()
  const colors = { ...DEFAULT_PLAQUE_COLORS }
  const osmColors = { ...DEFAULT_OSM_COLORS }
  let frameColor = DEFAULT_FRAME_COLOR
  COLOR_SLOTS.forEach((slot, index) => {
    if ((mask & (1 << index)) === 0) return
    const hex = `#${reader.u8().toString(16).padStart(2, '0')}${reader.u8().toString(16).padStart(2, '0')}${reader.u8().toString(16).padStart(2, '0')}`
    if (slot === 'frame') frameColor = hex
    else if (slot === 'water' || slot === 'river' || slot === 'building' || slot === 'road') osmColors[slot] = hex
    else colors[slot] = hex
  })
  const textMask = reader.u8()
  const title = reader.shortStr()
  const runner = reader.shortStr()
  const statsName = textMask & 16 ? reader.shortStr() : ''
  const date = textMask & 1 ? '' : reader.shortStr()
  const distance = textMask & 2 ? '' : reader.shortStr()
  const time = textMask & 4 ? '' : reader.shortStr()
  const elevation = textMask & 8 ? '' : reader.shortStr()
  const distanceM = reader.zigzag()
  const elevationGainM = reader.zigzag()
  const elapsedSec = extra & 16 ? reader.varint() : null
  const movingSec = extra & 32 ? reader.varint() : null
  const startTime = extra & 64 ? reader.varint() * 1000 : null
  const lat0 = reader.zigzag()
  const lon0 = reader.zigzag()
  const ele = reader.zigzag()
  const count = reader.varint()
  if (count < 2 || count > 4000) throw new Error(BAD_CODE)
  const xy: [number, number][] = []
  let px = 0
  let py = 0
  for (let i = 0; i < count; i++) {
    px += reader.zigzag()
    py += reader.zigzag()
    xy.push([px, py])
  }
  reader.finish()
  const stats: TrackStats = {
    name: statsName || title,
    distanceM,
    elevationGainM,
    elapsedSec,
    movingSec,
    startTime,
    pointCount: xy.length,
  }
  const generated = generatedFields(stats)
  const fields: PlaqueFields = {
    title,
    date: textMask & 1 ? generated.date : date,
    distance: textMask & 2 ? generated.distance : distance,
    time: textMask & 4 ? generated.time : time,
    elevation: textMask & 8 ? generated.elevation : elevation,
    name: runner,
  }
  return {
    version: 2,
    sizeId,
    shape,
    sizeMm,
    baseMm,
    exaggeration,
    routeWidthMm,
    routeHeightMm,
    textEnabled: (flags & 8) === 8,
    textHeightMm,
    textAlign: flags & 16 ? 'center' : 'left',
    alignTouched: (flags & 32) === 32,
    fields,
    colors,
    stats,
    track: gridTrack(lat0, lon0, xy, ele),
    resolution,
    frameEnabled: (flags & 64) === 64,
    frameWidthMm,
    frameHeightMm,
    frameColor,
    osm: {
      water: (extra & 1) === 1,
      river: (extra & 2) === 2,
      building: (extra & 4) === 4,
      road: (extra & 8) === 8,
    },
    osmColors,
  }
}

/** Older orders. New orders use encodeOrder, which writes LY2. */
export async function encodeLegacyOrder(order: OrderRecord): Promise<string> {
  const compressed = await deflateRaw(encodeBody(order))
  return PREFIX_V1 + toBase64Url(compressed)
}

function framed(kind: number, bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes.length + 1)
  out[0] = kind
  out.set(bytes, 1)
  return out
}

/** Deflate + base64url when that is shorter, otherwise the raw bytes. New codes start with LY2. */
export async function encodeOrder(order: OrderRecord): Promise<string> {
  const body = encodeBodyV2(order)
  const zipped = await deflateRaw(body)
  const rawCode = PREFIX_V2 + toBase64Url(framed(0, body))
  const zipCode = PREFIX_V2 + toBase64Url(framed(1, zipped))
  return rawCode.length <= zipCode.length ? rawCode : zipCode
}

export function extractOrderCode(input: string): string {
  let text = input.trim()
  if (!text) throw new Error(BAD_CODE)
  try {
    text = decodeURIComponent(text)
  } catch {
    /* keep the raw text when it is not percent-encoded */
  }
  const fromParam = text.match(/(?:^|[?#&])code=([^&#\s]+)/)
  if (fromParam) return fromParam[1]
  const prefixed = text.match(/LY[12]\.[A-Za-z0-9_-]+/)
  if (prefixed) return prefixed[0]
  throw new Error(BAD_CODE)
}

export async function decodeOrder(input: string): Promise<OrderRecord> {
  const code = extractOrderCode(input)
  const prefix = code.startsWith(PREFIX_V2) ? PREFIX_V2 : code.startsWith(PREFIX_V1) ? PREFIX_V1 : ''
  if (!prefix) throw new Error(BAD_CODE)
  const packed = fromBase64Url(code.slice(prefix.length))
  let raw: Uint8Array
  try {
    if (prefix === PREFIX_V1) raw = await inflateRaw(packed)
    else if (packed[0] === 0) raw = packed.subarray(1)
    else if (packed[0] === 1) raw = await inflateRaw(packed.subarray(1))
    else raw = await inflateRaw(packed)
  } catch (err) {
    if (err instanceof Error && err.message === BAD_CODE) throw err
    throw new Error(BAD_CODE)
  }
  return prefix === PREFIX_V1 ? decodeBody(raw) : decodeBodyV2(raw)
}

export function readOrderCodeFromLocation(loc?: { search: string; hash: string }): string | null {
  const location = loc ?? (typeof window === 'undefined' ? null : window.location)
  if (!location) return null
  const queryCode = new URLSearchParams(location.search).get('code')
  if (queryCode) {
    try {
      return extractOrderCode(queryCode)
    } catch {
      /* fall through to the hash */
    }
  }
  if (!location.hash || location.hash === '#') return null
  try {
    return extractOrderCode(location.hash.slice(1))
  } catch {
    return null
  }
}

export function shareUrlFor(code: string, href?: string): string {
  const current = href ?? (typeof window === 'undefined' ? 'https://neo11221.github.io/luyin/' : window.location.href)
  const url = new URL(current)
  url.searchParams.delete('admin')
  url.hash = `code=${code}`
  return url.toString()
}
