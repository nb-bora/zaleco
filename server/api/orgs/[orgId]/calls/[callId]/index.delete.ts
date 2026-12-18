import { mailNotices, noticeCancelled, type Notice } from '../../../../../utils/bookings'
import { loadSeries, mailSeries, seriesOccurrences, seriesPeople } from '../../../../../utils/series'

// Annule une réunion planifiée (organisateur ou administrateur). Les invités reçoivent une annulation qui retire l'événement de leur agenda.
// Occurrence d'une série : seule cette date est annulée (les autres restent) ; pour toute la série, voir /series/[seriesId].
// Une réunion déjà commencée se termine par « Terminer pour tous » (end), pas par une annulation.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const callId = uuidParam(event, 'callId')
  const { user, role } = await requireMember(event, orgId)
  const notices: Notice[] = []

  const out = await withOrg(orgId, async (tx) => {
    const [c] = await tx`SELECT * FROM calls WHERE id = ${callId} FOR UPDATE`
    if (!c) throw createError({ statusCode: 404, message: 'Réunion introuvable.' })
    if (!isCallHost(c, user.id, role)) throw createError({ statusCode: 403, message: "Seul l'organisateur peut annuler la réunion." })
    if (!c.scheduled_at) throw createError({ statusCode: 400, message: 'Seules les réunions planifiées peuvent être annulées.' })
    if (c.ended_at || c.cancelled_at) return null
    await tx`UPDATE calls SET cancelled_at = now() WHERE id = ${callId}`
    const organizer = await personById(tx, c.created_by)
    await noticeCancelled(tx, orgId, organizer, [callId], notices)

    if (c.series_id) {
      await audit(tx, { orgId, actorId: user.id, action: 'call.occurrence_cancelled', target: callId, meta: { series: c.series_id } })
      const rows = await seriesOccurrences(tx, c.series_id)
      return {
        series: (await loadSeries(tx, c.series_id))!, rows, organizer, who: await seriesPeople(tx, orgId, c.series_id),
        occurrence: rows.find(r => r.id === callId)!,
      }
    }

    const invitees = await tx`SELECT user_id FROM call_invitees WHERE call_id = ${callId}`
    const who = await orgPeople(tx, orgId, invitees.map(r => r.user_id as string))
    await audit(tx, { orgId, actorId: user.id, action: 'call.cancelled', target: callId })
    return { call: c as unknown as MeetingRow, who, organizer }
  })
  mailNotices(event, notices)
  if (out && 'series' in out) {
    mailSeries(event, out.series, out.rows, out.organizer, out.who, 'occurrence', out.occurrence)
    archiveSeries(event, orgId, out.series, out.rows, out.organizer, 'occurrence', out.occurrence)
  } else if (out) {
    mailInvitees(event, out.call, out.organizer, out.who, 'cancel')
    archiveSingle(event, orgId, out.call, out.organizer, out.who, 'cancel')
  }
  await closeRoom(callId)
  return { ok: true }
})
