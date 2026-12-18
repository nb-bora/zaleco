// Supprime définitivement une ressource : elle ne peut pas être restaurée.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const id = uuidParam(event, 'resourceId')
  const { user } = await requireMember(event, orgId, ['owner', 'admin'])
  await withOrg(orgId, async (tx) => {
    const [cur] = await tx`SELECT name FROM resources WHERE id = ${id} FOR UPDATE`
    if (!cur) throw createError({ statusCode: 404, message: 'Ressource introuvable.' })
    await tx`DELETE FROM resources WHERE id = ${id}`
    await audit(tx, { orgId, actorId: user.id, action: 'resource.deleted', target: id, meta: { name: cur.name } })
  })
  return { ok: true }
})
