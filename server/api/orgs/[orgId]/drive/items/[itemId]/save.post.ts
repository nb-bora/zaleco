// Demande au serveur de documents de renvoyer l'état actuel du document, sans attendre la fermeture.
// Pourquoi : ONLYOFFICE oublie un Ctrl+S fait pendant qu'il envoie déjà les dernières frappes. Rien n'est perdu chez lui, mais le fichier de ZALEKO
// resterait en retard jusqu'à la fermeture. La page appelle donc cette route après chaque série de modifications.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const id = uuidParam(event, 'itemId')
  const { user } = await requireMember(event, orgId)
  const o = requireOffice()
  const key = await withOrg(orgId, async (tx) => {
    await requireItem(tx, id, user.id, EDITOR)
    const [s] = await tx`SELECT key FROM drive_edit_sessions WHERE item_id = ${id}`
    return s?.key as string | undefined
  })
  if (key) await command(o, 'forcesave', key, {})
  setResponseStatus(event, 202)
  return { ok: true }
})
