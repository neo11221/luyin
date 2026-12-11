export interface TrackPoint {
  lat: number
  lon: number
  ele: number
  time: number | null
}

export interface TrackStats {
  name: string
  distanceM: number
  elevationGainM: number
  elapsedSec: number | null
  movingSec: number | null
  startTime: number | null
  pointCount: number
}

export interface PlaqueFields {
  title: string
  date: string
  distance: string
  time: string
  elevation: string
  name: string
}

export type ShapeId = 'square' | 'portrait' | 'circle' | 'hex' | 'rounded'

export type TextAlign = 'left' | 'center'

export interface PlaqueColors {
  base: string
  terrain: string
  route: string
  text: string
}

export interface DemGrid {
  cols: number
  rows: number
  minLon: number
  maxLon: number
  minLat: number
  maxLat: number
  /** Row 0 is the south edge. Meters. */
  values: Float32Array
  source: DemSource
}

export type DemSource = 'terrarium' | 'esri' | 'open-meteo' | 'gpx'

export interface RenderMesh {
  positions: Float32Array
  indices: Uint32Array
}

export interface Vec2 {
  x: number
  y: number
}

export interface Bounds2 {
  minX: number
  maxX: number
  minY: number
  maxY: number
}
