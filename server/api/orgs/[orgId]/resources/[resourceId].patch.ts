// Modifie une ressource (envoi complet) : renommage, déplacement, capacité, équipements.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const id = uuidParam(event, 'resourceId')
  const { user } = await requireMember(event, orgId, ['owner', 'admin'])
  const b = await parseBody(event, ResourceBody)
  const out = await withOrg(orgId, async (tx) => {
    const [cur] = await tx`SELECT id, name FROM resources WHERE id = ${id} FOR UPDATE`
    if (!cur) throw createError({ statusCode: 404, message: 'Ressource introuvable.' })
    const [bld] = await tx`SELECT floors FROM buildings WHERE id = ${b.buildingId}`
    if (!bld) throw createError({ statusCode: 400, message: 'Bâtiment inconnu.', data: { field: 'buildingId' } })
    assertFloor(bld.floors as string[], b.floorName)
    await tx`UPDATE resources SET ${tx({
      name: b.name, category: b.category, resource_type: b.resourceType, building_id: b.buildingId, floor_name: b.floorName,
      floor_section: b.floorSection, capacity: b.capacity, user_description: b.userDescription, description: b.description,
    })} WHERE id = ${id}`
    await setFeatures(tx, orgId, id, b.featureIds)
    await audit(tx, { orgId, actorId: user.id, action: 'resource.updated', target: id, meta: { name: b.name, renamedFrom: cur.name !== b.name ? cur.name : undefined } })
    const [row] = await loadResources(tx, { id })
    return row!
  })
  return { ...toResourceView(out, true), warnings: resourceWarnings(b) }
})
