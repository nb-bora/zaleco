import { z } from 'zod'

const Body = z.object({
  email: z.string().max(254),
  role: z.enum(['admin', 'member']).default('member'),
})

/**
 * Invite une adresse e-mail, qu'elle ait déjà un compte ZALEKO ou non (la réponse est identique : aucune
 * énumération de comptes). Le destinataire reçoit un lien ; il n'est membre qu'après l'avoir accepté.
 */
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user, role: myRole } = await requireMember(event, orgId, ['owner', 'admin'])
  const body = await parseBody(event, Body)
  // Seul le propriétaire accorde le rôle d'administrateur.
  if (body.role === 'admin' && myRole !== 'owner') inviteError(403, 'FORBIDDEN_ROLE', 'Seul le propriétaire peut inviter un administrateur.', { field: 'role' })

  const checked = await assertInvitableEmail(body.email)
  const email = parseEmail(body.email)!.address
  const db = useDb()

  const [member] = await db`
    SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = ${orgId} AND u.email = ${email}`
  if (member) inviteError(409, 'ALREADY_MEMBER', 'Cette personne est déjà membre de l\'organisation.', { field: 'email' })

  const { token, hash } = newInvite()
  const expiresAt = new Date(Date.now() + inviteTtlHours() * 3600_000)
  const created = await withInvite({ orgId, email }, async (tx) => {
    await expireStale(tx)
    await assertInviteQuota(tx, orgId, user.id, email)
    const [row] = await tx`
      INSERT INTO org_invitations (org_id, email, role, token_hash, invited_by, expires_at)
      VALUES (${orgId}, ${email}, ${body.role}, ${hash}, ${user.id}, ${expiresAt})
      ON CONFLICT (org_id, email) WHERE status = 'PENDING' DO NOTHING
      RETURNING id`
    if (!row) {
      const [dup] = await tx`SELECT id FROM org_invitations WHERE org_id = ${orgId} AND email = ${email} AND status = 'PENDING'`
      inviteError(409, 'ALREADY_PENDING', 'Une invitation est déjà en attente pour cette adresse. Vous pouvez la renvoyer ou l\'annuler.', { field: 'email', invitationId: dup?.id })
    }
    await audit(tx, { orgId, actorId: user.id, action: 'invitation.create', target: row.id, meta: { role: body.role, domain: checked.domain } })
    return row.id as string
  })

  const [org] = await db`SELECT name FROM organizations WHERE id = ${orgId}`
  const delivered = await deliverInvitation(event, { id: created, orgId, email, role: body.role, expiresAt }, token, org!.name, user.displayName)
  setResponseStatus(event, 201)
  return { id: created, email, role: body.role, status: 'PENDING' as const, delivery: delivered ? 'sent' : 'failed', expiresAt, dns: checked.dns }
})
