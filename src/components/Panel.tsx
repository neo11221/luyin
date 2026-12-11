import { useState } from 'react'
import { shippingNote, sizes } from '../config.js'
import type { DemSource, OsmColors, OsmToggles, PlaqueColors, PlaqueFields, ShapeId, TextAlign, TrackStats } from '../lib/types'
import { formatDistanceKm, formatDurationWords } from '../lib/format'

export interface Draft {
  shape: ShapeId
  sizeMm: number
  baseMm: number
  exaggeration: number
  routeWidthMm: number
  routeHeightMm: number
  textEnabled: boolean
  textHeightMm: number
  textAlign: TextAlign
  alignTouched: boolean
  fields: PlaqueFields
  colors: PlaqueColors
  autoRotate: boolean
  frameEnabled: boolean
  frameWidthMm: number
  frameHeightMm: number
  frameColor: string
  osm: OsmToggles
  osmColors: OsmColors
}

const SHAPES: { id: ShapeId; label: string }[] = [
  { id: 'square', label: '方牌' },
  { id: 'portrait', label: '直牌' },
  { id: 'rounded', label: '圓角' },
  { id: 'circle', label: '圓牌' },
  { id: 'hex', label: '六角' },
]

const PRESETS: { id: string; name: string; colors: PlaqueColors }[] = [
  {
    id: 'stone',
    name: '石紋',
    colors: { base: '#e7e0d4', terrain: '#cbbfa8', route: '#e23d2b', text: '#1c1916' },
  },
  {
    id: 'night',
    name: '夜跑',
    colors: { base: '#232833', terrain: '#3c465c', route: '#3ddec0', text: '#f4efe6' },
  },
  {
    id: 'bib',
    name: '賽事',
    colors: { base: '#f7f4ee', terrain: '#f3efe6', route: '#d7263d', text: '#1a1a1a' },
  },
  {
    id: 'sea',
    name: '海岸',
    colors: { base: '#d7e4e6', terrain: '#8fbfc4', route: '#f7fbfa', text: '#16343a' },
  },
]

interface PanelProps {
  draft: Draft
  stats: TrackStats | null
  demSource: DemSource | null
  demLabel: string
  usingSample: boolean
  reliefMm: number | null
  dimensions: string
  triangles: number | null
  warnings: string[]
  notice: string | null
  osmNote: string | null
  busy: boolean
  onDraft: (draft: Draft) => void
  onShape: (shape: ShapeId) => void
  onExportStl: () => void
  onExport3mf: () => void
  onExportPng: () => void
  onReframe: () => void
  admin: boolean
  canOrder: boolean
  onOrder: () => void
  onRestore: (input: string) => void
}

export function Panel({
  draft,
  stats,
  demSource,
  demLabel,
  usingSample,
  reliefMm,
  dimensions,
  triangles,
  warnings,
  notice,
  osmNote,
  busy,
  onDraft,
  onShape,
  onExportStl,
  onExport3mf,
  onExportPng,
  onReframe,
  admin,
  canOrder,
  onOrder,
  onRestore,
}: PanelProps) {
  const [restoreText, setRestoreText] = useState('')
  const set = (patch: Partial<Draft>) => onDraft({ ...draft, ...patch })
  const matchedSize = sizes.find((size) => size.sizeMm === draft.sizeMm) ?? null
  const setField = (key: keyof PlaqueFields, value: string) =>
    set({ fields: { ...draft.fields, [key]: value } })
  const setColor = (key: keyof PlaqueColors, value: string) =>
    set({ colors: { ...draft.colors, [key]: value } })

  return (
    <aside className="panel">
      {admin ? (
        <section className="admin">
          <h3>管理模式</h3>
          <p className="muted">貼上訂製碼或分享連結，還原同一枚模型後再輸出 STL。這個頁面沒有放在前台連結裡。</p>
          <textarea
            value={restoreText}
            onChange={(event) => setRestoreText(event.target.value)}
            placeholder="LY1. 開頭的訂製碼，或含 #code= 的連結"
            aria-label="訂製碼"
          />
          <button type="button" onClick={() => onRestore(restoreText)} disabled={!restoreText.trim()}>
            還原模型
          </button>
        </section>
      ) : null}
      <section className="stats">
        <div className="stats-top">
          <h2>{stats?.name ?? '尚未載入路線'}</h2>
          {usingSample ? <span className="chip">範例</span> : null}
        </div>
        {stats ? (
          <dl>
            <div>
              <dt>距離</dt>
              <dd>{formatDistanceKm(stats.distanceM)}</dd>
            </div>
            <div>
              <dt>移動</dt>
              <dd>{stats.movingSec != null ? formatDurationWords(stats.movingSec) : '—'}</dd>
            </div>
            <div>
              <dt>總時</dt>
              <dd>{stats.elapsedSec != null ? formatDurationWords(stats.elapsedSec) : '—'}</dd>
            </div>
            <div>
              <dt>爬升</dt>
              <dd>+{Math.round(stats.elevationGainM)} 公尺</dd>
            </div>
          </dl>
        ) : (
          <p className="muted">上傳 GPX，或先用四獸山的範例路線。</p>
        )}
        <p className="dem-line">
          地形來源
          <strong data-source={demSource ?? 'none'}>{demLabel}</strong>
          {reliefMm != null ? <span>起伏約 {reliefMm.toFixed(1)} mm</span> : null}
        </p>
      </section>

      <section>
        <h3>外型</h3>
        <div className="shapes" role="radiogroup" aria-label="路牌形狀">
          {SHAPES.map((shape) => (
            <button
              key={shape.id}
              type="button"
              role="radio"
              aria-checked={draft.shape === shape.id}
              className={draft.shape === shape.id ? 'shape on' : 'shape'}
              onClick={() => onShape(shape.id)}
            >
              <ShapeIcon id={shape.id} />
              {shape.label}
            </button>
          ))}
        </div>
        <div className="sizes" role="radiogroup" aria-label="尺寸">
          {sizes.map((size) => (
            <button
              key={size.id}
              type="button"
              role="radio"
              aria-checked={draft.sizeMm === size.sizeMm}
              className={draft.sizeMm === size.sizeMm ? 'size on' : 'size'}
              onClick={() => set({ sizeMm: size.sizeMm })}
            >
              <strong>{size.label}</strong>
              <span>{size.approx}</span>
              <span>NT${size.price.toLocaleString('zh-TW')}</span>
            </button>
          ))}
        </div>
        <p className="muted">{shippingNote}</p>
        {matchedSize ? null : <p className="muted">目前最長邊 {draft.sizeMm.toFixed(0)} mm，不在賣場尺寸裡。</p>}
        {admin ? (
          <Slider
            label={draft.shape === 'circle' ? '直徑' : '最長邊'}
            unit="mm"
            min={70}
            max={220}
            step={1}
            value={draft.sizeMm}
            onChange={(sizeMm) => set({ sizeMm })}
          />
        ) : null}
        <Slider
          label="底板厚度"
          unit="mm"
          min={2}
          max={8}
          step={0.1}
          value={draft.baseMm}
          onChange={(baseMm) => set({ baseMm })}
        />
      </section>

      <section>
        <h3>地形與路線</h3>
        <Slider
          label="地形誇張"
          unit="×"
          min={0.5}
          max={8}
          step={0.1}
          value={draft.exaggeration}
          onChange={(exaggeration) => set({ exaggeration })}
        />
        <Slider
          label="路線寬度"
          unit="mm"
          min={0.8}
          max={4}
          step={0.1}
          value={draft.routeWidthMm}
          onChange={(routeWidthMm) => set({ routeWidthMm })}
        />
        <Slider
          label="路線高度"
          unit="mm"
          min={0.4}
          max={2.4}
          step={0.1}
          value={draft.routeHeightMm}
          onChange={(routeHeightMm) => set({ routeHeightMm })}
        />
      </section>

      <section>
        <div className="section-head">
          <h3>銘牌文字</h3>
          <label className="switch">
            <input
              type="checkbox"
              checked={draft.textEnabled}
              onChange={(event) => set({ textEnabled: event.target.checked })}
            />
            {draft.textEnabled ? '顯示' : '隱藏'}
          </label>
        </div>
        {draft.textEnabled ? (
          <>
            <div className="align">
              <button
                type="button"
                className={draft.textAlign === 'left' ? 'on' : ''}
                onClick={() => set({ textAlign: 'left', alignTouched: true })}
              >
                靠左
              </button>
              <button
                type="button"
                className={draft.textAlign === 'center' ? 'on' : ''}
                onClick={() => set({ textAlign: 'center', alignTouched: true })}
              >
                置中
              </button>
            </div>
            <Field label="標題" value={draft.fields.title} onChange={(value) => setField('title', value)} />
            <Field label="日期" value={draft.fields.date} onChange={(value) => setField('date', value)} />
            <Field label="距離" value={draft.fields.distance} onChange={(value) => setField('distance', value)} />
            <Field label="時間" value={draft.fields.time} onChange={(value) => setField('time', value)} />
            <Field label="爬升" value={draft.fields.elevation} onChange={(value) => setField('elevation', value)} />
            <Field label="姓名" value={draft.fields.name} onChange={(value) => setField('name', value)} />
            <Slider
              label="文字高度"
              unit="mm"
              min={0.4}
              max={1.6}
              step={0.1}
              value={draft.textHeightMm}
              onChange={(textHeightMm) => set({ textHeightMm })}
            />
          </>
        ) : (
          <>
            <p className="muted">文字關掉時，可以改成外框，讓地形坐在凸起的邊裡。</p>
            <label className="check">
              <input
                type="checkbox"
                checked={draft.frameEnabled}
                onChange={(event) => set({ frameEnabled: event.target.checked })}
              />
              外框
            </label>
            {draft.frameEnabled ? (
              <>
                <Slider
                  label="框寬"
                  unit="mm"
                  min={0.8}
                  max={6}
                  step={0.1}
                  value={draft.frameWidthMm}
                  onChange={(frameWidthMm) => set({ frameWidthMm })}
                />
                <Slider
                  label="框高"
                  unit="mm"
                  min={0.6}
                  max={4}
                  step={0.1}
                  value={draft.frameHeightMm}
                  onChange={(frameHeightMm) => set({ frameHeightMm })}
                />
                <ColorField label="外框" value={draft.frameColor} onChange={(frameColor) => set({ frameColor })} />
              </>
            ) : null}
          </>
        )}
      </section>

      <section>
        <h3>地圖圖層</h3>
        <p className="muted">從開放街圖貼上水域、河流、建物和道路。每一層會變成 3MF 裡的獨立零件。</p>
        {(['water', 'river', 'building', 'road'] as const).map((id) => (
          <div className="layer" key={id}>
            <label className="check">
              <input
                type="checkbox"
                checked={draft.osm[id]}
                onChange={(event) => set({ osm: { ...draft.osm, [id]: event.target.checked } })}
              />
              {id === 'water' ? '水域' : id === 'river' ? '河流' : id === 'building' ? '建物' : '道路'}
            </label>
            <input
              type="color"
              value={draft.osmColors[id]}
              aria-label={id === 'water' ? '水域顏色' : id === 'river' ? '河流顏色' : id === 'building' ? '建物顏色' : '道路顏色'}
              onChange={(event) => set({ osmColors: { ...draft.osmColors, [id]: event.target.value } })}
            />
          </div>
        ))}
        {osmNote ? <p className="notice">{osmNote}</p> : null}
      </section>

      <section>
        <h3>配色</h3>
        <p className="muted">預覽用。3MF 裡底板和地形是同一個零件，進 Bambu Studio 再指定 AMS 槽位。</p>
        <div className="presets">
          {PRESETS.map((preset) => (
            <button key={preset.id} type="button" onClick={() => set({ colors: preset.colors })}>
              <span className="swatches" aria-hidden>
                <i style={{ background: preset.colors.base }} />
                <i style={{ background: preset.colors.terrain }} />
                <i style={{ background: preset.colors.route }} />
                <i style={{ background: preset.colors.text }} />
              </span>
              {preset.name}
            </button>
          ))}
        </div>
        <div className="colors">
          <ColorField label="底板" value={draft.colors.base} onChange={(value) => setColor('base', value)} />
          <ColorField label="地形" value={draft.colors.terrain} onChange={(value) => setColor('terrain', value)} />
          <ColorField label="路線" value={draft.colors.route} onChange={(value) => setColor('route', value)} />
          <ColorField label="文字" value={draft.colors.text} onChange={(value) => setColor('text', value)} />
        </div>
        <label className="check">
          <input
            type="checkbox"
            checked={draft.autoRotate}
            onChange={(event) => set({ autoRotate: event.target.checked })}
          />
          預覽慢慢旋轉
        </label>
        <button type="button" className="text-button" onClick={onReframe}>
          重設視角
        </button>
      </section>

      <section className="export">
        <h3>輸出</h3>
        <p className="dims">
          {dimensions}
          {triangles != null ? ` · ${triangles.toLocaleString('zh-TW')} 個三角面` : ''}
        </p>
        {notice ? <p className="notice">{notice}</p> : null}
        {warnings.length ? (
          <ul className="warnings">
            {warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        ) : null}
        <div className="export-buttons">
          <button type="button" className="primary" disabled={!canOrder} onClick={onOrder}>
            我要訂購
            <small>
              {matchedSize
                ? `${matchedSize.label}（${matchedSize.approx}）NT$${matchedSize.price.toLocaleString('zh-TW')}`
                : '產生訂製碼'}
            </small>
          </button>
          {admin ? (
            <>
              <button type="button" className="primary" disabled={busy || !stats} onClick={onExport3mf}>
                下載 3MF
                <small>底板／路線／文字分件，給 AMS</small>
              </button>
              <button type="button" disabled={busy || !stats} onClick={onExportStl}>
                下載 STL
                <small>合併成單一實體</small>
              </button>
            </>
          ) : null}
          <button type="button" disabled={busy || !stats} onClick={onExportPng}>
            下載預覽圖
          </button>
        </div>
        <p className="hint">
          {admin
            ? '模型平放、Z 軸朝上、單位是公釐。STL 是合併後的單一實體，3MF 把底座、路線、文字分成三件。'
            : '選好尺寸後按「我要訂購」。複製訂製碼，到賣貨便下單，再貼到賣場問答中心。'}
        </p>
      </section>
    </aside>
  )
}

function Slider({
  label,
  unit,
  min,
  max,
  step,
  value,
  onChange,
}: {
  label: string
  unit: string
  min: number
  max: number
  step: number
  value: number
  onChange: (value: number) => void
}) {
  const id = `slider-${label}`
  return (
    <label className="slider" htmlFor={id}>
      <span>
        {label}
        <strong>
          {step < 1 ? value.toFixed(1) : value.toFixed(0)} {unit}
        </strong>
      </span>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </label>
  )
}

function Field({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const id = `field-${label}`
  return (
    <label className="field" htmlFor={id}>
      {label}
      <input id={id} value={value} onChange={(event) => onChange(event.target.value)} maxLength={48} />
    </label>
  )
}

function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="color">
      {label}
      <input type="color" value={value} onChange={(event) => onChange(event.target.value)} aria-label={label} />
    </label>
  )
}

function ShapeIcon({ id }: { id: ShapeId }) {
  const common = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6 }
  return (
    <svg viewBox="0 0 32 32" aria-hidden>
      {id === 'square' ? <rect x="6" y="6" width="20" height="20" rx="1.5" {...common} /> : null}
      {id === 'portrait' ? <rect x="9" y="4" width="14" height="24" rx="1.5" {...common} /> : null}
      {id === 'rounded' ? <rect x="5" y="7" width="22" height="18" rx="6" {...common} /> : null}
      {id === 'circle' ? <circle cx="16" cy="16" r="10" {...common} /> : null}
      {id === 'hex' ? <polygon points="16,5 26,10.5 26,21.5 16,27 6,21.5 6,10.5" {...common} /> : null}
    </svg>
  )
}
