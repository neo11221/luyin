import type { RenderMesh } from './types'

export interface MeshReport {
  triangles: number
  volumeMm3: number
  min: [number, number, number]
  max: [number, number, number]
  boundaryEdges: number
  nonManifoldEdges: number
  degenerate: number
}

const QUANT = 1000

function quant(value: number): number {
  return Math.round(value * QUANT)
}

export function analyzeMesh(mesh: RenderMesh): MeshReport {
  const { positions, indices } = mesh
  const keyOf = (index: number) =>
    `${quant(positions[index * 3])},${quant(positions[index * 3 + 1])},${quant(positions[index * 3 + 2])}`
  const ids = new Map<string, number>()
  const welded: number[] = []
  const unique: number[] = []
  for (let i = 0; i < positions.length / 3; i++) {
    const key = keyOf(i)
    let id = ids.get(key)
    if (id === undefined) {
      id = unique.length / 3
      ids.set(key, id)
      unique.push(quant(positions[i * 3]) / QUANT, quant(positions[i * 3 + 1]) / QUANT, quant(positions[i * 3 + 2]) / QUANT)
    }
    welded.push(id)
  }

  const edges = new Map<string, number>()
  let volume = 0
  let degenerate = 0
  let minX = Infinity
  let minY = Infinity
  let minZ = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let maxZ = -Infinity
  let triangles = 0

  const edgeKey = (a: number, b: number) => (a < b ? `${a}|${b}` : `${b}|${a}`)
  for (let t = 0; t < indices.length; t += 3) {
    const a = welded[indices[t]]
    const b = welded[indices[t + 1]]
    const c = welded[indices[t + 2]]
    if (a === undefined || b === undefined || c === undefined || a === b || b === c || a === c) {
      degenerate++
      continue
    }
    const ax = unique[a * 3]
    const ay = unique[a * 3 + 1]
    const az = unique[a * 3 + 2]
    const bx = unique[b * 3]
    const by = unique[b * 3 + 1]
    const bz = unique[b * 3 + 2]
    const cx = unique[c * 3]
    const cy = unique[c * 3 + 1]
    const cz = unique[c * 3 + 2]
    const abx = bx - ax
    const aby = by - ay
    const abz = bz - az
    const acx = cx - ax
    const acy = cy - ay
    const acz = cz - az
    const cross = Math.hypot(aby * acz - abz * acy, abz * acx - abx * acz, abx * acy - aby * acx)
    if (cross < 1e-8) {
      degenerate++
      continue
    }
    triangles++
    volume += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)
    minX = Math.min(minX, ax, bx, cx)
    minY = Math.min(minY, ay, by, cy)
    minZ = Math.min(minZ, az, bz, cz)
    maxX = Math.max(maxX, ax, bx, cx)
    maxY = Math.max(maxY, ay, by, cy)
    maxZ = Math.max(maxZ, az, bz, cz)
    for (const [u, v] of [
      [a, b],
      [b, c],
      [c, a],
    ] as const) {
      const key = edgeKey(u, v)
      edges.set(key, (edges.get(key) ?? 0) + 1)
    }
  }

  let boundaryEdges = 0
  let nonManifoldEdges = 0
  for (const count of edges.values()) {
    if (count === 1) boundaryEdges++
    else if (count !== 2) nonManifoldEdges++
  }

  return {
    triangles,
    volumeMm3: volume / 6,
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
    boundaryEdges,
    nonManifoldEdges,
    degenerate,
  }
}

export function isPrintableSolid(report: MeshReport): boolean {
  return (
    report.triangles > 0 &&
    report.volumeMm3 > 0 &&
    report.boundaryEdges === 0 &&
    report.nonManifoldEdges === 0 &&
    report.min[2] >= -0.05 &&
    report.min[2] < 0.2
  )
}
