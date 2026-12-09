import type { H3Event } from 'h3'
import type { Tx } from './db'
import { buildIcs } from './ics'
import type { PlannedMeeting } from './mail-templates'
import { DEFAULT_TIMEZONE } from '../../shared/utils/timezone'

export const DEFAULT_DURATION_MIN = 60
export const MAX_INVITEES = 100

export interface MeetingRow {
  id: string, org_id: string, code: string, title: string | null, description: string | null,
  scheduled_at: string | Date, duration_min: number | null, created_by: string,
}
export interface Person { id: string, email: string, display_name: string, timezone: string }

export const meetingUrl = (event: H3Event | undefined, orgId: string, code: string) => `${appUrl(event)}/appel/${orgId}/${code}`

/** Réunion présentée à une personne : l'heure est donnée dans SON fuseau. */
export function plannedOf(call: MeetingRow, url: string, timeZone = DEFAULT_TIMEZONE): PlannedMeeting {
  return { title: call.title, start: new Date(call.scheduled_at), durationMin: call.duration_min ?? DEFAULT_DURATION_MIN, description: call.description, code: call.code, url, timeZone }
}

/** Fichier agenda d'une réunion planifiée. Le SEQUENCE croît à chaque envoi : les agendas remplacent l'ancienne version. */
export function icsOf(call: MeetingRow, url: string, organizer: Person, attendees: Person[], method: 'REQUEST' | 'CANCEL' = 'REQUEST') {
  const start = new Date(call.scheduled_at)
  return buildIcs({
    uid: call.id,
    start,
    end: new Date(start.getTime() + (call.duration_min ?? DEFAULT_DURATION_MIN) * 60_000),
    title: call.title ?? 'Réunion ZALEKO',
    description: call.description,
    url,
    organizer: { name: organizer.display_name, email: organizer.email },
    attendees: attendees.map(a => ({ name: a.display_name, email: a.email })),
    method,
    sequence: Math.floor(Date.now() / 60_000),
  })
}

/** Membres de l'organisation parmi les identifiants donnés (les autres sont ignorés : on n'invite que des membres). */
export async function orgPeople(tx: Tx, orgId: string, ids: string[]): Promise<Person[]> {
  if (!ids.length) return []
  const rows = await tx`
    SELECT u.id, u.email, u.display_name, u.timezone FROM memberships m JOIN users u ON u.id = m.user_id
     WHERE m.org_id = ${orgId} AND m.user_id = ANY(${ids}::uuid[])`
  return rows as unknown as Person[]
}

export async function personById(tx: Tx, id: string): Promise<Person> {
  const [u] = await tx`SELECT id, email, display_name, timezone FROM users WHERE id = ${id}`
  return u as unknown as Person
}

type Kind = 'new' | 'update' | 'cancel'

/** E-mails d'une réunion planifiée : un message par personne, avec invitation d'agenda, envoyés après la réponse HTTP. */
export function mailInvitees(event: H3Event, call: MeetingRow, organizer: Person, who: Person[], kind: Kind) {
  const url = meetingUrl(event, call.org_id, call.code)
  for (const p of who) {
    if (p.id === organizer.id) continue
    const m = plannedOf(call, url, p.timezone)
    const base = kind === 'cancel' ? mails.meetingCancelled(p.display_name, organizer.display_name, m) : mails.meetingScheduled(p.display_name, organizer.display_name, m, kind)
    const mail = { ...base, ics: { method: kind === 'cancel' ? 'CANCEL' as const : 'REQUEST' as const, content: icsOf(call, url, organizer, [p], kind === 'cancel' ? 'CANCEL' : 'REQUEST') } }
    runAfterResponse(event, sendMail(p.email, mail, { userId: p.id, template: `meeting_${kind}` }))
  }
}

/**
 * Rappels : une fois par réunion, 15 minutes avant le début, à l'organisateur et aux invités.
 * Tourne sans organisation courante (tâche planifiée) : l'accès est limité par la politique « cron » de la migration 010.
 * Le marquage `reminder_sent_at` se fait dans la même requête que la sélection : deux instances ne rappellent pas deux fois.
 */
export async function sendDueReminders(base = appUrl()): Promise<number> {
  const db = useDb()
  const due = await db.begin(async (tx) => {
    await tx`SELECT set_config('app.cron', 'on', true)`
    const rows = await tx`
      UPDATE calls SET reminder_sent_at = now()
       WHERE id IN (SELECT id FROM calls WHERE scheduled_at IS NOT NULL AND cancelled_at IS NULL AND ended_at IS NULL AND reminder_sent_at IS NULL
                       AND scheduled_at BETWEEN now() AND now() + interval '15 minutes' FOR UPDATE SKIP LOCKED)
      RETURNING id, org_id, code, title, description, scheduled_at, duration_min, created_by`
    const out: { call: MeetingRow, who: Person[] }[] = []
    for (const c of rows as unknown as MeetingRow[]) {
      const who = await tx`
        SELECT u.id, u.email, u.display_name, u.timezone FROM users u
         WHERE u.id = ${c.created_by} OR u.id IN (SELECT user_id FROM call_invitees WHERE call_id = ${c.id} AND rsvp <> 'no')`
      out.push({ call: c, who: who as unknown as Person[] })
    }
    return out
  })
  let n = 0
  for (const { call, who } of due) {
    const url = `${base}/appel/${call.org_id}/${call.code}`
    for (const p of who) {
      await sendMail(p.email, mails.meetingReminder(p.display_name, plannedOf(call, url, p.timezone)), { userId: p.id, template: 'meeting_reminder' })
      n++
    }
  }
  return n
}
