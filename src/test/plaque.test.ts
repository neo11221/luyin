import fs from 'node:fs'
import opentype from 'opentype.js'
import { describe, expect, it } from 'vitest'
import { demFromTrack, fetchDem, sampleDem } from '../lib/dem'
import { encode3mf, encodeStl, parseStl, read3mf, unionMeshes } from '../lib/export'
import { fieldsFromStats, parseGpx } from '../lib/gpx'
import { getKernel } from '../lib/kernel'
import { buildPlaqueWith, terrainBounds } from '../lib/plaque'
import { linesFromFields } from '../lib/text'
import type { ShapeId } from '../lib/types'
import { analyzeMesh, isPrintableSolid } from '../lib/validate'

const xml = fs.readFileSync('public/sample.gpx', 'utf8')
const parsed = parseGpx(xml)
const fontBuffer = fs.readFileSync('public/fonts/NotoSansTC-Bold.woff')
const font = opentype.parse(fontBuffer.buffer.slice(fontBuffer.byteOffset, fontBuffer.byteOffset + fontBuffer.byteLength))

async function buildShape(shape: ShapeId) {
  const kernel = await getKernel()
  const dem = demFromTrack(parsed.points)
  return buildPlaqueWith(kernel, {
    track: parsed.points,
    dem,
    shape,
    sizeMm: 110,
    baseMm: 3,
    exaggeration: 2.4,
    routeWidthMm: 1.8,
    routeHeightMm: 1,
    textEnabled: true,
    textHeightMm: 0.8,
    textAlign: shape === 'circle' || shape === 'hex' ? 'center' : 'left',
    lines: linesFromFields(fieldsFromStats(parsed.stats, '林可恩')),
    font,
    resolution: 46,
  })
}

describe('plaque meshes', () => {
  it('builds a manifold portrait plaque and round-trips STL and 3MF', async () => {
    const model = await buildShape('portrait')
    expect(model.route).not.toBeNull()
    expect(model.text).not.toBeNull()
    expect(model.reliefMm).toBeGreaterThan(0.4)

    const base = analyzeMesh(model.base)
    const route = analyzeMesh(model.route!)
    const text = analyzeMesh(model.text!)
    expect(isPrintableSolid(base)).toBe(true)
    expect(route.boundaryEdges).toBe(0)
    expect(route.nonManifoldEdges).toBe(0)
    expect(route.volumeMm3).toBeGreaterThan(1)
    expect(route.min[2]).toBeGreaterThan(0.2)
    expect(text.boundaryEdges).toBe(0)
    expect(text.nonManifoldEdges).toBe(0)
    expect(text.volumeMm3).toBeGreaterThan(0.2)
    expect(text.max[2]).toBeGreaterThan(3)

    const united = await unionMeshes([model.base, model.route!, model.text!])
    const unitedReport = analyzeMesh(united)
    expect(isPrintableSolid(unitedReport)).toBe(true)
    expect(unitedReport.volumeMm3).toBeGreaterThan(base.volumeMm3)

    const stl = encodeStl(united)
    expect(stl.byteLength).toBe(84 + united.indices.length / 3 * 50)
    const stlMesh = parseStl(stl)
    const stlReport = analyzeMesh(stlMesh)
    expect(stlReport.boundaryEdges).toBe(0)
    expect(stlReport.nonManifoldEdges).toBe(0)
    expect(stlReport.volumeMm3).toBeGreaterThan(base.volumeMm3 * 0.95)
    expect(stlReport.min[2]).toBeGreaterThanOrEqual(-0.05)
    expect(stlReport.min[2]).toBeLessThan(0.05)

    const threemf = await encode3mf([
      { name: '底座與地形', color: '#CBBFA8', mesh: model.base },
      { name: '路線', color: '#E23D2B', mesh: model.route! },
      { name: '文字', color: '#1C1916', mesh: model.text! },
    ])
    const xmlText = new TextDecoder().decode(threemf)
    expect(xmlText.includes('PK')).toBe(true)
    const parts = await read3mf(threemf)
    expect(parts.map((part) => part.name)).toEqual(['底座與地形', '路線', '文字'])
    for (const part of parts) {
      const report = analyzeMesh(part.mesh)
      expect(report.boundaryEdges, part.name).toBe(0)
      expect(report.nonManifoldEdges, part.name).toBe(0)
      expect(report.volumeMm3, part.name).toBeGreaterThan(0)
    }
    const zipNote = await import('jszip').then(async (JSZip) => {
      const zip = await JSZip.default.loadAsync(threemf)
      return zip.file('3D/3dmodel.model')!.async('string')
    })
    expect(zipNote).toContain('unit="millimeter"')
  })

  it('builds the other four outlines as closed solids', async () => {
    for (const shape of ['square', 'rounded', 'circle', 'hex'] as const) {
      const model = await buildShape(shape)
      const report = analyzeMesh(model.base)
      expect(isPrintableSolid(report), shape).toBe(true)
      expect(model.route, shape).not.toBeNull()
      expect(analyzeMesh(model.route!).boundaryEdges, shape).toBe(0)
    }
  })
})

describe('elevation', () => {
  it('fetches a public DEM covering the sample route', async () => {
    const box = terrainBounds({
      track: parsed.points,
      shape: 'portrait',
      sizeMm: 120,
      textEnabled: true,
      routeWidthMm: 1.8,
      textAlign: 'left',
    })
    const dem = await fetchDem(box)
    expect(['terrarium', 'esri', 'open-meteo']).toContain(dem.source)
    const mid = sampleDem(dem, (box.minLon + box.maxLon) / 2, (box.minLat + box.maxLat) / 2)
    expect(Number.isFinite(mid)).toBe(true)
    let min = Infinity
    let max = -Infinity
    for (const value of dem.values) {
      if (!Number.isFinite(value)) continue
      min = Math.min(min, value)
      max = Math.max(max, value)
    }
    expect(max - min).toBeGreaterThan(40)
  })
})
