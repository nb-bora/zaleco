// Invitations de l'organisation (tous statuts, les plus récentes d'abord). Réservé aux propriétaires et administrateurs.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  await requireMember(event, orgId, ['owner', 'admin'])
  const rows = await withInvite({ orgId }, async (tx) => {
    await expireStale(tx)
    return await tx`
      SELECT i.*, u.display_name AS invited_by_name
        FROM org_invitations i LEFT JOIN users u ON u.id = i.invited_by
       WHERE i.org_id = ${orgId}
       ORDER BY i.created_at DESC LIMIT 100` as unknown as (InvitationRow & { invited_by_name: string | null })[]
  })
  return rows.map(publicInvitation)
})
