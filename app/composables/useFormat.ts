// Formats de date en français, adaptés à la messagerie.
const time = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' })
const weekday = new Intl.DateTimeFormat('fr-FR', { weekday: 'long' })
const dayMonth = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long' })
const full = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })
const short = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' })

function startOfDay(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

export function formatTime(v: string | Date) {
  return time.format(new Date(v))
}

/** « 14:05 », « Hier », « mardi », « 12/03/26 » — pour les listes. */
export function formatListDate(v: string | Date) {
  const d = new Date(v)
  const days = Math.round((startOfDay(new Date()) - startOfDay(d)) / 86_400_000)
  if (days <= 0) return time.format(d)
  if (days === 1) return 'Hier'
  if (days < 7) return weekday.format(d)
  return short.format(d)
}

/** Séparateur de jour dans un fil : « Aujourd'hui », « Hier », « mardi 4 mars », « 4 mars 2025 ». */
export function formatDayLabel(v: string | Date) {
  const d = new Date(v)
  const days = Math.round((startOfDay(new Date()) - startOfDay(d)) / 86_400_000)
  if (days <= 0) return 'Aujourd\'hui'
  if (days === 1) return 'Hier'
  if (d.getFullYear() === new Date().getFullYear()) {
    const w = weekday.format(d)
    return `${w.charAt(0).toUpperCase()}${w.slice(1)} ${dayMonth.format(d)}`
  }
  return full.format(d)
}

export function sameDay(a: string | Date, b: string | Date) {
  return startOfDay(new Date(a)) === startOfDay(new Date(b))
}

/** Appareil lisible à partir du User-Agent (approximation, affichage seulement). */
export function describeDevice(ua: string | null) {
  if (!ua) return 'Appareil inconnu'
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /node|undici/i.test(ua) ? 'Client technique' : 'Navigateur'
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : ''
  return os ? `${browser} · ${os}` : browser
}

export function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  return ((parts[0]?.[0] ?? '?') + (parts.length > 1 ? parts[parts.length - 1]![0] : '')).toUpperCase()
}
