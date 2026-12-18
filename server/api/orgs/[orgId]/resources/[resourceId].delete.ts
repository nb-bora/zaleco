import { detachResource, mailNotices, type Notice } from '../../../../utils/bookings'

// Supprime définitivement une ressource : elle ne peut pas être restaurée.
// Ses réservations à venir sont refusées (l'organisateur est prévenu) ; les réunions gardent le nom copié à la réservation.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const id = uuidParam(event, 'resourceId')
  const { user } = await requireMember(event, orgId, ['owner', 'admin'])
  const notices: Notice[] = []
  await withOrg(orgId, async (tx) => {
    const [cur] = await tx`SELECT name FROM resources WHERE id = ${id} FOR UPDATE`
    if (!cur) throw createError({ statusCode: 404, message: 'Ressource introuvable.' })
    await detachResource(tx, orgId, id, notices)
    await tx`DELETE FROM resources WHERE id = ${id}`
    await audit(tx, { orgId, actorId: user.id, action: 'resource.deleted', target: id, meta: { name: cur.name } })
  })
  mailNotices(event, notices)
  return { ok: true }
})
