// Supprime un équipement : il disparaît de toutes les ressources qui le portaient.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const id = uuidParam(event, 'featureId')
  const { user } = await requireMember(event, orgId, ['owner', 'admin'])
  await withOrg(orgId, async (tx) => {
    const [cur] = await tx`SELECT name FROM resource_features WHERE id = ${id} FOR UPDATE`
    if (!cur) throw createError({ statusCode: 404, message: 'Équipement introuvable.' })
    await tx`DELETE FROM resource_features WHERE id = ${id}`
    await audit(tx, { orgId, actorId: user.id, action: 'resource_feature.deleted', target: id, meta: { name: cur.name } })
  })
  return { ok: true }
})
