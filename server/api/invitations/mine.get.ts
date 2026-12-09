// Invitations en attente adressées à l'adresse (vérifiée) du compte connecté : l'utilisateur n'a pas à rechercher le lien.
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const rows = await withInvite({ email: user.email }, async (tx) => {
    await expireStale(tx)
    return await tx`
      SELECT i.id, i.role, i.expires_at, o.name AS org_name, u.display_name AS inviter
        FROM org_invitations i JOIN organizations o ON o.id = i.org_id LEFT JOIN users u ON u.id = i.invited_by
       WHERE i.email = ${user.email} AND i.status = 'PENDING'
       ORDER BY i.created_at DESC LIMIT 20`
  })
  return rows.map(r => ({ id: r.id, org: r.org_name, inviter: r.inviter ?? 'Un administrateur', role: r.role, expiresAt: r.expires_at }))
})
