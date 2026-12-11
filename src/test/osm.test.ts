import { describe, expect, it } from 'vitest'
import { featuresFromOsmXml, featuresFromOverpass } from '../lib/osm'

describe('osm', () => {
  it('sorts water, rivers, buildings, and roads', () => {
    const features = featuresFromOverpass({
      elements: [
        { type: 'way', tags: { natural: 'water' }, geometry: [{ lat: 25, lon: 121 }, { lat: 25.01, lon: 121 }, { lat: 25.01, lon: 121.01 }, { lat: 25, lon: 121 }] },
        { type: 'way', tags: { waterway: 'river' }, geometry: [{ lat: 25, lon: 121.02 }, { lat: 25.02, lon: 121.03 }] },
        { type: 'way', tags: { building: 'yes' }, geometry: [{ lat: 25.001, lon: 121.001 }, { lat: 25.002, lon: 121.001 }, { lat: 25.002, lon: 121.002 }] },
        { type: 'way', tags: { highway: 'residential' }, geometry: [{ lat: 25, lon: 121.1 }, { lat: 25.001, lon: 121.1 }] },
        { type: 'way', tags: { highway: 'footway' }, geometry: [{ lat: 25, lon: 121.2 }, { lat: 25.001, lon: 121.2 }] },
      ],
    })
    expect(features.water).toHaveLength(1)
    expect(features.rivers).toHaveLength(1)
    expect(features.buildings).toHaveLength(1)
    expect(features.roads).toHaveLength(1)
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
    expect(features.water[0][0]).toEqual({ lat: 25.07, lon: 121.53 })
  })
})
