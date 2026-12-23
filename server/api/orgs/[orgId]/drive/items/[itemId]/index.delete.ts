// Supprime définitivement un élément déjà dans la corbeille, avec tout son contenu et ses versions.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const id = uuidParam(event, 'itemId')
  const { user } = await requireMember(event, orgId)
  return withOrg(orgId, async (tx) => {
    await lockDrive(tx, orgId)
    const it = await driveRow(tx, id, user.id)
    if (!it || it.rank < VIEWER) return driveNotFound()
    if (it.rank < OWNER) attachmentError(403, 'FORBIDDEN', 'Seul le propriétaire peut supprimer définitivement cet élément.')
    if (!it.trashed_at) attachmentError(409, 'NOT_TRASHED', 'Mettez d\'abord cet élément à la corbeille.')
    await tx`DELETE FROM drive_items WHERE id = ${id}`
    await audit(tx, { orgId, actorId: user.id, action: 'drive.purge', target: id, meta: { kind: it.kind } })
    return { ok: true }
  })
})
