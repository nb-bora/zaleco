import type { H3Event } from 'h3'
import type { Tx } from './db'
import { buildSeriesIcs } from './ics'
import { DEFAULT_DURATION_MIN, meetingUrl, orgPeople, type Person } from './meetings'
import { mails } from './mail-templates'
import { occurrenceDates, recurrenceText, type Rule } from '../../shared/utils/recurrence.ts'
import { weekdayIndex } from '../../shared/utils/calendar.ts'
import { zonedParts, zonedToDate } from '../../shared/utils/timezone.ts'

export const MAX_AHEAD_MS = 366 * 86_400_000
const WD = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU']

export interface SeriesRow {
  id: string, org_id: string, created_by: string, freq: Rule['freq'], interval_n: number, weekdays: number[], time_of_day: string,
  tz: string, starts_on: string, until_on: string | null, count_n: number | null, cancelled_at: string | null,
}
export interface OccurrenceRow {
  id: string, org_id: string, code: string, title: string | null, description: string | null, scheduled_at: string | Date,
  duration_min: number | null, created_by: string, original_start: string | Date, series_detached: boolean,
  cancelled_at: string | Date | null, ended_at: string | Date | null, conversation_id: string | null,
}

export const ruleOf = (s: SeriesRow): Rule => ({
  freq: s.freq, interval: s.interval_n, weekdays: s.weekdays, until: s.until_on ?? undefined, count: s.count_n ?? undefined,
})

/** RRULE de la série. Le jour du mois (mensuel) vient du premier jour ; la fin est un UNTIL en UTC, comme l'exige la RFC 5545. */
export function rruleOf(s: SeriesRow): string {
  const parts = [`FREQ=${s.freq.toUpperCase()}`]
  if (s.interval_n > 1) parts.push(`INTERVAL=${s.interval_n}`)
  if (s.freq === 'weekly') parts.push(`BYDAY=${s.weekdays.map(d => WD[d]).join(',')}`)
  if (s.freq === 'monthly') parts.push(`BYMONTHDAY=${Number(s.starts_on.slice(8))}`)
  if (s.count_n) parts.push(`COUNT=${s.count_n}`)
  else if (s.until_on) {
    const last = zonedToDate(s.until_on, s.time_of_day, s.tz)
    parts.push(`UNTIL=${last.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')}`)
  }
  return parts.join(';')
}

/**
 * Calcule les occurrences d'une série à partir de la première date choisie.
 * Le départ est recalé sur la première occurrence réelle (ex. un mercredi de départ pour une série « lundi et vendredi »),
 * ce qui garde l'ancrage de la règle cohérent avec l'agenda.
 */
export function planSeries(rule: Rule, first: Date, tz: string, now = new Date()) {
  const p = zonedParts(first, tz)
  const weekdays = rule.freq === 'weekly'
    ? [...new Set(rule.weekdays?.length ? rule.weekdays : [weekdayIndex(p.date)])].sort((a, b) => a - b)
    : []
  const normal: Rule = { ...rule, weekdays }
  const horizon = zonedParts(new Date(now.getTime() + MAX_AHEAD_MS), tz).date
  const probe = occurrenceDates(p.date, normal, horizon)
  if (!probe.length) return null
  const anchor = probe[0]
  const dates = occurrenceDates(anchor, normal, horizon)
  const instants = dates.map(d => zonedToDate(d, p.time, tz))
  return { anchor, time: p.time, dates, instants, rule: normal }
}

/** Crée la série et toutes ses occurrences (chacune une réunion à part entière), avec les mêmes invités. */
export async function insertSeries(tx: Tx, args: {
  orgId: string, userId: string, plan: NonNullable<ReturnType<typeof planSeries>>, tz: string, title: string | null, description: string | null,
  durationMin: number, conversationId: string | null, inviteeIds: string[], code: () => string,
}) {
  const { orgId, userId, plan, tz } = args
  const [s] = await tx`
    INSERT INTO call_series (org_id, created_by, freq, interval_n, weekdays, time_of_day, tz, starts_on, until_on, count_n)
    VALUES (${orgId}, ${userId}, ${plan.rule.freq}, ${plan.rule.interval}, ${plan.rule.weekdays ?? []}::smallint[], ${plan.time}, ${tz},
            ${plan.anchor}, ${plan.rule.until ?? null}, ${plan.rule.count ?? null})
    RETURNING id, org_id, created_by, freq, interval_n, weekdays, time_of_day, tz, starts_on::text AS starts_on, until_on::text AS until_on, count_n, cancelled_at`
  const rows = plan.instants.map(at => ({
    org_id: orgId, code: args.code(), title: args.title, description: args.description, conversation_id: args.conversationId,
    created_by: userId, scheduled_at: at, duration_min: args.durationMin, series_id: s.id, original_start: at,
  }))
  const calls = await tx`INSERT INTO calls ${tx(rows)} RETURNING *`
  const invited = await orgPeople(tx, orgId, args.inviteeIds)
  if (invited.length) {
    const links = calls.flatMap(c => invited.map(p => ({ org_id: orgId, call_id: c.id, user_id: p.id })))
    await tx`INSERT INTO call_invitees ${tx(links)}`
  }
  return { series: s as unknown as SeriesRow, calls: calls as unknown as OccurrenceRow[], invited }
}

/** Une série, lue avec ses dates en texte (postgres.js donnerait un objet Date pour une colonne `date`). */
export async function loadSeries(tx: Tx, seriesId: string) {
  const [s] = await tx`SELECT id, org_id, created_by, freq, interval_n, weekdays, time_of_day, tz, starts_on::text AS starts_on, until_on::text AS until_on, count_n, cancelled_at FROM call_series WHERE id = ${seriesId}`
  return s as unknown as SeriesRow | undefined
}

/** Toutes les occurrences d'une série, dans l'ordre (annulées comprises). */
export async function seriesOccurrences(tx: Tx, seriesId: string) {
  return (await tx`SELECT * FROM calls WHERE series_id = ${seriesId} ORDER BY original_start`) as unknown as OccurrenceRow[]
}

/** Personnes invitées à au moins une occurrence de la série. */
export async function seriesPeople(tx: Tx, orgId: string, seriesId: string): Promise<Person[]> {
  const ids = (await tx`SELECT DISTINCT i.user_id FROM call_invitees i JOIN calls c ON c.id = i.call_id WHERE c.series_id = ${seriesId}`).map(r => r.user_id as string)
  return orgPeople(tx, orgId, ids)
}

/** Lien stable d'une série : redirige vers la prochaine occurrence qui peut être rejointe (voir pages/serie). */
export const seriesUrl = (event: H3Event | undefined, orgId: string, seriesId: string) => `${appUrl(event)}/serie/${orgId}/${seriesId}`

/**
 * Envoie l'invitation d'agenda d'une série (une seule, avec la règle) aux personnes données.
 * kind : 'new' (invitation), 'update' (modification), 'cancel' (toute la série annulée),
 * 'occurrence' (une occurrence annulée : l'agenda retire cette date seulement).
 */
export function seriesMailFor(event: H3Event, s: SeriesRow, rows: OccurrenceRow[], organizer: Person, p: Person, kind: 'new' | 'update' | 'cancel' | 'occurrence', occurrence?: OccurrenceRow) {
  const url = seriesUrl(event, s.org_id, s.id)
  const live = rows.filter(r => !r.cancelled_at && !r.ended_at)
  const next = occurrence ?? live[0] ?? rows[0]!
  const recurrence = recurrenceText(ruleOf(s), s.time_of_day, s.starts_on)
  const wholeSeries = kind === 'cancel'
  const sequence = Math.floor(Date.now() / 60_000)
  const title = next.title ?? 'Réunion ZALEKO'
  const ics = buildSeriesIcs({
    uid: s.id,
    timeZone: s.tz,
    rrule: rruleOf(s),
    // DTSTART = première date prévue de la série, jamais déplacée : c'est elle qui ancre la règle.
    start: new Date(rows[0]!.original_start),
    durationMin: next.duration_min ?? DEFAULT_DURATION_MIN,
    title,
    description: next.description,
    url,
    organizer: { name: organizer.display_name, email: organizer.email },
    attendees: [{ name: p.display_name, email: p.email }],
    method: wholeSeries ? 'CANCEL' : 'REQUEST',
    sequence,
    cancelled: rows.filter(r => r.cancelled_at).map(r => new Date(r.original_start)),
    overrides: wholeSeries ? [] : rows
      .filter(r => r.series_detached && !r.cancelled_at)
      .map(r => ({ originalStart: new Date(r.original_start), start: new Date(r.scheduled_at), durationMin: r.duration_min ?? DEFAULT_DURATION_MIN, title: r.title ?? title })),
  })
  const planned = {
    title, start: new Date(next.scheduled_at), durationMin: next.duration_min ?? DEFAULT_DURATION_MIN, description: next.description,
    code: next.code, url, timeZone: p.timezone, recurrence,
  }
  const base = kind === 'cancel'
    ? mails.meetingSeriesCancelled(p.display_name, organizer.display_name, planned)
    : kind === 'occurrence'
      ? mails.meetingCancelled(p.display_name, organizer.display_name, { ...planned, recurrence: null })
      : mails.meetingScheduled(p.display_name, organizer.display_name, planned, kind === 'update' ? 'update' : 'new')
  return { ...base, ics: { method: wholeSeries ? 'CANCEL' as const : 'REQUEST' as const, content: ics } }
}

export function mailSeries(event: H3Event, s: SeriesRow, rows: OccurrenceRow[], organizer: Person, who: Person[], kind: 'new' | 'update' | 'cancel' | 'occurrence', occurrence?: OccurrenceRow) {
  for (const p of who) {
    if (p.id === organizer.id) continue
    runAfterResponse(event, sendMail(p.email, seriesMailFor(event, s, rows, organizer, p, kind, occurrence), { userId: p.id, template: `series_${kind}` }))
  }
}

/** Prochaine occurrence qui peut encore être rejointe (terminée ou annulée exclues ; une fenêtre de deux heures après la fin prévue). */
export async function nextJoinable(tx: Tx, seriesId: string) {
  const [c] = await tx`
    SELECT * FROM calls
     WHERE series_id = ${seriesId} AND cancelled_at IS NULL AND ended_at IS NULL
       AND scheduled_at + COALESCE(duration_min, 60) * interval '1 minute' + interval '2 hours' > now()
     ORDER BY scheduled_at LIMIT 1`
  return c as unknown as OccurrenceRow | undefined
}
