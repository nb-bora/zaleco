// Vide la corbeille de la personne : ce dont elle est propriétaire, jamais les éléments des autres.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user } = await requireMember(event, orgId)
  return withOrg(orgId, async (tx) => {
    await lockDrive(tx, orgId)
    const gone = await tx`DELETE FROM drive_items WHERE trashed_at IS NOT NULL AND drive_role(id, ${user.id}) = ${OWNER} RETURNING id`
    await audit(tx, { orgId, actorId: user.id, action: 'drive.empty_trash', meta: { items: gone.length } })
    return { ok: true, items: gone.length }
  })
})
