import fs from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseGpx } from '../lib/gpx'
import { terrariumElevation } from '../lib/dem'

describe('gpx', () => {
  it('parses the bundled Four Beasts sample', () => {
    const xml = fs.readFileSync('public/sample.gpx', 'utf8')
    const { points, stats } = parseGpx(xml, '四獸山越野.gpx')
    expect(points.length).toBeGreaterThan(80)
    expect(stats.name).toContain('四獸山')
    expect(stats.distanceM).toBeGreaterThan(3500)
    expect(stats.distanceM).toBeLessThan(5500)
    expect(stats.elevationGainM).toBeGreaterThan(80)
    expect(stats.movingSec).not.toBeNull()
    expect(stats.elapsedSec).not.toBeNull()
    expect(stats.elapsedSec!).toBeGreaterThan(stats.movingSec!)
    expect(stats.startTime).not.toBeNull()
  })

  it('ignores a long pause when measuring moving time', () => {
    const xml = `<?xml version="1.0"?>
      <gpx><trk><name>測試</name><trkseg>
        <trkpt lat="25.00" lon="121.50"><ele>10</ele><time>2026-01-01T00:00:00Z</time></trkpt>
        <trkpt lat="25.01" lon="121.50"><ele>30</ele><time>2026-01-01T00:10:00Z</time></trkpt>
        <trkpt lat="25.01" lon="121.50"><ele>30</ele><time>2026-01-01T00:20:00Z</time></trkpt>
        <trkpt lat="25.02" lon="121.50"><ele>12</ele><time>2026-01-01T00:30:00Z</time></trkpt>
      </trkseg></trk></gpx>`
    const { stats } = parseGpx(xml)
    expect(stats.name).toBe('測試')
    expect(stats.distanceM).toBeGreaterThan(2000)
    expect(stats.elevationGainM).toBeGreaterThan(0)
    expect(stats.movingSec!).toBeLessThan(stats.elapsedSec!)
  })
})

describe('terrarium', () => {
  it('decodes the Mapzen RGB formula', () => {
    expect(terrariumElevation(128, 0, 0)).toBe(0)
    expect(terrariumElevation(129, 1, 128)).toBeCloseTo(256 + 1 + 0.5, 5)
  })
})
