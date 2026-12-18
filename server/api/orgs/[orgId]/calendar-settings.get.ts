// Réglages d'agenda de l'organisation (lus par tous les membres : l'interface s'y adapte).
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  await requireMember(event, orgId)
  return withOrg(orgId, tx => calendarSettings(tx))
})
