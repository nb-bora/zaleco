import { z } from 'zod'
import { MAX_RESOURCES_PER_MEETING } from '../../../../../../shared/utils/bookings.ts'
import { assertQuota } from '../../../../../utils/quotas'
import { assertCanUseGroup } from '../../../../../utils/groups'
import { bookingsOf, mailNotices, slotOf, syncBookings, type Notice } from '../../../../../utils/bookings'
import { loadSeries, mailSeries, seriesOccurrences, seriesPeople } from '../../../../../utils/series'

const Body = z.object({
  title: z.string().trim().min(1).max(80).optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  scheduledAt: z.string().datetime({ offset: true }).optional(),
  durationMin: z.number().int().min(5).max(720).optional(),
  inviteeIds: z.array(z.string().uuid()).max(MAX_INVITEES).optional(),
  /** Ressources voulues pour cette réunion (ou cette occurrence) : celles qui manquent sont demandées, les autres libérées. */
  resourceIds: z.array(z.string().uuid()).max(MAX_RESOURCES_PER_MEETING).optional(),
  /** Agenda de groupe (null : retirer la réunion du groupe). */
  groupId: z.string().uuid().nullable().optional(),
}).refine(b => Object.keys(b).length > 0, { message: 'Rien à modifier.' })

// Modifie une réunion planifiée (organisateur ou administrateur) : les invités reçoivent la mise à jour avec un agenda à jour,
// les personnes retirées reçoivent une annulation, les nouvelles une invitation.
// Occurrence d'une série : seule cette date change (elle se détache de la série) ; les invités se gèrent au niveau de la série.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const callId = uuidParam(event, 'callId')
  const { user, role } = await requireMember(event, orgId)
  const body = await parseBody(event, Body)
  const notices: Notice[] = []

  const out = await withOrg(orgId, async (tx) => {
    const [c] = await tx`SELECT * FROM calls WHERE id = ${callId} FOR UPDATE`
    if (!c) throw createError({ statusCode: 404, message: 'Réunion introuvable.' })
    if (!isCallHost(c, user.id, role)) throw createError({ statusCode: 403, message: "Seul l'organisateur peut modifier la réunion." })
    if (!c.scheduled_at) throw createError({ statusCode: 400, message: 'Seules les réunions planifiées sont modifiables.' })
    if (c.ended_at || c.cancelled_at) throw createError({ statusCode: 409, message: 'Cette réunion est terminée ou annulée.' })
    if (c.series_id && body.inviteeIds) {
      throw createError({ statusCode: 400, message: 'Les invités d\'une réunion récurrente se modifient pour toute la série.', data: { field: 'inviteeIds' } })
    }

    if (body.groupId) await assertCanUseGroup(tx, body.groupId, user.id, role)
    const when = body.scheduledAt ? new Date(body.scheduledAt) : null
    if (when && when.getTime() < Date.now() - 5 * 60_000) throw createError({ statusCode: 400, message: 'La date de la réunion est déjà passée.', data: { field: 'scheduledAt' } })
    const moved = !!when && when.getTime() !== new Date(c.scheduled_at).getTime()
    const changedFields = (body.title !== undefined && body.title !== c.title) || body.durationMin !== undefined || body.description !== undefined
    // Une occurrence de série modifiée (date, titre, durée, description) se détache : l'agenda la présente à part.
    const detached = !!c.series_id && (c.series_detached || moved || changedFields)
    const [u] = await tx`
      UPDATE calls SET title = ${body.title ?? c.title}, description = ${body.description === undefined ? c.description : (body.description || null)},
             scheduled_at = ${when ?? c.scheduled_at}, duration_min = ${body.durationMin ?? c.duration_min},
             reminder_sent_at = ${moved ? null : c.reminder_sent_at}, series_detached = ${detached},
             group_id = ${body.groupId === undefined ? c.group_id : body.groupId}
       WHERE id = ${callId} RETURNING *`

    const changed = moved || changedFields
    const organizer = await personById(tx, c.created_by)
    // Horaire ou durée changés : chaque ressource réservée décide de nouveau (conflit, approbation) selon sa politique.
    const retimed = moved || (body.durationMin !== undefined && body.durationMin !== c.duration_min)
    await syncBookings(tx, orgId, organizer, [slotOf(u as any)], notices, { wanted: body.resourceIds, retimed: retimed ? new Set([callId]) : undefined })
    const bookings = (await bookingsOf(tx, [callId])).get(callId) ?? []

    if (c.series_id) {
      await audit(tx, { orgId, actorId: user.id, action: 'call.occurrence_updated', target: callId, meta: { series: c.series_id } })
      const series = await loadSeries(tx, c.series_id)
      return {
        kind: 'series' as const, changed, series: series!, rows: await seriesOccurrences(tx, c.series_id), organizer,
        who: await seriesPeople(tx, orgId, c.series_id), occurrence: u, bookings,
      }
    }

    const before = new Set((await tx`SELECT user_id FROM call_invitees WHERE call_id = ${callId}`).map(r => r.user_id as string))
    let added: Person[] = []
    let removed: Person[] = []
    if (body.inviteeIds) {
      const want = new Set(body.inviteeIds.map(s => s.toLowerCase()).filter(id => id !== c.created_by))
      added = await orgPeople(tx, orgId, [...want].filter(id => !before.has(id)))
      await assertQuota(tx, c.created_by, { events: 0, invitations: added.length })
      removed = await orgPeople(tx, orgId, [...before].filter(id => !want.has(id)))
      if (added.length) await tx`INSERT INTO call_invitees ${tx(added.map(p => ({ org_id: orgId, call_id: callId, user_id: p.id })))}`
      if (removed.length) await tx`DELETE FROM call_invitees WHERE call_id = ${callId} AND user_id = ANY(${removed.map(p => p.id)}::uuid[])`
    }
    const stay = await orgPeople(tx, orgId, [...before].filter(id => !removed.some(r => r.id === id)))
    await audit(tx, { orgId, actorId: user.id, action: 'call.updated', target: callId })
    return { kind: 'single' as const, call: u as unknown as MeetingRow, organizer, added, removed, stay, changed, row: u, bookings }
  })

  mailNotices(event, notices)
  if (out.kind === 'series') {
    if (out.changed) {
      mailSeries(event, out.series, out.rows, out.organizer, out.who, 'update', out.occurrence as any)
      archiveSeries(event, orgId, out.series, out.rows, out.organizer, 'update', out.occurrence as any)
    }
    return { ...toCall(out.occurrence), bookings: out.bookings }
  }
  if (out.changed || out.added.length || out.removed.length) archiveSingle(event, orgId, out.call, out.organizer, [...out.stay, ...out.added], 'update')
  if (out.changed) mailInvitees(event, out.call, out.organizer, out.stay, 'update')
  mailInvitees(event, out.call, out.organizer, out.added, 'new')
  mailInvitees(event, out.call, out.organizer, out.removed, 'cancel')
  return { ...toCall(out.row!), bookings: out.bookings }
})
