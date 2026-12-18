// Modifie un bâtiment (envoi complet). Retirer un étage encore utilisé par une ressource est refusé.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const id = uuidParam(event, 'buildingId')
  const { user } = await requireMember(event, orgId, ['owner', 'admin'])
  const b = await parseBody(event, BuildingBody)
  const row = await withOrg(orgId, async (tx) => {
    const [cur] = await tx`SELECT id FROM buildings WHERE id = ${id} FOR UPDATE`
    if (!cur) throw createError({ statusCode: 404, message: 'Bâtiment introuvable.' })
    const [dup] = await tx`SELECT 1 FROM buildings WHERE lower(code) = lower(${b.code}) AND id <> ${id}`
    if (dup) throw createError({ statusCode: 409, message: `Un bâtiment porte déjà l'identifiant « ${b.code} ».`, data: { field: 'code' } })
    await assertFloorsKept(tx, id, b.floors)
    const [r] = await tx`UPDATE buildings SET ${tx(buildingColumns(b))} WHERE id = ${id} RETURNING *`
    await audit(tx, { orgId, actorId: user.id, action: 'building.updated', target: id, meta: { code: b.code } })
    return r!
  })
  return toBuildingView(row, true)
})
