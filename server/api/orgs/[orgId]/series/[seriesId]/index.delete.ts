import { mailNotices, noticeCancelled, type Notice } from '../../../../../utils/bookings'
import { loadSeries, mailSeries, seriesOccurrences, seriesPeople } from '../../../../../utils/series'

// Annule toute une série récurrente (organisateur ou administrateur) : toutes ses réunions à venir sont annulées,
// et chaque invité reçoit une annulation de la série, qui retire tout l'agenda.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const seriesId = uuidParam(event, 'seriesId')
  const { user, role } = await requireMember(event, orgId)
  const notices: Notice[] = []

  const out = await withOrg(orgId, async (tx) => {
    const s = await loadSeries(tx, seriesId)
    if (!s) throw createError({ statusCode: 404, message: 'Série introuvable.' })
    if (!isCallHost(s, user.id, role)) throw createError({ statusCode: 403, message: "Seul l'organisateur peut annuler la série." })
    if (s.cancelled_at) return null
    const live = await tx`SELECT id FROM calls WHERE series_id = ${seriesId} AND cancelled_at IS NULL AND ended_at IS NULL`
    await noticeCancelled(tx, orgId, await personById(tx, s.created_by), live.map(r => r.id as string), notices)
    await tx`UPDATE calls SET cancelled_at = now() WHERE series_id = ${seriesId} AND cancelled_at IS NULL`
    await tx`UPDATE call_series SET cancelled_at = now() WHERE id = ${seriesId}`
    await audit(tx, { orgId, actorId: user.id, action: 'call.series_cancelled', target: seriesId, meta: { occurrences: live.length } })
    const organizer = await personById(tx, s.created_by)
    const rows = await seriesOccurrences(tx, seriesId)
    return { series: { ...s, cancelled_at: new Date().toISOString() }, rows, organizer, who: await seriesPeople(tx, orgId, seriesId), liveIds: live.map(r => r.id as string) }
  })
  if (!out) return { ok: true }
  mailNotices(event, notices)
  mailSeries(event, out.series as any, out.rows, out.organizer, out.who, 'cancel')
  archiveSeries(event, orgId, out.series as any, out.rows, out.organizer, 'cancel')
  await Promise.all(out.liveIds.map(id => closeRoom(id).catch(() => {})))
  return { ok: true, cancelled: out.liveIds.length }
})
