// Réglages d'agenda de l'organisation, avec les préférences effectives de la personne connectée (lus par tous les membres).
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user, role } = await requireMember(event, orgId)
  return withOrg(orgId, async (tx) => {
    const s = await calendarSettings(tx)
    const me = await userPrefs(tx, user.id, s)
    // L'adresse d'archivage n'est pas un secret de l'organisation mais n'intéresse que les administrateurs.
    return { ...s, archiveEmail: role === 'member' ? null : s.archiveEmail, me }
  })
})
