// Réglages d'agenda de l'organisation, préférences personnelles qui les surchargent, et copie d'archivage des réunions.
import type { H3Event } from 'h3'
import type { Tx } from './db'
import { icsOf, meetingUrl, plannedOf, type MeetingRow, type Person } from './meetings'
import { seriesMailFor, type OccurrenceRow, type SeriesRow } from './series'
import { mails } from './mail-templates'
import { effectiveAutoAdd, effectiveShare, type AutoAdd, type BufferMode, type AgendaShare, type WlBanner } from '../../shared/utils/calendar-settings.ts'

export interface CalendarSettings {
  releaseUnused: boolean, autoreplace: boolean, defaultDurationMin: number, margin: BufferMode, autoAddDefault: AutoAdd, autoAddLocked: boolean,
  timeInsights: boolean, shareDefault: AgendaShare, archiveEmail: string | null,
  workingLocation: boolean, wlBanner: WlBanner, wlRepeatDays: number, wlBannerText: string | null
}

/** Réglages de l'organisation courante (valeurs par défaut tant que rien n'a été enregistré). */
export async function calendarSettings(tx: Tx): Promise<CalendarSettings> {
  const [r] = await tx`SELECT * FROM calendar_settings`
  return {
    releaseUnused: !!r?.release_unused, autoreplace: r ? !!r.autoreplace : true,
    defaultDurationMin: r?.default_duration_min ?? 60, margin: (r?.buffer ?? 'none') as BufferMode,
    autoAddDefault: (r?.auto_add_default ?? 'all') as AutoAdd, autoAddLocked: !!r?.auto_add_locked,
    timeInsights: r ? !!r.time_insights : true, shareDefault: (r?.share_default ?? 'free_busy') as AgendaShare, archiveEmail: r?.archive_email ?? null,
    workingLocation: !!r?.working_location, wlBanner: (r?.wl_banner ?? 'until_set') as WlBanner, wlRepeatDays: r?.wl_repeat_days ?? 7, wlBannerText: r?.wl_banner_text ?? null,
  }
}

export interface UserPrefs {
  /** Valeurs effectives (préférence personnelle, sinon défaut de l'organisation). */
  margin: BufferMode, autoAdd: AutoAdd, shareLevel: AgendaShare, timeInsights: boolean
  /** Préférences enregistrées (null : suit l'organisation). */
  own: { margin: BufferMode | null, autoAdd: AutoAdd | null, shareLevel: AgendaShare | null, timeInsights: boolean | null }
}

export function resolvePrefs(row: Record<string, any> | undefined, s: CalendarSettings): UserPrefs {
  const own = { margin: (row?.buffer ?? null) as BufferMode | null, autoAdd: (row?.auto_add ?? null) as AutoAdd | null, shareLevel: (row?.share_level ?? null) as AgendaShare | null, timeInsights: (row?.time_insights ?? null) as boolean | null }
  return {
    margin: own.margin ?? s.margin, autoAdd: effectiveAutoAdd(own.autoAdd, s.autoAddDefault, s.autoAddLocked),
    shareLevel: effectiveShare(own.shareLevel, s.shareDefault), timeInsights: s.timeInsights && (own.timeInsights ?? true), own,
  }
}

export async function userPrefs(tx: Tx, userId: string, s?: CalendarSettings): Promise<UserPrefs> {
  const [row] = await tx`SELECT * FROM user_calendar_prefs WHERE user_id = ${userId}`
  return resolvePrefs(row, s ?? await calendarSettings(tx))
}

/** Niveaux de partage effectifs de plusieurs personnes (carte identifiant → niveau). */
export async function sharingOf(tx: Tx, ids: string[], s: CalendarSettings): Promise<Map<string, AgendaShare>> {
  const rows = ids.length ? await tx`SELECT user_id, share_level FROM user_calendar_prefs WHERE user_id = ANY(${ids}::uuid[])` : []
  const own = new Map(rows.map(r => [r.user_id as string, r.share_level as AgendaShare | null]))
  return new Map(ids.map(id => [id, effectiveShare(own.get(id) ?? null, s.shareDefault)]))
}

const ARCHIVER: Person = { id: '', email: '', display_name: 'Archive', timezone: 'UTC' }

async function archiveAddress(orgId: string) {
  return (await withOrg(orgId, tx => calendarSettings(tx))).archiveEmail
}

/** Copie d'archivage d'une réunion simple (création, modification, annulation) vers l'adresse choisie par l'organisation. */
export function archiveSingle(event: H3Event, orgId: string, call: MeetingRow, organizer: Person, attendees: Person[], kind: 'new' | 'update' | 'cancel') {
  runAfterResponse(event, (async () => {
    const to = await archiveAddress(orgId)
    if (!to) return
    const url = meetingUrl(event, orgId, call.code)
    const m = plannedOf(call, url, organizer.timezone)
    const base = kind === 'cancel' ? mails.meetingCancelled('Archive', organizer.display_name, m) : mails.meetingScheduled('Archive', organizer.display_name, m, kind)
    const method = kind === 'cancel' ? 'CANCEL' as const : 'REQUEST' as const
    await sendMail(to, { ...base, subject: `[Archive] ${base.subject}`, ics: { method, content: icsOf(call, url, organizer, attendees, method) } }, { template: `archive_${kind}` })
  })())
}

/** Même copie pour une série (ou une de ses occurrences annulée : kind « occurrence »). */
export function archiveSeries(event: H3Event, orgId: string, s: SeriesRow, rows: OccurrenceRow[], organizer: Person, kind: 'new' | 'update' | 'cancel' | 'occurrence', occurrence?: OccurrenceRow) {
  runAfterResponse(event, (async () => {
    const to = await archiveAddress(orgId)
    if (!to) return
    const mail = seriesMailFor(event, s, rows, organizer, { ...ARCHIVER, email: to }, kind, occurrence)
    await sendMail(to, { ...mail, subject: `[Archive] ${mail.subject}` }, { template: `archive_series_${kind}` })
  })())
}

