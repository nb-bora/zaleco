/**
 * Renvoie une invitation en attente (ou expirée, qui est alors rouverte) avec un NOUVEAU lien :
 * l'ancien cesse de fonctionner. Délai de 60 s entre deux envois, 5 envois au plus.
 */
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const id = uuidParam(event, 'id')
  const { user } = await requireMember(event, orgId, ['owner', 'admin'])
  const { token, hash } = newInvite()
  const expiresAt = new Date(Date.now() + inviteTtlHours() * 3600_000)

  const inv = await withInvite({ orgId }, async (tx) => {
    const [cur] = await tx`
      SELECT id, email, role, status, sends, extract(epoch FROM last_sent_at + make_interval(secs => ${INVITE_RESEND_COOLDOWN_S}) - now()) AS cooldown
        FROM org_invitations WHERE id = ${id} AND org_id = ${orgId} FOR UPDATE`
    if (!cur) inviteError(404, 'NOT_FOUND', 'Invitation introuvable.')
    const live = cur.status === 'PENDING' || cur.status === 'EXPIRED'
    if (!live) inviteError(409, 'NOT_RESENDABLE', 'Cette invitation n\'est plus active : créez-en une nouvelle.')
    if (Number(cur.cooldown) > 0) {
      const wait = Math.ceil(Number(cur.cooldown))
      setResponseHeader(event, 'Retry-After', wait)
      inviteError(429, 'COOLDOWN', 'Patientez un instant avant de renvoyer cette invitation.', { retryAfter: wait })
    }
    if (cur.sends >= INVITE_MAX_SENDS) inviteError(429, 'MAX_SENDS', `Cette invitation a déjà été envoyée ${INVITE_MAX_SENDS} fois. Annulez-la et créez-en une nouvelle.`)
    const [member] = await tx`SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = ${orgId} AND u.email = ${cur.email}`
    if (member) inviteError(409, 'ALREADY_MEMBER', 'Cette personne est déjà membre de l\'organisation.')
    try {
      await tx.savepoint(sp => sp`
        UPDATE org_invitations SET status = 'PENDING', resolved_at = NULL, token_hash = ${hash}, expires_at = ${expiresAt},
               last_sent_at = now(), sends = sends + 1, delivery = 'pending', invited_by = ${user.id}
         WHERE id = ${id}`)
    } catch (e) {
      // Une autre invitation en attente existe déjà pour cette adresse (unicité partielle).
      if ((e as { code?: string }).code === '23505') inviteError(409, 'ALREADY_PENDING', 'Une invitation est déjà en attente pour cette adresse.')
      throw e
    }
    await audit(tx, { orgId, actorId: user.id, action: 'invitation.resend', target: id })
    return { email: cur.email as string, role: cur.role as InviteRole }
  })

  const [org] = await useDb()`SELECT name FROM organizations WHERE id = ${orgId}`
  const delivered = await deliverInvitation(event, { id, orgId, email: inv.email, role: inv.role, expiresAt }, token, org!.name, user.displayName)
  return { id, status: 'PENDING' as const, delivery: delivered ? 'sent' : 'failed', expiresAt }
})
