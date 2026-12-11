import fs from 'node:fs'
import opentype from 'opentype.js'
import { describe, expect, it } from 'vitest'
import { demFromTrack } from '../lib/dem'
import { parseGpx } from '../lib/gpx'
import { getKernel } from '../lib/kernel'
import {
  captureOrder,
  decodeOrder,
  encodeOrder,
  extractOrderCode,
  prepareTrack,
  type OrderRecord,
  readOrderCodeFromLocation,
  shareUrlFor,
} from '../lib/orderCode'
import { buildPlaqueWith, type PlaqueModel } from '../lib/plaque'
import { linesFromFields } from '../lib/text'
import type { RenderMesh } from '../lib/types'

const xml = fs.readFileSync('public/sample.gpx', 'utf8')
const parsed = parseGpx(xml, '四獸山越野.gpx')
const fontBuffer = fs.readFileSync('public/fonts/NotoSansTC-Bold.woff')
const font = opentype.parse(fontBuffer.buffer.slice(fontBuffer.byteOffset, fontBuffer.byteOffset + fontBuffer.byteLength))

function sampleOrder(patch?: Partial<OrderRecord>): OrderRecord {
  const track = prepareTrack(parsed.points)
  return captureOrder({
    sizeId: 'm',
    shape: 'hex',
    sizeMm: 150,
    baseMm: 3.2,
    exaggeration: 2.8,
    routeWidthMm: 1.8,
    routeHeightMm: 1,
    textEnabled: true,
    textHeightMm: 0.8,
    textAlign: 'center',
    alignTouched: true,
    fields: {
      title: '四獸山越野',
      date: '2026年3月8日',
      distance: '4.20 公里',
      time: '48:12',
      elevation: '+320 公尺',
      name: '林可恩',
    },
    colors: { base: '#E7E0D4', terrain: '#cbbfa8', route: '#e23d2b', text: '#1c1916' },
    stats: parsed.stats,
    track,
    resolution: 36,
    ...patch,
  })
}

function maxDelta(a: RenderMesh | null, b: RenderMesh | null): number {
  if (!a || !b) return a === b ? 0 : Infinity
  if (a.positions.length !== b.positions.length || a.indices.length !== b.indices.length) return Infinity
  let max = 0
  for (let i = 0; i < a.indices.length; i++) if (a.indices[i] !== b.indices[i]) return Infinity
  for (let i = 0; i < a.positions.length; i++) max = Math.max(max, Math.abs(a.positions[i] - b.positions[i]))
  return max
}

async function build(record: OrderRecord): Promise<PlaqueModel> {
  const kernel = await getKernel()
  return buildPlaqueWith(kernel, {
    track: record.track,
    dem: demFromTrack(record.track),
    shape: record.shape,
    sizeMm: record.sizeMm,
    baseMm: record.baseMm,
    exaggeration: record.exaggeration,
    routeWidthMm: record.routeWidthMm,
    routeHeightMm: record.routeHeightMm,
    textEnabled: record.textEnabled,
    textHeightMm: record.textHeightMm,
    textAlign: record.textAlign,
    lines: linesFromFields(record.fields),
    font,
    resolution: record.resolution,
  })
}

describe('order code', () => {
  it('simplifies a dense track and stays stable', () => {
    const dense = Array.from({ length: 4000 }, (_, index) => ({
      lat: 25 + Math.sin(index / 30) * 0.01,
      lon: 121.5 + index * 0.00002,
      ele: 100 + Math.sin(index / 10) * 20,
      time: 1_700_000_000_000 + index * 1000,
    }))
    const once = prepareTrack(dense)
    const twice = prepareTrack(once)
    expect(once.length).toBeGreaterThan(2)
    expect(once.length).toBeLessThanOrEqual(220)
    expect(twice).toEqual(once)
    expect(once[0].lat).toBeCloseTo(dense[0].lat, 4)
    expect(once[once.length - 1].lon).toBeCloseTo(dense[dense.length - 1].lon, 4)
    expect(once[0].time).toBeNull()
  })

  it('round-trips settings and rebuilt geometry', async () => {
    const order = sampleOrder()
    expect(order.colors.base).toBe('#e7e0d4')
    expect(order.stats.pointCount).toBe(parsed.stats.pointCount)
    const code = await encodeOrder(order)
    expect(code.startsWith('LY1.')).toBe(true)
    expect(code.length).toBeLessThan(4000)

    const decoded = await decodeOrder(code)
    expect(decoded).toEqual(order)

    const again = await encodeOrder(decoded)
    expect(again).toBe(code)
    expect(await decodeOrder(again)).toEqual(decoded)

    const share = shareUrlFor(code, 'https://neo11221.github.io/luyin/?admin=1')
    expect(share).toBe(`https://neo11221.github.io/luyin/#code=${code}`)
    expect(extractOrderCode(`下單後貼上 ${code} 謝謝`)).toBe(code)
    expect(extractOrderCode(share)).toBe(code)
    expect(readOrderCodeFromLocation({ search: '', hash: `#code=${code}` })).toBe(code)
    expect(readOrderCodeFromLocation({ search: '?admin=1', hash: '' })).toBeNull()

    const left = await build(order)
    const right = await build(decoded)
    expect(left.route).not.toBeNull()
    expect(left.text).not.toBeNull()
    expect(left.base.positions.length).toBeGreaterThan(100)
    expect(maxDelta(left.base, right.base)).toBe(0)
    expect(maxDelta(left.route, right.route)).toBe(0)
    expect(maxDelta(left.text, right.text)).toBe(0)

    const other = await build(sampleOrder({ shape: 'portrait', sizeMm: 100, textAlign: 'left' }))
    expect(maxDelta(left.base, other.base)).not.toBe(0)
  })

  it('rejects a truncated code', async () => {
    const code = await encodeOrder(sampleOrder())
    await expect(decodeOrder(`${code.slice(0, -8)}AAAA`)).rejects.toThrow(/訂製碼/)
    expect(() => extractOrderCode('沒有訂製碼')).toThrow(/訂製碼/)
  })
})
