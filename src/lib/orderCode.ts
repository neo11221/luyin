import type { PlaqueColors, PlaqueFields, ShapeId, TextAlign, TrackPoint, TrackStats } from './types'

/** Longest-edge resolution used by the live preview and stored in every order. */
export const MODEL_RESOLUTION = 100

const PREFIX = 'LY1.'
const SHAPE_IDS = ['square', 'portrait', 'circle', 'hex', 'rounded'] as const
const TRACK_TOLERANCE_M = 10
const MAX_TRACK_POINTS = 220

export interface OrderRecord {
  version: 1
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

function segmentDistance(point: TrackPoint, start: TrackPoint, end: TrackPoint): number {
  const originLat = start.lat
  const originLon = start.lon
  const toMeters = (item: TrackPoint) => {
    const lat0 = (originLat * Math.PI) / 180
    const x = ((item.lon - originLon) * Math.PI * 6378137 * Math.cos(lat0)) / 180
    const y = ((item.lat - originLat) * Math.PI * 6378137) / 180
    return { x, y }
  }
  const p = toMeters(point)
  const q = toMeters(end)
  const length = Math.hypot(q.x, q.y)
  if (length < 1e-6) return Math.hypot(p.x, p.y)
  return Math.abs(p.x * q.y - p.y * q.x) / length
}

function douglasPeucker(points: TrackPoint[], epsilonM: number): TrackPoint[] {
  if (points.length < 3) return points.slice()
  const keep = new Array<boolean>(points.length).fill(false)
  keep[0] = true
  keep[points.length - 1] = true
  const stack: [number, number][] = [[0, points.length - 1]]
  while (stack.length) {
    const [start, end] = stack.pop()!
    let maxDist = 0
    let index = -1
    for (let i = start + 1; i < end; i++) {
      const dist = segmentDistance(points[i], points[start], points[end])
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

function quantizePoint(point: TrackPoint): TrackPoint {
  const ele = Number.isFinite(point.ele) ? point.ele : 0
  return {
    lat: Math.round(point.lat * 1e5) / 1e5,
    lon: Math.round(point.lon * 1e5) / 1e5,
    ele: Math.round(ele * 10) / 10,
    time: null,
  }
}

function dedupe(points: TrackPoint[]): TrackPoint[] {
  const unique: TrackPoint[] = []
  for (const point of points) {
    const prev = unique[unique.length - 1]
    if (prev && prev.lat === point.lat && prev.lon === point.lon) {
      prev.ele = point.ele
      continue
    }
    unique.push({ ...point })
  }
  return unique
}

/** Quantize, then simplify. Doing it in this order keeps a second pass identical. */
export function prepareTrack(points: TrackPoint[], toleranceM = TRACK_TOLERANCE_M): TrackPoint[] {
  const quantized = dedupe(points.map(quantizePoint))
  if (quantized.length < 3) return quantized
  let tolerance = toleranceM
  let simplified = douglasPeucker(quantized, tolerance)
  while (simplified.length > MAX_TRACK_POINTS && tolerance < 120) {
    tolerance *= 1.4
    simplified = douglasPeucker(quantized, tolerance)
  }
  return simplified.length >= 2 ? simplified : quantized.slice(0, 2)
}

export function captureOrder(input: OrderInput): OrderRecord {
  const shape = SHAPE_IDS.find((id) => id === input.shape)
  if (!shape) throw new Error('數值超出範圍')
  const track = prepareTrack(input.track)
  if (track.length < 2) throw new Error('軌跡太短，無法產生訂製碼')
  const resolution = Math.round(input.resolution ?? MODEL_RESOLUTION)
  if (resolution < 16 || resolution > 400) throw new Error('數值超出範圍')
  const elapsed = input.stats.elapsedSec
  const moving = input.stats.movingSec
  return {
    version: 1,
    sizeId: clip(input.sizeId, 16),
    shape,
    sizeMm: round1(input.sizeMm),
    baseMm: round1(input.baseMm),
    exaggeration: round1(input.exaggeration),
    routeWidthMm: round1(input.routeWidthMm),
    routeHeightMm: round1(input.routeHeightMm),
    textEnabled: input.textEnabled,
    textHeightMm: round1(input.textHeightMm),
    textAlign: input.textAlign === 'center' ? 'center' : 'left',
    alignTouched: input.alignTouched,
    fields: {
      title: clip(input.fields.title),
      date: clip(input.fields.date),
      distance: clip(input.fields.distance),
      time: clip(input.fields.time),
      elevation: clip(input.fields.elevation),
      name: clip(input.fields.name),
    },
    colors: {
      base: normalizeColor(input.colors.base),
      terrain: normalizeColor(input.colors.terrain),
      route: normalizeColor(input.colors.route),
      text: normalizeColor(input.colors.text),
    },
    stats: {
      name: clip(input.stats.name),
      distanceM: input.stats.distanceM,
      elevationGainM: input.stats.elevationGainM,
      elapsedSec: elapsed == null ? null : Math.round(elapsed),
      movingSec: moving == null ? null : Math.round(moving),
      startTime: input.stats.startTime,
      pointCount: Math.max(0, Math.min(0xffff_ffff, Math.round(input.stats.pointCount))),
    },
    track,
    resolution,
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

/** Deflate + base64url order code. Prefix LY1. so a pasted sentence can be found again. */
export async function encodeOrder(order: OrderRecord): Promise<string> {
  const compressed = await deflateRaw(encodeBody(order))
  return PREFIX + toBase64Url(compressed)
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
  const prefixed = text.match(/LY1\.[A-Za-z0-9_-]+/)
  if (prefixed) return prefixed[0]
  throw new Error(BAD_CODE)
}

export async function decodeOrder(input: string): Promise<OrderRecord> {
  const code = extractOrderCode(input)
  if (!code.startsWith(PREFIX)) throw new Error(BAD_CODE)
  let raw: Uint8Array
  try {
    raw = await inflateRaw(fromBase64Url(code.slice(PREFIX.length)))
  } catch (err) {
    if (err instanceof Error && err.message === BAD_CODE) throw err
    throw new Error(BAD_CODE)
  }
  return decodeBody(raw)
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
