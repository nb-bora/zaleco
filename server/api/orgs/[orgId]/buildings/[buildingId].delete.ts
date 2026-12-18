// Supprime un bâtiment vide. Un bâtiment qui contient des ressources ne se supprime pas : on les déplace ou on les supprime d'abord.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const id = uuidParam(event, 'buildingId')
  const { user } = await requireMember(event, orgId, ['owner', 'admin'])
  await withOrg(orgId, async (tx) => {
    const [cur] = await tx`SELECT code FROM buildings WHERE id = ${id} FOR UPDATE`
    if (!cur) throw createError({ statusCode: 404, message: 'Bâtiment introuvable.' })
    const [n] = await tx`SELECT count(*)::int AS n FROM resources WHERE building_id = ${id}`
    if (n!.n > 0) throw createError({ statusCode: 409, message: `Ce bâtiment contient ${n!.n} ressource(s) : déplacez-les ou supprimez-les d'abord.` })
    // Les lieux de travail déjà déclarés dans ce bâtiment restent « Au bureau », sans bâtiment précis.
    await tx`UPDATE working_locations SET building_id = NULL WHERE building_id = ${id}`
    await tx`DELETE FROM buildings WHERE id = ${id}`
    await audit(tx, { orgId, actorId: user.id, action: 'building.deleted', target: id, meta: { code: cur.code } })
  })
  return { ok: true }
})
