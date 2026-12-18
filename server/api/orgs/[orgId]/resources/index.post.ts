import { RESOURCE_LIMITS } from '../../../../../shared/utils/resources.ts'

// Crée une ressource réservable (propriétaire ou administrateur). 10 000 au plus ; l'étage doit exister dans le bâtiment.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user } = await requireMember(event, orgId, ['owner', 'admin'])
  const b = await parseBody(event, ResourceBody)
  const out = await withOrg(orgId, async (tx) => {
    if (await countOf(tx, 'resources') >= RESOURCE_LIMITS.resources) throw createError({ statusCode: 409, message: `Limite atteinte : ${RESOURCE_LIMITS.resources} ressources au plus.` })
    const [bld] = await tx`SELECT floors FROM buildings WHERE id = ${b.buildingId}`
    if (!bld) throw createError({ statusCode: 400, message: 'Bâtiment inconnu.', data: { field: 'buildingId' } })
    assertFloor(bld.floors as string[], b.floorName)
    const [r] = await tx`INSERT INTO resources ${tx({
      org_id: orgId, name: b.name, category: b.category, resource_type: b.resourceType, building_id: b.buildingId, floor_name: b.floorName,
      floor_section: b.floorSection, capacity: b.capacity, user_description: b.userDescription, description: b.description,
    })} RETURNING id`
    await setFeatures(tx, orgId, r!.id as string, b.featureIds)
    await audit(tx, { orgId, actorId: user.id, action: 'resource.created', target: r!.id as string, meta: { name: b.name } })
    const [row] = await loadResources(tx, { id: r!.id as string })
    return row!
  })
  setResponseStatus(event, 201)
  return { ...toResourceView(out, true), warnings: resourceWarnings(b) }
})
