export function formatDurationClock(sec: number): string {
  const s = Math.max(0, Math.round(sec))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = s % 60
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}`
  return `${m}:${String(ss).padStart(2, '0')}`
}

export function formatDurationWords(sec: number): string {
  const s = Math.max(0, Math.round(sec))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (h > 0 && m > 0) return `${h} 小時 ${m} 分`
  if (h > 0) return `${h} 小時`
  if (m > 0) return `${m} 分`
  return `${s} 秒`
}

export function formatDistanceKm(meters: number): string {
  if (meters >= 1000) return `${(meters / 1000).toFixed(2)} 公里`
  return `${Math.round(meters)} 公尺`
}

export function formatDateTaipei(ms: number): string {
  return new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(new Date(ms))
}

export function demSourceLabel(source: string): string {
  switch (source) {
    case 'terrarium':
      return 'AWS Terrarium'
    case 'esri':
      return 'Esri 全球高程'
    case 'open-meteo':
      return 'Open-Meteo'
    default:
      return 'GPX 海拔內插'
  }
}

export function safeFilename(name: string): string {
  const cleaned = name.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim()
  return cleaned.slice(0, 40) || '路印'
}
