// Renomme un équipement ou change son type (les noms générés des ressources suivent).
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const id = uuidParam(event, 'featureId')
  const { user } = await requireMember(event, orgId, ['owner', 'admin'])
  const f = await parseBody(event, FeatureBody)
  return withOrg(orgId, async (tx) => {
    const [cur] = await tx`SELECT id FROM resource_features WHERE id = ${id} FOR UPDATE`
    if (!cur) throw createError({ statusCode: 404, message: 'Équipement introuvable.' })
    const [dup] = await tx`SELECT 1 FROM resource_features WHERE lower(name) = lower(${f.name}) AND id <> ${id}`
    if (dup) throw createError({ statusCode: 409, message: `L'équipement « ${f.name} » existe déjà.`, data: { field: 'name' } })
    await tx`UPDATE resource_features SET name = ${f.name}, kind = ${f.kind} WHERE id = ${id}`
    await audit(tx, { orgId, actorId: user.id, action: 'resource_feature.updated', target: id, meta: { name: f.name } })
    return { ok: true }
  })
})
