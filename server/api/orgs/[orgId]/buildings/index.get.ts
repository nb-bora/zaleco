// Bâtiments de l'organisation (utiles pour choisir une salle). La description n'est visible que des administrateurs.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { role } = await requireMember(event, orgId)
  return withOrg(orgId, async tx => (await tx`
    SELECT b.*, (SELECT count(*)::int FROM resources r WHERE r.building_id = b.id) AS resources FROM buildings b ORDER BY b.code`)
    .map(r => toBuildingView(r, role !== 'member')))
})
