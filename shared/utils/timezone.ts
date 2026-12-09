// Fuseaux horaires (IANA, ex. « Africa/Douala ») : validation et conversions « heure murale ⇄ instant ».
// Code pur, partagé par le serveur (e-mails, agendas) et l'interface (formulaires, affichage). Testé dans tests/timezone-unit.test.mjs.

/** Fuseau par défaut d'un compte (organisation d'origine). Modifiable par chaque utilisateur. */
export const DEFAULT_TIMEZONE = 'Africa/Douala'

/** Vrai si le nom est un fuseau IANA reconnu par le moteur JavaScript. */
export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || tz.length < 3 || tz.length > 64) return false
  if (!/^[A-Za-z][A-Za-z_]*(\/[A-Za-z0-9_+\-]+)+$|^UTC$/.test(tz)) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

const partsFormat = (tz: string) => new Intl.DateTimeFormat('en-US', {
  timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
})

function wallClockOf(d: Date, tz: string) {
  const p: Record<string, number> = {}
  for (const x of partsFormat(tz).formatToParts(d)) if (x.type !== 'literal') p[x.type] = Number(x.value)
  return { year: p.year, month: p.month, day: p.day, hour: p.hour, minute: p.minute, second: p.second }
}

/** Décalage (en ms) du fuseau par rapport à UTC à l'instant d, sans les millisecondes. */
function offsetMs(d: Date, tz: string) {
  const w = wallClockOf(d, tz)
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second)
  return asUtc - Math.floor(d.getTime() / 1000) * 1000
}

/** Heure murale « AAAA-MM-JJ » + « HH:mm » lue dans le fuseau tz → instant (gère l'heure d'été). */
export function zonedToDate(date: string, time: string, tz: string): Date {
  const [y, mo, d] = date.split('-').map(Number)
  const [h, mi] = time.split(':').map(Number)
  const wall = Date.UTC(y, mo - 1, d, h, mi)
  const first = wall - offsetMs(new Date(wall), tz)
  return new Date(wall - offsetMs(new Date(first), tz))
}

/** Instant → heure murale dans tz : { date: « AAAA-MM-JJ », time: « HH:mm » }. */
export function zonedParts(d: Date, tz: string): { date: string, time: string } {
  const w = wallClockOf(d, tz)
  const pad = (n: number) => String(n).padStart(2, '0')
  return { date: `${w.year}-${pad(w.month)}-${pad(w.day)}`, time: `${pad(w.hour)}:${pad(w.minute)}` }
}

/** Nom court lisible d'un fuseau : « Africa/Douala » → « Douala », « America/New_York » → « New York ». */
export function cityOf(tz: string) {
  return (tz.split('/').pop() ?? tz).replace(/_/g, ' ')
}
