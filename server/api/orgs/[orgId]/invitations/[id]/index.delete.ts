// Annule une invitation en attente : son lien cesse immédiatement de fonctionner.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const id = uuidParam(event, 'id')
  const { user } = await requireMember(event, orgId, ['owner', 'admin'])
  await withInvite({ orgId }, async (tx) => {
    const done = await tx`
      UPDATE org_invitations SET status = 'REVOKED', resolved_at = now()
       WHERE id = ${id} AND org_id = ${orgId} AND status = 'PENDING' RETURNING id`
    if (!done.length) {
      const [cur] = await tx`SELECT status FROM org_invitations WHERE id = ${id} AND org_id = ${orgId}`
      if (!cur) inviteError(404, 'NOT_FOUND', 'Invitation introuvable.')
      inviteError(409, 'NOT_PENDING', 'Cette invitation n\'est plus en attente.')
    }
    await audit(tx, { orgId, actorId: user.id, action: 'invitation.revoke', target: id })
  })
  return { ok: true }
})
