import type { Font } from 'opentype.js'
import { sampleDem } from './dem'
import { toPlainMesh } from './export'
import { resamplePolyline } from './geo'
import type { ManifoldKernel } from './kernel'
import { getKernel } from './kernel'
import { fitGeo, geoWindow, makeLayout, mmToLonLat, projectTrack, type GeoFit } from './layout'
import { selectForPlaque } from './osm'
import { polyBounds } from './shapes'
import { layoutText, type TextLine } from './text'
import type { DemGrid, MapFeatures, RenderMesh, ShapeId, TextAlign, TrackPoint } from './types'
export interface PlaqueRequest {
  track: TrackPoint[]
  dem: DemGrid
  shape: ShapeId
  sizeMm: number
  baseMm: number
  exaggeration: number
  routeWidthMm: number
  routeHeightMm: number
  textEnabled: boolean
  textHeightMm: number
  textAlign: TextAlign
  lines: TextLine[]
  font: Font | null
  resolution?: number
  frameEnabled?: boolean
  frameWidthMm?: number
  frameHeightMm?: number
  mapFeatures?: MapFeatures | null
}

export interface PlaqueLayer {
  id: 'water' | 'river' | 'building' | 'road'
  mesh: RenderMesh
}

export interface PlaqueModel {
  base: RenderMesh
  route: RenderMesh | null
  text: RenderMesh | null
  frame: RenderMesh | null
  layers: PlaqueLayer[]
  reliefMm: number
  elevationMin: number
  elevationMax: number
  warnings: string[]
  missingGlyphs: string[]
}

type Disposable = { delete: () => void }

export function terrainBounds(request: Pick<PlaqueRequest, 'track' | 'shape' | 'sizeMm' | 'textEnabled' | 'routeWidthMm' | 'textAlign'>) {
  const layout = makeLayout(request.shape, request.sizeMm, request.textEnabled, request.routeWidthMm, request.textAlign)
  return geoWindow(fitGeo(request.track, layout.map))
}

function heightfield(kernel: ManifoldKernel, cols: number, rows: number, width: number, height: number, zAt: (x: number, y: number) => number) {
  const nx = cols + 1
  const ny = rows + 1
  const x0 = -width / 2
  const y0 = -height / 2
  const dx = width / cols
  const dy = height / rows
  const nTop = nx * ny
  const verts = new Float32Array(nTop * 2 * 3)
  const setV = (index: number, x: number, y: number, z: number) => {
    verts[index * 3] = x
    verts[index * 3 + 1] = y
    verts[index * 3 + 2] = z
  }
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const x = x0 + i * dx
      const y = y0 + j * dy
      setV(j * nx + i, x, y, zAt(x, y))
      setV(nTop + j * nx + i, x, y, 0)
    }
  }
  const tris: number[] = []
  const top = (i: number, j: number) => j * nx + i
  const bot = (i: number, j: number) => nTop + top(i, j)
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = top(i, j)
      const b = top(i + 1, j)
      const c = top(i + 1, j + 1)
      const d = top(i, j + 1)
      tris.push(a, b, c, a, c, d)
      const A = bot(i, j)
      const B = bot(i + 1, j)
      const C = bot(i + 1, j + 1)
      const D = bot(i, j + 1)
      tris.push(A, C, B, A, D, C)
    }
  }
  const quad = (i0: number, i1: number, i2: number, i3: number) => tris.push(i0, i1, i2, i0, i2, i3)
  for (let i = 0; i < cols; i++) {
    quad(bot(i, 0), bot(i + 1, 0), top(i + 1, 0), top(i, 0))
    quad(bot(i, rows), top(i, rows), top(i + 1, rows), bot(i + 1, rows))
  }
  for (let j = 0; j < rows; j++) {
    quad(bot(0, j), top(0, j), top(0, j + 1), bot(0, j + 1))
    quad(bot(cols, j), bot(cols, j + 1), top(cols, j + 1), top(cols, j))
  }
  return new kernel.Manifold(
    new kernel.Mesh({
      numProp: 3,
      vertProperties: verts,
      triVerts: new Uint32Array(tris),
    }),
  )
}

function placeGlyphs(
  kernel: ManifoldKernel,
  polygons: [number, number][][],
  rect: { minX: number; maxX: number; minY: number; maxY: number },
  align: TextAlign,
) {
  let section = new kernel.CrossSection(polygons as never, 'Positive')
  if (!(section.area() > 0.05) || !Number.isFinite(section.bounds().min[0])) {
    section.delete()
    section = new kernel.CrossSection(polygons as never, 'NonZero')
  }
  const mirrored = section.scale([1, -1])
  section.delete()
  const bounds = mirrored.bounds()
  const width = Math.max(bounds.max[0] - bounds.min[0], 0.001)
  const height = Math.max(bounds.max[1] - bounds.min[1], 0.001)
  const targetW = rect.maxX - rect.minX
  const targetH = rect.maxY - rect.minY
  const factor = Math.min(targetW / width, targetH / height)
  const shifted = mirrored.translate([-bounds.min[0], -bounds.min[1]])
  mirrored.delete()
  const scaled = shifted.scale(factor)
  shifted.delete()
  const fitted = scaled.bounds()
  const usedW = fitted.max[0] - fitted.min[0]
  const usedH = fitted.max[1] - fitted.min[1]
  const x = (align === 'center' ? rect.minX + (targetW - usedW) / 2 : rect.minX) - fitted.min[0]
  const y = rect.minY + (targetH - usedH) / 2 - fitted.min[1]
  const placed = scaled.translate([x, y])
  if (placed !== scaled) scaled.delete()
  return placed
}

function shiftAboveBed(mesh: RenderMesh): RenderMesh {
  let minZ = Infinity
  for (let i = 2; i < mesh.positions.length; i += 3) minZ = Math.min(minZ, mesh.positions[i])
  if (!(minZ < -1e-4) || minZ < -1) return mesh
  const positions = new Float32Array(mesh.positions)
  for (let i = 2; i < positions.length; i += 3) positions[i] -= minZ
  return { positions, indices: mesh.indices }
}

function sampleElevations(dem: DemGrid, fit: GeoFit, map: { minX: number; maxX: number; minY: number; maxY: number }) {
  let min = Infinity
  let max = -Infinity
  for (let row = 0; row < 28; row++) {
    for (let col = 0; col < 28; col++) {
      const x = map.minX + ((map.maxX - map.minX) * col) / 27
      const y = map.minY + ((map.maxY - map.minY) * row) / 27
      const geo = mmToLonLat(x, y, fit)
      const elevation = sampleDem(dem, geo.lon, geo.lat)
      if (!Number.isFinite(elevation)) continue
      min = Math.min(min, elevation)
      max = Math.max(max, elevation)
    }
  }
  if (!Number.isFinite(min)) return { min: 0, max: 0 }
  return { min, max }
}

export async function buildPlaque(request: PlaqueRequest): Promise<PlaqueModel> {
  const kernel = await getKernel()
  return buildPlaqueWith(kernel, request)
}

export function buildPlaqueWith(kernel: ManifoldKernel, request: PlaqueRequest): PlaqueModel {
  const warnings: string[] = []
  const layout = makeLayout(
    request.shape,
    request.sizeMm,
    request.textEnabled && request.lines.some((line) => line.text.trim()),
    request.routeWidthMm,
    request.textAlign,
  )
  const fit = fitGeo(request.track, layout.map)
  const { min: elevationMin, max: elevationMax } = sampleElevations(request.dem, fit, layout.map)
  let reliefPerMeter = fit.mmPerM * request.exaggeration
  const rawRelief = Math.max(0, elevationMax - elevationMin) * reliefPerMeter
  if (rawRelief > 38) {
    reliefPerMeter *= 38 / rawRelief
    warnings.push(`這個誇張倍率會做出 ${rawRelief.toFixed(0)} mm 的起伏，已壓到 38 mm，比較好印。`)
  } else if (elevationMax - elevationMin < 4) {
    warnings.push('這段路線幾乎沒有落差，地形會很平。可以把「地形誇張」拉高看看。')
  }
  const reliefMm = Math.max(0, elevationMax - elevationMin) * reliefPerMeter
  const baseMm = Math.max(1.2, request.baseMm)

  const surface = (x: number, y: number) => {
    const geo = mmToLonLat(x, y, fit)
    const elevation = sampleDem(request.dem, geo.lon, geo.lat)
    const safe = Number.isFinite(elevation) ? elevation : elevationMin
    let height = baseMm + Math.max(0, safe - elevationMin) * reliefPerMeter
    if (layout.shelfY != null) {
      const start = layout.shelfY
      const end = layout.shelfY + layout.ramp
      if (y <= start) height = baseMm
      else if (y < end) {
        const t = (y - start) / (end - start)
        const smooth = t * t * (3 - 2 * t)
        height = baseMm + (height - baseMm) * smooth
      }
    }
    return Math.max(baseMm, height)
  }

  const bounds = polyBounds(layout.polygon)
  const spanX = bounds.maxX - bounds.minX
  const spanY = bounds.maxY - bounds.minY
  const resolution = request.resolution ?? 100
  const cols = Math.max(16, Math.round(resolution * (spanX >= spanY ? 1 : spanX / spanY)))
  const rows = Math.max(16, Math.round(resolution * (spanY > spanX ? 1 : spanY / spanX)))
  const prismHeight = baseMm + reliefMm + request.routeHeightMm + request.textHeightMm + 12

  const bin: Disposable[] = []
  const keep = <T extends Disposable>(value: T) => {
    bin.push(value)
    return value
  }

  try {
    const field = keep(
      heightfield(kernel, cols, rows, spanX + 1.2, spanY + 1.2, (x, y) => surface(x + (bounds.minX + bounds.maxX) / 2, y + (bounds.minY + bounds.maxY) / 2)),
    )
    const centerX = (bounds.minX + bounds.maxX) / 2
    const centerY = (bounds.minY + bounds.maxY) / 2
    const placedField = keep(field.translate([centerX, centerY, 0]))
    const showText = request.textEnabled && request.lines.some((line) => line.text.trim())
    const useFrame = Boolean(request.frameEnabled) && !showText
    const outer = keep(new kernel.CrossSection([layout.polygon]))
    let inner = outer
    let frame: RenderMesh | null = null
    if (useFrame) {
      const rim = Math.min(8, Math.max(0.8, request.frameWidthMm ?? 2.4))
      const frameTop = baseMm + Math.min(6, Math.max(0.4, request.frameHeightMm ?? 2))
      try {
        const opening = outer.offset(-rim, 'Miter', 3)
        const terrainFoot = opening.isEmpty() ? opening : opening.offset(-0.2, 'Miter', 3)
        const footprint = !terrainFoot.isEmpty() && terrainFoot.area() > 20 ? terrainFoot : opening
        if (!opening.isEmpty() && opening.area() > 20 && !footprint.isEmpty()) {
          inner = keep(footprint)
          const wall = keep(outer.extrude(frameTop))
          const hole = keep(opening.extrude(frameTop + 1))
          const ring = keep(wall.subtract(hole))
          if (footprint !== opening) opening.delete()
          if (terrainFoot !== footprint && terrainFoot !== opening) terrainFoot.delete()
          if (!ring.isEmpty() && ring.volume() > 0.4) frame = shiftAboveBed(toPlainMesh(ring))
          else warnings.push('外框太薄，這次先不做外框。')
        } else {
          opening.delete()
          if (terrainFoot !== opening) terrainFoot.delete()
          warnings.push('外框太寬，這次先不做外框。')
        }
      } catch {
        warnings.push('外框沒有順利做出來，這次先用整面底板。')
      }
    }
    const prism = keep(inner.extrude(prismHeight))
    const baseSolid = keep(placedField.intersect(prism))
    let base = shiftAboveBed(toPlainMesh(baseSolid))

    let route: RenderMesh | null = null
    if (request.track.length >= 2 && request.routeWidthMm > 0.2 && request.routeHeightMm > 0.05) {
      try {
        const projected = projectTrack(request.track, fit)
        const samples = resamplePolyline(projected, Math.max(0.65, request.routeWidthMm * 0.52))
        if (samples.length >= 2) {
          const circles: Disposable[] = []
          for (const sample of samples) {
            const circle = kernel.CrossSection.circle(request.routeWidthMm / 2, 12)
            const moved = circle.translate([sample.x, sample.y])
            if (moved !== circle) circle.delete()
            circles.push(moved)
          }
          const road = circles.length === 1 ? circles[0] : kernel.CrossSection.union(circles as never)
          if (circles.length > 1) for (const circle of circles) circle.delete()
          else bin.push(road)
          if (circles.length > 1) bin.push(road)
          const roadSection = road as unknown as { extrude: (h: number) => Disposable & { warp: (fn: (v: number[]) => void) => Disposable & { intersect: (other: Disposable) => Disposable & { volume: () => number; isEmpty: () => boolean } } }; delete: () => void }
          const draft = roadSection.extrude(2)
          bin.push(draft)
          const warped = draft.warp((vertex) => {
            const ground = surface(vertex[0], vertex[1])
            const top = ground + request.routeHeightMm
            const bottom = Math.max(0.3, ground - 0.22)
            vertex[2] = vertex[2] < 1 ? Math.min(bottom, top - 0.12) : top
          })
          bin.push(warped)
          const clipped = warped.intersect(prism)
          bin.push(clipped)
          if (!clipped.isEmpty() && clipped.volume() > 0.05) route = shiftAboveBed(toPlainMesh(clipped as never))
        }
      } catch {
        warnings.push('路線沒有順利長在地形上，這次先輸出底板。')
      }
    }

    let text: RenderMesh | null = null
    let missingGlyphs: string[] = []
    if (request.textEnabled && request.font && layout.shelf && request.lines.some((line) => line.text.trim())) {
      try {
        const laid = layoutText(request.font, request.lines)
        missingGlyphs = laid.missing
        if (laid.missing.length) {
          warnings.push(`字型沒有這些字，已略過：${laid.missing.slice(0, 12).join(' ')}`)
        }
        if (laid.polygons.length) {
          const section = placeGlyphs(kernel, laid.polygons, layout.shelf, request.textAlign)
          bin.push(section)
          if (section.area() > 0.05) {
            const depth = Math.max(0.3, request.textHeightMm)
            const extruded = section.extrude(depth + 0.2)
            bin.push(extruded)
            const raised = extruded.translate([0, 0, baseMm - 0.2])
            bin.push(raised)
            const clipped = raised.intersect(prism)
            bin.push(clipped)
            if (!clipped.isEmpty() && clipped.volume() > 0.02) text = toPlainMesh(clipped)
          }
        }
      } catch {
        warnings.push('文字沒有順利轉成立體，這次先不含銘牌。')
      }
    }

    const layers: PlaqueLayer[] = []
    const features = request.mapFeatures
    if (features) {
      const drape = (section: any, raise: number) => {
        if (section.isEmpty() || !(section.area() > 0.04)) {
          section.delete()
          return null
        }
        const clipped = section.intersect(inner)
        section.delete()
        if (clipped.isEmpty() || !(clipped.area() > 0.04)) {
          clipped.delete()
          return null
        }
        const solid = clipped.extrude(2)
        clipped.delete()
        const warped = solid.warp((vertex: number[]) => {
          const ground = surface(vertex[0], vertex[1])
          const top = ground + raise
          vertex[2] = vertex[2] < 1 ? Math.max(0.15, top - 0.3) : top
        })
        solid.delete()
        const cut = warped.intersect(prism)
        warped.delete()
        if (cut.isEmpty() || !(cut.volume() > 0.02)) {
          cut.delete()
          return null
        }
        const mesh = shiftAboveBed(toPlainMesh(cut as never))
        cut.delete()
        return mesh
      }
      const projectRing = (ring: { lat: number; lon: number }[]) =>
        projectTrack(ring.map((point) => ({ ...point, ele: 0, time: null })), fit).map((point) => [point.x, point.y] as [number, number])
      const wind = (ring: [number, number][], counterClockwise: boolean) => {
        let area = 0
        for (let i = 0; i < ring.length; i++) {
          const next = ring[(i + 1) % ring.length]
          area += ring[i][0] * next[1] - next[0] * ring[i][1]
        }
        return area > 0 === counterClockwise ? ring : [...ring].reverse()
      }
      const chosen = selectForPlaque(features, {
        mmPerM: fit.mmPerM,
        route: request.track,
        box: geoWindow(fit),
      })
      const addPolygons = (id: PlaqueLayer['id'], polygons: { outer: { lat: number; lon: number }[]; holes: { lat: number; lon: number }[][] }[]) => {
        const contours = polygons.flatMap((polygon) => {
          const outer = wind(projectRing(polygon.outer), true)
          if (outer.length < 3) return []
          return [outer, ...polygon.holes.map((hole) => wind(projectRing(hole), false)).filter((hole) => hole.length >= 3)]
        })
        if (!contours.length) return
        try {
          const section = new kernel.CrossSection(contours as never, 'NonZero')
          const mesh = drape(section, 0.45)
          if (mesh) layers.push({ id, mesh })
        } catch {
          warnings.push('有一層開放街圖沒有貼上地形，這次先略過。')
        }
      }
      const bufferLine = (line: [number, number][], radius: number): [number, number][] | null => {
        if (line.length < 2) return null
        const left: [number, number][] = []
        const right: [number, number][] = []
        for (let i = 0; i < line.length; i++) {
          const prev = line[Math.max(0, i - 1)]
          const next = line[Math.min(line.length - 1, i + 1)]
          let dx = next[0] - prev[0]
          let dy = next[1] - prev[1]
          const length = Math.hypot(dx, dy) || 1
          dx /= length
          dy /= length
          left.push([line[i][0] - dy * radius, line[i][1] + dx * radius])
          right.push([line[i][0] + dy * radius, line[i][1] - dx * radius])
        }
        return wind([...left, ...right.reverse()], true)
      }
      const addLines = (id: PlaqueLayer['id'], lines: { lat: number; lon: number }[][], radius: number) => {
        const ribbons = lines
          .map((line) => bufferLine(projectRing(line), radius))
          .filter((ribbon): ribbon is [number, number][] => Boolean(ribbon && ribbon.length >= 4))
        if (!ribbons.length) return
        try {
          const section = new kernel.CrossSection(ribbons as never, 'NonZero')
          const mesh = drape(section, 0.45)
          if (mesh) layers.push({ id, mesh })
        } catch {
          warnings.push('有一層開放街圖沒有貼上地形，這次先略過。')
        }
      }
      addPolygons('water', chosen.water)
      addLines('river', chosen.rivers, 0.65)
      addPolygons('building', chosen.buildings)
      addLines('road', chosen.roads, 0.4)
    }

    if (request.sizeMm > 240) warnings.push('最長邊超過 240 mm。P2S 底板是 256 mm，建議再留一點邊。')
    if (request.routeWidthMm < 1.1) warnings.push('路線寬度小於 1.1 mm，0.4 mm 噴嘴可能印不穩。')
    if (request.textEnabled && request.textHeightMm < 0.5) warnings.push('文字高度小於 0.5 mm，銘牌會很淺。')

    const minZ = base.positions.filter((_, index) => index % 3 === 2).reduce((min, value) => Math.min(min, value), Infinity)
    if (minZ > 0.05) warnings.push('模型沒有貼到列印床，請再試一次。')

    return {
      base,
      route,
      text,
      frame,
      layers,
      reliefMm,
      elevationMin,
      elevationMax,
      warnings,
      missingGlyphs,
    }
  } finally {
    for (const item of bin.reverse()) {
      try {
        item.delete()
      } catch {
        /* already released */
      }
    }
  }
}
