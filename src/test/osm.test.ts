import { describe, expect, it } from 'vitest'
import { assembleRings, featuresFromOsmXml, featuresFromOverpass, forceWinding, selectForPlaque, signedArea } from '../lib/osm'

describe('osm', () => {
  it('sorts tagged ways and keeps a clockwise water ring', () => {
    const features = featuresFromOverpass({
      elements: [
        {
          type: 'way',
          tags: { natural: 'water' },
          geometry: [
            { lat: 25, lon: 121 },
            { lat: 25, lon: 121.01 },
            { lat: 25.01, lon: 121.01 },
            { lat: 25, lon: 121 },
          ],
        },
        { type: 'way', tags: { waterway: 'river' }, geometry: [{ lat: 25, lon: 121.02 }, { lat: 25.02, lon: 121.03 }] },
        {
          type: 'way',
          tags: { building: 'yes' },
          geometry: [
            { lat: 25.001, lon: 121.001 },
            { lat: 25.002, lon: 121.001 },
            { lat: 25.002, lon: 121.002 },
            { lat: 25.001, lon: 121.001 },
          ],
        },
        { type: 'way', tags: { highway: 'residential' }, geometry: [{ lat: 25, lon: 121.1 }, { lat: 25.001, lon: 121.1 }] },
        { type: 'way', tags: { highway: 'footway' }, geometry: [{ lat: 25, lon: 121.2 }, { lat: 25.001, lon: 121.2 }] },
      ],
    })
    expect(features.water).toHaveLength(1)
    expect(signedArea(features.water[0].outer)).toBeGreaterThan(0)
    expect(features.rivers).toHaveLength(1)
    expect(features.buildings).toHaveLength(1)
    expect(features.roads).toHaveLength(1)
  })

  it('assembles a multipolygon outer and keeps the hole', () => {
    const features = featuresFromOverpass({
      elements: [
        {
          type: 'relation',
          tags: { type: 'multipolygon', natural: 'water', water: 'river' },
          members: [
            { type: 'way', role: 'outer', geometry: [{ lat: 25, lon: 121 }, { lat: 25, lon: 121.02 }] },
            {
              type: 'way',
              role: 'outer',
              geometry: [
                { lat: 25, lon: 121.02 },
                { lat: 25.02, lon: 121.02 },
                { lat: 25.02, lon: 121 },
                { lat: 25, lon: 121 },
              ],
            },
            {
              type: 'way',
              role: 'inner',
              geometry: [
                { lat: 25.005, lon: 121.005 },
                { lat: 25.005, lon: 121.008 },
                { lat: 25.008, lon: 121.008 },
                { lat: 25.008, lon: 121.005 },
                { lat: 25.005, lon: 121.005 },
              ],
            },
          ],
        },
      ],
    })
    expect(features.water).toHaveLength(1)
    expect(features.water[0].outer.length).toBeGreaterThanOrEqual(3)
    expect(features.water[0].holes).toHaveLength(1)
    expect(signedArea(features.water[0].outer)).toBeGreaterThan(0)
    expect(signedArea(features.water[0].holes[0])).toBeLessThan(0)
    expect(assembleRings([[{ lat: 0, lon: 0 }, { lat: 0, lon: 1 }], [{ lat: 0, lon: 1 }, { lat: 1, lon: 1 }, { lat: 0, lon: 0 }]])).toHaveLength(1)
  })

  it('drops specks that would print smaller than about 0.8 mm and prefers the route', () => {
    const route = [
      { lat: 25.08, lon: 121.6 },
      { lat: 25.09, lon: 121.61 },
    ]
    const box = { minLat: 25.07, maxLat: 25.1, minLon: 121.59, maxLon: 121.62 }
    const speck = (lat: number, lon: number) => [
      { lat, lon },
      { lat, lon: lon + 0.00001 },
      { lat: lat + 0.00001, lon: lon + 0.00001 },
      { lat, lon },
    ]
    const lake = [
      { lat: 25.08, lon: 121.6 },
      { lat: 25.08, lon: 121.605 },
      { lat: 25.085, lon: 121.605 },
      { lat: 25.085, lon: 121.6 },
      { lat: 25.08, lon: 121.6 },
    ]
    const features = featuresFromOverpass({
      elements: [
        { type: 'way', tags: { natural: 'water' }, geometry: speck(25.081, 121.601) },
        { type: 'way', tags: { natural: 'water' }, geometry: lake },
      ],
    })
    const selected = selectForPlaque(features, { mmPerM: 0.02, route, box })
    expect(selected.water).toHaveLength(1)
    expect(forceWinding(selected.water[0].outer, true)).toBe(selected.water[0].outer)
  })

  it('reads the same classes from an OSM map document', () => {
    const xml = `<?xml version="1.0"?><osm>
      <node id="1" lat="25.07" lon="121.53"/>
      <node id="2" lat="25.08" lon="121.53"/>
      <node id="3" lat="25.08" lon="121.54"/>
      <way id="9"><nd ref="1"/><nd ref="2"/><nd ref="3"/><nd ref="1"/>
        <tag k="natural" v="water"/></way>
      <way id="10"><nd ref="1"/><nd ref="2"/><tag k="highway" v="residential"/></way>
    </osm>`
    const features = featuresFromOsmXml(xml)
    expect(features.water).toHaveLength(1)
    expect(features.roads).toHaveLength(1)
    expect(features.water[0].outer).toContainEqual({ lat: 25.07, lon: 121.53 })
  })
})
