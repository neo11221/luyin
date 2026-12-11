import fs from 'node:fs'

// Synthetic demo loop near Taipei's Four Beasts ridge.
// Summit coordinates are public landmarks; the track itself is interpolated, not a recorded activity.
const waypoints = [
  [121.5696, 25.0332],
  [121.5712, 25.0314],
  [121.5728, 25.0294],
  [121.5744, 25.0276],
  [121.5755, 25.0267],
  [121.577, 25.0262],
  [121.5788, 25.0259],
  [121.5806, 25.0264],
  [121.5817, 25.0279],
  [121.5826, 25.0293],
  [121.5834, 25.0306],
  [121.5838, 25.0316],
  [121.5844, 25.0332],
  [121.5846, 25.0348],
  [121.5824, 25.0356],
  [121.5796, 25.0354],
  [121.5766, 25.0348],
  [121.5736, 25.0342],
  [121.5712, 25.0338],
  [121.5696, 25.0332],
]

function catmull(p0, p1, p2, p3, t) {
  const t2 = t * t
  const t3 = t2 * t
  return [
    0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
    0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
  ]
}

function smooth(points, perSeg) {
  const out = []
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)]
    const p1 = points[i]
    const p2 = points[i + 1]
    const p3 = points[Math.min(points.length - 1, i + 2)]
    for (let s = 0; s < perSeg; s++) out.push(catmull(p0, p1, p2, p3, s / perSeg))
  }
  out.push(points[points.length - 1])
  return out
}

function hav(a, b) {
  const R = 6378137
  const p1 = (a[1] * Math.PI) / 180
  const p2 = (b[1] * Math.PI) / 180
  const dp = p2 - p1
  const dl = ((b[0] - a[0]) * Math.PI) / 180
  const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)))
}

function resample(points, stepM) {
  const out = [points[0]]
  let acc = 0
  for (let i = 1; i < points.length; i++) {
    let a = out.length ? null : points[i - 1]
    let prev = points[i - 1]
    let seg = hav(prev, points[i])
    while (acc + seg >= stepM) {
      const t = (stepM - acc) / seg
      const q = [prev[0] + (points[i][0] - prev[0]) * t, prev[1] + (points[i][1] - prev[1]) * t]
      out.push(q)
      prev = q
      seg = hav(prev, points[i])
      acc = 0
    }
    acc += seg
    a = prev
    void a
  }
  const last = points[points.length - 1]
  if (hav(out[out.length - 1], last) > stepM * 0.35) out.push(last)
  return out
}

async function elevations(pts) {
  const out = new Array(pts.length)
  for (let i = 0; i < pts.length; i += 100) {
    const slice = pts.slice(i, i + 100)
    const url =
      'https://api.open-meteo.com/v1/elevation?latitude=' +
      slice.map((p) => p[1].toFixed(5)).join(',') +
      '&longitude=' +
      slice.map((p) => p[0].toFixed(5)).join(',')
    const res = await fetch(url)
    if (!res.ok) throw new Error('elevation ' + res.status)
    const data = await res.json()
    data.elevation.forEach((v, k) => {
      out[i + k] = v
    })
  }
  return out
}

function taipeiStamp(ms) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  })
  const parts = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((p) => [p.type, p.value]))
  const pad = (value) => value.padStart(2, '0')
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}T${pad(parts.hour)}:${pad(parts.minute)}:${pad(parts.second)}+08:00`
}

const dense = resample(smooth(waypoints, 12), 28)
const ele = await elevations(dense)
let dist = 0
let gain = 0
let peakI = 0
for (let i = 1; i < dense.length; i++) {
  dist += hav(dense[i - 1], dense[i])
  const d = ele[i] - ele[i - 1]
  if (d > 0) gain += d
  if (ele[i] > ele[peakI]) peakI = i
}
console.log('points', dense.length, 'dist_km', (dist / 1000).toFixed(2), 'gain_m', gain.toFixed(0))
console.log('ele', Math.min(...ele).toFixed(0), '→', Math.max(...ele).toFixed(0), 'peakIndex', peakI)

const start = Date.parse('2026-11-08T06:40:00+08:00')
let t = start
const rows = []
for (let i = 0; i < dense.length; i++) {
  if (i > 0) {
    const step = hav(dense[i - 1], dense[i])
    const dz = ele[i] - ele[i - 1]
    const grade = step > 0 ? dz / step : 0
    let speed = 2.35
    if (grade > 0) speed = 2.35 / (1 + grade * 7)
    else speed = Math.min(3.3, 2.35 * (1 + Math.min(0.35, -grade * 2)))
    t += (step / speed) * 1000
    if (i === peakI) t += 180_000
  }
  const [lon, lat] = dense[i]
  rows.push(
    `      <trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}"><ele>${ele[i].toFixed(1)}</ele><time>${taipeiStamp(t)}</time></trkpt>`,
  )
}

const gpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="路印" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>四獸山越野</name>
    <desc>路印內建範例。依台北四獸山一帶的公開山頭位置編繪，用來展示地形與路線，不是某次實測紀錄。</desc>
    <time>${taipeiStamp(start)}</time>
  </metadata>
  <trk>
    <name>四獸山越野</name>
    <type>running</type>
    <trkseg>
${rows.join('\n')}
    </trkseg>
  </trk>
</gpx>
`
fs.writeFileSync(new URL('../public/sample.gpx', import.meta.url), gpx)
console.log('wrote public/sample.gpx', 'elapsed_min', ((t - start) / 60000).toFixed(1))
