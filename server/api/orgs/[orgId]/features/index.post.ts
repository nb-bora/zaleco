import { RESOURCE_LIMITS } from '../../../../../shared/utils/resources.ts'

// Crée un équipement (100 au plus par organisation, nom unique sans tenir compte de la casse).
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user } = await requireMember(event, orgId, ['owner', 'admin'])
  const f = await parseBody(event, FeatureBody)
  const row = await withOrg(orgId, async (tx) => {
    if (await countOf(tx, 'resource_features') >= RESOURCE_LIMITS.features) throw createError({ statusCode: 409, message: `Limite atteinte : ${RESOURCE_LIMITS.features} équipements au plus.` })
    const [dup] = await tx`SELECT 1 FROM resource_features WHERE lower(name) = lower(${f.name})`
    if (dup) throw createError({ statusCode: 409, message: `L'équipement « ${f.name} » existe déjà.`, data: { field: 'name' } })
    const [r] = await tx`INSERT INTO resource_features (org_id, name, kind) VALUES (${orgId}, ${f.name}, ${f.kind}) RETURNING id, name, kind`
    await audit(tx, { orgId, actorId: user.id, action: 'resource_feature.created', target: r!.id as string, meta: { name: f.name } })
    return r!
  })
  setResponseStatus(event, 201)
  return { id: row.id as string, name: row.name as string, kind: row.kind as string, resources: 0 }
})
