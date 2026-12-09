// Invitation iCalendar (RFC 5545) : s'ouvre dans Google Agenda, Outlook, Apple Calendrier…
// Fonctions pures (aucune dépendance Nuxt), testées dans tests/meetings-unit.test.mjs.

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

export function buildIcs(e: IcsEvent) {
  const method = e.method ?? 'REQUEST'
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//ZALEKO//Reunions//FR',
    'CALSCALE:GREGORIAN',
    `METHOD:${method}`,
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
  if (method === 'REQUEST') lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Rappel', 'TRIGGER:-PT10M', 'END:VALARM')
  lines.push('END:VEVENT', 'END:VCALENDAR')
  return lines.map(icsFold).join('\r\n') + '\r\n'
}
