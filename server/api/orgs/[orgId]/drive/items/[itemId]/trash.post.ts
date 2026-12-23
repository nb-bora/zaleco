// Met un élément à la corbeille ; son contenu le suit. Il y reste 30 jours.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const id = uuidParam(event, 'itemId')
  const { user } = await requireMember(event, orgId)
  await withOrg(orgId, async (tx) => {
    await lockDrive(tx, orgId)
    const it = await requireItem(tx, id, user.id)
    if (!await canRemove(tx, it, user.id)) attachmentError(403, 'FORBIDDEN', 'Seul le propriétaire peut supprimer cet élément.')
    await tx`UPDATE drive_items SET trashed_at = now(), trashed_by = ${user.id} WHERE id = ${id}`
    await audit(tx, { orgId, actorId: user.id, action: 'drive.trash', target: id, meta: { kind: it.kind } })
  })
  await dropLostEditors(orgId, id)
  return { ok: true }
})
