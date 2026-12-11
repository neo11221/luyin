import JSZip from 'jszip'
import { getKernel } from './kernel'
import type { RenderMesh } from './types'

export interface ExportPart {
  name: string
  color: string
  mesh: RenderMesh
}

function quantize(value: number): number {
  return Math.round(value * 1000) / 1000
}

function faceNormal(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number) {
  const ux = bx - ax
  const uy = by - ay
  const uz = bz - az
  const vx = cx - ax
  const vy = cy - ay
  const vz = cz - az
  let nx = uy * vz - uz * vy
  let ny = uz * vx - ux * vz
  let nz = ux * vy - uy * vx
  const length = Math.hypot(nx, ny, nz)
  if (length < 1e-12) return [0, 0, 0]
  nx /= length
  ny /= length
  nz /= length
  return [nx, ny, nz]
}

export function encodeStl(mesh: RenderMesh): Uint8Array {
  const triangles = mesh.indices.length / 3
  const buffer = new ArrayBuffer(84 + triangles * 50)
  const view = new DataView(buffer)
  const header = new TextEncoder().encode('luyin gpx plaque — millimetres')
  new Uint8Array(buffer, 0, 80).set(header.subarray(0, Math.min(80, header.length)))
  view.setUint32(80, triangles, true)
  const p = mesh.positions
  let offset = 84
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const ia = mesh.indices[i] * 3
    const ib = mesh.indices[i + 1] * 3
    const ic = mesh.indices[i + 2] * 3
    const ax = quantize(p[ia])
    const ay = quantize(p[ia + 1])
    const az = quantize(p[ia + 2])
    const bx = quantize(p[ib])
    const by = quantize(p[ib + 1])
    const bz = quantize(p[ib + 2])
    const cx = quantize(p[ic])
    const cy = quantize(p[ic + 1])
    const cz = quantize(p[ic + 2])
    const [nx, ny, nz] = faceNormal(ax, ay, az, bx, by, bz, cx, cy, cz)
    view.setFloat32(offset, nx, true)
    view.setFloat32(offset + 4, ny, true)
    view.setFloat32(offset + 8, nz, true)
    const coords = [ax, ay, az, bx, by, bz, cx, cy, cz]
    for (let k = 0; k < 9; k++) view.setFloat32(offset + 12 + k * 4, coords[k], true)
    view.setUint16(offset + 48, 0, true)
    offset += 50
  }
  return new Uint8Array(buffer)
}

export function parseStl(bytes: Uint8Array): RenderMesh {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const triangles = view.getUint32(80, true)
  const positions = new Float32Array(triangles * 9)
  const indices = new Uint32Array(triangles * 3)
  let offset = 84
  for (let i = 0; i < triangles; i++) {
    offset += 12
    for (let k = 0; k < 9; k++) positions[i * 9 + k] = view.getFloat32(offset + k * 4, true)
    indices[i * 3] = i * 3
    indices[i * 3 + 1] = i * 3 + 1
    indices[i * 3 + 2] = i * 3 + 2
    offset += 38
  }
  return { positions, indices }
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function hexColor(hex: string): string {
  const match = /^#?([0-9a-fA-F]{6})$/.exec(hex.trim())
  return `#${(match ? match[1] : '888888').toUpperCase()}`
}

export async function encode3mf(parts: ExportPart[]): Promise<Uint8Array> {
  const usable = parts.filter((part) => part.mesh.indices.length >= 3)
  const objects: string[] = []
  let nextId = 2
  for (const part of usable) {
    const colorId = nextId
    const objectId = nextId + 1
    nextId += 2
    const p = part.mesh.positions
    const vertices: string[] = []
    for (let i = 0; i < p.length; i += 3) {
      vertices.push(`<vertex x="${quantize(p[i]).toFixed(3)}" y="${quantize(p[i + 1]).toFixed(3)}" z="${quantize(p[i + 2]).toFixed(3)}"/>`)
    }
    const triangles: string[] = []
    const pid = colorId
    for (let i = 0; i < part.mesh.indices.length; i += 3) {
      triangles.push(
        `<triangle v1="${part.mesh.indices[i]}" v2="${part.mesh.indices[i + 1]}" v3="${part.mesh.indices[i + 2]}" pid="${pid}" p1="0" p2="0" p3="0"/>`,
      )
    }
    objects.push(`<m:colorgroup id="${colorId}"><m:color color="${hexColor(part.color)}"/></m:colorgroup>`)
    objects.push(
      `<object id="${objectId}" name="${escapeXml(part.name)}" type="model"><mesh><vertices>${vertices.join('')}</vertices><triangles>${triangles.join('')}</triangles></mesh></object>`,
    )
  }
  const build = usable
    .map((_, index) => `<item objectid="${3 + index * 2}"/>`)
    .join('')
  const model = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="zh-TW" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02">
  <metadata name="Application">路印 Luyin</metadata>
  <metadata name="Title">路印 GPX 路牌</metadata>
  <resources>${objects.join('')}</resources>
  <build>${build}</build>
</model>`
  const contentTypes = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="model" ContentType="application/vnd.microsoft.3dmanufacturing-3dmodel+xml"/>
</Types>`
  const rels = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>`
  const zip = new JSZip()
  zip.file('[Content_Types].xml', contentTypes)
  zip.folder('_rels')?.file('.rels', rels)
  zip.folder('3D')?.file('3dmodel.model', model)
  const buffer = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
  return buffer
}

export async function read3mf(bytes: Uint8Array): Promise<{ name: string; mesh: RenderMesh; color: string }[]> {
  const zip = await JSZip.loadAsync(bytes)
  const file = zip.file('3D/3dmodel.model')
  if (!file) throw new Error('3MF 缺少 3D/3dmodel.model')
  const xml = await file.async('string')
  const objects = [...xml.matchAll(/<object\b([^>]*)>([\s\S]*?)<\/object>/g)]
  return objects.map((match) => {
    const attrs = match[1]
    const body = match[2]
    const name = /name="([^"]*)"/.exec(attrs)?.[1] ?? ''
    const positions: number[] = []
    const indexOf = new Map<number, number>()
    let vertexCount = 0
    for (const vertex of body.matchAll(/<vertex\b[^>]*x="([^"]+)"[^>]*y="([^"]+)"[^>]*z="([^"]+)"[^>]*\/>/g)) {
      indexOf.set(vertexCount, positions.length / 3)
      positions.push(Number(vertex[1]), Number(vertex[2]), Number(vertex[3]))
      vertexCount++
    }
    const indices: number[] = []
    let color = '#888888'
    const colorId = /pid="(\d+)"/.exec(body)?.[1]
    if (colorId) {
      const group = new RegExp(`<m:colorgroup\\b[^>]*id="${colorId}"[^>]*>[\\s\\S]*?<m:color\\b[^>]*color="([^"]+)"`).exec(xml)
      if (group) color = group[1]
    }
    for (const triangle of body.matchAll(/<triangle\b[^>]*v1="(\d+)"[^>]*v2="(\d+)"[^>]*v3="(\d+)"[^>]*\/>/g)) {
      indices.push(Number(triangle[1]), Number(triangle[2]), Number(triangle[3]))
    }
    return {
      name: name.replace(/&amp;/g, '&'),
      color,
      mesh: { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) },
    }
  })
}

export async function unionMeshes(meshes: RenderMesh[]): Promise<RenderMesh> {
  const kernel = await getKernel()
  const solids = meshes
    .filter((mesh) => mesh.indices.length >= 3)
    .map(
      (mesh) =>
        new kernel.Manifold(
          new kernel.Mesh({
            numProp: 3,
            vertProperties: mesh.positions,
            triVerts: mesh.indices,
          }),
        ),
    )
  if (!solids.length) throw new Error('沒有可以輸出的網格')
  const united = solids.length === 1 ? solids[0] : kernel.Manifold.union(solids)
  const plain = toPlainMesh(united)
  if (solids.length > 1) {
    for (const solid of solids) solid.delete()
  }
  united.delete()
  return plain
}

export function toPlainMesh(manifold: { getMesh: () => { numProp: number; vertProperties: Float32Array; triVerts: Uint32Array; merge?: () => boolean } }): RenderMesh {
  const mesh = manifold.getMesh()
  const { numProp, vertProperties, triVerts } = mesh
  const count = vertProperties.length / numProp
  const positions = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    positions[i * 3] = vertProperties[i * numProp]
    positions[i * 3 + 1] = vertProperties[i * numProp + 1]
    positions[i * 3 + 2] = vertProperties[i * numProp + 2]
  }
  return { positions, indices: new Uint32Array(triVerts) }
}
