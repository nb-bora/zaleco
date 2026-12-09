import { z } from 'zod'

const Body = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{20,100}$/, 'Lien incomplet.') })

/**
 * Lecture d'une invitation à partir du lien reçu par e-mail (le jeton est dans le corps, jamais dans l'URL).
 * Les essais avec un jeton inconnu sont comptés par IP (20 / 15 min).
 */
export default defineEventHandler(async (event) => {
  const ip = clientIp(event)
  await assertInviteLookupAllowed(event, ip)
  const parsed = Body.safeParse(await readBody(event).catch(() => undefined))
  if (!parsed.success) { await recordInviteMiss(ip); inviteError(404, 'INVALID_LINK', 'Ce lien d\'invitation n\'est pas valide.') }

  const tokenHash = hashToken(parsed.data.token)
  const row = await withInvite({ tokenHash }, async (tx) => {
    await expireStale(tx)
    const [r] = await tx`
      SELECT i.id, i.org_id, i.email, i.role, i.status, i.expires_at, o.name AS org_name, u.display_name AS inviter,
             EXISTS (SELECT 1 FROM users x WHERE x.email = i.email) AS has_account
        FROM org_invitations i
        JOIN organizations o ON o.id = i.org_id
        LEFT JOIN users u ON u.id = i.invited_by
       WHERE i.token_hash = ${tokenHash}`
    return r
  })
  if (!row) { await recordInviteMiss(ip); inviteError(404, 'INVALID_LINK', 'Ce lien d\'invitation n\'est pas valide. Il a peut-être été remplacé par un envoi plus récent.') }
  return {
    id: row.id as string,
    status: row.status as InviteStatus,
    org: row.org_name as string,
    inviter: (row.inviter as string | null) ?? 'Un administrateur',
    role: row.role as InviteRole,
    email: row.email as string,
    hasAccount: row.has_account as boolean,
    expiresAt: row.expires_at as Date,
  }
})
