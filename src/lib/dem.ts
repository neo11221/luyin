import * as Lerc from 'lerc'
import { project } from './geo'
import type { DemGrid, DemSource, TrackPoint } from './types'

export interface LonLatBox {
  minLat: number
  maxLat: number
  minLon: number
  maxLon: number
}

interface ElevationTile {
  z: number
  x: number
  y: number
  width: number
  height: number
  /** 0 = pixel centers across 256 samples, 1 = edge-inclusive (Esri 257). */
  inclusiveEdge: boolean
  pixels: Float32Array
  mask: Uint8Array | null
}

let lercReady: Promise<void> | null = null
let terrariumBlocked = false

export function ensureLerc(locateFile?: (file: string, scriptDir: string) => string): Promise<void> {
  if (Lerc.isLoaded()) return Promise.resolve()
  if (!lercReady) {
    lercReady = Lerc.load(locateFile ? { locateFile } : undefined).catch((error) => {
      lercReady = null
      throw error
    })
  }
  return lercReady
}

export function terrariumElevation(red: number, green: number, blue: number): number {
  return red * 256 + green + blue / 256 - 32768
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function lonLatToTile(lon: number, lat: number, z: number): { x: number; y: number } {
  const n = 2 ** z
  const x = Math.floor(((lon + 180) / 360) * n)
  const latRad = (lat * Math.PI) / 180
  const y = Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n)
  return { x: clamp(x, 0, n - 1), y: clamp(y, 0, n - 1) }
}

function tileSpan(box: LonLatBox, z: number): { x0: number; x1: number; y0: number; y1: number; count: number } {
  const nw = lonLatToTile(box.minLon, box.maxLat, z)
  const se = lonLatToTile(box.maxLon, box.minLat, z)
  const x0 = Math.min(nw.x, se.x)
  const x1 = Math.max(nw.x, se.x)
  const y0 = Math.min(nw.y, se.y)
  const y1 = Math.max(nw.y, se.y)
  return { x0, x1, y0, y1, count: (x1 - x0 + 1) * (y1 - y0 + 1) }
}

function chooseZoom(box: LonLatBox): { z: number; x0: number; x1: number; y0: number; y1: number } {
  for (let z = 15; z >= 8; z--) {
    const span = tileSpan(box, z)
    if (span.count <= 8) return { z, x0: span.x0, x1: span.x1, y0: span.y0, y1: span.y1 }
  }
  const span = tileSpan(box, 8)
  return { z: 8, x0: span.x0, x1: span.x1, y0: span.y0, y1: span.y1 }
}

async function fetchArrayBuffer(url: string, ms: number): Promise<ArrayBuffer> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  try {
    const response = await fetch(url, { signal: controller.signal })
    if (!response.ok) throw new Error(`${response.status} ${url}`)
    return await response.arrayBuffer()
  } finally {
    clearTimeout(timer)
  }
}

function sampleTile(tile: ElevationTile, lon: number, lat: number): number {
  const n = 2 ** tile.z
  const u = ((lon + 180) / 360) * n
  const latRad = (lat * Math.PI) / 180
  const v = (1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2 * n
  const fx = u - tile.x
  const fy = v - tile.y
  const px = tile.inclusiveEdge ? fx * (tile.width - 1) : fx * tile.width - 0.5
  const py = tile.inclusiveEdge ? fy * (tile.height - 1) : fy * tile.height - 0.5
  return bilinear(tile.pixels, tile.mask, tile.width, tile.height, px, py)
}

function bilinear(
  data: Float32Array,
  mask: Uint8Array | null,
  width: number,
  height: number,
  x: number,
  y: number,
): number {
  if (x < -1 || y < -1 || x > width || y > height) return Number.NaN
  const x0 = clamp(Math.floor(x), 0, width - 1)
  const y0 = clamp(Math.floor(y), 0, height - 1)
  const x1 = Math.min(x0 + 1, width - 1)
  const y1 = Math.min(y0 + 1, height - 1)
  const sx = clamp(x - x0, 0, 1)
  const sy = clamp(y - y0, 0, 1)
  const samples = [data[y0 * width + x0], data[y0 * width + x1], data[y1 * width + x0], data[y1 * width + x1]]
  const weights = [(1 - sx) * (1 - sy), sx * (1 - sy), (1 - sx) * sy, sx * sy]
  const valid = [
    mask ? mask[y0 * width + x0] : 1,
    mask ? mask[y0 * width + x1] : 1,
    mask ? mask[y1 * width + x0] : 1,
    mask ? mask[y1 * width + x1] : 1,
  ]
  let sum = 0
  let weight = 0
  for (let i = 0; i < 4; i++) {
    if (!valid[i] || !Number.isFinite(samples[i]) || samples[i] < -500) continue
    sum += samples[i] * weights[i]
    weight += weights[i]
  }
  return weight > 0 ? sum / weight : Number.NaN
}

function mosaicToGrid(box: LonLatBox, tiles: ElevationTile[], cols: number, rows: number, source: DemSource): DemGrid {
  const values = new Float32Array(cols * rows)
  for (let row = 0; row < rows; row++) {
    const lat = box.minLat + ((box.maxLat - box.minLat) * row) / (rows - 1)
    for (let col = 0; col < cols; col++) {
      const lon = box.minLon + ((box.maxLon - box.minLon) * col) / (cols - 1)
      const tileXY = lonLatToTile(lon, lat, tiles[0].z)
      const tile =
        tiles.find((item) => item.x === tileXY.x && item.y === tileXY.y) ??
        tiles.reduce((best, item) => {
          const score = Math.abs(item.x - tileXY.x) + Math.abs(item.y - tileXY.y)
          return score < best.score ? { tile: item, score } : best
        }, { tile: tiles[0], score: Infinity }).tile
      values[row * cols + col] = sampleTile(tile, lon, lat)
    }
  }
  fillHoles(values, cols, rows)
  return {
    cols,
    rows,
    minLon: box.minLon,
    maxLon: box.maxLon,
    minLat: box.minLat,
    maxLat: box.maxLat,
    values: new Float32Array(blur(values, cols, rows)),
    source,
  }
}

function fillHoles(values: Float32Array, cols: number, rows: number): void {
  const missing: number[] = []
  for (let i = 0; i < values.length; i++) if (!Number.isFinite(values[i])) missing.push(i)
  if (!missing.length) return
  for (const index of missing) {
    const row = Math.floor(index / cols)
    const col = index % cols
    let found = Number.NaN
    for (let radius = 1; radius < 8 && !Number.isFinite(found); radius++) {
      for (let dy = -radius; dy <= radius && !Number.isFinite(found); dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const rr = row + dy
          const cc = col + dx
          if (rr < 0 || cc < 0 || rr >= rows || cc >= cols) continue
          const value = values[rr * cols + cc]
          if (Number.isFinite(value)) {
            found = value
            break
          }
        }
      }
    }
    values[index] = Number.isFinite(found) ? found : 0
  }
}

function blur(values: Float32Array, cols: number, rows: number): Float32Array {
  const out = new Float32Array(values.length)
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      let sum = 0
      let weight = 0
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const rr = row + dy
          const cc = col + dx
          if (rr < 0 || cc < 0 || rr >= rows || cc >= cols) continue
          const value = values[rr * cols + cc]
          if (!Number.isFinite(value)) continue
          const sampleWeight = dy === 0 && dx === 0 ? 4 : dy === 0 || dx === 0 ? 2 : 1
          sum += value * sampleWeight
          weight += sampleWeight
        }
      }
      out[row * cols + col] = weight ? sum / weight : 0
    }
  }
  return out
}

async function loadTerrarium(box: LonLatBox): Promise<DemGrid> {
  if (terrariumBlocked || typeof createImageBitmap !== 'function' || typeof OffscreenCanvas === 'undefined') {
    throw new Error('terrarium unavailable')
  }
  const zoom = chooseZoom(box)
  const tiles: ElevationTile[] = []
  for (let y = zoom.y0; y <= zoom.y1; y++) {
    for (let x = zoom.x0; x <= zoom.x1; x++) {
      const url = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${zoom.z}/${x}/${y}.png`
      const buffer = await fetchArrayBuffer(url, 8000)
      const bitmap = await createImageBitmap(new Blob([buffer], { type: 'image/png' }))
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
      const context = canvas.getContext('2d')
      if (!context) throw new Error('canvas')
      context.drawImage(bitmap, 0, 0)
      const width = bitmap.width
      const height = bitmap.height
      const image = context.getImageData(0, 0, width, height)
      bitmap.close()
      const pixels = new Float32Array(width * height)
      for (let i = 0, p = 0; i < pixels.length; i++, p += 4) {
        pixels[i] = terrariumElevation(image.data[p], image.data[p + 1], image.data[p + 2])
      }
      tiles.push({
        z: zoom.z,
        x,
        y,
        width,
        height,
        inclusiveEdge: false,
        pixels,
        mask: null,
      })
    }
  }
  if (!tiles.length) throw new Error('no terrarium tiles')
  return mosaicToGrid(box, tiles, 180, 180, 'terrarium')
}

async function loadEsri(box: LonLatBox): Promise<DemGrid> {
  await ensureLerc()
  const zoom = chooseZoom(box)
  const tiles: ElevationTile[] = []
  const jobs: Promise<void>[] = []
  for (let y = zoom.y0; y <= zoom.y1; y++) {
    for (let x = zoom.x0; x <= zoom.x1; x++) {
      const url = `https://elevation3d.arcgis.com/arcgis/rest/services/WorldElevation3D/Terrain3D/ImageServer/tile/${zoom.z}/${y}/${x}`
      jobs.push(
        fetchArrayBuffer(url, 12000).then((buffer) => {
          const decoded = Lerc.decode(buffer)
          const pixels = Float32Array.from(decoded.pixels[0] as ArrayLike<number>)
          tiles.push({
            z: zoom.z,
            x,
            y,
            width: decoded.width,
            height: decoded.height,
            inclusiveEdge: true,
            pixels,
            mask: decoded.mask ? new Uint8Array(decoded.mask) : null,
          })
        }),
      )
    }
  }
  await Promise.all(jobs)
  if (!tiles.length) throw new Error('no esri tiles')
  return mosaicToGrid(box, tiles, 180, 180, 'esri')
}

async function loadOpenMeteo(box: LonLatBox): Promise<DemGrid> {
  const cols = 20
  const rows = 20
  const lats: number[] = []
  const lons: number[] = []
  for (let row = 0; row < rows; row++) {
    const lat = box.minLat + ((box.maxLat - box.minLat) * row) / (rows - 1)
    for (let col = 0; col < cols; col++) {
      const lon = box.minLon + ((box.maxLon - box.minLon) * col) / (cols - 1)
      lats.push(lat)
      lons.push(lon)
    }
  }
  const values = new Float32Array(cols * rows)
  for (let offset = 0; offset < lats.length; offset += 100) {
    const latSlice = lats.slice(offset, offset + 100)
    const lonSlice = lons.slice(offset, offset + 100)
    const url = `https://api.open-meteo.com/v1/elevation?latitude=${latSlice.join(',')}&longitude=${lonSlice.join(',')}`
    const response = await fetch(url)
    if (!response.ok) throw new Error('open-meteo')
    const data = (await response.json()) as { elevation?: number[] }
    if (!data.elevation || data.elevation.length !== latSlice.length) throw new Error('open-meteo shape')
    for (let i = 0; i < data.elevation.length; i++) values[offset + i] = data.elevation[i]
  }
  return {
    cols,
    rows,
    minLon: box.minLon,
    maxLon: box.maxLon,
    minLat: box.minLat,
    maxLat: box.maxLat,
    values: new Float32Array(blur(values, cols, rows)),
    source: 'open-meteo',
  }
}

export async function fetchDem(box: LonLatBox): Promise<DemGrid> {
  const padded: LonLatBox = {
    minLat: box.minLat - (box.maxLat - box.minLat) * 0.04,
    maxLat: box.maxLat + (box.maxLat - box.minLat) * 0.04,
    minLon: box.minLon - (box.maxLon - box.minLon) * 0.04,
    maxLon: box.maxLon + (box.maxLon - box.minLon) * 0.04,
  }
  if (!terrariumBlocked) {
    try {
      return await loadTerrarium(padded)
    } catch {
      terrariumBlocked = true
    }
  }
  try {
    return await loadEsri(padded)
  } catch {
    /* try the next public grid */
  }
  return loadOpenMeteo(padded)
}

export function sampleDem(grid: DemGrid, lon: number, lat: number): number {
  const col = ((lon - grid.minLon) / (grid.maxLon - grid.minLon)) * (grid.cols - 1)
  const row = ((lat - grid.minLat) / (grid.maxLat - grid.minLat)) * (grid.rows - 1)
  return bilinear(grid.values, null, grid.cols, grid.rows, col, row)
}

export function demFromTrack(points: TrackPoint[], box?: LonLatBox): DemGrid {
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
  const bounds = box ?? {
    minLat: minLat - Math.max(0.002, (maxLat - minLat) * 0.2),
    maxLat: maxLat + Math.max(0.002, (maxLat - minLat) * 0.2),
    minLon: minLon - Math.max(0.002, (maxLon - minLon) * 0.2),
    maxLon: maxLon + Math.max(0.002, (maxLon - minLon) * 0.2),
  }
  const originLat = (bounds.minLat + bounds.maxLat) / 2
  const originLon = (bounds.minLon + bounds.maxLon) / 2
  const stride = Math.max(1, Math.ceil(points.length / 280))
  const samples = points.filter((_, index) => index % stride === 0).map((point) => {
    const meters = project(point.lat, point.lon, originLat, originLon)
    return { x: meters.x, y: meters.y, ele: point.ele }
  })
  const elevations = samples.map((sample) => sample.ele).sort((a, b) => a - b)
  const median = elevations[Math.floor(elevations.length / 2)] ?? 0
  const cols = 90
  const rows = 90
  const values = new Float32Array(cols * rows)
  for (let row = 0; row < rows; row++) {
    const lat = bounds.minLat + ((bounds.maxLat - bounds.minLat) * row) / (rows - 1)
    for (let col = 0; col < cols; col++) {
      const lon = bounds.minLon + ((bounds.maxLon - bounds.minLon) * col) / (cols - 1)
      const meters = project(lat, lon, originLat, originLon)
      let weightSum = 0.04
      let valueSum = median * 0.04
      let nearest = Infinity
      let nearestEle = median
      for (const sample of samples) {
        const distance = Math.hypot(sample.x - meters.x, sample.y - meters.y)
        if (distance < nearest) {
          nearest = distance
          nearestEle = sample.ele
        }
        const weight = 1 / (distance * distance + 900)
        weightSum += weight
        valueSum += weight * sample.ele
      }
      const blended = valueSum / weightSum
      const pull = Math.exp(-nearest / 180)
      values[row * cols + col] = blended * (1 - pull) + nearestEle * pull
    }
  }
  const smoothed = new Float32Array(blur(blur(values, cols, rows), cols, rows))
  return {
    cols,
    rows,
    minLon: bounds.minLon,
    maxLon: bounds.maxLon,
    minLat: bounds.minLat,
    maxLat: bounds.maxLat,
    values: smoothed,
    source: 'gpx',
  }
}

export function elevationRange(grid: DemGrid): { min: number; max: number } {
  let min = Infinity
  let max = -Infinity
  for (const value of grid.values) {
    if (!Number.isFinite(value)) continue
    min = Math.min(min, value)
    max = Math.max(max, value)
  }
  if (!Number.isFinite(min)) return { min: 0, max: 0 }
  return { min, max }
}
