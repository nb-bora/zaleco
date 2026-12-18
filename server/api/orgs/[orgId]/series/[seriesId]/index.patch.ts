import { z } from 'zod'
import { MAX_RESOURCES_PER_MEETING } from '../../../../../../shared/utils/bookings.ts'
import { assertQuota } from '../../../../../utils/quotas'
import { assertCanUseGroup } from '../../../../../utils/groups'
import { mailNotices, slotOf, syncBookings, type Notice } from '../../../../../utils/bookings'
import { zonedParts, zonedToDate } from '../../../../../../shared/utils/timezone.ts'
import { loadSeries, mailSeries, seriesOccurrences } from '../../../../../utils/series'

const Body = z.object({
  title: z.string().trim().min(1).max(80).optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  durationMin: z.number().int().min(5).max(720).optional(),
  /** Nouvelle heure murale (fuseau de la série), appliquée aux occurrences à venir qui n'ont pas été déplacées à part. */
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
  /** Invités de toutes les occurrences à venir. */
  inviteeIds: z.array(z.string().uuid()).max(MAX_INVITEES).optional(),
  /** Ressources de toutes les occurrences à venir. */
  resourceIds: z.array(z.string().uuid()).max(MAX_RESOURCES_PER_MEETING).optional(),
  /** Agenda de groupe de toutes les occurrences à venir (null : les retirer du groupe). */
  groupId: z.string().uuid().nullable().optional(),
}).refine(b => Object.keys(b).length > 0, { message: 'Rien à modifier.' })

// Modifie les réunions à venir d'une série : titre, description, durée, heure, invités.
// Les occurrences déjà passées, annulées ou terminées ne bougent pas. La règle (jours, fréquence, fin) ne se modifie pas :
// pour la changer, annulez la série et créez-en une nouvelle.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const seriesId = uuidParam(event, 'seriesId')
  const { user, role } = await requireMember(event, orgId)
  const body = await parseBody(event, Body)
  const notices: Notice[] = []

  const out = await withOrg(orgId, async (tx) => {
    const s = await loadSeries(tx, seriesId)
    if (!s) throw createError({ statusCode: 404, message: 'Série introuvable.' })
    if (!isCallHost(s, user.id, role)) throw createError({ statusCode: 403, message: "Seul l'organisateur peut modifier la série." })
    if (s.cancelled_at) throw createError({ statusCode: 409, message: 'Cette série est annulée.' })

    const future = await tx`
      SELECT * FROM calls WHERE series_id = ${seriesId} AND cancelled_at IS NULL AND ended_at IS NULL AND scheduled_at > now()
       ORDER BY scheduled_at FOR UPDATE`
    if (!future.length) throw createError({ statusCode: 409, message: 'Aucune réunion à venir dans cette série.' })
    const ids = future.map(r => r.id as string)
    if (body.groupId) await assertCanUseGroup(tx, body.groupId, user.id, role)
    if (body.groupId !== undefined) await tx`UPDATE calls SET group_id = ${body.groupId} WHERE id = ANY(${ids}::uuid[])`
    const retimed = new Set<string>()

    if (body.time !== undefined && body.time !== s.time_of_day) {
      await tx`UPDATE call_series SET time_of_day = ${body.time} WHERE id = ${seriesId}`
      for (const r of future.filter(r => !r.series_detached)) {
        const day = zonedParts(new Date(r.scheduled_at), s.tz).date
        await tx`UPDATE calls SET scheduled_at = ${zonedToDate(day, body.time, s.tz)}, reminder_sent_at = NULL WHERE id = ${r.id}`
        retimed.add(r.id as string)
      }
    }
    if (body.title !== undefined) await tx`UPDATE calls SET title = ${body.title} WHERE id = ANY(${ids}::uuid[])`
    if (body.description !== undefined) await tx`UPDATE calls SET description = ${body.description || null} WHERE id = ANY(${ids}::uuid[])`
    if (body.durationMin !== undefined) {
      await tx`UPDATE calls SET duration_min = ${body.durationMin} WHERE id = ANY(${ids}::uuid[])`
      for (const r of future) if (r.duration_min !== body.durationMin) retimed.add(r.id as string)
    }
    {
      const fresh = await tx`SELECT * FROM calls WHERE id = ANY(${ids}::uuid[]) ORDER BY scheduled_at`
      await syncBookings(tx, orgId, await personById(tx, s.created_by), fresh.map(r => slotOf(r as any)), notices, { wanted: body.resourceIds, retimed })
    }

    const before = new Set((await tx`SELECT DISTINCT user_id FROM call_invitees WHERE call_id = ANY(${ids}::uuid[])`).map(r => r.user_id as string))
    let added: Person[] = []
    let removed: Person[] = []
    if (body.inviteeIds) {
      const want = new Set(body.inviteeIds.map(x => x.toLowerCase()).filter(id => id !== s.created_by))
      added = await orgPeople(tx, orgId, [...want].filter(id => !before.has(id)))
      await assertQuota(tx, s.created_by, { events: 0, invitations: added.length * ids.length })
      removed = await orgPeople(tx, orgId, [...before].filter(id => !want.has(id)))
      if (added.length) {
        const links = ids.flatMap(call_id => added.map(p => ({ org_id: orgId, call_id, user_id: p.id })))
        await tx`INSERT INTO call_invitees ${tx(links)} ON CONFLICT DO NOTHING`
      }
      if (removed.length) await tx`DELETE FROM call_invitees WHERE call_id = ANY(${ids}::uuid[]) AND user_id = ANY(${removed.map(p => p.id)}::uuid[])`
    }

    const changed = body.time !== undefined || body.title !== undefined || body.description !== undefined || body.durationMin !== undefined
    await audit(tx, { orgId, actorId: user.id, action: 'call.series_updated', target: seriesId, meta: { occurrences: ids.length } })
    const organizer = await personById(tx, s.created_by)
    const stay = await orgPeople(tx, orgId, [...before].filter(id => !removed.some(r => r.id === id)))
    return {
      series: (await loadSeries(tx, seriesId))!, rows: await seriesOccurrences(tx, seriesId), organizer, changed, added, removed, stay,
    }
  })

  mailNotices(event, notices)
  if (out.changed || out.added.length || out.removed.length) archiveSeries(event, orgId, out.series, out.rows, out.organizer, 'update')
  if (out.changed) mailSeries(event, out.series, out.rows, out.organizer, out.stay, 'update')
  mailSeries(event, out.series, out.rows, out.organizer, out.added, 'new')
  mailSeries(event, out.series, out.rows, out.organizer, out.removed, 'cancel')
  return { ok: true, changed: out.changed, added: out.added.length, removed: out.removed.length }
})
