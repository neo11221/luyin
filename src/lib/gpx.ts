import { formatDateTaipei, formatDistanceKm, formatDurationClock } from './format'
import { haversine } from './geo'
import type { PlaqueFields, TrackPoint, TrackStats } from './types'

function decodeXml(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

function attr(source: string, name: string): string | null {
  const match = source.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']+)["']`, 'i'))
  return match ? match[1] : null
}

function firstTag(source: string, tag: string): string | null {
  const match = source.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'i'))
  if (!match) return null
  return decodeXml(match[1].replace(/<[^>]+>/g, '').trim())
}

function segmentsOf(xml: string): string[] {
  const tracks = xml.match(/<trkseg\b[\s\S]*?<\/trkseg>/gi)
  if (tracks?.length) return tracks
  const routes = xml.match(/<rte\b[\s\S]*?<\/rte>/gi)
  if (routes?.length) return routes
  return [xml]
}

function pointsOf(segment: string): TrackPoint[] {
  const points: TrackPoint[] = []
  const pattern = /<trkpt\b([^>]*)>([\s\S]*?)<\/trkpt>|<rtept\b([^>]*)>([\s\S]*?)<\/rtept>/gi
  let match: RegExpExecArray | null
  while ((match = pattern.exec(segment))) {
    const attrs = match[1] || match[3] || ''
    const body = match[2] || match[4] || ''
    const lat = Number(attr(attrs, 'lat'))
    const lon = Number(attr(attrs, 'lon'))
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue
    const eleMatch = body.match(/<ele>\s*([+-]?\d+(?:\.\d+)?)\s*<\/ele>/i)
    const timeMatch = body.match(/<time>\s*([^<]+)\s*<\/time>/i)
    const ele = eleMatch ? Number(eleMatch[1]) : Number.NaN
    const time = timeMatch ? Date.parse(timeMatch[1]) : Number.NaN
    points.push({
      lat,
      lon,
      ele: Number.isFinite(ele) ? ele : Number.NaN,
      time: Number.isFinite(time) ? time : null,
    })
  }
  return points
}

function fillElevation(points: TrackPoint[]): void {
  let last = 0
  for (const point of points) {
    if (Number.isFinite(point.ele)) last = point.ele
    else point.ele = last
  }
}

function smoothElevation(points: TrackPoint[]): number[] {
  const raw = points.map((p) => p.ele)
  const out = new Array<number>(raw.length)
  const radius = 2
  for (let i = 0; i < raw.length; i++) {
    let sum = 0
    let count = 0
    for (let k = -radius; k <= radius; k++) {
      const j = i + k
      if (j < 0 || j >= raw.length) continue
      sum += raw[j]
      count++
    }
    out[i] = sum / count
  }
  return out
}

export function trackNameFromGpx(xml: string, filename?: string): string {
  const track = xml.match(/<trk\b[\s\S]*?<\/trk>/i)
  const named = (track && firstTag(track[0], 'name')) || firstTag(xml, 'name')
  if (named) return named
  if (filename) return filename.replace(/\.gpx$/i, '').replace(/[_]+/g, ' ')
  return '未命名路線'
}

export function parseGpx(xml: string, filename?: string): { points: TrackPoint[]; stats: TrackStats } {
  const segments = segmentsOf(xml)
    .map(pointsOf)
    .filter((segment) => segment.length > 0)
  const points = segments.flat()
  if (points.length < 2) {
    throw new Error('這個檔案裡沒有足夠的軌跡點。請確認是 GPX，而且含有 trkpt。')
  }
  fillElevation(points)

  let distanceM = 0
  let elapsedSec = 0
  let movingSec = 0
  let timed = 0
  for (const segment of segments) {
    fillElevation(segment)
    for (let i = 1; i < segment.length; i++) {
      const a = segment[i - 1]
      const b = segment[i]
      const dist = haversine(a.lat, a.lon, b.lat, b.lon)
      const dt = a.time != null && b.time != null ? (b.time - a.time) / 1000 : null
      const glitch = dist > 8000 || (dt != null && dt > 0 && dist / dt > 12)
      if (glitch) continue
      distanceM += dist
      if (dt == null || dt <= 0 || dt > 15 * 60) continue
      timed++
      elapsedSec += dt
      const speed = dist / dt
      if (speed >= 0.4 && speed <= 8) movingSec += dt
    }
  }

  const smooth = smoothElevation(points)
  let elevationGainM = 0
  let reference = smooth[0]
  for (const height of smooth) {
    const delta = height - reference
    if (delta >= 1.5) {
      elevationGainM += delta
      reference = height
    } else if (delta <= -1.5) {
      reference = height
    }
  }

  const startTime = points.find((p) => p.time != null)?.time ?? null
  return {
    points,
    stats: {
      name: trackNameFromGpx(xml, filename),
      distanceM,
      elevationGainM,
      elapsedSec: timed > 0 ? elapsedSec : null,
      movingSec: timed > 0 ? movingSec : null,
      startTime,
      pointCount: points.length,
    },
  }
}

export function fieldsFromStats(stats: TrackStats, runnerName = ''): PlaqueFields {
  const moving = stats.movingSec ?? stats.elapsedSec
  return {
    title: stats.name,
    date: stats.startTime ? formatDateTaipei(stats.startTime) : '',
    distance: formatDistanceKm(stats.distanceM),
    time: moving != null ? formatDurationClock(moving) : '',
    elevation: `+${Math.round(stats.elevationGainM)} 公尺`,
    name: runnerName,
  }
}
