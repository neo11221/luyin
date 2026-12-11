import { useEffect, useMemo, useRef, useState } from 'react'
import type { Font } from 'opentype.js'
import lercWasmUrl from 'lerc/lerc-wasm.wasm?url'
import { findSize } from './config.js'
import { OrderModal } from './components/OrderModal'
import { Panel, type Draft } from './components/Panel'
import { Viewport, type ViewportHandle } from './components/Viewport'
import { assetUrl } from './lib/asset'
import { demFromTrack, ensureLerc, fetchDem } from './lib/dem'
import { encode3mf, encodeStl, unionMeshes } from './lib/export'
import { demSourceLabel, safeFilename } from './lib/format'
import { fieldsFromStats, parseGpx } from './lib/gpx'
import { getKernel, type ManifoldKernel } from './lib/kernel'
import { featureCount, fetchMapFeatures } from './lib/osm'
import {
  DEFAULT_FRAME_COLOR,
  DEFAULT_FRAME_HEIGHT_MM,
  DEFAULT_FRAME_WIDTH_MM,
  DEFAULT_OSM_COLORS,
  DEFAULT_OSM_TOGGLES,
  MODEL_RESOLUTION,
  captureOrder,
  decodeOrder,
  encodeOrder,
  extractOrderCode,
  prepareTrack,
  readOrderCodeFromLocation,
  shareUrlFor,
  type OrderRecord,
} from './lib/orderCode'
import { buildPlaqueWith, terrainBounds, type PlaqueModel } from './lib/plaque'
import { linesFromFields } from './lib/text'
import type { DemGrid, DemSource, MapFeatures, ShapeId, TrackPoint, TrackStats } from './lib/types'

const initialDraft: Draft = {
  shape: 'portrait',
  sizeMm: 150,
  baseMm: 3.2,
  exaggeration: 2.8,
  routeWidthMm: 1.8,
  routeHeightMm: 1.0,
  textEnabled: true,
  textHeightMm: 0.8,
  textAlign: 'left',
  alignTouched: false,
  fields: { title: '', date: '', distance: '', time: '', elevation: '', name: '' },
  colors: { base: '#e7e0d4', terrain: '#cbbfa8', route: '#e23d2b', text: '#1c1916' },
  autoRotate: false,
  frameEnabled: false,
  frameWidthMm: DEFAULT_FRAME_WIDTH_MM,
  frameHeightMm: DEFAULT_FRAME_HEIGHT_MM,
  frameColor: DEFAULT_FRAME_COLOR,
  osm: { ...DEFAULT_OSM_TOGGLES },
  osmColors: { ...DEFAULT_OSM_COLORS },
}

function meshExtent(model: PlaqueModel): { x: number; y: number; z: number; triangles: number } {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let maxZ = 0
  let triangles = 0
  for (const mesh of [model.base, model.route, model.text, model.frame, ...model.layers.map((layer) => layer.mesh)]) {
    if (!mesh) continue
    triangles += mesh.indices.length / 3
    const p = mesh.positions
    for (let i = 0; i < p.length; i += 3) {
      minX = Math.min(minX, p[i])
      maxX = Math.max(maxX, p[i])
      minY = Math.min(minY, p[i + 1])
      maxY = Math.max(maxY, p[i + 1])
      maxZ = Math.max(maxZ, p[i + 2])
    }
  }
  return { x: maxX - minX, y: maxY - minY, z: maxZ, triangles }
}

async function readFont(url: string): Promise<Font> {
  const opentype = await import('opentype.js')
  const response = await fetch(url)
  if (!response.ok) throw new Error('字型載入失敗')
  return opentype.parse(await response.arrayBuffer())
}

export function App() {
  const [draft, setDraft] = useState<Draft>(initialDraft)
  const [track, setTrack] = useState<TrackPoint[] | null>(null)
  const [stats, setStats] = useState<TrackStats | null>(null)
  const [dem, setDem] = useState<DemGrid | null>(null)
  const [demLabel, setDemLabel] = useState('尚未載入')
  const [model, setModel] = useState<PlaqueModel | null>(null)
  const [status, setStatus] = useState('正在準備範例路線…')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [usingSample, setUsingSample] = useState(true)
  const [dragging, setDragging] = useState(false)
  const [ready, setReady] = useState(false)
  const [frameToken, setFrameToken] = useState('start')
  const [notice, setNotice] = useState<string | null>(null)
  const [resolution, setResolution] = useState(MODEL_RESOLUTION)
  const [orderModal, setOrderModal] = useState<{
    imageUrl: string
    code: string
    shareUrl: string
    sizeMm: number
    sizeId: string
  } | null>(null)
  const [mapFeatures, setMapFeatures] = useState<MapFeatures | null>(null)
  const [osmNote, setOsmNote] = useState<string | null>(null)
  const isAdmin = new URLSearchParams(window.location.search).get('admin') === '1'
  const fontRef = useRef<Font | null>(null)
  const kernelRef = useRef<ManifoldKernel | null>(null)
  const viewRef = useRef<ViewportHandle>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const buildGen = useRef(0)
  const rawTrack = useRef<TrackPoint[] | null>(null)
  const draftRef = useRef(initialDraft)
  draftRef.current = draft
  const holdTrack = useRef(false)

  useEffect(() => {
    let cancel = false
    ;(async () => {
      try {
        const [font, kernel] = await Promise.all([
          readFont(assetUrl('fonts/NotoSansTC-Bold.woff')),
          getKernel(),
          ensureLerc(() => lercWasmUrl),
        ])
        if (cancel) return
        fontRef.current = font
        kernelRef.current = kernel
        const code = readOrderCodeFromLocation()
        if (code) {
          try {
            const record = await decodeOrder(code)
            if (cancel) return
            applyOrder(record)
            return
          } catch (err) {
            if (!cancel) setError(err instanceof Error ? err.message : '這個訂製碼無法還原')
          }
        }
        const response = await fetch(assetUrl('sample.gpx'))
        const xml = await response.text()
        if (cancel) return
        ingest(xml, '四獸山越野.gpx', true)
        setReady(true)
      } catch (err) {
        if (!cancel) setError(err instanceof Error ? err.message : '範例路線沒有載入')
      }
    })()
    return () => {
      cancel = true
    }
    // ingest is stable enough for the first load; defined below via ref pattern avoided by inlining the first call only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function applyOrder(record: OrderRecord) {
    setResolution(record.resolution)
    holdTrack.current = true
    rawTrack.current = record.track
    setTrack(record.track)
    setStats(record.stats)
    setUsingSample(false)
    setError(null)
    setNotice(null)
    setDraft({
      shape: record.shape,
      sizeMm: record.sizeMm,
      baseMm: record.baseMm,
      exaggeration: record.exaggeration,
      routeWidthMm: record.routeWidthMm,
      routeHeightMm: record.routeHeightMm,
      textEnabled: record.textEnabled,
      textHeightMm: record.textHeightMm,
      textAlign: record.textAlign,
      alignTouched: record.alignTouched,
      fields: record.fields,
      colors: record.colors,
      autoRotate: false,
      frameEnabled: record.frameEnabled,
      frameWidthMm: record.frameWidthMm,
      frameHeightMm: record.frameHeightMm,
      frameColor: record.frameColor,
      osm: record.osm,
      osmColors: record.osmColors,
    })
    setFrameToken(`order-${record.shape}-${record.sizeMm}-${Date.now()}`)
    setStatus('正在依訂製碼讀取地形…')
    setReady(true)
  }

  function ingest(xml: string, filename: string, sample: boolean) {
    const parsed = parseGpx(xml, filename)
    setResolution(MODEL_RESOLUTION)
    rawTrack.current = parsed.points
    const current = draftRef.current
    setTrack(prepareTrack(parsed.points, { sizeMm: current.sizeMm, textEnabled: current.textEnabled }))
    setStats(parsed.stats)
    setUsingSample(sample)
    setError(null)
    setFrameToken(`${filename}-${Date.now()}`)
    setDraft((current) => ({
      ...current,
      fields: fieldsFromStats(
        parsed.stats,
        sample ? '林可恩' : current.fields.name === '林可恩' ? '' : current.fields.name,
      ),
    }))
    setStatus(sample ? '正在讀取範例路線的地形…' : '正在讀取地形…')
  }

  useEffect(() => {
    if (!ready || !track) return
    let cancel = false
    let box
    try {
      box = terrainBounds({
        track,
        shape: draft.shape,
        sizeMm: draft.sizeMm,
        textEnabled: draft.textEnabled,
        routeWidthMm: draft.routeWidthMm,
        textAlign: draft.textAlign,
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : '版面排不下')
      return
    }
    const local = demFromTrack(track, box)
    setDem(local)
    setDemLabel('先用 GPX 海拔，正在抓公開高程…')
    fetchDem(box)
      .then((grid) => {
        if (cancel) return
        setDem(grid)
        setDemLabel(demSourceLabel(grid.source))
      })
      .catch(() => {
        if (cancel) return
        setDem(local)
        setDemLabel('GPX 海拔內插')
      })
    return () => {
      cancel = true
    }
  }, [ready, track, draft.shape, draft.sizeMm, draft.textEnabled, draft.routeWidthMm, draft.textAlign])

  useEffect(() => {
    if (!rawTrack.current) return
    if (holdTrack.current) {
      holdTrack.current = false
      return
    }
    setTrack(prepareTrack(rawTrack.current, { sizeMm: draft.sizeMm, textEnabled: draft.textEnabled }))
  }, [draft.sizeMm, draft.textEnabled])

  useEffect(() => {
    if (!ready || !track) return
    const enabled = draft.osm.water || draft.osm.river || draft.osm.building || draft.osm.road
    if (!enabled) {
      setMapFeatures(null)
      setOsmNote(null)
      return
    }
    let cancel = false
    const controller = new AbortController()
    setOsmNote('正在讀取開放街圖…')
    let box
    try {
      box = terrainBounds({
        track,
        shape: draft.shape,
        sizeMm: draft.sizeMm,
        textEnabled: draft.textEnabled,
        routeWidthMm: draft.routeWidthMm,
        textAlign: draft.textAlign,
      })
    } catch {
      setOsmNote('這個尺寸排不下地圖圖層。')
      return
    }
    fetchMapFeatures(box, controller.signal)
      .then((features) => {
        if (cancel) return
        setMapFeatures(features)
        setOsmNote(featureCount(features) ? null : '這附近的開放街圖資料很少，圖層可能是空的。')
      })
      .catch(() => {
        if (cancel || controller.signal.aborted) return
        setMapFeatures(null)
        setOsmNote('開放街圖圖層暫時無法取得，這次先不含地圖。')
      })
    return () => {
      cancel = true
      controller.abort()
    }
  }, [ready, track, draft.shape, draft.sizeMm, draft.textEnabled, draft.routeWidthMm, draft.textAlign, draft.osm.water, draft.osm.river, draft.osm.building, draft.osm.road])

  const lines = useMemo(() => linesFromFields(draft.fields), [draft.fields])

  useEffect(() => {
    if (!ready || !track || !dem || !kernelRef.current || !fontRef.current) return
    const kernel = kernelRef.current
    const font = fontRef.current
    const gen = ++buildGen.current
    const timer = window.setTimeout(() => {
      setBusy(true)
      setStatus('正在塑形…')
      try {
        const next = buildPlaqueWith(kernel, {
          track,
          dem,
          shape: draft.shape,
          sizeMm: draft.sizeMm,
          baseMm: draft.baseMm,
          exaggeration: draft.exaggeration,
          routeWidthMm: draft.routeWidthMm,
          routeHeightMm: draft.routeHeightMm,
          textEnabled: draft.textEnabled,
          textHeightMm: draft.textHeightMm,
          textAlign: draft.textAlign,
          lines,
          font,
          resolution,
          frameEnabled: draft.frameEnabled,
          frameWidthMm: draft.frameWidthMm,
          frameHeightMm: draft.frameHeightMm,
          mapFeatures:
            draft.osm.water || draft.osm.river || draft.osm.building || draft.osm.road
              ? {
                  water: draft.osm.water ? (mapFeatures?.water ?? []) : [],
                  rivers: draft.osm.river ? (mapFeatures?.rivers ?? []) : [],
                  buildings: draft.osm.building ? (mapFeatures?.buildings ?? []) : [],
                  roads: draft.osm.road ? (mapFeatures?.roads ?? []) : [],
                }
              : null,
        })
        if (gen !== buildGen.current) return
        setModel(next)
        setError(null)
        setStatus('完成')
      } catch (err) {
        if (gen !== buildGen.current) return
        setError(err instanceof Error ? err.message : '模型沒有建成')
      } finally {
        if (gen === buildGen.current) setBusy(false)
      }
    }, 80)
    return () => window.clearTimeout(timer)
  }, [
    ready,
    track,
    dem,
    lines,
    draft.shape,
    draft.sizeMm,
    draft.baseMm,
    draft.exaggeration,
    draft.routeWidthMm,
    draft.routeHeightMm,
    draft.textEnabled,
    draft.textHeightMm,
    draft.textAlign,
    draft.frameEnabled,
    draft.frameWidthMm,
    draft.frameHeightMm,
    draft.osm.water,
    draft.osm.river,
    draft.osm.building,
    draft.osm.road,
    mapFeatures,
    resolution,
  ])

  function onShape(shape: ShapeId) {
    setDraft((current) => ({
      ...current,
      shape,
      textAlign: current.alignTouched ? current.textAlign : shape === 'circle' || shape === 'hex' ? 'center' : 'left',
    }))
    setFrameToken(`${shape}-${draft.sizeMm}-${Date.now()}`)
  }

  function onFile(file: File) {
    const reader = new FileReader()
    reader.onload = () => {
      try {
        ingest(String(reader.result ?? ''), file.name, false)
      } catch (err) {
        setError(err instanceof Error ? err.message : '這個 GPX 讀不起來')
      }
    }
    reader.readAsText(file)
  }

  async function reloadSample() {
    setStatus('正在讀取範例路線…')
    const response = await fetch(assetUrl('sample.gpx'))
    ingest(await response.text(), '四獸山越野.gpx', true)
  }

  const extent = model ? meshExtent(model) : null
  const filename = safeFilename(draft.fields.title || stats?.name || '路印')

  async function onOrder() {
    if (!track || !stats || !model) return
    try {
      const size = findSize(draft.sizeMm, '')
      const record = captureOrder({
        sizeId: size?.id ?? '',
        shape: draft.shape,
        sizeMm: draft.sizeMm,
        baseMm: draft.baseMm,
        exaggeration: draft.exaggeration,
        routeWidthMm: draft.routeWidthMm,
        routeHeightMm: draft.routeHeightMm,
        textEnabled: draft.textEnabled,
        textHeightMm: draft.textHeightMm,
        textAlign: draft.textAlign,
        alignTouched: draft.alignTouched,
        fields: draft.fields,
        colors: draft.colors,
        stats,
        track,
        resolution,
        frameEnabled: draft.frameEnabled,
        frameWidthMm: draft.frameWidthMm,
        frameHeightMm: draft.frameHeightMm,
        frameColor: draft.frameColor,
        osm: draft.osm,
        osmColors: draft.osmColors,
      })
      const code = await encodeOrder(record)
      const shareUrl = shareUrlFor(code)
      if (!isAdmin) {
        const next = new URL(shareUrl)
        window.history.replaceState(null, '', `${next.pathname}${next.search}${next.hash}`)
      }
      setOrderModal({
        imageUrl: viewRef.current?.snapshot() ?? '',
        code,
        shareUrl,
        sizeMm: record.sizeMm,
        sizeId: record.sizeId,
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : '訂製碼沒有做成')
    }
  }

  async function onRestore(input: string) {
    try {
      const record = await decodeOrder(extractOrderCode(input))
      applyOrder(record)
      setOrderModal(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : '訂製碼無法還原')
    }
  }

  async function onExport3mf() {
    if (!model) return
    setBusy(true)
    setStatus('正在寫入 3MF…')
    try {
      const bytes = await encode3mf(modelParts(model, draft))
      download(bytes, `路印-${filename}.3mf`, 'model/3mf')
      setStatus('3MF 已下載')
      setNotice('3MF 已下載。三個零件已經對齊，進 Bambu Studio 再指定 AMS 槽位。')
    } catch (err) {
      setError(err instanceof Error ? err.message : '3MF 沒有寫成')
      setNotice(null)
    } finally {
      setBusy(false)
    }
  }

  async function onExportStl() {
    if (!model) return
    setBusy(true)
    setStatus('正在把零件併成單一 STL…')
    try {
      const united = await unionMeshes(modelParts(model, draft).map((part) => part.mesh))
      download(encodeStl(united), `路印-${filename}.stl`, 'model/stl')
      setStatus('STL 已下載')
      setNotice('STL 已下載，是合併後的單一實體。')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'STL 沒有合併成功，可以改下載 3MF')
      setNotice(null)
    } finally {
      setBusy(false)
    }
  }

  function onExportPng() {
    const url = viewRef.current?.snapshot()
    if (!url) return
    const link = document.createElement('a')
    link.href = url
    link.download = `路印-${filename}.png`
    link.click()
  }

  return (
    <div
      className={dragging ? 'app dragging' : 'app'}
      onDragOver={(event) => {
        event.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault()
        setDragging(false)
        const file = event.dataTransfer.files?.[0]
        if (file) onFile(file)
      }}
    >
      <header>
        <div className="brand">
          <span className="mark">路印</span>
          {isAdmin ? <span className="admin-badge">管理模式</span> : null}
          <p>
            {isAdmin
              ? '貼上顧客的訂製碼，還原同一枚模型，再輸出 STL。'
              : '上傳 GPX，預覽紀念路牌，再用訂製碼到 7-11 賣貨便下單。'}
          </p>
        </div>
        <div className="header-actions">
          <button type="button" onClick={() => void reloadSample()}>
            範例路線
          </button>
          <button type="button" className="solid" onClick={() => fileRef.current?.click()}>
            上傳 GPX
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".gpx,.xml,application/gpx+xml"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0]
              if (file) onFile(file)
              event.target.value = ''
            }}
          />
        </div>
      </header>
      {error ? <div className="banner">{error}</div> : null}
      <div className="workspace">
        <Viewport
          ref={viewRef}
          model={model}
          colors={draft.colors}
          osmColors={draft.osmColors}
          frameColor={draft.frameColor}
          baseMm={draft.baseMm}
          autoRotate={draft.autoRotate}
          frameToken={frameToken}
          busy={busy || !model}
          status={status}
        />
        <Panel
          draft={draft}
          stats={stats}
          demSource={(dem?.source ?? null) as DemSource | null}
          demLabel={demLabel}
          usingSample={usingSample}
          reliefMm={model?.reliefMm ?? null}
          dimensions={extent ? `${extent.x.toFixed(0)} × ${extent.y.toFixed(0)} × ${extent.z.toFixed(1)} mm` : '—'}
          triangles={extent ? extent.triangles : null}
          warnings={model?.warnings ?? []}
          notice={notice}
          osmNote={osmNote}
          busy={busy}
          onDraft={setDraft}
          onShape={onShape}
          onExportStl={() => void onExportStl()}
          onExport3mf={() => void onExport3mf()}
          onExportPng={onExportPng}
          onReframe={() => viewRef.current?.frame()}
          admin={isAdmin}
          canOrder={Boolean(model) && !busy}
          onOrder={() => void onOrder()}
          onRestore={(input) => void onRestore(input)}
        />
      </div>
      {dragging ? <div className="drop">放開即可換上這條 GPX</div> : null}
      {orderModal ? <OrderModal {...orderModal} onClose={() => setOrderModal(null)} /> : null}
    </div>
  )
}

const LAYER_NAMES = { water: '水域', river: '河流', building: '建物', road: '道路' } as const

function modelParts(model: PlaqueModel, draft: Draft) {
  return [
    { name: '底座與地形', color: draft.colors.terrain, mesh: model.base },
    ...(model.frame ? [{ name: '外框', color: draft.frameColor, mesh: model.frame }] : []),
    ...(model.route ? [{ name: '路線', color: draft.colors.route, mesh: model.route }] : []),
    ...(model.text ? [{ name: '文字', color: draft.colors.text, mesh: model.text }] : []),
    ...model.layers.map((layer) => ({ name: LAYER_NAMES[layer.id], color: draft.osmColors[layer.id], mesh: layer.mesh })),
  ]
}

function download(bytes: Uint8Array, filename: string, mime: string) {
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: mime })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}
