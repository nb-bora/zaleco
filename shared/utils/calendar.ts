// Calendrier : arithmétique sur des dates calendaires « AAAA-MM-JJ » (indépendante du fuseau du navigateur),
// grilles de semaine et de mois, et placement des réunions qui se chevauchent. Code pur, testé dans tests/calendar-unit.test.mjs.

const pad = (n: number) => String(n).padStart(2, '0')
const parse = (ymd: string) => {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}
const format = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`

/** Ajoute n jours à une date calendaire (n peut être négatif). */
export function addDays(ymd: string, n: number) {
  const d = parse(ymd)
  d.setUTCDate(d.getUTCDate() + n)
  return format(d)
}

/** Jour de la semaine, lundi = 0 … dimanche = 6. */
export function weekdayIndex(ymd: string) {
  return (parse(ymd).getUTCDay() + 6) % 7
}

/** Lundi de la semaine qui contient la date. */
export function mondayOf(ymd: string) {
  return addDays(ymd, -weekdayIndex(ymd))
}

/** Les 7 jours de la semaine (lundi → dimanche) contenant la date. */
export function weekDays(ymd: string) {
  const first = mondayOf(ymd)
  return Array.from({ length: 7 }, (_, i) => addDays(first, i))
}

/** Les 42 cases d'un mois affiché (6 semaines, lundi d'abord), à partir du lundi qui précède le 1er du mois. */
export function monthCells(ymd: string) {
  const first = `${ymd.slice(0, 7)}-01`
  const start = mondayOf(first)
  return Array.from({ length: 42 }, (_, i) => addDays(start, i))
}

/** Mois de la date (0 à 11) et année : pour les titres et les contrôles. */
export function monthOf(ymd: string) {
  return { year: Number(ymd.slice(0, 4)), month: Number(ymd.slice(5, 7)) - 1 }
}

/** Minutes écoulées depuis minuit pour une heure « HH:mm ». */
export function minutesOf(time: string) {
  const [h, m] = time.split(':').map(Number)
  return h * 60 + m
}

export interface Placed { index: number, col: number, cols: number }

/**
 * Place des événements (intervalles en minutes) sur des colonnes côte à côte, sans chevauchement visuel.
 * Entrée : [{ start, end }] ; sortie : pour chaque entrée, sa colonne et le nombre total de colonnes de son groupe.
 * Les événements qui se touchent (fin = début) ne se chevauchent pas.
 */
export function layoutDay(events: { start: number, end: number }[]): Placed[] {
  const order = events.map((e, i) => ({ ...e, index: i })).sort((a, b) => a.start - b.start || b.end - a.end)
  const out: Placed[] = new Array(events.length)
  let group: { index: number, end: number, col: number }[] = []
  let colsEnd: number[] = []
  const flush = () => {
    const cols = colsEnd.length
    for (const g of group) out[g.index] = { index: g.index, col: g.col, cols }
    group = []
    colsEnd = []
  }
  for (const e of order) {
    if (group.length && e.start >= Math.max(...colsEnd)) flush()
    let col = colsEnd.findIndex(end => end <= e.start)
    if (col === -1) { col = colsEnd.length; colsEnd.push(e.end) } else colsEnd[col] = e.end
    group.push({ index: e.index, end: e.end, col })
  }
  if (group.length) flush()
  return out
}
