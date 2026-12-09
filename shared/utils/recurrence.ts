// Réunions récurrentes : calcul des dates d'occurrence et texte lisible de la règle.
// Les dates sont calendaires (« AAAA-MM-JJ », fuseau de l'organisateur) : l'heure est ajoutée ensuite avec zonedToDate,
// ce qui garde l'heure murale stable à travers les changements d'heure. Code pur, testé dans tests/recurrence-unit.test.mjs.
import { addDays, mondayOf, weekdayIndex } from './calendar.ts'

export type Freq = 'daily' | 'weekly' | 'monthly'
export interface Rule {
  freq: Freq
  /** Tous les N jours / semaines / mois (1 à 12). */
  interval: number
  /** Hebdomadaire seulement : jours de la semaine, 0 = lundi … 6 = dimanche. Défaut : le jour de départ. */
  weekdays?: number[]
  /** Dernière date incluse (AAAA-MM-JJ). Une des deux fins, `until` ou `count`, est obligatoire. */
  until?: string
  /** Nombre total d'occurrences, départ compris. */
  count?: number
}

export const MAX_OCCURRENCES = 60
const WEEKDAY_NAMES = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche']
const MONTH_NAMES = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre']

const pad = (n: number) => String(n).padStart(2, '0')
const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate()

/**
 * Dates d'occurrence (AAAA-MM-JJ, croissantes) à partir de `start`, bornées par la fin de la règle,
 * par `horizon` (dernière date admise, ex. un an après aujourd'hui) et par MAX_OCCURRENCES.
 */
export function occurrenceDates(start: string, rule: Rule, horizon: string): string[] {
  const limit = rule.until && rule.until < horizon ? rule.until : horizon
  const max = Math.min(rule.count ?? MAX_OCCURRENCES, MAX_OCCURRENCES)
  const out: string[] = []
  const push = (d: string) => { if (d >= start && d <= limit && out.length < max) out.push(d) }
  const n = Math.max(1, Math.min(12, rule.interval))

  if (rule.freq === 'daily') {
    for (let k = 0; out.length < max; k++) {
      const d = addDays(start, k * n)
      if (d > limit) break
      push(d)
    }
  } else if (rule.freq === 'weekly') {
    const days = [...new Set(rule.weekdays?.length ? rule.weekdays : [weekdayIndex(start)])].filter(w => w >= 0 && w <= 6).sort((a, b) => a - b)
    const monday = mondayOf(start)
    for (let w = 0; out.length < max; w++) {
      const weekStart = addDays(monday, 7 * n * w)
      if (weekStart > limit) break
      for (const wd of days) {
        const d = addDays(weekStart, wd)
        if (d > limit) break
        push(d)
      }
    }
  } else {
    const [y0, m0, d0] = start.split('-').map(Number)
    for (let k = 0; out.length < max && k < 1200; k++) {
      const total = m0 - 1 + n * k
      const y = y0 + Math.floor(total / 12)
      const m = total % 12
      if (`${y}-${pad(m + 1)}-01` > limit) break
      if (d0 > daysInMonth(y, m)) continue // le 31 n'existe pas dans tous les mois : on saute ces mois
      push(`${y}-${pad(m + 1)}-${pad(d0)}`)
    }
  }
  return out
}

/** Texte lisible de la règle, en français : « Chaque lundi et mercredi à 15:00, jusqu'au 2 mars 2027 ». */
export function recurrenceText(rule: Rule, time: string, start?: string): string {
  const n = Math.max(1, rule.interval)
  let what: string
  if (rule.freq === 'daily') what = n === 1 ? 'Tous les jours' : `Tous les ${n} jours`
  else if (rule.freq === 'weekly') {
    const days = [...new Set(rule.weekdays?.length ? rule.weekdays : start ? [weekdayIndex(start)] : [0])].sort((a, b) => a - b)
    const names = days.map(d => WEEKDAY_NAMES[d])
    const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} et ${names[names.length - 1]}` : names[0]
    what = n === 1 ? `Chaque ${list}` : `Toutes les ${n} semaines, le ${list}`
  } else {
    const day = start ? Number(start.slice(8)) : 1
    what = n === 1 ? `Chaque mois, le ${day}` : `Tous les ${n} mois, le ${day}`
  }
  let end = ''
  if (rule.until) {
    const [y, m, d] = rule.until.split('-').map(Number)
    end = `, jusqu'au ${d} ${MONTH_NAMES[m - 1]} ${y}`
  } else if (rule.count) {
    end = `, ${rule.count} réunions`
  }
  return `${what} à ${time}${end}`
}
