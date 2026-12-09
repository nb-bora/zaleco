// Invitation iCalendar (RFC 5545) : s'ouvre dans Google Agenda, Outlook, Apple Calendrier…
// Fonctions pures (aucune dépendance Nuxt), testées dans tests/meetings-unit.test.mjs et tests/series-unit.test.mjs.
import { zonedParts } from '../../shared/utils/timezone.ts'

const pad = (n: number) => String(n).padStart(2, '0')

/** Date UTC au format iCalendar : 20261209T153000Z. */
export function icsDate(d: Date) {
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
}

/** Échappe un texte (RFC 5545 §3.3.11) : \, ; , et les sauts de ligne. */
export function icsEscape(s: string) {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|\r|\n/g, '\\n')
}

/** Replie les lignes à 75 octets (RFC 5545 §3.1), sans couper un caractère UTF-8 en deux. */
export function icsFold(line: string) {
  const out: string[] = []
  let cur = ''
  let bytes = 0
  for (const ch of line) {
    const n = Buffer.byteLength(ch)
    if (bytes + n > (out.length ? 74 : 75)) { out.push(cur); cur = ''; bytes = 0 }
    cur += ch
    bytes += n
  }
  out.push(cur)
  return out.join('\r\n ')
}

export interface IcsEvent {
  uid: string
  start: Date
  end: Date
  title: string
  description?: string | null
  url: string
  organizer: { name: string, email: string }
  attendees: { name: string, email: string }[]
  method?: 'REQUEST' | 'CANCEL'
  sequence?: number
  now?: Date
}

/** Lignes d'un VEVENT. `alarm` : rappel 10 minutes avant (invitations seulement). */
function veventLines(e: IcsEvent, method: 'REQUEST' | 'CANCEL' | 'PUBLISH', alarm: boolean) {
  const lines = [
    'BEGIN:VEVENT',
    `UID:${e.uid}@zaleko`,
    `DTSTAMP:${icsDate(e.now ?? new Date())}`,
    `DTSTART:${icsDate(e.start)}`,
    `DTEND:${icsDate(e.end)}`,
    `SEQUENCE:${e.sequence ?? 0}`,
    `SUMMARY:${icsEscape(e.title)}`,
    `DESCRIPTION:${icsEscape([e.description, `Rejoindre : ${e.url}`].filter(Boolean).join('\n\n'))}`,
    `LOCATION:${icsEscape(e.url)}`,
    `URL:${e.url}`,
    `STATUS:${method === 'CANCEL' ? 'CANCELLED' : 'CONFIRMED'}`,
    `ORGANIZER;CN=${icsEscape(e.organizer.name).replace(/"/g, '')}:mailto:${e.organizer.email}`,
    ...e.attendees.map(a => `ATTENDEE;CN=${icsEscape(a.name).replace(/"/g, '')};ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION:mailto:${a.email}`),
  ]
  if (alarm) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Rappel', 'TRIGGER:-PT10M', 'END:VALARM')
  lines.push('END:VEVENT')
  return lines
}

function calendarText(method: string, events: string[][], name?: string) {
  const head = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//ZALEKO//Reunions//FR', 'CALSCALE:GREGORIAN', `METHOD:${method}`]
  if (name) head.push(`X-WR-CALNAME:${icsEscape(name)}`)
  return [...head, ...events.flat(), 'END:VCALENDAR'].map(icsFold).join('\r\n') + '\r\n'
}

export function buildIcs(e: IcsEvent) {
  const method = e.method ?? 'REQUEST'
  return calendarText(method, [veventLines(e, method, method === 'REQUEST')])
}

/** Agenda d'abonnement (lien ICS) : plusieurs réunions, sans invités ni rappel (les agendas abonnés ne notifient pas). */
export function buildFeedIcs(events: IcsEvent[], name: string) {
  return calendarText('PUBLISH', events.map(e => veventLines({ ...e, attendees: [] }, 'PUBLISH', false)), name)
}

/** Heure locale « AAAAMMJJTHHMMSS » dans le fuseau tz (forme utilisée avec TZID=). */
export function icsLocal(d: Date, tz: string) {
  const p = zonedParts(d, tz)
  return `${p.date.replace(/-/g, '')}T${p.time.replace(':', '')}00`
}

export interface SeriesIcsEvent {
  /** Identifiant de la série : toutes les occurrences partagent le même UID, donc un seul événement dans l'agenda. */
  uid: string
  timeZone: string
  /** Règle RRULE sans le préfixe, ex. « FREQ=WEEKLY;BYDAY=MO,FR ». */
  rrule: string
  /** Première occurrence (DTSTART). */
  start: Date
  durationMin: number
  title: string
  description?: string | null
  url: string
  organizer: { name: string, email: string }
  attendees: { name: string, email: string }[]
  method?: 'REQUEST' | 'CANCEL'
  sequence?: number
  now?: Date
  /** Occurrences annulées : date prévue de chacune (EXDATE). */
  cancelled: Date[]
  /** Occurrences déplacées ou modifiées : prévue (RECURRENCE-ID), nouveau début, durée, titre. */
  overrides: { originalStart: Date, start: Date, durationMin: number, title: string }[]
}

/**
 * Invitation à une série : un événement maître (règle, annulations) et un événement de substitution par occurrence déplacée.
 * Les heures sont données en heure locale avec TZID : elles restent à l'heure murale quand l'heure d'été change.
 */
export function buildSeriesIcs(e: SeriesIcsEvent) {
  const method = e.method ?? 'REQUEST'
  const cancelled = method === 'CANCEL'
  const stamp = icsDate(e.now ?? new Date())
  const sequence = e.sequence ?? 0
  const tz = e.timeZone
  const attendees = e.attendees.map(a => `ATTENDEE;CN=${icsEscape(a.name).replace(/"/g, '')};ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION:mailto:${a.email}`)
  const organizer = `ORGANIZER;CN=${icsEscape(e.organizer.name).replace(/"/g, '')}:mailto:${e.organizer.email}`
  const end = (start: Date, min: number) => new Date(start.getTime() + min * 60_000)

  const master = [
    'BEGIN:VEVENT',
    `UID:${e.uid}@zaleko`,
    `DTSTAMP:${stamp}`,
    `DTSTART;TZID=${tz}:${icsLocal(e.start, tz)}`,
    `DTEND;TZID=${tz}:${icsLocal(end(e.start, e.durationMin), tz)}`,
    ...(cancelled ? [] : [`RRULE:${e.rrule}`]),
    ...e.cancelled.map(d => `EXDATE;TZID=${tz}:${icsLocal(d, tz)}`),
    `SEQUENCE:${sequence}`,
    `SUMMARY:${icsEscape(e.title)}`,
    `DESCRIPTION:${icsEscape([e.description, `Rejoindre : ${e.url}`].filter(Boolean).join('\n\n'))}`,
    `LOCATION:${icsEscape(e.url)}`,
    `URL:${e.url}`,
    `STATUS:${cancelled ? 'CANCELLED' : 'CONFIRMED'}`,
    organizer,
    ...attendees,
    ...(cancelled ? [] : ['BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Rappel', 'TRIGGER:-PT10M', 'END:VALARM']),
    'END:VEVENT',
  ]
  const overrides = cancelled ? [] : e.overrides.flatMap(o => [
    'BEGIN:VEVENT',
    `UID:${e.uid}@zaleko`,
    `DTSTAMP:${stamp}`,
    `RECURRENCE-ID;TZID=${tz}:${icsLocal(o.originalStart, tz)}`,
    `DTSTART;TZID=${tz}:${icsLocal(o.start, tz)}`,
    `DTEND;TZID=${tz}:${icsLocal(end(o.start, o.durationMin), tz)}`,
    `SEQUENCE:${sequence}`,
    `SUMMARY:${icsEscape(o.title)}`,
    `LOCATION:${icsEscape(e.url)}`,
    `URL:${e.url}`,
    `STATUS:CONFIRMED`,
    organizer,
    ...attendees,
    'END:VEVENT',
  ])
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//ZALEKO//Reunions//FR',
    'CALSCALE:GREGORIAN',
    `METHOD:${method}`,
    ...master,
    ...overrides,
    'END:VCALENDAR',
  ]
  return lines.map(icsFold).join('\r\n') + '\r\n'
}
