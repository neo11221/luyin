import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { PlaqueModel } from '../lib/plaque'
import type { OsmColors, PlaqueColors, RenderMesh } from '../lib/types'

export interface ViewportHandle {
  snapshot: () => string
  frame: () => void
}

interface ViewportProps {
  model: PlaqueModel | null
  colors: PlaqueColors
  osmColors: OsmColors
  frameColor: string
  baseMm: number
  autoRotate: boolean
  frameToken: string
  busy: boolean
  status: string
}

function paintBase(mesh: RenderMesh, baseHex: string, terrainHex: string, baseMm: number): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry()
  const index = mesh.indices
  const source = mesh.positions
  const positions = new Float32Array(index.length * 3)
  const colors = new Float32Array(index.length * 3)
  const base = new THREE.Color(baseHex)
  const terrain = new THREE.Color(terrainHex)
  for (let triangle = 0; triangle < index.length; triangle += 3) {
    const ia = index[triangle] * 3
    const ib = index[triangle + 1] * 3
    const ic = index[triangle + 2] * 3
    const ax = source[ia]
    const ay = source[ia + 1]
    const az = source[ia + 2]
    const bx = source[ib]
    const by = source[ib + 1]
    const bz = source[ib + 2]
    const cx = source[ic]
    const cy = source[ic + 1]
    const cz = source[ic + 2]
    const ux = bx - ax
    const uy = by - ay
    const uz = bz - az
    const vx = cx - ax
    const vy = cy - ay
    const vz = cz - az
    const nx = uy * vz - uz * vy
    const ny = uz * vx - ux * vz
    const nz = ux * vy - uy * vx
    const length = Math.hypot(nx, ny, nz) || 1
    const up = nz / length
    const height = (az + bz + cz) / 3
    const color = up > 0.62 && height > baseMm + 0.28 ? terrain : base
    for (let corner = 0; corner < 3; corner++) {
      const sourceIndex = index[triangle + corner] * 3
      const offset = (triangle + corner) * 3
      positions[offset] = source[sourceIndex]
      positions[offset + 1] = source[sourceIndex + 1]
      positions[offset + 2] = source[sourceIndex + 2]
      colors[offset] = color.r
      colors[offset + 1] = color.g
      colors[offset + 2] = color.b
    }
  }
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  geometry.computeVertexNormals()
  return geometry
}

function solidGeometry(mesh: RenderMesh): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3))
  geometry.setIndex(new THREE.BufferAttribute(mesh.indices, 1))
  geometry.computeVertexNormals()
  return geometry
}

export const Viewport = forwardRef<ViewportHandle, ViewportProps>(function Viewport(
  { model, colors, osmColors, frameColor, baseMm, autoRotate, frameToken, busy, status },
  ref,
) {
  const host = useRef<HTMLDivElement>(null)
  const framed = useRef('')
  const rotateRef = useRef(autoRotate)
  rotateRef.current = autoRotate
  const api = useRef<{
    renderer: THREE.WebGLRenderer
    scene: THREE.Scene
    camera: THREE.PerspectiveCamera
    controls: OrbitControls
    plaque: THREE.Group
    frame: () => void
  } | null>(null)

  useEffect(() => {
    const element = host.current
    if (!element) return
    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, alpha: false })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.setClearColor(0xe6dfd2)
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFSoftShadowMap
    element.appendChild(renderer.domElement)

    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 2000)
    camera.up.set(0, 0, 1)
    camera.position.set(18, -168, 118)

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.target.set(0, 0, 6)
    controls.minPolarAngle = 0.08
    controls.maxPolarAngle = Math.PI / 2 - 0.04
    controls.update()

    scene.add(new THREE.HemisphereLight(0xfff6ea, 0xc2b39a, 0.85))
    const ambient = new THREE.AmbientLight(0xfff8f0, 0.35)
    scene.add(ambient)
    const key = new THREE.DirectionalLight(0xfff4e8, 2.1)
    key.position.set(70, -90, 160)
    key.castShadow = true
    key.shadow.mapSize.set(1024, 1024)
    const shadow = key.shadow.camera
    shadow.near = 20
    shadow.far = 420
    shadow.left = -150
    shadow.right = 150
    shadow.top = 150
    shadow.bottom = -150
    scene.add(key)
    const fill = new THREE.DirectionalLight(0xd7e4ef, 0.45)
    fill.position.set(-90, 40, 80)
    scene.add(fill)

    const grid = new THREE.GridHelper(280, 28, 0xd5cbbd, 0xe5dcd0)
    grid.rotation.x = Math.PI / 2
    grid.position.z = -0.25
    scene.add(grid)

    const bedPoints = [
      new THREE.Vector3(-128, -128, 0.04),
      new THREE.Vector3(128, -128, 0.04),
      new THREE.Vector3(128, 128, 0.04),
      new THREE.Vector3(-128, 128, 0.04),
    ]
    const bed = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(bedPoints), new THREE.LineBasicMaterial({ color: 0xb7aa98 }))
    scene.add(bed)

    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(190, 64),
      new THREE.MeshStandardMaterial({ color: 0xddd4c6, roughness: 1, metalness: 0 }),
    )
    ground.position.z = -0.3
    ground.receiveShadow = true
    scene.add(ground)

    const plaque = new THREE.Group()
    scene.add(plaque)

    const frame = () => {
      const box = new THREE.Box3().setFromObject(plaque)
      if (box.isEmpty()) {
        camera.position.set(18, -168, 118)
        controls.target.set(0, 0, 6)
        controls.update()
        return
      }
      const center = box.getCenter(new THREE.Vector3())
      const size = box.getSize(new THREE.Vector3())
      const radius = Math.max(size.x, size.y, size.z, 40)
      camera.position.set(center.x + radius * 0.05, center.y - radius * 1.45, center.z + radius * 1.05)
      controls.target.copy(center)
      controls.update()
    }

    api.current = { renderer, scene, camera, controls, plaque, frame }

    let stopped = false
    const tick = () => {
      if (stopped) return
      if (rotateRef.current) plaque.rotation.z += 0.004
      controls.update()
      renderer.render(scene, camera)
      requestAnimationFrame(tick)
    }
    tick()

    const resize = () => {
      const width = element.clientWidth
      const height = Math.max(element.clientHeight, 1)
      renderer.setSize(width, height)
      camera.aspect = width / height
      camera.updateProjectionMatrix()
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(element)

    return () => {
      stopped = true
      observer.disconnect()
      controls.dispose()
      renderer.dispose()
      renderer.domElement.remove()
      api.current = null
    }
  }, [])

  useEffect(() => {
    const current = api.current
    if (!current) return
    const { plaque } = current
    for (const child of [...plaque.children]) {
      plaque.remove(child)
      const mesh = child as THREE.Mesh
      mesh.geometry?.dispose()
      const material = mesh.material
      if (Array.isArray(material)) material.forEach((item) => item.dispose())
      else material?.dispose()
    }
    if (!model) return
    const baseMesh = new THREE.Mesh(
      paintBase(model.base, colors.base, colors.terrain, baseMm),
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.84,
        metalness: 0,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      }),
    )
    baseMesh.castShadow = true
    baseMesh.receiveShadow = true
    plaque.add(baseMesh)
    if (model.route) {
      const routeMesh = new THREE.Mesh(
        solidGeometry(model.route),
        new THREE.MeshStandardMaterial({ color: colors.route, roughness: 0.4, metalness: 0.02 }),
      )
      routeMesh.castShadow = true
      plaque.add(routeMesh)
    }
    if (model.text) {
      const textMesh = new THREE.Mesh(
        solidGeometry(model.text),
        new THREE.MeshStandardMaterial({ color: colors.text, roughness: 0.55, metalness: 0 }),
      )
      textMesh.castShadow = true
      plaque.add(textMesh)
    }
    if (model.frame) {
      const frameMesh = new THREE.Mesh(
        solidGeometry(model.frame),
        new THREE.MeshStandardMaterial({ color: frameColor, roughness: 0.62, metalness: 0 }),
      )
      frameMesh.castShadow = true
      plaque.add(frameMesh)
    }
    for (const layer of model.layers) {
      const layerMesh = new THREE.Mesh(
        solidGeometry(layer.mesh),
        new THREE.MeshStandardMaterial({ color: osmColors[layer.id], roughness: 0.5, metalness: 0.02 }),
      )
      layerMesh.castShadow = true
      plaque.add(layerMesh)
    }
  }, [model, colors, osmColors, frameColor, baseMm])

  useEffect(() => {
    if (!model || framed.current === frameToken) return
    framed.current = frameToken
    api.current?.frame()
  }, [model, frameToken])

  useImperativeHandle(ref, () => ({
    snapshot: () => {
      const current = api.current
      if (!current) return ''
      current.renderer.render(current.scene, current.camera)
      return current.renderer.domElement.toDataURL('image/png')
    },
    frame: () => api.current?.frame(),
  }))

  return (
    <div className="viewport">
      <div className="viewport-canvas" ref={host} />
      <div className="viewport-caption">
        方框是 P2S 的 256 mm 底板 · 拖曳旋轉，滾輪縮放
        <span className="osm-credit">© OpenStreetMap contributors</span>
      </div>
      {!model ? <div className="viewport-status">{status}</div> : null}
      {busy && model ? <div className="viewport-pill">{status}</div> : null}
    </div>
  )
})
